import assert from 'node:assert/strict'

Reflect.set(globalThis, 'AudioWorkletNode', class {})
const {Option, Terminable, UUID} = await import('@opendaw/lib-std')
const {ProjectSkeleton, InstrumentFactories, AudioUnitBoxAdapter} = await import('@opendaw/studio-adapters')
const {Project} = await import('@opendaw/studio-core')
const {envelopeTrack} = await import('../src/flowtu/EnvelopeTools')

const env = {
    audioContext: {
        currentTime: 0, sampleRate: 48000,
        createGain: () => ({connect() {}, disconnect() {}, gain: {value: 1}}),
        createStereoPanner: () => ({connect() {}, disconnect() {}, pan: {value: 0}})
    },
    audioWorklets: undefined,
    sampleManager: {
        getOrCreate: (uuid: unknown) => ({
            get data() {return Option.None}, get peaks() {return Option.None}, get uuid() {return uuid},
            get state() {return {type: 'idle'}}, invalidate() {}, subscribe: () => Terminable.Empty
        }), record() {}, invalidate() {}, remove() {}, register: () => Terminable.Empty
    },
    soundfontManager: undefined, sampleService: undefined, soundfontService: undefined
} as never

const project = Project.fromSkeleton(env, ProjectSkeleton.empty({createDefaultUser: true, createOutputMaximizer: false}))
const unit = project.editing.modify(() => {
    const {audioUnitBox} = project.api.createInstrument(InstrumentFactories.Tape)
    audioUnitBox.volume.setValue(-12)
    audioUnitBox.panning.setValue(-.5)
    return audioUnitBox
}, true).unwrap()
const {LoopableRegion, PPQN}=await import('@opendaw/lib-dsp')
const {insertPoint,pointMotion,updatePoint,automationRegions,formatValue}=await import('../src/flowtu/StudioEnvelope')
const {automationLane}=await import('../src/flowtu/simple-timeline-automation')
const adapter=project.boxAdapters.adapterFor(unit,AudioUnitBoxAdapter)
const volume=()=>envelopeTrack(project,unit,'volume')
assert.equal(volume(),undefined)
const original=adapter.namedParameter.volume.getControlledUnitValue()
assert.equal(formatValue('volume',original),'-12.0 dB')
assert.equal(formatValue('panning',.5),'居中')
const {Bar}=PPQN
const point=insertPoint(project,adapter,'volume',Bar,.25)
assert.equal(point.position,Bar)
assert.equal(automationRegions(volume()).length,1)
const track=volume()!
const first=automationRegions(track)[0]
assert.equal(first.events.unwrap().length(),3)
assert.equal(first.valueAt(Bar,1),.25)
assert.equal(unit.volume.getValue(),-12)
assert.equal(insertPoint(project,adapter,'volume',Bar,.5),point)
assert.equal(first.events.unwrap().length(),3)
assert.equal(first.valueAt(Bar,1),.5)
assert.ok(Math.abs(first.valueAt(Bar/2,1)-(original+.5)/2)<1e-6)
project.editing.undo()
assert.equal(first.valueAt(Bar,1),.25)
const [pass]=LoopableRegion.locateLoops(first,0,first.complete)
const move=pointMotion(point,pass)
assert.equal(move(-1),1)
assert.equal(move(first.duration),first.duration-2)
updatePoint(project,adapter,point,{position:move(Bar*2),value:.625})
assert.equal(first.valueAt(Bar*2,1),.625)
project.editing.undo()
assert.equal(first.valueAt(Bar,1),.25)
updatePoint(project,adapter,point)
assert.equal(first.events.unwrap().length(),2)
project.editing.undo()
assert.equal(first.valueAt(Bar,1),.25)

// A click beyond the saved automation is valid, even when a different clip has focus.
const later=insertPoint(project,adapter,'volume',Bar*6,.75)
assert.equal(later.position,Bar*2)
assert.equal(automationRegions(track)[1].valueAt(Bar*6,1),.75)
assert.equal(first.valueAt(Bar,1),.25)
assert.equal(automationRegions(track).length,2)
project.editing.undo()
assert.equal(automationRegions(track).length,1)
assert.equal(first.duration,4*Bar)
const initial=insertPoint(project,adapter,'panning',Bar*10,.75)
assert.equal(initial.position,Bar*10)
const pan=envelopeTrack(project,unit,'panning')!
assert.equal(automationRegions(pan)[0].valueAt(10*Bar,.5),.75)
assert.equal(automationRegions(pan)[0].valueAt(0,.5),.25)
project.editing.undo()
assert.equal(envelopeTrack(project,unit,'panning'),undefined)

