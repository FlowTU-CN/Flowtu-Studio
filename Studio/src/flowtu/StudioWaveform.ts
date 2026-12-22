/** A display preference only. No change to the source file or the audio graph. */
export type WaveMode='auto'|'mono'|'stereo'
const valid=(value:unknown):value is WaveMode=>value==='auto'||value==='mono'||value==='stereo'
const storage='flowtu.studio.waveform.v1'
let fallback:WaveMode='auto'
const overrides=new Map<string,WaveMode>()
const listeners=new Set<()=>void>()
try {
    const saved=JSON.parse(localStorage.getItem(storage)??'null')
    if(valid(saved?.mode))fallback=saved.mode
    if(Array.isArray(saved?.tracks))for(const item of saved.tracks){
        if(Array.isArray(item)&&typeof item[0]==='string'&&valid(item[1]))overrides.set(item[0],item[1])
    }
} catch { /* Keep the session usable with disabled or corrupt browser storage. */ }

export function getWaveMode(trackId?:string):WaveMode {
    return trackId ? overrides.get(trackId)??fallback : fallback
}

export function setWaveMode(mode:WaveMode,trackId?:string) {
    if(!valid(mode))return
    if(trackId){
        if(mode===getWaveMode(trackId))return
        if(mode===fallback)overrides.delete(trackId)
        else overrides.set(trackId,mode)
    }else{
        if(mode===fallback&&!overrides.size)return
        fallback=mode
        overrides.clear()
    }
    try {localStorage.setItem(storage,JSON.stringify({mode:fallback,tracks:[...overrides]}))} catch { /* Session only. */ }
    for(const notify of listeners)notify()
}

export function subscribeWaveMode(fn:()=>void):()=>void {
    listeners.add(fn)
    return ()=>{listeners.delete(fn)}
}

// A single read phase, then a single write phase per frame. Only visible clips need
// resize notifications. Offscreen edits are naturally picked up on re-entry.
type Commit=()=>void
type ClipView={
    measure:(dpr:number)=>Commit|undefined
    scroller?:HTMLElement
    previewOffset?:number
    release:()=>void
}
const clips=new Map<Element,ClipView>()
const visible=new Set<ClipView>()
const pending=new Set<ClipView>()
let size:ResizeObserver, visibility:IntersectionObserver|undefined, unsubscribe:()=>void
let frame:number|undefined

function enqueue(view:ClipView) {
    if(!visible.has(view))return
    pending.add(view)
    frame??=requestAnimationFrame(flush)
}
// Preview just this clip, even if its neighbours use the same sample. A slip
// never moves the canvas or writes intermediate states to the project.
export function previewWaveOffset(button:Element,offset?:number){
    const view=clips.get(button)
    if(!view||view.previewOffset===offset)return
    view.previewOffset=offset
    enqueue(view)
}
function flush(){
    frame=undefined
    const writes:Commit[]=[]
    for(const view of pending){
        const paint=view.measure(devicePixelRatio)
        if(paint)writes.push(paint)
    }
    pending.clear()
    for(const paint of writes)paint()
}
function scheduleVisible(){for(const view of visible)enqueue(view)}
function scroll(event:Event){
    for(const view of visible)if(view.scroller===event.target)enqueue(view)
}
function start(){
    size=new ResizeObserver(entries=>{
        for(const {target} of entries){
            const view=clips.get(target)
            if(view)enqueue(view)
        }
    })
    if(typeof IntersectionObserver!=='undefined')visibility=new IntersectionObserver(entries=>{
        for(const {target,isIntersecting} of entries){
            const view=clips.get(target)
            if(!view)continue
            if(isIntersecting){
                visible.add(view)
                size.observe(target)
                enqueue(view)
            }else{
                visible.delete(view)
                pending.delete(view)
                size.unobserve(target)
                view.release()
            }
        }
    })
    unsubscribe=subscribeWaveMode(scheduleVisible)
    window.addEventListener('resize',scheduleVisible)
    window.addEventListener('scroll',scroll,{capture:true,passive:true})
}
function stop(){
    visibility?.disconnect()
    visibility=undefined
    size.disconnect()
    unsubscribe()
    window.removeEventListener('resize',scheduleVisible)
    window.removeEventListener('scroll',scroll,true)
    if(frame!==undefined)cancelAnimationFrame(frame)
    frame=undefined
}
export function watchStudioClip(button:HTMLElement,view:ClipView){
    if(!clips.size)start()
    clips.set(button,view)
    if(visibility)visibility.observe(button)
    else{
        visible.add(view)
        size.observe(button)
        enqueue(view)
    }
    return {
        refresh:()=>enqueue(view),
        terminate(){
            if(clips.get(button)!==view)return
            visibility?.unobserve(button)
            size.unobserve(button)
            clips.delete(button)
            visible.delete(view)
            pending.delete(view)
            if(!clips.size)stop()
        }
    }
}
