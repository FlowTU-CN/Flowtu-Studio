export type PictureSource={url:string,duration:number,offset:number,name:string}

const tile=80, tileHeight=45, density=2

/** Time always follows the same linear seconds scale as the picture monitor.
 * Anchor tiles to the start of the file, never the current scroll position. */
export function filmstripPlan(source:PictureSource,scale:number,left:number,available:number){
    const {duration,offset}=source
    if(!Number.isFinite(duration+offset+scale+left+available)||duration<=0||scale<=0||available<=0)return
    const origin=offset*scale, start=Math.max(0,origin), end=(offset+duration)*scale
    if(end<=start||end<=left||start>=left+available)return
    // A one-cell margin keeps normal scrolls smooth, even for hour-long films.
    const first=Math.max(Math.floor((start-origin)/tile),Math.floor((left-origin)/tile)-1)
    const last=Math.min(Math.ceil(duration*scale/tile),Math.ceil((left+available-origin)/tile)+1)
    const samples:number[]=[]
    for(let i=first;i<last;i++){
        const lo=Math.max(-offset,i*tile/scale)
        const hi=Math.min(duration,(i+1)*tile/scale)
        samples.push(Math.round((lo+hi)*500)) // source milliseconds
    }
    return {start,end,x:origin+first*tile-start,samples}
}

