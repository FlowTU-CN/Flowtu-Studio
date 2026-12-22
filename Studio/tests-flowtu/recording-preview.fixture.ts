import assert from 'node:assert/strict'
Reflect.set(globalThis,'AudioWorkletNode',class {})
const {Option,Terminable,UUID}=await import('@opendaw/lib-std')
const {ProjectSkeleton}=await import('@opendaw/studio-adapters')
const {Project}=await import('@opendaw/studio-core')
const {simpleRecorder}=await import('../src/flowtu/SimpleRecorder')
const {recordingLayer}=await import('../src/flowtu/RecordingPreview')
const {liteTracks}=await import('../src/flowtu/lite-track-edit')
const {seekTimeline,timelinePosition}=await import('../src/flowtu/timeline-seek')
const {getExplicitTimelineSelection}=await import('../src/flowtu/timeline-selection')

let now=0, amplitude=0, connections=0, requests=0, stops=0, resumes=0, denied=false
const stream={getTracks:()=>[{stop(){stops++}}],getAudioTracks:()=>[{getSettings:()=>({channelCount:2})}]}
const analyser={getFloatTimeDomainData(data:Float32Array){data[0]=amplitude},disconnect(){}}
const context={
    currentTime:0,sampleRate:48000,state:'suspended',async resume(){this.state='running';resumes++},
    createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}}),
    createAnalyser:()=>analyser,
    createMediaStreamSource(input:unknown){
        assert.equal(input,stream)
        return {connect(out:unknown){assert.equal(out,analyser);connections++},disconnect(){connections--}}
    }
}
const env={
    audioContext:context,
    sampleManager:{getOrCreate:(uuid:unknown)=>({uuid,data:Option.None,peaks:Option.None,state:{type:'idle'},
        invalidate(){},subscribe:()=>Terminable.Empty}),record(){},invalidate(){},remove(){},register:()=>Terminable.Empty},
    soundfontManager:{getOrCreate:()=>({soundfont:Option.None,subscribe:()=>Terminable.Empty})}
} as never
const project=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
const service={project,hasProfile:true,audioContext:context,engine:project.engine,
    sampleService:{importFile:async()=>({name:'Mic',uuid:UUID.toString(UUID.generate()),duration:1,bpm:0})},
    sampleManager:{getAudioData:async()=>{}}}
let stopped:Promise<void>|undefined
class Encoder{
    state='inactive'
    mimeType='audio/webm'
    ondataavailable!:(e:{data:Blob})=>void
    onstop!:()=>Promise<void>
    constructor(readonly stream:unknown){}
    start(){this.state='recording'}
    stop(){
        this.state='inactive'
        this.ondataavailable({data:new Blob(['encoded stream'])})
        stopped=Promise.resolve().then(()=>this.onstop())
    }
}
const bars:number[]=[]
class Element {
    parentElement?:Element
    children:Element[]=[]
    style:Record<string,string>={}
    classList={add:()=>{this.active=true},remove:()=>{this.active=false},toggle:(_:string,value:boolean)=>{this.active=value}}
    active=false
    width=300
    scrollTop=0
    append(node:Element){node.parentElement=this;this.children.push(node)}
    remove(){if(this.parentElement)this.parentElement.children=[];this.parentElement=undefined}
    setAttribute(){}
    getBoundingClientRect(){return {top:0,bottom:420,height:420}}
    getContext(){return {clearRect(){bars.length=0},fillRect(_x:number,_y:number,_w:number,h:number){bars.push(h)}}}
}
Object.assign(globalThis,{window:{MediaRecorder:Encoder},MediaRecorder:Encoder,document:{createElement:()=>new Element()}})
Object.defineProperty(globalThis,'performance',{value:{now:()=>now}})
Object.defineProperty(globalThis,'navigator',{value:{mediaDevices:{async getUserMedia(){
    requests++
    if(denied)throw new DOMException('no','NotAllowedError')
    return stream
}}}})
const footer=new Element(),empty=new Element(),track=new Element(),lane=new Element()
footer.append(empty);track.append(lane)
const lanes=new Map<string,HTMLElement>()
const layer=recordingLayer(new Element() as never,lanes,empty as never)
const notifications:string[]=[],states:boolean[]=[]
let activeRange:{start:number,end:number}|undefined
const recorder=simpleRecorder(service as never,message=>notifications.push(message),(on,range)=>{
    activeRange=range
    states.push(on);layer.set(recorder.preview)
})
const pulse=(seconds:number)=>Math.round(project.tempoMap.secondsToPPQN(seconds))
assert.equal(requests,0)
seekTimeline(project,pulse(3))
await recorder.toggle()
assert.equal(requests,1)
assert.equal(resumes,1)
assert.equal(connections,1)
assert.equal(footer.active,true)
assert.equal(liteTracks(project).length,0,'no track or undo edit before a take finishes')
const preview=recorder.preview!
const clip=empty.children[0]
assert.equal(preview.position(),3)
now=250
layer.draw(preview.position(),100,0,600)
assert.equal(clip.style.left,'300px')
assert.equal(clip.style.width,'25px')
assert.equal(bars.length,0,'silence has no invented peaks')
now=500;amplitude=-.25
layer.draw(preview.position(),100,0,600)
assert.equal(clip.style.width,'50px')
assert.deepEqual(bars,[62])
now=1000;amplitude=1
layer.draw(preview.position(),100,0,600)
assert.equal(clip.style.width,'100px')
assert.deepEqual(bars,[62,124])
layer.draw(preview.position(),5000,19500,600)
assert.equal(clip.style.width,'5000px')
assert.equal(clip.children[0].width,601)
assert.equal(clip.children[0].style.width,'601px','lane height must not shrink time horizontally')
assert.deepEqual(bars,[124])
await recorder.toggle();await stopped
assert.equal(timelinePosition(project),pulse(4))
assert.equal(empty.children.length,0)
assert.equal(footer.active,false)
assert.equal(connections,0)
assert.equal(recorder.preview,undefined)
assert.deepEqual(states,[true,false])
assert.match(notifications.at(-1)!,/新轨道/)
const [row]=liteTracks(project)
assert.equal(row.clips[0].start,3)
assert.equal(row.clips[0].end,4)

