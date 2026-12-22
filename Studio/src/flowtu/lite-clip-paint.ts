import {AudioRenderer, NotesRenderer, TimelineRange, type Project} from '@opendaw/studio-core'
import {dbToGain, LoopableRegion} from '@opendaw/lib-dsp'
import {PeaksPainter} from '@opendaw/lib-fusion'
import {AudioRegionBoxAdapter, type NoteRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {Terminator} from '@opendaw/lib-std'
import {curveProgress} from './crossfades'
import {tr} from './studio-language'
import {getWaveMode,watchStudioClip} from './StudioWaveform'

export type FadePart='fade-in'|'fade-out'|'curve-in'|'curve-out'
type Clip=AudioRegionBoxAdapter|NoteRegionBoxAdapter
type FadeShape={fadeIn:number;fadeOut:number;slopeIn:number;slopeOut:number}

export function fadeShape(r:AudioRegionBoxAdapter):FadeShape {
    return {fadeIn:r.fading.in,fadeOut:r.fading.out,slopeIn:r.fading.inSlope,slopeOut:r.fading.outSlope}
}

// Keep sample peaks intact. A compact overview superimposes both channels. Auto
// and stereo split the channels only if the source really contains both of them.
function peakStrategy(split:boolean):AudioRenderer.Strategy {
    return {render(ctx,segments,peaks,{top,bottom},gain){
        const scale=dbToGain(-gain), alpha=ctx.globalAlpha
        const y=Math.round(top*devicePixelRatio), height=Math.round(bottom*devicePixelRatio)-y
        const count=split ? peaks.numChannels : 1
        const gap=count>1 ? Math.min(Math.round(devicePixelRatio*2),Math.floor(height/(count*2))) : 0
        for(let ch=0;ch<peaks.numChannels;ch++){
            const row=split ? ch : 0
            const y0=y+Math.round(row*(height+gap)/count),y1=y+Math.round((row+1)*(height+gap)/count)-gap
            const opacity=split||peaks.numChannels===1 ? 1 : .94
            for(const {x0,x1,u0,u1,outside} of segments){
                ctx.globalAlpha=alpha*opacity*(outside ? .25 : 1)
                PeaksPainter.renderPixelStrips(ctx,peaks,ch,{x0,x1,u0,u1,y0,y1,v0:-scale,v1:scale})
            }
        }
        ctx.globalAlpha=alpha
    }}
}
const stacked=peakStrategy(true), combined=peakStrategy(false)

// Score Lite expects the native pulse range, while Studio lays out the clip in
// elapsed seconds. At high zoom a canvas covers just the viewport and a buffer.
class ClipRange extends TimelineRange {
    private view?:{left:number,from:number,to:number,start:number,secondsPerPixel:number}
    constructor(private project:Project,private region:Clip) {super()}
    setStudioView(left:number,right:number){
        const {position,complete}=this.region, tempo=this.project.tempoMap
        const start=tempo.ppqnToSeconds(position), secondsPerPixel=tempo.intervalToSeconds(position,complete)/this.width
        const at=(x:number)=>tempo.secondsToPPQN(start+secondsPerPixel*x)
        this.view={left,from:left<=0 ? position : at(left),to:right>=this.width ? complete : at(right),start,secondsPerPixel}
    }
    override get unitMin(){return this.view?.from ?? this.region.position}
    override get unitMax(){return this.view?.to ?? this.region.complete}
    override get unitPadding(){return 0}
    override get unitsPerPixel(){return this.view ? (this.region.complete-this.region.position)/this.width : super.unitsPerPixel}
    secondsToX(seconds:number){
        const v=this.view!
        return (seconds-v.start)/v.secondsPerPixel-v.left
    }
    override unitToX(pulse:number){
        const tempo=this.project.tempoMap
        if(this.view)return this.secondsToX(tempo.ppqnToSeconds(pulse))
        return this.width*tempo.intervalToSeconds(this.region.position,pulse)/tempo.intervalToSeconds(this.region.position,this.region.complete)
    }
}

function renderStudio(canvas:HTMLCanvasElement,context:CanvasRenderingContext2D,project:Project,region:Clip,
                      range:ClipRange,separate:boolean,color:string,previewOffset?:number){
    if(!(region.loopDuration>0))return
    const dpr=devicePixelRatio, tempo=project.tempoMap
    const bounds={top:0,bottom:canvas.height/dpr}
    const cycles=LoopableRegion.locateLoops(region,range.unitMin,range.unitMax)
    if(!(region instanceof AudioRegionBoxAdapter)){
        region.optCollection.ifSome(collection=>{
            const events=collection.events.asArray()
            if(!events.length)return
            let low=127,high=0
            for(const note of events){low=Math.min(low,note.pitch);high=Math.max(high,note.pitch)}
            // Keep narrow bass lines legible without changing pitch spacing inside the clip.
            const middle=(high+low)/2, spacing=Math.max(.3,(bounds.bottom-5)/Math.max(10,high-low+1))
            const h=Math.max(1,Math.round(dpr*Math.max(1.6,Math.min(5.5,spacing*.84))))
            const alpha=context.globalAlpha
            context.fillStyle=color
            for(const pass of cycles)for(const note of events){
                const start=pass.rawStart+note.position
                if(start>=pass.resultEnd)break
                const end=Math.min(pass.resultEnd,pass.rawStart+note.complete)
                if(end<=pass.resultStart)continue
                const left=range.unitToX(Math.max(start,pass.resultStart))*dpr
                const right=range.unitToX(end)*dpr
                const top=Math.round((bounds.bottom*.5+(middle-note.pitch)*spacing)*dpr-h*.5)
                context.globalAlpha=alpha*(.54+.46*note.velocity)
                context.fillRect(Math.round(left),top,Math.max(1,Math.round(right-left-.8*dpr)),h)
            }
            context.globalAlpha=alpha
        })
        return
    }
    const file=region.optFile.unwrapOrNull(), peaks=file?.peaks.unwrapOrNull()
    if(!file||!peaks||!peaks.numChannels)return
    const strategy=separate ? stacked : combined
    const channels=separate ? peaks.numChannels : 1
    if(canvas.dataset.channels!==String(channels))canvas.dataset.channels=String(channels)
    context.fillStyle=color
    if(channels===2){
        context.globalAlpha=.13
        context.fillRect(0,Math.floor(canvas.height/2),canvas.width,1)
        context.globalAlpha=1
    }
    const offset=previewOffset??region.waveformOffset.getValue(), gain=region.gain.getValue()
    const mode=region.observableOptPlayMode
    if(mode.nonEmpty()){
        // Preserve native warp-marker interpolation.
        for(const pass of cycles)AudioRenderer.render(context,range,file,tempo,mode,offset,gain,bounds,color,pass,true,strategy)
        return
    }
    // Unstretched samples and the Studio x axis both advance in seconds. A
    // continuous loop pass therefore needs one peak query per channel, even
    // through tempo changes. Clip at the file boundaries after applying offset.
    const duration=file.endInSeconds-file.startInSeconds
    if(!(duration>0))return
    const rate=peaks.numFrames/duration
    for(const pass of cycles){
        const origin=tempo.ppqnToSeconds(pass.rawStart)-offset
        const start=Math.max(origin,tempo.ppqnToSeconds(pass.resultStart))
        const end=Math.min(origin+duration,tempo.ppqnToSeconds(pass.resultEnd))
        if(!(end>start))continue
        const x0=Math.max(0,range.secondsToX(start)*dpr)
        const x1=Math.min(canvas.width,range.secondsToX(end)*dpr)
        if(x1<=x0)continue
        strategy.render(context,[{x0,x1,u0:(start-origin)*rate,u1:(end-origin)*rate,outside:false}],peaks,bounds,gain)
    }
}

function studioPainter(button:HTMLElement,canvas:HTMLCanvasElement,project:Project,region:Clip,
                       range:ClipRange,owner:Terminator,layer?:HTMLElement){
    const audio=region instanceof AudioRegionBoxAdapter
    let previous:{width:number,height:number,dpr:number,left:number,right:number,separate:boolean,previewOffset?:number}|undefined
    let dirty=true,fadeDirty=true
    const view={
        scroller:undefined as HTMLElement|undefined,
        previewOffset:undefined as number|undefined,
        release(){
            // Keep thumbnails for cheap re-entry but release large backing stores.
            if(previous&&canvas.width*canvas.height>524288){
                canvas.width=0
                previous=undefined
            }
        },
        measure(dpr:number){
            if(button.isConnected===false||!region.box.isAttached())return
            const width=button.clientWidth,height=canvas.clientHeight
            if(width<1||height<1)return
            const scroller=button.closest<HTMLElement>('.ft-st-scroll')
            const viewport=scroller?.clientWidth??width
            const windowed=!!scroller&&width>viewport+512
            view.scroller=windowed ? scroller : undefined
            let left=0,right=width
            if(windowed){
                const x=scroller.getBoundingClientRect().left-button.getBoundingClientRect().left
                if(x+viewport<=0||x>=width)return
                if(previous&&previous.width===width&&(previous.left===0||x>=previous.left+48)
                    &&(previous.right===width||x+viewport<=previous.right-48)){
                    left=previous.left
                    right=previous.right
                }else{
                    const span=viewport+512
                    left=Math.max(0,Math.min(width-span,Math.floor(x)-256))
                    right=left+span
                }
            }
            const separate=audio&&getWaveMode(button.closest<HTMLElement>('[data-track-id]')?.dataset.trackId)!=='mono'
            const {previewOffset}=view
            if(!dirty && previous && width===previous.width && height===previous.height && dpr===previous.dpr &&
                left===previous.left && right===previous.right && separate===previous.separate && previous.previewOffset===previewOffset)return
            const color=getComputedStyle(canvas).color
            const drawFades=fadeDirty||previous?.width!==width&&(audio&&(region.fading.in>0||region.fading.out>0))
            return ()=>{
                const context=canvas.getContext('2d')
                if(!context)return
                const cssLeft=windowed ? left+'px' : '',cssWidth=windowed ? (right-left)+'px' : ''
                if(canvas.style.left!==cssLeft)canvas.style.left=cssLeft
                if(canvas.style.width!==cssWidth)canvas.style.width=cssWidth
                const w=Math.ceil((right-left)*dpr), h=Math.ceil(height*dpr)
                if(canvas.width===w&&canvas.height===h)context.clearRect(0,0,w,h)
                else{
                    if(canvas.width!==w)canvas.width=w
                    if(canvas.height!==h)canvas.height=h
                }
                range.width=width
                range.setStudioView(left,right)
                renderStudio(canvas,context,project,region,range,separate,color,previewOffset)
                if(layer&&audio&&drawFades)drawLiteFade(layer,region,project,fadeShape(region),width)
                previous={width,height,dpr,left,right,separate,previewOffset}
                dirty=fadeDirty=false
            }
        }
    }
    const watcher=owner.own(watchStudioClip(button,view))
    const reload=()=>{dirty=true;watcher.refresh()}
    // TimelineLanes remounts a clip if its source file is replaced.
    if(audio)region.optFile.ifSome(file=>owner.own(file.getOrCreateLoader().subscribe(reload)))
    return {
        repaint(){fadeDirty=true;reload()},
        moved(changedLane:boolean){
            // Dragging changes the visible slice of long clips without a scroll
            // or resize event. Keep the existing overscan until it runs out.
            if(changedLane)dirty=true
            if(changedLane||!previous||view.scroller)view.measure(devicePixelRatio)?.()
        }
    }
}

export function paintMovingClip(node:HTMLElement,canvas:HTMLCanvasElement,project:Project,region:Clip,owner:Terminator){
    const range=owner.own(new ClipRange(project,region))
    return studioPainter(node,canvas,project,region,range,owner).moved
}

export function paintLiteClip(button:HTMLElement,canvas:HTMLCanvasElement,project:Project,region:Clip,owner:Terminator):()=>void {
    const range=owner.own(new ClipRange(project,region))
    for(const edge of ['trim-start','trim-end']){
        const grip=document.createElement('i');grip.className='ft-lite-trim-edge';grip.dataset.clipEdge=edge
        grip.title=tr(edge==='trim-start'?'Trim start':'Trim end');button.append(grip)
    }
    let layer:HTMLElement|undefined
    if(region instanceof AudioRegionBoxAdapter){
        layer=document.createElement('span');layer.className='ft-lite-fades';button.append(layer)
    }
    if(button.classList.contains('ft-st-clip'))return studioPainter(button,canvas,project,region,range,owner,layer).repaint

    // Keep the original Score Lite thumbnail renderer and layout.
    const draw=()=>{
        const w=canvas.clientWidth,h=canvas.clientHeight
        if(w<1||h<1||region.loopDuration<=0)return
        const ctx=canvas.getContext('2d')
        if(!ctx)return
        canvas.width=Math.min(8192,Math.ceil(w*devicePixelRatio))
        canvas.height=Math.ceil(h*devicePixelRatio)
        range.width=canvas.width/devicePixelRatio
        const bounds={top:Math.min(15,h*.34),bottom:h-1}
        for(const pass of LoopableRegion.locateLoops(region,range.unitMin,range.unitMax)){
            if(region instanceof AudioRegionBoxAdapter)
                region.optFile.ifSome(file=>AudioRenderer.render(ctx,range,file,project.tempoMap,region.observableOptPlayMode,
                    region.waveformOffset.getValue(),region.gain.getValue(),bounds,'#96cce6',pass))
            else region.optCollection.ifSome(collection=>NotesRenderer.render(ctx,range,collection,bounds,'#e8b47e',pass))
        }
        if(layer&&region instanceof AudioRegionBoxAdapter)drawLiteFade(layer,region,project,fadeShape(region))
    }
    const size=new ResizeObserver(draw)
    size.observe(canvas)
    owner.own({terminate:()=>size.disconnect()})
    if(region instanceof AudioRegionBoxAdapter){
        region.optFile.ifSome(file=>owner.own(file.getOrCreateLoader().subscribe(draw)))
        if(layer)drawLiteFade(layer,region,project,fadeShape(region))
    }
    return draw
}

export function drawLiteFade(layer:HTMLElement,region:AudioRegionBoxAdapter,p:Project,shape:FadeShape,width=layer.clientWidth) {
    const ns='http://www.w3.org/2000/svg', svg=document.createElementNS(ns,'svg')
    svg.setAttribute('viewBox','0 0 100 100');svg.setAttribute('preserveAspectRatio','none')
    layer.replaceChildren(svg)
    const duration=p.tempoMap.intervalToSeconds(region.position,region.complete)
    const x=(pulse:number)=>Math.min(100,Math.max(0,100*p.tempoMap.intervalToSeconds(region.position,pulse)/duration))
    for(const side of ['in','out'] as const){
        const incoming=side==='in', length=incoming?shape.fadeIn:shape.fadeOut
        const left=incoming?0:x(region.complete-length), right=incoming?x(region.position+length):100
        const power=(incoming?region.box.fading.inEqualPower:region.box.fading.outEqualPower).getValue()
        const slope=incoming?shape.slopeIn:shape.slopeOut
        const y=(t:number)=>100*(incoming?1-curveProgress(t,slope,true,power):curveProgress(t,slope,false,power))
        if(right>left){
            const line=document.createElementNS(ns,'polyline')
            line.setAttribute('points',Array.from({length:33},(_,i)=>(left+(right-left)*i/32)+','+y(i/32)).join(' '))
            line.dataset.side=side;svg.append(line)
        }
        const handle=document.createElement('i');handle.className='ft-lite-fade-handle';handle.dataset.clipEdge='fade-'+side
        handle.title=tr(incoming?'Fade in':'Fade out')
        handle.style.left='clamp(5px,'+(incoming?right:left)+'%,calc(100% - 5px))';layer.append(handle)
        if(!power && (right-left)/100*width>=16) {
            const point=document.createElement('i');point.className='ft-lite-curve-handle';point.dataset.clipEdge='curve-'+side
            point.title=tr(incoming?'Drag fade in curve':'Drag fade out curve')
            point.style.left=((left+right)/2)+'%';point.style.top=y(.5)+'%';layer.append(point)
        }
    }
}
