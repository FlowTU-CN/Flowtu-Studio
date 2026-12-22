import type {FilmAnalysis} from './StudioFilmAnalysis'

export function filmTime(seconds:number){
    const tenths=Math.round(seconds*10)
    return String(Math.floor(tenths/600)).padStart(2,'0')+':'+String(Math.floor(tenths/10)%60).padStart(2,'0')+'.'+tenths%10
}

// Plans use cue-relative seconds. Project time is shown separately on the monitor.
export function filmDraft(parts:FilmAnalysis[],fx:boolean,duck:string){
    const rows:string[]=[]
    for(const part of parts){
        rows.push(fx?part.soundscape:part.arc)
        for(const cue of part.cues){
            const times=filmTime(cue.start)+'–'+filmTime(cue.end)
            const lines=part.speech.lines.filter(l=>l.start<cue.end&&l.end>cue.start)
            const space=lines.length?' · '+duck+' '+lines.map(l=>filmTime(Math.max(l.start,cue.start))+'–'+filmTime(Math.min(l.end,cue.end))).join(', '):''
            rows.push(times+'  '+(fx?cue.sfx:cue.music)+space+'\n'+cue.scene+' · '+cue.emotion)
        }
    }
    return rows.join('\n\n')
}

// Keep the start of each timed direction instead of losing all later scenes
// when a provider has a shorter prompt budget. Never cut free-form user edits.
export function fitFilmDraft(value:string,limit:number){
    if(value.length<=limit)return value
    const paragraphs=value.split(/\n{2,}/).map(row=>row.split('\n')[0])
    const each=Math.floor((limit+1)/paragraphs.length)-1
    if(each<42||!paragraphs.some(p=>/^\d+:\d\d\.\d–/.test(p)))return
    return paragraphs.map(line=>line.length<=each?line:line.slice(0,each-1).replace(/[\ud800-\udbff]$/,'')+'…').join('\n')
}