// Stub only the armed flag. Never request a hardware input from the native track.
const capture=project.captureDevices.get(row.unit.uuid).unwrap()
Object.defineProperty(capture.armed,'getValue',{value:()=>true})
lanes.set(row.id,lane as never)
seekTimeline(project,pulse(7))
await recorder.toggle()
assert.equal(track.active,true);assert.equal(footer.active,false)
assert.equal(recorder.preview?.trackId,row.id)
now=2000
layer.draw(recorder.preview!.position(),100,700,600)
assert.equal(lane.children[0].style.left,'700px')
assert.equal(lane.children[0].style.width,'100px')
await recorder.toggle();await stopped
assert.equal(track.active,false)
assert.equal(liteTracks(project).length,1)
assert.deepEqual(liteTracks(project)[0].clips.map(c=>c.start),[3,7])
assert.equal(timelinePosition(project),pulse(8))

// Simulated accompaniment continues under its own clock when recording stops.
Reflect.set(project.engine.isPlaying,'getValue',()=>true)
await recorder.toggle();now+=1000
await recorder.toggle();await stopped
assert.equal(timelinePosition(project),pulse(8))
assert.equal(liteTracks(project)[0].clips.length,3)
Reflect.set(project.engine.isPlaying,'getValue',()=>false)
await recorder.toggle();now+=1000
recorder.interrupt();await stopped
assert.equal(liteTracks(project)[0].clips.length,3)
assert.equal(timelinePosition(project),pulse(8))
assert.equal(connections,0)
assert.equal(track.active,false)
denied=true
await recorder.toggle()
assert.match(notifications.at(-1)!,/权限/)
assert.equal(layer.active,false)
assert.equal(recorder.active,false)
assert.ok(stops>=4)
denied=false
const pending=recorder.toggle()
recorder.interrupt();await pending
assert.equal(layer.active,false)
assert.equal(connections,0)
assert.equal(recorder.active,false)
// No microphone request for an absent or stale voiceover target. Recheck
// after permission and never redirect the take to another armed track.
const requestsBeforePunch=requests
await recorder.toggle({trackId:'removed',start:13,end:14})
assert.equal(requests,requestsBeforePunch)
let inArea=true
const waiting=recorder.toggle({trackId:row.id,start:13,end:14,valid:()=>inArea})
inArea=false
await waiting
assert.equal(connections,0)
assert.equal(recorder.active,false)
let playing=false
Reflect.set(project.engine.isPlaying,'getValue',()=>playing)
Reflect.set(project.engine,'play',()=>{playing=true})
Reflect.set(project.engine,'stop',()=>{playing=false})
Reflect.set(context,'decodeAudioData',async()=>({
    duration:1.2,length:57600,sampleRate:48000,numberOfChannels:1,getChannelData:()=>new Float32Array(57600)
}))
const timers=globalThis.setTimeout
let onTimeout:(()=>void)|undefined
Reflect.set(globalThis,'setTimeout',(fn:()=>void,delay:number)=>{
    if(delay===1000){onTimeout=fn;return 1}
    return timers(fn,delay)
})
await recorder.toggle({trackId:row.id,start:13,end:14})
Reflect.set(globalThis,'setTimeout',timers)
assert.deepEqual(activeRange,{trackId:row.id,start:13,end:14})
assert.equal(playing,true)
assert.equal(recorder.preview!.position(),13)
now+=1200
assert.ok(onTimeout)
onTimeout()
await stopped
assert.equal(playing,false)
assert.equal(connections,0)
assert.equal(timelinePosition(project),pulse(14))
assert.equal(activeRange,undefined)
const retained=getExplicitTimelineSelection(project)
assert.equal(retained?.start,pulse(13))
assert.equal(retained?.end,pulse(14))
assert.equal(retained?.track,row.track)
assert.ok(liteTracks(project)[0].clips.some(c=>c.start===13&&c.end===14))
recorder.dispose()
project.terminate()
console.log('RECORDING_PREVIEW_OK')
