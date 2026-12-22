import type {Note} from './commands'
import type {Spectrum} from './StudioHarmonyDSP'

export const spellings='C C♯ D E♭ E F F♯ G A♭ A B♭ B'.split(' ')
const pc:Record<string,number>={C:0,D:2,E:4,F:5,G:7,A:9,B:11}
const chromatic=(x:number)=>(x+120)%12
const rootOf=(n:string,s:string)=>chromatic(pc[n]+(s==='♯'||s==='#'?1:s==='♭'||s==='b'?-1:0))
export type StudioChord={name:string;beat:number;confidence:number}
export function chordInfo(name:string){
    // Only musical symbols can enter context. Never pass through arbitrary marker text.
    const m=/^([A-G])([#♯b♭]?)(maj|min|mmaj|m|M|dim|aug|add|sus|7sus)?(2|4|5|6|7|9|11|13)?([b♭]5)?(?:\/([A-G])([#♯b♭]?))?$/.exec(name)
    if(!m)return
    const [,letter,sign,quality,extension,flat5,bass,bassSign]=m
    const root=rootOf(letter,sign),minor=['m','min','dim','mmaj'].includes(quality)
    const sus=quality==='sus'||quality==='7sus'
    const third=sus?(extension==='2'?2:5):minor?3:4
    const fifth=quality==='dim'||flat5?6:quality==='aug'?8:7
    const degrees=extension==='5'?[0,fifth]:[0,third,fifth]
    if(extension==='6')degrees.push(9)
    if(quality==='7sus'||Number(extension)>=7&&quality!=='add')
        degrees.push(quality==='dim'?9:['maj','M','mmaj'].includes(quality)?11:10)
    if(Number(extension)>=9)degrees.push(14)
    if(Number(extension)>=11)degrees.push(17)
    if(extension==='13')degrees.push(21)
    return {root,minor,bass:bass?rootOf(bass,bassSign):root,degrees}
}

const round=(x:number)=>Math.round(x*100)/100
function chordEstimate(bins:number[],beat:number,midi:boolean) {
    const strength=bins.reduce((a,b)=>a+b,0)
    if(!strength)return
    const best:StudioChord={beat,name:'',confidence:0}
    let max=-1,second=-1
    for(let root=0;root<12;root++) for(const minor of [false,true]){
        const one=bins[root]/strength,third=bins[(root+(minor?3:4))%12]/strength,fifth=bins[(root+7)%12]/strength
        const score=one+third+fifth+.6*Math.min(one,third,fifth)+one*.13
        if(score>max){
            second=max;max=score
            best.name=spellings[root]+(minor?'m':'')
        } else second=Math.max(second,score)
    }
    const active=bins.filter(x=>x/strength>.1).length
    if(active<2||max<.6)return
    best.confidence=round(Math.min(midi?.96:.87,(max-second)*1.4+.34,active===2?.45:1))
    return best
}

function tonalCenter(bins:number[], chords:StudioChord[]) {
    const total=bins.reduce((sum,x)=>sum+x,0)
    if(total===0||bins.filter(v=>v>total*.03).length<3)return
    const profiles=[[6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88],
                    [6.33,2.68,3.52,5.38,2.6,3.53,2.54,4.75,3.98,2.69,3.34,3.17]]
    let best=-Infinity,second=-Infinity,key=''
    for(let root=0;root<12;root++)for(const [mode,profile] of profiles.entries()){
        const mean=profile.reduce((a,b)=>a+b)/12
        const scale=Math.sqrt(profile.reduce((a,b)=>a+(b-mean)**2,0))
        let score=0
        for(let pc=0;pc<12;pc++)score+=(bins[pc]/total-1/12)*(profile[chromatic(pc-root)]-mean)/scale
        const name=spellings[root]+(mode?'m':'')
        if(chords[0]?.name===name)score+=.035
        if(chords.at(-1)?.name===name)score+=.025
        if(score>best){second=best;best=score;key=name} else second=Math.max(second,score)
    }
    return {key,confidence:round(Math.min(.88,.22+Math.max(0,best)*1.6+Math.max(0,best-second)*2))}
}

/** One pass over the expanded score. Split at the edit edges and explicit chord boundaries,
 * so nearby harmony informs the key but its events cannot leak into the edit itself. */
export function interpretHarmony(input:{markers:(StudioChord&{until:number})[];key:string;audio:Spectrum;notes:Note[];
    grid:number[];fromSeconds:(s:number)=>number;from:number;until:number}) {
    const {audio,markers,notes,from,until}=input
    const boundaries=[...new Set([...input.grid,from,until,...markers.flatMap(c=>[c.beat,c.until])])].sort((a,b)=>a-b)
    const windows=boundaries.slice(0,-1).map((beat,i)=>({beat,end:boundaries[i+1],
        audio:Array<number>(12).fill(0),midi:Array<number>(12).fill(0)}))
    let index=0
    for(let f=0;f<audio.chroma.length/12;f++){
        const at=input.fromSeconds((f+.5)*.1)
        while(index+1<windows.length&&windows[index].end<=at)index++
        for(let k=0;k<12;k++)windows[index].audio[k]+=audio.chroma[f*12+k]
    }
    index=0
    for(const note of [...notes].sort((a,b)=>a.beat-b.beat)){
        while(index+1<windows.length&&windows[index].end<=note.beat)index++
        const off=note.beat+note.length
        for(let i=index;i<windows.length&&windows[i].beat<off;i++){
            const w=windows[i], amount=Math.min(w.end,off)-Math.max(w.beat,note.beat)
            if(amount>0)w.midi[note.pitch%12]+=amount*note.velocity
        }
    }

    const bins=Array<number>(12).fill(0),before:StudioChord[]=[],chords:StudioChord[]=[],after:StudioChord[]=[]
    let m=0
    for(const w of windows) {
        const beat=w.beat
        while(m<markers.length&&markers[m].until<=beat)m++
        const mark=markers[m]?.beat<=beat?markers[m]:undefined
        const dest=beat<from?before:beat<until?chords:after
        let ch:StudioChord|undefined
        if(mark){
            ch={beat,name:mark.name,confidence:1}
            const info=chordInfo(mark.name)!
            for(const degree of info.degrees)bins[(info.root+degree)%12]+=w.end-beat
        }else{
            const md=chordEstimate(w.midi,beat,true)
            ch=md&&md.confidence>=.5?md:chordEstimate(w.audio,beat,false)??md
            const power=w.audio.reduce((a,b)=>a+b,0)
            for(let pc=0;pc<12;pc++)bins[pc]+=w.midi[pc]+(power?3*(w.end-beat)*w.audio[pc]/power:0)
        }
        if(!ch)continue
        // Local offsets stay relative to the selection. Never move a hand-marked change earlier.
        if(dest.at(-1)?.name!==ch.name||ch.confidence===1&&dest.at(-1)?.confidence!==1)
            dest.push({...ch,beat:beat-from})
    }
    const tonal=tonalCenter(bins,[...before,...chords,...after])
    const key=input.key||tonal?.key||'C'
    return {before,after,chords,key,keyConfidence:input.key?1:tonal?.confidence??0,
        chordConfidence:chords.length?round(chords.reduce((sum,c)=>sum+c.confidence,0)/chords.length):0}
}