project.editing.modify(()=>{first.loopOffset=Bar/2; first.duration=Bar*5},true)
const repeated=insertPoint(project,adapter,'volume',4*Bar+Bar/2,.125)
assert.equal(repeated.position,Bar)
assert.equal(first.events.unwrap().length(),3)
assert.equal(first.valueAt(Bar/2,1),.125)
assert.equal(first.valueAt(4*Bar+Bar/2,1),.125)
const [trim,tail]=LoopableRegion.locateLoops(first,0,first.complete)
assert.equal(pointMotion(repeated,trim)(-1),Bar/2)
assert.equal(pointMotion(repeated,tail)(2*Bar),1.5*Bar-1)
// A small DOM harness exercises the handlers with the same native project. Changing
// the measured plot simulates zoom and track height without consulting CSS pixels.
class Node {
    children:Node[]=[]
    dataset:Record<string,string>={}
    attrs:Record<string,string>={}
    style: Record<string,string>={}
    classList={toggle(){},add(){},remove(){},contains(){return false}}
    isConnected=true
    append(...items:Node[]){this.children.push(...items)}
    focus(){}
    setPointerCapture(){}
    releasePointerCapture(){}
    hasPointerCapture(){return true}
    getBoundingClientRect(){return rect}
    setAttribute(name:string,value:string){this.attrs[name]=value}
}
let rect={left:90,width:800,top:20,bottom:100,height:80}
Reflect.set(globalThis,'document',{createElement:()=>new Node(),createElementNS:()=>new Node()})
const frames=new Map<number,()=>void>()
let counter=0
Reflect.set(globalThis,'requestAnimationFrame',(cb:()=>void)=>{frames.set(++counter,cb);return counter})
Reflect.set(globalThis,'cancelAnimationFrame',(id:number)=>frames.delete(id))
const pointer={button:0,isPrimary:true,pointerId:1,clientX:290,clientY:40,preventDefault(){},stopPropagation(){}}
const mount=()=>automationLane(project,adapter,'panning',project.tempoMap.ppqnToSeconds(4*Bar),
    action=>action(),()=>{}) as unknown as any[]
const [controls,plot]=mount()
assert.equal(controls.children[2].disabled,true)
assert.equal(envelopeTrack(project,unit,'panning'),undefined,'opening the overlay is a read-only operation')
plot.onclick(pointer)
const envTrack=envelopeTrack(project,unit,'panning')!
const region=automationRegions(envTrack)[0]
assert.equal(region.events.unwrap().length(),3)
assert.equal(region.valueAt(Bar,0),.75)
const [options,editor]=mount()
const dot=editor.children[0].children.find((el:Node)=>el.dataset.at===String(Bar))
assert.equal(dot.style.left,'25%')
assert.equal(dot.style.top,'25%')
rect={left:90,width:1600,top:10,bottom:50,height:40}
const start={...pointer,clientX:490,clientY:20}
const stop={...pointer,clientX:890,clientY:40}
dot.onpointerdown(start)
dot.onpointermove(stop)
dot.onpointermove(stop)
assert.equal(frames.size,1)
for (const cb of frames.values())cb()
frames.clear()
assert.equal(dot.style.left,'50%')
assert.equal(dot.style.top,'75%')
assert.equal(region.valueAt(Bar,0),.75,'preview does not mutate audio')
dot.onpointerup(stop)
assert.equal(region.valueAt(2*Bar,0),.25)
project.editing.undo()
assert.equal(region.valueAt(Bar,0),.75,'one undo reverses one drag')
dot.onpointerdown(start)
dot.onpointermove(stop)
dot.onkeydown({...pointer,key:'Escape'})
assert.equal(frames.size,0)
assert.equal(region.valueAt(Bar,0),.75)
options.children[2].onclick(pointer)
assert.equal(envTrack.enabled.getValue(),false)
project.editing.undo()
assert.equal(envTrack.enabled.getValue(),true)
dot.onkeydown({...pointer,key:'Delete'})
assert.equal(region.events.unwrap().length(),2)
project.editing.undo()
assert.equal(region.events.unwrap().length(),3)
project.terminate()
console.log('STUDIO_ENVELOPE_OK')
