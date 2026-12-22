import assert from 'node:assert/strict'
import {Worker} from 'node:worker_threads'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

const [root, workerFile, wasmDist] = process.argv.slice(2)
Reflect.set(globalThis, 'AudioWorkletNode', class {})
// Run the same worker and WASM plugins used by the browser. Only Worker messaging and
// fetch are adapted to Node; the graph, transport, DSP, WAV and ZIP encoders are real.
Reflect.set(globalThis, 'Worker', class {
    readonly worker = new Worker(`
        const {parentPort,workerData} = require('node:worker_threads')
        globalThis.self = parentPort
        globalThis.fetch = async path => new Response(await require('node:fs/promises').readFile(
            path.endsWith('/wasm/engine.wasm') ? workerData.engine : path))
        import(workerData.worker)
    `, {eval: true, workerData: {engine: join(root, 'engine/engine.wasm'), worker: pathToFileURL(workerFile).href}})
    onmessage?: (message: object) => void
    constructor() {this.worker.on('message', data => this.onmessage?.({data}))}
    postMessage(message: unknown, ports: never[]) {this.worker.postMessage(message, ports)}
    terminate() {this.worker.terminate()}
})
const {Option, Terminable, UUID} = await import('@opendaw/lib-std')
const {PPQN, AudioData} = await import('@opendaw/lib-dsp')
const {OfflineEngineRenderer, Project, EffectFactories, AudioContentFactory} = await import('@opendaw/studio-core')
const {InstrumentFactories, ProjectSkeleton} = await import('@opendaw/studio-adapters')
OfflineEngineRenderer.install('worker', {wasmUrl: wasmDist})
const {AudioFileBox} = await import('@opendaw/studio-boxes')
const tone = AudioData.create(48000, 288000, 1)
tone.frames[0].forEach((_, i, channel) => {channel[i] = 0.4 * Math.sin(2*Math.PI*440*i/48000)})
const sampleId = UUID.generate()
const sample = {name: 'Tone', uuid: UUID.toString(sampleId), duration: 6, bpm: 0}
const toneEnv = (tone:ReturnType<typeof AudioData.create>) => ({audioContext: {currentTime: 0, sampleRate: 48000, createGain: () => ({connect(){},disconnect(){},gain:{value:1}}),
    createStereoPanner: () => ({connect(){},disconnect(){},pan:{value:0}})}, audioWorklets: undefined,
    sampleManager: {register: () => Terminable.Empty, getOrCreate: () => ({
        uuid: sampleId, data: Option.wrap(tone), peaks: Option.None, state: {type: 'loaded'},
        subscribe: (observer: (state: {type: string}) => void) => {observer({type:'loaded'}); return Terminable.Empty}
    })}} as never)
const env=toneEnv(tone)
const project = Project.fromSkeleton(env, ProjectSkeleton.empty({createDefaultUser:true, createOutputMaximizer:false}))
const {toolSnapshot,applyDawTools,wantsDawTools}=await import('../src/flowtu/StudioDawTools')
const {controlRange}=await import('../src/flowtu/control/ControlRange')
const {liteTracks}=await import('../src/flowtu/lite-track-edit')
const {savePickup}=await import('../src/flowtu/StudioConductor')
const B=PPQN.Bar
const {first,second}=project.editing.modify(()=>{
    project.api.setBpm(120)
    const tape=project.api.createInstrument(InstrumentFactories.Tape,{name:'Private Title'})
    tape.audioUnitBox.volume.setValue(-12)
    const file=AudioFileBox.create(project.boxGraph,sampleId,b=>{
        b.fileName.setValue(sample.name)
        b.endInSeconds.setValue(sample.duration)
    })
    AudioContentFactory.createNotStretchedRegion({boxGraph:project.boxGraph,targetTrack:tape.trackBox,
        sample,audioFileBox:file,name:'Calibration',position:0})
    const compressor=(threshold:number)=>{
        const fx=project.api.insertEffect(tape.audioUnitBox.audioEffects,EffectFactories.Compressor)
        fx.threshold.setValue(threshold)
        fx.ratio.setValue(2)
        fx.automakeup.setValue(false)
        return fx
    }
    return {first:compressor(-4),second:compressor(-6)}
},true).unwrap()
const [{id,unit}]=liteTracks(project)
const empty={start:0,end:0,trackId:id}
const area={...empty,start:2,end:4}
type Steps=import('../src/flowtu/StudioDawTools').DawPlan['steps']
const run=(text:string,steps:Steps,origin=empty,saved=toolSnapshot(project,origin,text))=>
    applyDawTools(project,saved,{kind:'tools',steps},origin,text,()=>true)