export function createStudioFilmstrip(){
    const row=document.createElement('div')
    row.className='ft-st-film'
    row.hidden=true
    row.innerHTML=`<button type="button" class="ft-st-guide-label" aria-expanded="true" title="Reference Video">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="3"/><path d="M10 8.5v7l6-3.5z"/></svg>
        <span>Video</span><small data-no-i18n></small>
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>
    </button>
    <div class="ft-st-guide-body ft-st-film-body"><div><canvas aria-hidden="true"></canvas></div><i hidden></i></div>`
    const fold=row.querySelector('button')!, name=row.querySelector('small')!
    const strip=row.querySelector<HTMLElement>('.ft-st-film-body>div')!
    const canvas=row.querySelector('canvas')!, area=row.querySelector('i')!
    const cache=new Map<number,HTMLCanvasElement>()
    let source:PictureSource|undefined, movie:HTMLVideoElement|undefined, pending:number|undefined
    let failures=0, next=0, idle=0, folded=false
    let samples:number[]=[], lastView=''
    let view:{scale:number,left:number,available:number}|undefined

    // One independent, silent decoder. Seeking it cannot move the editor's
    // picture or wake the audio engine. The importer owns the shared blob URL.
    function release(){
        clearTimeout(next);clearTimeout(idle)
        pending=undefined
        if(!movie)return
        movie.onloadedmetadata=movie.onseeked=movie.onloadeddata=movie.oncanplay=movie.onerror=null
        movie.removeAttribute('src')
        movie.load()
        movie=undefined
    }
    function queue(delay:number){
        if(pending!==undefined)return
        clearTimeout(next)
        if(source&&samples.length&&!folded&&!document.hidden&&failures<2)
            next=window.setTimeout(decode,delay)
    }
    function fail(){
        release()
        // Retry a transient decoder loss just once. Never run an unbounded
        // retry loop for an unsupported file or an unseekable time.
        failures++
        queue(200)
    }
    function capture(){
        const video=movie
        if(!video||!source||pending===undefined||video.seeking||video.readyState<2||document.hidden)return
        if(Math.abs(video.currentTime-pending/1000)>.05)return
        clearTimeout(idle)
        const ms=pending
        pending=undefined
        if(samples.includes(ms)){
            const frame=document.createElement('canvas')
            const w=frame.width=tile*density, h=frame.height=tileHeight*density
            const ctx=frame.getContext('2d',{alpha:false})
            if(!ctx||!video.videoWidth||!video.videoHeight)return fail()
            const ratio=Math.min(w/video.videoWidth,h/video.videoHeight)
            const dx=video.videoWidth*ratio,dy=video.videoHeight*ratio
            try{ctx.drawImage(video,(w-dx)/2,(h-dy)/2,dx,dy)}catch{return fail()}
            cache.set(ms,frame)
            if(cache.size>Math.max(96,samples.length)){
                for(const key of cache.keys())if(!samples.includes(key)){cache.delete(key);break}
            }
            samples.forEach((t,i)=>{if(t===ms)paint(frame,i)})
        }
        failures=0
        // Allow the decoder to finish dispatching the last seek's events.
        queue(0)
    }
    function decode(){
        if(!source||failures>=2||folded||document.hidden||pending!==undefined)return
        clearTimeout(idle)
        const time=samples.find(ms=>!cache.has(ms))
        if(time===undefined){
            if(movie)idle=window.setTimeout(release,4000)
            return
        }
        idle=window.setTimeout(fail,8000)
        if(!movie){
            const video=document.createElement('video')
            movie=video
            video.preload='metadata';video.muted=video.playsInline=true
            video.onloadedmetadata=decode
            video.onerror=fail
            video.onseeked=video.onloadeddata=video.oncanplay=capture
            video.src=source.url
            return
        }
        if(movie.readyState<1)return
        pending=time
        try{movie.currentTime=Math.max(0,Math.min(time/1000,source.duration-.001))}
        catch{return fail()}
        // Some embedded decoders deliver a frame without a seeked event.
        // One delayed readiness check catches that case without polling.
        next=window.setTimeout(capture,500)
    }
    function paint(frame:HTMLCanvasElement,i:number){
        const context=canvas.getContext('2d')
        context?.drawImage(frame,i*tile*density,0)
    }
    function layout(scale:number,left:number,available:number){
        if(!source)return
        view={scale,left,available}
        const plan=filmstripPlan(source,scale,left,available)
        strip.hidden=!plan
        if(!plan){
            samples=[];lastView=''
            release()
            return
        }
        const key=[plan.start,plan.end,plan.x,plan.samples.length,folded].join('|')
        if(key===lastView)return
        lastView=key
        strip.style.left=plan.start+'px'
        strip.style.width=(plan.end-plan.start)+'px'
        if(folded)return
        samples=plan.samples
        canvas.style.left=plan.x+'px'
        canvas.style.width=samples.length*tile+'px'
        canvas.width=samples.length*tile*density
        canvas.height=tileHeight*density
        samples.forEach((t,i)=>{
            const frame=cache.get(t)
            if(frame)paint(frame,i)
        })
        queue(45)
    }
    function highlight(start:number,end:number,extent:number){
        if(!source)return
        area.hidden=!(end>start&&extent>0)
        if(!area.hidden){
            area.style.left=start/extent*100+'%'
            area.style.width=(end-start)/extent*100+'%'
        }
    }
    function setPicture(value?:PictureSource){
        if(!source&&!value)return
        if(source?.url!==value?.url){
            release()
            cache.clear();failures=0
            samples=[];lastView=''
            canvas.width=0
            strip.hidden=area.hidden=true
            view=undefined
        }
        source=value
        row.hidden=!value
        if(value&&name.textContent!==value.name)name.textContent=name.title=value.name
    }
    fold.onclick=()=>{
        folded=!folded
        fold.ariaExpanded=String(!folded)
        row.classList.toggle('folded',folded)
        if(folded)release()
        if(view)layout(view.scale,view.left,view.available)
    }
    function visibility(){
        // A background tab can freeze a seek indefinitely. Keep completed
        // tiles, discard the in-flight decoder and resume from the first gap.
        if(!source)return
        release()
        if(document.hidden)return
        failures=0
        if(view&&!folded){
            lastView=''
            layout(view.scale,view.left,view.available)
        }
    }
    document.addEventListener('visibilitychange',visibility)
    return {row,layout,highlight,setPicture,dispose(){
        document.removeEventListener('visibilitychange',visibility)
        setPicture()
    }}
}
