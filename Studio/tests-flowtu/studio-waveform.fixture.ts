import assert from 'node:assert/strict'
Reflect.set(globalThis,'AudioWorkletNode',class {})
const {Option,Terminable,Terminator,UUID,Float16}=await import('@opendaw/lib-std')
const {ProjectSkeleton,AudioRegionBoxAdapter}=await import('@opendaw/studio-adapters')
const {Project}=await import('@opendaw/studio-core')
const {Peaks,SamplePeaks}=await import('@opendaw/lib-fusion')
const {importMedia}=await import('../src/flowtu/media-import')
const {takeRegion}=await import('../src/flowtu/scoring-model')
const storage=new Map<string,string>()
Reflect.set(globalThis,'localStorage',{getItem:(key:string)=>storage.get(key),setItem:(k:string,v:string)=>storage.set(k,v)})
const {getWaveMode,setWaveMode,subscribeWaveMode,previewWaveOffset}=await import('../src/flowtu/StudioWaveform')
const {paintLiteClip}=await import('../src/flowtu/lite-clip-paint')

const frames=48000
const data=(level:number)=>new Int32Array(frames).fill(Float16.floatToIntBits(-level)|(Float16.floatToIntBits(level)<<16))
const source=[data(.75),data(.25)]
const stereo=new SamplePeaks([new Peaks.Stage(0,frames,0)],source,frames,2)
const mono=new SamplePeaks(stereo.stages,[source[0]],frames,1)
let reads=0
const nearest=stereo.nearest.bind(stereo)
stereo.nearest=(n:number)=>{reads++;return nearest(n)}
const sample={name:'Stereo',uuid:UUID.toString(UUID.generate()),duration:1,bpm:0}
const env={
    audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),
        createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})},audioWorklets:undefined,
    sampleManager:{
        getOrCreate:(uuid:ReturnType<typeof UUID.generate>)=>({data:Option.None,peaks:Option.wrap(UUID.toString(uuid)===sample.uuid?stereo:mono),
            uuid,state:{type:'idle'},invalidate(){},subscribe:()=>Terminable.Empty}),
        record(){},invalidate(){},remove(){},register:()=>Terminable.Empty
    },
    soundfontManager:{getOrCreate:()=>({soundfont:Option.None,subscribe:()=>Terminable.Empty})},
    sampleService:undefined,soundfontService:undefined
} as never
const project=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
async function track(single=false){
    const service={hasProfile:true,project,engine:{position:{getValue:()=>0}},
        sampleService:{importFile:async()=>single?{...sample,uuid:UUID.toString(UUID.generate())}:sample},sampleManager:{getAudioData:async()=>{}}} as never
    const id=await importMedia(service,new File(['mock-decoded-PCM'],'Clip.wav'),{kind:'new'},480)
    const region=takeRegion(project,id)
    assert.ok(region instanceof AudioRegionBoxAdapter)
    return region
}
const clip=await track(), single=await track(true)
const saved=project.toArrayBuffer()
let rafId=0,resizeCount=0,visibilityCount=0
const raf=new Map<number,()=>void>(),handlers=new Map<string,(event:unknown)=>void>()
let resize:(entries:unknown[])=>void,visibility:(entries:unknown[])=>void
const node=()=>({style:{} as Record<string,string>,dataset:{} as Record<string,string>,append(){},setAttribute(){},replaceChildren(){}})
Object.assign(globalThis,{
    devicePixelRatio:1,
    document:{createElement:node,createElementNS:node},
    getComputedStyle:()=>({color:'#eeeeee'}),
    window:{addEventListener:(k:string,fn:(ev:unknown)=>void)=>handlers.set(k,fn),removeEventListener:(k:string)=>handlers.delete(k)},
    ResizeObserver:class{
        constructor(fn:typeof resize){resize=fn;resizeCount++}
        observe(){} unobserve(){} disconnect(){}
    },
    IntersectionObserver:class{
        constructor(fn:typeof visibility){visibility=fn;visibilityCount++}
        observe(){} unobserve(){} disconnect(){}
    },
    requestAnimationFrame:(fn:()=>void)=>{raf.set(++rafId,fn);return rafId},
    cancelAnimationFrame:(id:number)=>raf.delete(id)
})
const frame=()=>{
    assert.ok(raf.size<=1)
    const actions=[...raf.values()]
    raf.clear()
    actions.forEach(fn=>fn())
}
const scroller={clientWidth:800,getBoundingClientRect:()=>({left:0})}
let x=0
const owner=new Terminator()
function mount(id:string,region=clip){
    const strips:number[][]=[]
    let paints=0, right=0
    const ctx={globalAlpha:1,fillRect(px:number,y:number,w:number,h:number){
        if(w===1&&px===4)strips.push([y,h])
        if(w===1)right=Math.max(right,px+1)
    },clearRect(){strips.length=0}}
    const button={...node(),clientWidth:240,getBoundingClientRect:()=>({left:-x}),classList:{contains:()=>true},
        closest:(q:string)=>q==='.ft-st-scroll'?scroller:{dataset:{trackId:id}}}
    const canvas={...node(),clientHeight:60,width:0,height:0,getContext:()=>{paints++;strips.length=0;right=0;return ctx}}
    const repaint=paintLiteClip(button as never,canvas as never,project,region,owner)
    return {button,canvas,strips,repaint,count:()=>paints,right:()=>right}
}
const instances=Array.from({length:100},(_,i)=>mount('track-'+i))
const [first,second]=instances
const one=mount('only',single)
assert.equal(visibilityCount,1)
assert.equal(resizeCount,1)
visibility(instances.map((c,i)=>({target:c.button,isIntersecting:i<3})))
visibility([{target:one.button,isIntersecting:true}])
for(let i=0;i<10;i++)for(const c of instances)c.repaint()
frame()
assert.equal(instances.reduce((sum,c)=>sum+c.count(),0),3)
assert.equal(reads,6)
assert.equal(getWaveMode(),'auto')
assert.equal(first.canvas.dataset.channels,'2')
assert.ok(first.strips[0][0]<30&&first.strips[1][0]>30)
assert.ok(first.strips[0][1]>first.strips[1][1])
assert.equal(one.canvas.dataset.channels,'1')
assert.equal(one.strips.length,1)
let notices=0
const off=subscribeWaveMode(()=>{notices++})
setWaveMode('mono','track-0')
setWaveMode('mono','track-0')
frame()
assert.equal(notices,1)
assert.equal(first.count(),2)
assert.equal(second.count(),1)
assert.equal(first.canvas.dataset.channels,'1')
assert.ok(first.strips.every(([y,h])=>y<30&&y+h>30))
assert.equal(getWaveMode('track-0'),'mono')
assert.equal(getWaveMode('track-1'),'auto')
assert.equal(JSON.parse([...storage.values()][0]).tracks[0][0],'track-0')
off()
setWaveMode('stereo')
frame()
assert.equal(notices,1)
assert.equal(one.canvas.dataset.channels,'1')
assert.equal(getWaveMode('track-0'),'stereo')
assert.equal(first.canvas.dataset.channels,'2')
assert.equal(first.count(),3)
first.button.clientWidth=14000
resize([{target:first.button}])
frame()
assert.equal(first.canvas.width,1312)
const pan=()=>handlers.get('scroll')!({target:scroller})
x=140
pan()
frame()
assert.equal(first.count(),4)
x=9000
pan()
frame()
assert.equal(first.count(),5)
assert.equal(first.canvas.style.left,'8744px')
assert.equal(first.strips.length,2)
Reflect.set(globalThis,'devicePixelRatio',2)
handlers.get('resize')!({})
frame()
assert.equal(first.canvas.width,2624)
assert.equal(first.canvas.height,120)
x=13200
pan()
frame()
assert.equal(first.canvas.style.left,'12688px')
assert.equal(first.strips.length,2)
first.button.clientWidth=240
resize([{target:first.button}])
frame()
assert.equal(first.canvas.style.left,'')
assert.equal(first.canvas.width,480)
visibility([{target:first.button,isIntersecting:false}])
const before=first.count()
first.repaint()
frame()
assert.equal(first.count(),before)
visibility([{target:first.button,isIntersecting:true}])
frame()
assert.equal(first.count(),before+1)
assert.deepEqual(project.toArrayBuffer(),saved)
// A positive source offset exposes only the first half of the canvas. Looping
// that same half twice must reach the end and query the two channels twice.
project.editing.modify(()=>clip.waveformOffset.setValue(.5),true)
first.repaint()
frame()
assert.equal(first.right(),240)
// Re-query the sample, including the material outside the original slice.
// Coalesce pointer moves and restore the original window on cancellation.
const original=project.toArrayBuffer(),draws=first.count(),neighbour=second.count()
const target=first.button as unknown as HTMLElement
previewWaveOffset(target,.4)
previewWaveOffset(target,.25)
frame()
assert.equal(first.count(),draws+1)
assert.equal(first.right(),360)
previewWaveOffset(target,0)
frame()
assert.equal(first.right(),480)
previewWaveOffset(target)
frame()
assert.equal(first.right(),240)
assert.equal(second.count(),neighbour)
assert.deepEqual(project.toArrayBuffer(),original)
const readsBeforeLoop=reads
project.editing.modify(()=>{clip.loopDuration=clip.duration/2},true)
first.repaint()
frame()
assert.equal(first.right(),480)
assert.equal(reads-readsBeforeLoop,4)
first.repaint()
owner.terminate()
assert.equal(raf.size,0)
assert.equal(handlers.size,0)
project.terminate()
console.log('STUDIO_WAVE_OK')
