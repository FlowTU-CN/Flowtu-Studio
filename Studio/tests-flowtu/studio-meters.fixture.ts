import assert from 'node:assert/strict'
Reflect.set(globalThis,'AudioWorkletNode',class {})
const {EngineAddresses,ProjectSkeleton,InstrumentFactories}=await import('@opendaw/studio-adapters')
const {AnimationFrame}=await import('@opendaw/lib-dom')
const {Project,EffectFactories}=await import('@opendaw/studio-core')
const {createRoutingBus,connectRoute}=await import('../src/flowtu/routing-graph')
const {watchStudioMeter,paintStudioMeters,meterFader,meterBars}=await import('../src/flowtu/StudioMeters')

const env={audioContext:{currentTime:0,sampleRate:48000,createGain:()=>({connect(){},disconnect(){},gain:{value:1}}),
    createStereoPanner:()=>({connect(){},disconnect(){},pan:{value:0}})}} as never
const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
p.editing.modify(()=>{
    p.api.createInstrument(InstrumentFactories.Tape,{name:'Guitar'})
    p.api.createInstrument(InstrumentFactories.Tape,{name:'Bass'})
})
createRoutingBus(p,EffectFactories.Reverb)
const units=p.rootBoxAdapter.audioUnits.adapters()
const guitar=units.find(u=>u.label==='Guitar')!,bass=units.find(u=>u.label==='Bass')!
const output=units.find(u=>u.isOutput)!,bus=units.find(u=>u.isBus&&!u.isOutput)!
connectRoute(p,guitar,bus,'out')

let render:(n:number)=>void
AnimationFrame.start({requestAnimationFrame:(fn:typeof render)=>{render=fn;return 1},cancelAnimationFrame(){}} as never)
const streams=new Map<string,(data:Float32Array)=>void>()
// Use the real project mixer with deterministic blocks replacing only the worklet transport.
p.liveStreamReceiver.subscribeFloats=(address,fn)=>{
    const id=address.toString()
    assert.ok(!streams.has(id),'only one packet subscription per channel')
    streams.set(id,fn)
    return {terminate(){streams.delete(id)}}
}
const packet=(address:typeof guitar.address,...values:number[])=>streams.get(address.toString())!(new Float32Array(values))
let time=0
function tick(playing=true,ms=40){
    time+=ms
    render(time)
    paintStudioMeters(p,playing,time)
}
const lane=(unit:typeof guitar)=>{
    let value:number[]=[]
    const sub=watchStudioMeter(p,unit,(...data)=>value=data.slice(0,3))
    return {get state(){return value},terminate:()=>sub.terminate()}
}
const g=lane(guitar),b=lane(bass),mix=lane(guitar),aux=lane(bus)
assert.equal(streams.size,3)
const fake=()=>({style:{},append(){},before(){},replaceWith(){}})
Reflect.set(globalThis,'document',{createElement:fake})
let clipping=false
const readout={textContent:'',classList:{toggle:(_:string,v:boolean)=>clipping=v,remove:()=>clipping=false}}
const mast=meterFader(p,output,fake() as never,readout as never)
assert.ok(streams.has(EngineAddresses.PEAKS.toString()))
assert.equal(readout.textContent,'−∞')
const silent=[-Infinity,-Infinity,-Infinity]
tick()
packet(guitar.address,.5,.25)
packet(guitar.address,.3,.375)
packet(bass.address,1)
packet(bus.address,.75,.5)
packet(EngineAddresses.PEAKS,.25,.5)
tick()
assert.deepEqual(g.state.map(x=>+x.toFixed(2)),[-6.02,-8.52,-6.02])
assert.deepEqual(g.state,mix.state)
assert.deepEqual(b.state,[0,0,0])
assert.equal(readout.textContent,'-6.0')
assert.ok(aux.state[0]>-3)
packet(EngineAddresses.PEAKS,1.414,.5)
tick()
assert.ok(clipping)
assert.equal(readout.textContent,'+3.0')
assert.ok(g.state[0]<-6.02 && g.state[0]>-10)
assert.equal(g.state[2],-Infinity)
p.editing.modify(()=>bus.box.solo.setValue(true))
tick()
packet(guitar.address,.8,.2)
packet(bass.address,1)
packet(bus.address,.8,.2)
tick()
assert.deepEqual(g.state,aux.state)
assert.deepEqual(b.state,silent)
p.editing.modify(()=>guitar.box.mute.setValue(true))
assert.deepEqual(g.state,silent)
packet(guitar.address,1)
tick()
assert.deepEqual(mix.state,silent)
p.editing.modify(()=>{guitar.box.mute.setValue(false);bus.box.solo.setValue(false)})
tick()
packet(guitar.address,NaN,Infinity)
packet(bass.address,.125)
tick()
assert.deepEqual(g.state,silent)
assert.ok(b.state[0]>-19)
assert.equal(b.state[0],b.state[1])
tick(false)
assert.deepEqual(b.state,silent)
assert.equal(readout.textContent,'−∞')
assert.ok(!clipping)
packet(EngineAddresses.PEAKS,1,1)
packet(bass.address,1,1)
tick(true)
assert.deepEqual(b.state,silent)
assert.equal(readout.textContent,'−∞')
packet(EngineAddresses.PEAKS,1)
tick(true)
assert.equal(readout.textContent,'0.0')
tick(true,1600)
assert.equal(readout.textContent,'−∞')

const left={style:{clipPath:''}},right={style:{clipPath:''}}
meterBars(left as never,right as never,true)(-Infinity,7)
assert.equal(left.style.clipPath,'inset(100% 0 0)')
assert.equal(right.style.clipPath,'inset(0% 0 0)')
meterBars(left as never,right as never)(0,-Infinity)
assert.equal(left.style.clipPath,'inset(0 26.6% 0 0)')
assert.equal(right.style.clipPath,'inset(0 100% 0 0)')
mix.terminate()
assert.equal(streams.size,4)
for(const observer of [g,b,aux,mast])observer.terminate()
assert.equal(streams.size,0)
AnimationFrame.terminate()
console.log('METERS_OK')
