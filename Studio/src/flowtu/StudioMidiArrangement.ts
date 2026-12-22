import {PPQN} from '@opendaw/lib-dsp'
import {harmonyFor, type Command, type Note} from './commands'
import {chordInfo} from './StudioHarmonyMusic'
import type {StudioHarmony} from './StudioHarmony'

export const harmonyRequest=(text:string)=>!/贝斯|贝司|bass/i.test(text)&&/(?:配|写|编|加|做|搭|生成).{0,14}和声|和声声部|伴唱|二声部|三度和声|人声和声|旋律.*和声|vocal harmon|harmoni[sz]e/i.test(text)
export const cleanMidiPrompt=(text:string)=>text.replace(/贝司/g,'贝斯').replace(/人声|主唱|vocal(?:s)?/gi,'参考')

function harmonyVoice(text:string,h:StudioHarmony,beats:number) {
    if (!h.melody.length) throw Error('选区内没有稳定主旋律。请点选清晰的人声或主音后再配和声。')
    const center=chordInfo(h.key)
    if(!center)throw Error('调性不够明确，请先在工程顶部指定调性。')
    const scale=(center.minor?[0,2,3,5,7,8,10]:[0,2,4,5,7,9,11]).map(n=>(n+center.root)%12)
    const below=/下方|低声部|低三度|below|lower/i.test(text)
    const direction=below?-1:1
    const notes:Note[]=[]
    for(const n of h.melody) {
        if(n.beat>=beats)break
        const symbol=h.chords.findLast(ch=>ch.beat<=n.beat+.001)
        const active=symbol?chordInfo(symbol.name):undefined
        const pcs=active?.degrees.map(d=>(active.root+d)%12)
        const offsets=/六度|sixth/i.test(text)?[9,8]:[4,3]
        const possible=offsets.map(d=>n.pitch+direction*d).filter(p=>p>0&&p<128)
        const pitch=possible.find(p=>pcs?.includes(p%12))??possible.find(p=>scale.includes(p%12))??possible[0]
        const length=Math.min(n.length,beats-n.beat)
        if(pitch!==undefined&&length>0)notes.push({beat:n.beat,length,pitch,velocity:n.velocity*.83})
    }
    return notes
}

export function arrangeMidi(command:Command,h:StudioHarmony,start:number,end:number,bars:number[],variation:number) {
    const beats=(end-start)/PPQN.Quarter
    if(harmonyRequest(command.prompt)) {
        if(command.tone==='keys')command.tone='lead'
        return harmonyVoice(command.prompt,h,beats)
    }
    if(!command.usesContext&&/和弦进行|chord progression|[a-g][#b]? *(?:大调|小调|major|minor)/i.test(command.prompt))return
    if(!h.chords.length&&h.confidence.key) {
        const key=chordInfo(h.key)
        if(key){command.tonic=key.root;command.minor=key.minor;command.harmony=undefined}
    }
    const isBass=command.tone==='bass'
    if(!isBass&&!h.chords.length)return
    const defaultHarmony=harmonyFor(command)
    const changes=h.chords.map(c=>({...c,info:chordInfo(c.name)}))
    const activeAt=(beat:number)=>changes.findLast(c=>c.beat<=beat+1e-5)?.info
    const tones=(i:number,beat:number)=>{
        const info=activeAt(beat)
        if(!info)return defaultHarmony[i%defaultHarmony.length]
        return info.degrees.map(d=>60+info.root+d)
    }
    if(!isBass&&command.pattern!=='chords') {
        command.harmony=bars.slice(0,-1).map((p,i)=>tones(i,(p-start)/PPQN.Quarter))
        command.usesContext=false
        return
    }
    // For ungridded recordings, schedule attacks in the detected beat period, but keep all
    // native note positions on the project tempo map. Never change the project's BPM.
    const useDetected=h.confidence.bpm>=.48 && h.confidence.chords<.95 && Math.abs(h.projectBpm-h.bpm)>1
    const scale=useDetected?h.projectBpm/h.bpm:1
    const segments=bars.slice(0,-1).map(p=>(p-start)/PPQN.Quarter)
    if(useDetected) {
        segments.length=0
        const bar=(bars[1]-start)/PPQN.Quarter*scale
        for(let b=0;b<beats-.001;b+=bar)segments.push(b)
    }
    const cuts=[...segments,...changes.map(c=>c.beat),beats].filter(x=>x<=beats&&x>=0)
        .sort((a,b)=>a-b).filter((x,i,a)=>!i||x-a[i-1]>.001)
    const sync=/切分|放克|funk|syncop/i.test(command.prompt)
    const notes:Note[]=[]
    for(let i=0;i<cuts.length-1;i++) {
        const beat=cuts[i],until=cuts[i+1],chord=tones(i,beat)
        if(isBass) {
            const root=36+(activeAt(beat)?.bass??chord[0]%12)
            const accents=command.sparse?[0]:sync?[0,.75,1.5,2.75,3.5]:[0,1.5,2,3.5]
            for(const [j,step] of accents.entries()){
                const at=beat+step*scale
                if(at>=until-.001)break
                const next=beat+(accents[j+1]??4)*scale
                const length=(Math.min(until,next)-at)*(sync?.62:.85)
                const pitch=root+(j===3||sync&&j===2?7:j===2&&(variation+i)%2?12:0)
                notes.push({beat:at,length,pitch,velocity:j===0?.81:j%2?.62:.72})
            }
        }else {
            const octave=command.tone==='pad'?-12:0
            for(const pitch of chord)notes.push({beat,length:(until-beat)*.93,pitch:pitch+octave,velocity:command.warm?.52:.66})
        }
    }
    return notes
}
