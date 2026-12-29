import type {FilmAnalysis} from './StudioFilmAnalysis'
import type {Draft} from './sfx-plan'
import type {SimpleSelection} from './simple-types'

export type EffectDraft={mode:'single'|'layers';single:Draft[];layers:Draft[];prompt:string}
export type FilmEntry={drafts:string[];generated:string[];parts:FilmAnalysis[];effects?:EffectDraft}
export type EditorView={position:number;left:number;right:number;selection:SimpleSelection;visible:boolean;fx:boolean;height:number}
export type FilmState={version:1;entries:[string,FilmEntry][];view?:EditorView}

// Only source-relative coordinates belong in the key. Moving a film shouldn't invalidate its cues.
export function filmScope(hash:string,offset:number,start:number,end:number,fps:number,language:string){
    return [hash,Math.round((start-offset)*1000),Math.round((end-offset)*1000),fps,language].join(':')
}
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)
const text=(x:unknown)=>typeof x==='string'&&x.length<=1_000_000
const pair=(x:unknown)=>Array.isArray(x)&&x.length===2&&x.every(text)
const time=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=1e7
function rows(x:unknown,fields:string[]){
    return Array.isArray(x)&&x.length<=4096&&x.every(row=>record(row)&&time(row.start)&&time(row.end)&&row.start<=row.end&&fields.every(k=>text(row[k])))
}
function analysis(x:unknown){
    return record(x)&&text(x.arc)&&text(x.soundscape)&&record(x.speech)&&text(x.speech.status)&&rows(x.speech.lines,['text'])&&
        rows(x.cues,['scene','emotion','music','sfx'])&&(x.events===undefined||rows(x.events,['name','prompt']))
}
function drafts(x:unknown){
    return Array.isArray(x)&&x.length<=4096&&x.every(d=>record(d)&&text(d.name)&&text(d.prompt)&&
        typeof d.enabled==='boolean'&&(d.ambient===undefined||typeof d.ambient==='boolean')&&
        [d.offset,d.length].every(n=>n===null||typeof n==='number'&&Number.isFinite(n)))
}
function entry(x:unknown):x is FilmEntry{
    if(!record(x)||!pair(x.drafts)||!pair(x.generated)||!Array.isArray(x.parts)||x.parts.length>100||!x.parts.every(analysis))return false
    const e=x.effects
    return e===undefined||record(e)&&text(e.prompt)&&(e.mode==='single'||e.mode==='layers')&&
        Array.isArray(e.single)&&e.single.length===1&&drafts(e.single)&&drafts(e.layers)
}
export function editorView(x:unknown):EditorView|undefined{
    if(!record(x)||!record(x.selection)||!time(x.selection.start)||!time(x.selection.end)||x.selection.end<x.selection.start||
       ![x.position,x.left,x.right,x.height].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=0x7fffffff)||
       typeof x.visible!=='boolean'||typeof x.fx!=='boolean')return
    const {trackId,clipId,placement}=x.selection
    return {position:Number(x.position),left:Number(x.left),right:Number(x.right),height:Number(x.height),visible:x.visible,fx:x.fx,
        selection:{start:x.selection.start,end:x.selection.end,trackId:typeof trackId==='string'?trackId:undefined,
            clipId:typeof clipId==='string'?clipId:undefined,placement:placement==='footer'||placement==='insert'?placement:undefined}}
}
export function readFilmState(data:unknown):FilmState|undefined{
    if(!record(data)||data.version!==1||!Array.isArray(data.entries))return
    // Old or malformed optional notes must never prevent the underlying project from opening.
    const entries:[string,FilmEntry][]=[]
    for(const row of data.entries){
        if(Array.isArray(row)&&typeof row[0]==='string'&&/^[a-f0-9]{64}:\d+:\d+:[\d.]+:[a-zA-Z-]+$/.test(row[0])&&entry(row[1]))
            entries.push([row[0],row[1]])
    }
    return {version:1,entries,view:editorView(data.view)}
}

export class FilmMemory {
    private readonly entries=new Map<string,FilmEntry>()
    private readonly films=new Map<string,string>()
    revision=0
    constructor(state?:FilmState,bindings?:[string,string][]){
        for(const [key,value] of state?.entries??[])this.entries.set(key,value)
        for(const [id,hash] of bindings??[])this.bind(id,hash)
    }
    bind(id:string,hash:string){this.films.set(id,hash)}
    get(key:string){return this.entries.get(key)}
    set(key:string,value:FilmEntry){
        this.entries.set(key,value)
        this.revision++
    }
    fingerprint(id:string){return this.films.get(id)}
    snapshot(ids:string[],view?:EditorView):FilmState{
        const keep=new Set(ids.map(id=>this.films.get(id)))
        return {version:1,entries:[...this.entries].filter(([key])=>keep.has(key.split(':',1)[0])),view}
    }
}