const prompt='只改第二台压缩器，阈值 -30 dB，压缩比 4 比 1'
const snap=toolSnapshot(project,empty,prompt)
const lookup=(device:string,instance:number,path:string)=>snap.controls
    .find(d=>d.device===device&&d.instance===instance&&d.track===1)!.params.find(s=>s.path===path)!
assert.ok(!JSON.stringify(snap.controls).includes('Private Title'))
const threshold=lookup('Compressor',2,'threshold'),ratio=lookup('Compressor',2,'ratio')
assert.deepEqual([threshold.min,threshold.max,threshold.value,ratio.min,ratio.max],[-60,0,-6,1,24])
const set=(ref:string,value:number)=>({op:'control' as const,track:1,ref,value})
const steps=[set(threshold.ref,-30),set(ratio.ref,4)]
const render=async ()=>{
    const renderer=await OfflineEngineRenderer.create(project,Option.None,48000,AbortSignal.timeout(16000))
    try{
        await renderer.waitForLoading()
        await renderer.play()
        return (await renderer.step(48000*6))[0].slice()
    }finally{renderer.terminate()}
}
const before=await render()
const relative=(pcm:Float32Array,a:number,b:number)=>{
    const energy=(x:Float32Array)=>x.slice(Math.round(a*48000),Math.round(b*48000)).reduce((sum,v)=>sum+v*v,0)
    return +(10*Math.log10(energy(pcm)/energy(before))).toFixed(3)
}
for(const value of [24.01,0,NaN,Infinity])assert.throws(()=>run(prompt,[steps[0],set(ratio.ref,value)]))
assert.throws(()=>run('调整压缩器',steps))
assert.throws(()=>run('只改第一台压缩器',steps))
assert.throws(()=>run('只改第一台压缩器，第二台保持不动',steps))
assert.throws(()=>run('第2到第3小节调整压缩器',steps))
assert.throws(()=>run(prompt,[steps[0],steps[0]]))
assert.throws(()=>run(prompt,[set('p9999',-.1)]))
assert.throws(()=>run(prompt,[{op:'compressor',track:1,threshold:-30,ratio:4}]))
assert.equal(second.threshold.getValue(),-6)
const midiAssignment=snap.bindings.get(threshold.ref)!.param.registerMidiControl()
assert.throws(()=>run(prompt,steps,empty,snap))
midiAssignment.terminate()
assert.match(run(prompt,[set(threshold.ref,-6)]).summary,/工程没有变化/)
const result=run(prompt,steps)
assert.match(result.summary,/Compressor #2.*threshold.*-30.*ratio.*4/)
assert.deepEqual([first.threshold.getValue(),first.ratio.getValue(),second.threshold.getValue(),second.ratio.getValue()],[-4,2,-30,4])
assert.throws(()=>run(prompt,steps,empty,snap))
const change=relative(await render(),.5,5.5)
assert.ok(change< -6)
assert.ok(project.editing.undo())
assert.deepEqual([second.threshold.getValue(),second.ratio.getValue()],[-6,2])
const flutter=lookup('Tape',1,'flutter')
assert.match(run('调整磁带抖动',[set(flutter.ref,.25)]).summary,/flutter.*25/)
assert.ok(project.editing.undo())
for(const phrase of ['音量渐强','选区自动化','只在这段声像从左到右','调合成器截止频率','只在选区降低第二台压缩器阈值'])assert.ok(wantsDawTools(phrase))
for(const text of ['从第2小节开始，到第3小节结束','2-3小节','从第2小节开始到第3小节结束','第 2 到第 3 小节','第二至三小节','bars 2–3'])
    assert.deepEqual(controlRange(project,empty,text),{source:'bars',start:B,end:3*B})
const ramp={op:'ramp' as const,track:1,field:'volume' as const,from:-18,to:-6}
const pan={...ramp,field:'panning' as const,from:-.5,to:.75}
assert.throws(()=>run('渐强',[ramp]))
assert.throws(()=>run('只在这段音量降低',[{op:'volume',track:1,value:-18}]))
assert.throws(()=>run('音量渐强',[ramp,{...pan,to:2}],area))
assert.throws(()=>run('选区静音',[{op:'mute',track:1,value:true}],area))
assert.throws(()=>run('选区音量',[ramp,{op:'volume',track:1,value:-18}],area))
assert.throws(()=>run('选区音量',[ramp],area,toolSnapshot(project,empty,'音量')))
assert.ok(unit.namedParameter.volume.track.isEmpty())
run('选区音量渐强',[ramp],area)
const lane=unit.namedParameter.volume.track.unwrap()
const region=lane.regions.collection.asArray()[0]
assert.equal(region.position,B-1)
assert.equal(region.complete,2*B+1)
assert.equal(unit.box.volume.getValue(),-12)
const curve=region.optCollection.unwrap().events.asArray()
project.editing.modify(()=>curve[1].box.value.setValue(.4),true)
assert.throws(()=>run('选区音量渐强',[ramp],area))
assert.ok(project.editing.undo())
const pcm=await render()
const changes=[relative(pcm,.5,1.95),relative(pcm,2.02,2.07),relative(pcm,3.93,3.98),relative(pcm,4.1,5.8)]
console.log('Native change dB',change,'Automation at pre, in, out, post in dB',changes)
assert.ok(Math.abs(changes[0])<.05&&changes[1]<-5&&changes[2]>5&&Math.abs(changes[3])<.05)
assert.throws(()=>run('第1小节音量',[ramp]))
run('第2小节音量和声像渐变',[{...ramp,to:-8},pan])
assert.ok(unit.namedParameter.panning.track.nonEmpty())
assert.equal(unit.box.panning.getValue(),0)
assert.ok(project.editing.undo())
assert.ok(unit.namedParameter.panning.track.isEmpty())
assert.ok(project.editing.undo())
assert.ok(unit.namedParameter.volume.track.isEmpty())
run('选区降低第二台压缩器阈值',[steps[0],{op:'volume',track:1,value:-15}],area)
assert.equal(second.threshold.getValue(),-6)
assert.equal(unit.box.volume.getValue(),-12)
assert.ok(unit.namedParameter.volume.track.nonEmpty())
assert.ok(project.editing.undo())
assert.ok(unit.namedParameter.volume.track.isEmpty())
run('前两小节调第二台压缩器的阈值',[{op:'controlRamp',track:1,ref:threshold.ref,from:-8,to:-30}])
const laneParam=toolSnapshot(project,empty,prompt).bindings.get(threshold.ref)!.param
assert.equal(laneParam.getValue(),-6)
const laneRegion=laneParam.track.unwrap().regions.collection.asArray()[0]
assert.equal(laneRegion.position,0)
assert.deepEqual(laneRegion.optCollection.unwrap().events.asArray().map(n=>n.position),[0,2*B-1,2*B])
assert.ok(project.editing.undo())
assert.ok(laneParam.track.isEmpty())
project.editing.modify(()=>{
    savePickup(project,B)
    project.timelineBoxAdapter.signatureTrack.createEvent(2*B,3,4)
},true)
assert.deepEqual(controlRange(project,empty,'前两小节'),{source:'bars',start:B,end:2.75*B})
project.terminate()

// The inventory lists existing knobs only. It must not gate insertion on
// an empty guitar rack, or force a new copy when adjusting an existing knob.
{
    const g=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    g.editing.modify(()=>g.api.createInstrument(InstrumentFactories.Tape,{name:'吉他'}),true)
    const [{id,unit}]=liteTracks(g)
    const origin={start:0,end:0,trackId:id}
    const request='给吉他轨道挂一个原生压缩器 Compressor，阈值设为 -20 dB，压缩比 3:1。'
    const edit=(text:string,steps:Steps)=>applyDawTools(g,toolSnapshot(g,origin,text),
        {kind:'tools',steps},origin,text,()=>true)
    const fresh=toolSnapshot(g,origin,request)
    assert.ok(wantsDawTools(request))
    assert.equal(fresh.range,undefined)
    assert.equal(fresh.inventory[0].fx,'{}')
    assert.ok(!fresh.controls.some(d=>d.device==='Compressor'))
    assert.equal(fresh.channels[0].category,'Guitar')
    const add={op:'compressor' as const,track:1,threshold:-20,ratio:3,attack:15,release:100,makeup:0}
    const inserted=edit(request,[add])
    assert.match(inserted.summary,/Compressor -20 dB.*3:1/)
    const rack=()=>unit.audioEffects.unwrap().adapters()
    assert.equal(rack().length,1)
    const device=rack()[0]
    const settings=()=>JSON.parse(toolSnapshot(g,origin,request).inventory[0].fx).compressor
    assert.deepEqual(settings(),{threshold:-20,ratio:3,attack:15,release:100,makeup:0})
    const change='把吉他现有压缩器的阈值降到 -26 dB'
    const ref=toolSnapshot(g,origin,change).controls.find(d=>d.device==='Compressor')!.params.find(p=>p.path==='threshold')!.ref
    edit(change,[set(ref,-26)])
    assert.equal(rack().length,1)
    assert.equal(rack()[0],device)
    assert.deepEqual(settings(),{threshold:-26,ratio:3,attack:15,release:100,makeup:0})
    assert.ok(g.editing.undo())
    assert.equal(settings().threshold,-20)
    assert.ok(g.editing.undo())
    assert.equal(rack().length,0)
    edit('给吉他轨挂均衡、混响、延迟和最大化器',[
        {op:'eq',track:1,hz:1000,db:1,q:1},{op:'reverb',track:1,wet:-18,decay:.3},
        {op:'delay',track:1,wet:-21,feedback:.2},{op:'maximizer',track:1,threshold:-1}])
    assert.equal(rack().length,4)
    assert.ok(g.editing.undo())
    assert.equal(rack().length,0)
    g.terminate()
}

// Exercise the production discovery + validation + commit + readback path, one
// native parameter at a time. Only a small subset has a dedicated audio test.
const stats:{name:string;count:number;passed:number}[]=[]
for(const [group,defs] of Object.entries({Instrument:InstrumentFactories.Named,
    Audio:EffectFactories.AudioNamed,Midi:EffectFactories.MidiNamed})){
    for(const [name,factory] of Object.entries(defs)){
        if(name==='Wclap'||name==='Werkstatt')continue
        const p=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
        try{
            p.editing.modify(()=>{
                const tape=p.api.createInstrument(group==='Instrument'?factory:InstrumentFactories.Tape,{name:'Test'})
                if(group!=='Instrument')p.api.insertEffect(tape.audioUnitBox[group==='Audio'?'audioEffects':'midiEffects'],factory)
            },true)
            const origin={start:0,end:0,trackId:liteTracks(p)[0]?.id}
            const text='修改选中轨道的参数'
            const list=toolSnapshot(p,origin,text)
            const row={name,count:0,passed:0}
            stats.push(row)
            for(const [ref,entry] of list.bindings){
                if(entry.device.track!==1||group!=='Instrument'&&entry.device.device==='Tape')continue
                row.count++
                const {param,base}=entry
                const other=[.52,.19,.83,0,1].map(x=>param.valueMapping.y(x))
                    .find(v=>v!==base&&Number.isFinite(Number(v)))
                if(other===undefined)continue
                const value=Number(other)
                try{
                    applyDawTools(p,list,{kind:'tools',steps:[set(ref,value)]},origin,text,()=>true)
                    assert.ok(Math.abs(Number(param.getValue())-value)<1e-5*Math.max(1,Math.abs(value)))
                    assert.ok(p.editing.undo())
                    assert.ok(param.getValue()===base||Math.fround(Number(param.getValue()))===Math.fround(Number(base)))
                    row.passed++
                }catch(e){console.error(name,entry.spec.path,entry.spec.min,entry.spec.max,value);throw e}
            }
        }finally{p.terminate()}
    }
}
const total=stats.reduce((n,d)=>n+d.passed,0)
assert.ok(total>=376)
assert.ok(stats.every(d=>d.count===d.passed))
console.log('Native controls tested',total,'across',stats.filter(d=>d.passed).length,'device types')
console.log('STUDIO_CONTROLS_OK')
