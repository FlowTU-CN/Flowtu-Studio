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
const {PPQN, WavFile, AudioData} = await import('@opendaw/lib-dsp')
const {OfflineEngineRenderer, Project, EffectFactories, AudioContentFactory, CaptureAudio} = await import('@opendaw/studio-core')
const {InstrumentFactories, ProjectSkeleton, MetaData} = await import('@opendaw/studio-adapters')
const {exportArea} = await import('../src/flowtu/work-area-render')
const {default: JSZip} = await import('jszip')
OfflineEngineRenderer.install('worker', {wasmUrl: wasmDist})
const {AudioFileBox} = await import('@opendaw/studio-boxes')
const tone = AudioData.create(48000, 12000, 1)
tone.frames[0].forEach((_, i, channel) => {channel[i] = 0.4 * Math.sin(i / 12)})
const sampleId = UUID.generate()
const sample = {name: 'Tone', uuid: UUID.toString(sampleId), duration: .25, bpm: 0}
const toneEnv = (tone:ReturnType<typeof AudioData.create>) => ({audioContext: {currentTime: 0, sampleRate: 48000, createGain: () => ({connect(){},disconnect(){},gain:{value:1}}),
    createStereoPanner: () => ({connect(){},disconnect(){},pan:{value:0}})}, audioWorklets: undefined,
    sampleManager: {register: () => Terminable.Empty, getOrCreate: () => ({
        uuid: sampleId, data: Option.wrap(tone), peaks: Option.None, state: {type: 'loaded'},
        subscribe: (observer: (state: {type: string}) => void) => {observer({type:'loaded'}); return Terminable.Empty}
    })}} as never)
const env=toneEnv(tone)
const project = Project.fromSkeleton(env, ProjectSkeleton.empty({createDefaultUser:true, createOutputMaximizer:false}))
const Q = PPQN.Quarter
{
    const {checkAirwindows}=await import('./airwindows-render.fixture')
    const s = Project.fromSkeleton(env, ProjectSkeleton.empty({createDefaultUser:true, createOutputMaximizer:false}))
    s.editing.modify(()=>{
        const t=s.api.createInstrument(InstrumentFactories.Tape)
        const audioFileBox=AudioFileBox.create(s.boxGraph,sampleId,b=>{
            b.fileName.setValue(sample.name)
            b.endInSeconds.setValue(sample.duration)
        })
        AudioContentFactory.createNotStretchedRegion({boxGraph:s.boxGraph,targetTrack:t.trackBox,sample,audioFileBox,name:'Input',position:0})
    })
    await checkAirwindows(s)
    s.terminate()
}
project.editing.modify(() => {
    project.api.setBpm(120)
    project.api.createInstrument(InstrumentFactories.Tape, {name: 'Empty'})
    const tape = project.api.createInstrument(InstrumentFactories.Tape, {name: 'Recorded'})
    const audioFileBox = AudioFileBox.create(project.boxGraph, sampleId, box => {
        box.fileName.setValue(sample.name)
        box.endInSeconds.setValue(sample.duration)
    })
    AudioContentFactory.createNotStretchedRegion({boxGraph:project.boxGraph, targetTrack:tape.trackBox,
        sample, audioFileBox, name:'Recorded', position:2*Q})
    const overlap = project.api.createAudioTrack(tape.audioUnitBox)
    MetaData.store(overlap, UUID.toString(tape.trackBox.address.uuid), 'flowtu:overlap-lane')
    AudioContentFactory.createNotStretchedRegion({boxGraph:project.boxGraph, targetTrack:overlap,
        sample, audioFileBox, name:'Overlap lane', position:Q})
    const stored = project.api.createAudioTrack(tape.audioUnitBox)
    MetaData.store(stored, true, 'flowtu:asset-storage')
    stored.enabled.setValue(false)
    AudioContentFactory.createNotStretchedRegion({boxGraph:project.boxGraph, targetTrack:stored,
        sample, audioFileBox, name:'Library only', position:Q/2})
    const lead = project.api.createInstrument(InstrumentFactories.Vaporisateur, {name: 'Melody'})
    const reverb = project.api.insertEffect(lead.audioUnitBox.audioEffects, EffectFactories.Reverb)
    reverb.enabled.setValue(true)
    const region = project.api.createNoteRegion({trackBox:lead.trackBox, position: Q, duration: Q*2, name:'Motif'})
    project.api.createNoteEvent({owner:region, position:0, duration: Q/2, pitch:63, velocity:0.9})
    // Store a second visible lane on the same channel. Only its own performance should be printed.
    project.api.createNoteTrack(lead.audioUnitBox)
})
const area = {start: Q/2, end: Q*3}
// This is the real workbench reference path: same project, playback instrument,
// tempo conversion and offline worker, with no GPT or paid generation call.
{
    const {midiReference,selectedReference}=await import('../src/flowtu/WorkbenchAudio')
    const {liteTracks}=await import('../src/flowtu/lite-track-edit')
    const rows=liteTracks(project)
    const lane=rows.find(r=>r.label.startsWith('Melody')&&r.clips.length)!
    const selected={trackId:lane.id,clipId:lane.clips[0].id,start:.5,end:1.5}
    const originalBytes=new Uint8Array(project.toArrayBuffer())
    assert.equal(midiReference(project,selected)?.midi,true)
    assert.equal(midiReference(project,{...selected,clipId:undefined})?.duration,1)
    assert.equal(midiReference(project,{...selected,placement:true}),undefined)
    const file=await selectedReference({project,hasProfile:true} as never,selected,true)
    const wav=Buffer.from(await file.arrayBuffer()),rate=wav.readUInt32LE(28)
    assert.equal(wav.readUInt32LE(40),rate*4)
    assert.ok(wav.subarray(44,44+rate).some(x=>x!==0))
    assert.ok(wav.subarray(44+rate).every(x=>x===0))
    const {readMusicReference}=await import('../src/flowtu/generation-audio')
    const previousReader=globalThis.FileReader
    try{
        Reflect.set(globalThis,'FileReader',class {
            result=''
            onload=()=>{}
            async readAsDataURL(f:File){
                this.result='data:'+f.type+';base64,'+Buffer.from(await f.arrayBuffer()).toString('base64')
                this.onload()
            }
        })
        const reference=await readMusicReference(file)
        assert.equal(reference.mimeType,'audio/wav')
        assert.deepEqual(Buffer.from(reference.data,'base64'),wav)
    }finally{
        if(previousReader)Reflect.set(globalThis,'FileReader',previousReader)
        else Reflect.deleteProperty(globalThis,'FileReader')
    }
    // A selection that begins inside a held note should start with sound.
    const partial=await selectedReference({project,hasProfile:true} as never,{...selected,start:.57,end:.72},true)
    const phrase=Buffer.from(await partial.arrayBuffer())
    assert.ok(phrase.subarray(44,44+rate*.15).some(x=>x!==0))
    assert.deepEqual(new Uint8Array(project.toArrayBuffer()),originalBytes)
    assert.deepEqual(liteTracks(project).map(r=>r.clips.map(c=>c.id)),rows.map(r=>r.clips.map(c=>c.id)))
}
const {getWorkArea, setWorkArea, setWorkAreaPictureEnd, installSharedLocators} = await import('../src/flowtu/work-area')
assert.deepEqual(getWorkArea(project), {start:0, end:3*Q})
setWorkAreaPictureEnd(project, 6)
assert.deepEqual(getWorkArea(project), {start:0, end:12*Q})
setWorkArea(project, area)
assert.deepEqual(getWorkArea(project), area)
const reopened = project.copy()
assert.deepEqual(getWorkArea(reopened), area)
reopened.terminate()
setWorkArea(project)
assert.deepEqual(getWorkArea(project), {start:0, end:12*Q})
project.editing.undo()
assert.deepEqual(getWorkArea(project), area)
assert.throws(() => setWorkArea(project, {start:Q, end:Q}))
// Old exports saved independent bounds. Adopt them on open, even with a conflicting native loop.
const legacy = project.copy()
const loop = legacy.timelineBox.loopArea
const native = () => ({start:loop.from.getValue(), end:loop.to.getValue()})
legacy.editing.modify(() => {
    MetaData.store(legacy.rootBox, {start:Q, end:2*Q}, 'flowtu:export-work-area:v1')
    loop.from.setValue(0); loop.to.setValue(4*Q); loop.enabled.setValue(true)
})
legacy.editing.markSaved()
const binding = installSharedLocators(legacy)
assert.deepEqual(native(), {start:Q, end:2*Q})
assert.equal(legacy.editing.hasUnsavedChanges(), false)
assert.deepEqual(getWorkArea(legacy), native())
setWorkArea(legacy)
setWorkAreaPictureEnd(legacy, 8)
await Promise.resolve()
assert.deepEqual(native(), {start:0, end:16*Q})
legacy.editing.undo()
await Promise.resolve()
assert.deepEqual(native(), {start:Q, end:2*Q})
assert.equal(loop.enabled.getValue(), true)
binding.terminate()
legacy.terminate()
const signal = new AbortController().signal
const saved = new Uint8Array(project.toArrayBuffer())
const stems = await exportArea(project, area, 'stems', false, signal, () => {})
const zip = await JSZip.loadAsync(await stems.arrayBuffer())
const names = Object.keys(zip.files)
assert.equal(names.length, 4)
const files = await Promise.all(names.map(async name => WavFile.decodeFloats(await zip.file(name)!.async('arraybuffer'))))
for (const f of files) {
    assert.equal(f.numberOfFrames, 60000)
    assert.equal(f.numberOfChannels, 2)
    assert.equal(f.sampleRate, 48000)
}
const audible = files.filter(f => f.frames[0].some(s => Math.abs(s) > 1e-5))
assert.equal(audible.length, 2)
const recorded = files[names.findIndex(n => n.includes('Recorded'))].frames[0]
assert.ok(recorded.slice(0,11900).every(s => Math.abs(s) < 1e-6), 'library asset is silent')
assert.ok(recorded.slice(12100,13100).some(s => Math.abs(s) > 1e-3), 'overlap lane stays in its parent stem')
assert.ok(recorded.slice(24200,35900).every(s => Math.abs(s) < 1e-6))
assert.ok(recorded.slice(36100,37000).some(s => Math.abs(s) > 1e-3))
assert.ok(recorded.slice(48200).every(s => Math.abs(s) < 1e-6))
const melody = files.find((file, i) => names[i].includes('Melody') && audible.includes(file))!
assert.ok(melody.frames[0].slice(0,11800).every(s => Math.abs(s) < 1e-6))
assert.ok(melody.frames[0].slice(12000,22000).some(s => Math.abs(s) > 1e-4))
const wetArea = {start: Q*1.25, end: Q*3}
const render = async (wet: boolean) => WavFile.decodeFloats(await (await exportArea(project, wetArea,'mix',wet,signal,()=>{})).arrayBuffer())
const dry = await render(false), wet = await render(true)
assert.equal(wet.numberOfFrames, dry.numberOfFrames)
assert.ok(dry.frames[0].slice(0,512).some(s=>Math.abs(s)>1e-4), 'note active before In is audible at In')
assert.ok(wet.frames[0].some((s,i) => Math.abs(s-dry.frames[0][i]) > 1e-4))
// Keep source and mixer stereo and fold only the offline output, including a short
// final block after the work-area start. Use a panned deterministic tape for exact tests.
{
    const isolated=project.copy()
    const units=isolated.rootBoxAdapter.audioUnits.adapters()
    const tape=units.find(u=>u.label==='Recorded')!
    isolated.editing.modify(()=>{
        tape.box.panning.setValue(.5)
        for (const u of units) if (u.isInstrument && u!==tape) u.box.mute.setValue(true)
    },true)
    const unchanged=new Uint8Array(isolated.toArrayBuffer())
    const print=async (channels:1|2)=>WavFile.decodeFloats(await (await exportArea(
        isolated,area,'mix',false,signal,()=>{},channels)).arrayBuffer())
    const stereo=await print(2), mono=await print(1)
    assert.equal(stereo.numberOfChannels,2)
    assert.equal(mono.numberOfChannels,1)
    assert.equal(mono.sampleRate,48000)
    assert.equal(mono.numberOfFrames,60000)
    const [left,right]=stereo.frames
    assert.ok(left.some((x,i)=>Math.abs(x-right[i])>1e-4),'asymmetric source for mono test')
    assert.ok(mono.frames[0].every((x,i)=>Math.abs(x-(left[i]+right[i])*.5)<1e-6))
    const archive=await exportArea(isolated, area, 'stems', false, signal, ()=>{}, 1)
    const monoZip=await JSZip.loadAsync(await archive.arrayBuffer())
    assert.deepEqual(Object.keys(monoZip.files),names)
    for (const name of names) {
        const stem=WavFile.decodeFloats(await monoZip.file(name)!.async('arraybuffer'))
        assert.equal(stem.numberOfChannels,1)
        assert.equal(stem.numberOfFrames,mono.numberOfFrames)
        assert.equal(stem.sampleRate,mono.sampleRate)
        if (name.includes('Recorded')) assert.deepEqual(stem.frames[0],mono.frames[0])
        if (name.includes('Empty')) assert.ok(stem.frames[0].every(x=>x===0))
    }
    assert.deepEqual(new Uint8Array(isolated.toArrayBuffer()),unchanged)
    isolated.terminate()
}
// Track input options use native project fields, including undo and project reload.
// Never arm a microphone or issue a real permission request in this test.
{
    const {recordingChoices,requestedChannels,monoTake}=await import('../src/flowtu/WorkbenchRecording')
    const isolated=project.copy()
    const units=isolated.rootBoxAdapter.audioUnits.adapters()
    const tape=units.find(u=>u.label==='Recorded')!
    const input=isolated.captureDevices.get(tape.uuid).unwrap()
    assert.ok(input instanceof CaptureAudio)
    const channels=()=>input.captureBox.requestChannels.getValue()
    assert.equal(input.armed.getValue(),false)
    assert.equal(requestedChannels(isolated,tape),undefined)
    assert.deepEqual(recordingChoices(isolated,units.find(u=>u.label==='Melody')!),[])
    const options=()=>recordingChoices(isolated,tape)
    assert.equal(channels(),2)
    options()[1][1]!()
    assert.equal(channels(),1)
    assert.equal(input.armed.getValue(),false)
    const reopened=isolated.copy()
    const restored=reopened.captureDevices.get(tape.uuid).unwrap()
    assert.ok(restored instanceof CaptureAudio)
    assert.equal(restored.captureBox.requestChannels.getValue(),1)
    reopened.terminate()
    isolated.editing.undo()
    assert.equal(channels(),2)
    isolated.editing.redo()
    assert.equal(channels(),1)
    options()[0][1]!()
    assert.equal(channels(),2)
    assert.equal(input.armed.getValue(),false)
    const samples=[Float32Array.of(.25,-.25,.75),Float32Array.of(.75,.25,-.25)]
    const mock={decodeAudioData:async()=>({numberOfChannels:samples.length, sampleRate:48000, length:3,
        getChannelData:(i:number)=>samples[i]})} as unknown as BaseAudioContext
    const file=new File(['placeholder'],'Mic.webm',{type:'audio/webm'})
    const take=await monoTake(mock,file)
    assert.equal(take.name,'Mic.wav')
    const decoded=WavFile.decodeFloats(await take.arrayBuffer())
    assert.equal(decoded.numberOfChannels,1)
    assert.deepEqual(decoded.frames[0],Float32Array.of(.5,0,.25))
    samples.pop()
    assert.equal(await monoTake(mock,file),file)
    isolated.terminate()
}
assert.deepEqual(new Uint8Array(project.toArrayBuffer()), saved)
const {createRoutingBus, connectRoute, disconnectRoute, routesOf} = await import('../src/flowtu/routing-graph')
createRoutingBus(project, EffectFactories.Reverb)
createRoutingBus(project)
const units = project.rootBoxAdapter.audioUnits.adapters()
const channel = units.find(u=>u.label === 'Recorded')!
const fx = units.find(u=>!u.isOutput && u.isBus && u.audioEffects.unwrap().size() === 1)!
const bus = units.find(u=>u.label === 'Bus 1')!
const master = units.find(u=>u.isOutput)!
assert.equal(routesOf(channel)[0].target,master)
connectRoute(project, channel, fx, 'send')
connectRoute(project, channel, fx, 'send')
assert.equal(channel.auxSends.size(), 1)
connectRoute(project, fx, bus, 'out')
assert.throws(() => connectRoute(project, bus, fx, 'send'), /feedback loop/)
assert.throws(() => connectRoute(project, bus, fx, 'out'), /feedback loop/)
const before = await render(true)
const patch = routesOf(channel).find(r=>r.port === 'send')!
disconnectRoute(project, patch)
const after = await render(true)
assert.ok(before.frames[0].some((s,i)=>Math.abs(s-after.frames[0][i]) > .0001), 'parallel FX is audible in the WASM mix')
project.editing.undo()
assert.equal(routesOf(channel).find(r=>r.port === 'send')?.target,fx)
const copyWithRoutes = project.copy()
const restored = copyWithRoutes.rootBoxAdapter.audioUnits.adapters().find(u=>u.label === 'Recorded')!
assert.deepEqual(routesOf(restored).map(r=>[r.port,r.target.label]), routesOf(channel).map(r=>[r.port,r.target.label]))
copyWithRoutes.terminate()
// The graphical EQ controls address these exact native parameters. Verify the DSP
// at the center frequency using a stereo WAV rendered by the shipped WASM plugin.
const eqProject = Project.fromSkeleton(env, ProjectSkeleton.empty({createDefaultUser:true, createOutputMaximizer:false}))
const {RevampDeviceBox} = await import('@opendaw/studio-boxes')
const filter = eqProject.editing.modify(() => {
    const tape = eqProject.api.createInstrument(InstrumentFactories.Tape)
    const audioFileBox = AudioFileBox.create(eqProject.boxGraph, sampleId, b => {
        b.fileName.setValue(sample.name); b.endInSeconds.setValue(sample.duration)
    })
    AudioContentFactory.createNotStretchedRegion({boxGraph:eqProject.boxGraph, targetTrack:tape.trackBox,
        sample, audioFileBox, name:'EQ stimulus', position:0})
    const filter = eqProject.api.insertEffect(tape.audioUnitBox.audioEffects, EffectFactories.Revamp)
    assert.ok(filter instanceof RevampDeviceBox)
    filter.midBell.enabled.setValue(true)
    filter.midBell.frequency.setValue(48000 / (24 * Math.PI))
    filter.midBell.gain.setValue(0)
    filter.midBell.q.setValue(1.5)
    return filter
}).unwrap()
async function eqRms() {
    const blob = await exportArea(eqProject, {start:0, end:Q}, 'mix', true, signal, () => {})
    const frames = WavFile.decodeFloats(await blob.arrayBuffer()).frames[0].subarray(2400, 11000)
    return Math.sqrt(frames.reduce((sum, sample) => sum + sample * sample, 0) / frames.length)
}
const flat = await eqRms()
eqProject.editing.modify(() => filter.midBell.gain.setValue(-12))
const cutDb = 20 * Math.log10(await eqRms() / flat)
assert.ok(flat > 0 && Math.abs(cutDb + 12) < .2, 'EQ bell cut measured ' + cutDb.toFixed(2) + ' dB')
eqProject.terminate()
// Measure the real metronome clicks in the offline WASM renderer, independently
// of the calibration preview. Include a lead-in and an edited tempo and meter.
{
    const {seedSongTempo}=await import('../src/flowtu/StudioConductor')
    const {editTempoPoint}=await import('../src/flowtu/StudioTempoEdit')
    const {setMeterPoint}=await import('../src/ui/timeline/tracks/primary/conductor-points')
    const session=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    const first=session.editing.modify(()=>seedSongTempo(session,100,.1),true).unwrap()
    editTempoPoint(session,first+8*Q,120)
    setMeterPoint(session,first+8*Q,3,4)
    const config={metronome:{includeInMixdown:true,settings:{gain:0,monophonic:false,beatSubDivision:1 as const}}}
    const renderer=await OfflineEngineRenderer.create(session,Option.wrap(config),48000,signal)
    try{
        await renderer.waitForLoading()
        await renderer.play()
        const [pcm]=await renderer.step(48000*8)
        const clicks=[]
        // Omit the count-in tick at 0. Identify accents by their higher pitch.
        for(let i=2400;i<pcm.length;i++){
            if(Math.abs(pcm[i])<.005)continue
            let crossings=0
            for(let j=i;j<Math.min(i+1500,pcm.length);j++)if(pcm[j]>0 && pcm[j+1]<=0)crossings++
            clicks.push({time:i/48000,accent:crossings>20})
            i+=2400
        }
        assert.equal(clicks.length,15)
        for(const [index,{time,accent}] of clicks.entries()){
            const expected=index<8 ? .1+.6*index : 4.9+.5*(index-8)
            assert.ok(Math.abs(time-expected)<.001,'Beat '+index+' expected '+expected+' s, got '+time)
            assert.equal(accent,index<8 ? index%4===0 : (index-8)%3===0)
        }
    }finally{renderer.terminate();session.terminate()}
}
// A 95 BPM middle cut has fractional seconds and a hidden source handle.
// Compare the actual WASM output to the slip preview and unedited neighbours.
{
    const {AudioRegionBoxAdapter}=await import('@opendaw/studio-adapters')
    const {cutWithCrossfade,moveIntoCrossfade,crossfades,setCrossfadeCurveMode,maintainCrossfades}=await import('../src/flowtu/crossfades')
    const {editAudioClip,slipOffset}=await import('../src/flowtu/StudioClipTools')
    const hz=48000,duration=18,source=AudioData.create(hz,hz*duration,1)
    source.frames[0].forEach((_,i,pcm)=>{pcm[i]=.5*Math.cos(i/12)})
    const session=Project.fromSkeleton(toneEnv(source),ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    const sync=maintainCrossfades(session)
    const [left,middle,right]=session.editing.modify(()=>{
        session.api.setBpm(95)
        const tape=session.api.createInstrument(InstrumentFactories.Tape,{name:'Slip'})
        const file=AudioFileBox.create(session.boxGraph,sampleId,box=>{
            box.endInSeconds.setValue(duration)
            box.fileName.setValue(sample.name)
        })
        const box=AudioContentFactory.createNotStretchedRegion({boxGraph:session.boxGraph,targetTrack:tape.trackBox,
            sample:{...sample,duration},audioFileBox:file,position:0})
        const left=session.boxAdapters.adapterFor(box,AudioRegionBoxAdapter)
        const middle=cutWithCrossfade(session,left,14*Q,true).unwrap()
        const right=cutWithCrossfade(session,middle,21*Q,true).unwrap()
        return [left,middle,right] as const
    },true).unwrap()
    assert.ok(moveIntoCrossfade(session,right,middle.trackBoxAdapter.unwrap(),20.5*Q))
    session.editing.modify(()=>{
        middle.fading.inField.setValue(Q/4)
        middle.fading.inSlopeField.setValue(.7)
        setCrossfadeCurveMode(session,{a:middle,b:right},'constant-power')
        session.regionSelection.select(middle)
    },true)
    const bounds=()=>[left,middle,right].map(r=>[r.position,r.complete,r.timeBase,r.loopOffset,r.loopDuration,
        r.box.duration.getValue(),r.box.loopDuration.getValue(),r.trackBoxAdapter.unwrap().uuid,
        r.fading.in,r.fading.out,r.fading.inSlope,r.fading.outSlope,
        r.box.fading.inEqualPower.getValue(),r.box.fading.outEqualPower.getValue()])
    const before=bounds()
    const render=async()=>{
        const renderer=await OfflineEngineRenderer.create(session,Option.None,hz,signal)
        try{
            await renderer.waitForLoading()
            await renderer.play()
            return (await renderer.step(hz*duration))[0]
        }finally{renderer.terminate()}
    }
    try{
        const baseline=await render()
        for(const delta of [.35,-.7,.35,9,-9,-5]){
            const preview=slipOffset(session,middle,delta)
            editAudioClip(session,middle,'slip',delta)
            const pcm=await render()
            assert.equal(middle.waveformOffset.getValue(),preview)
            assert.deepEqual(bounds(),before)
            assert.equal(session.regionSelection.selected()[0],middle)
            assert.equal(crossfades(session).length,1)
            assert.equal(crossfades(session)[0].a,middle)
            assert.equal(crossfades(session)[0].b,right)
            assert.deepEqual(pcm.subarray(0,hz*8.84),baseline.subarray(0,hz*8.84))
            assert.deepEqual(pcm.subarray(hz*13.28),baseline.subarray(hz*13.28))
            if(delta===9){
                // Leave the previous clip's short declick tail outside the measurement.
                assert.ok(pcm.subarray(hz*8.9,hz*8.98).every(v=>Math.abs(v)<1e-6),'silent before file start')
            }else if(delta===-5){
                assert.ok(pcm.subarray(hz*13.02,hz*13.15).every(v=>Number.isFinite(v)&&Math.abs(v)<=.51),'tail cannot overdrive the adjacent fade')
            }else{
                assert.ok(middle.isPlayModeNoStretch)
                const frames=Math.round(preview*hz)
                for(let i=hz*9.5;i<hz*12.5;i++)assert.ok(Math.abs(pcm[i]-baseline[i+frames])<.00002)
                if(delta===-9)assert.deepEqual(pcm,baseline)
            }
        }
    }finally{sync.terminate();session.terminate()}
}
// Real offline engine: move two attacks to their target beats without transposing A4.
{
    const {stretchReference}=await import('../src/flowtu/ReferenceStretch')
    const {GlobalSampleLoaderManager}=await import('@opendaw/studio-core')
    const sampleManager=new GlobalSampleLoaderManager({fetch:async()=>assert.fail('unexpected external sample')} as never)
    const createBuffer=(numberOfChannels:number,length:number,sampleRate:number)=>{
        const channels=Array.from({length:numberOfChannels},()=>new Float32Array(length))
        return {numberOfChannels,length,sampleRate,duration:length/sampleRate,getChannelData:(i:number)=>channels[i]}
    }
    const audioContext={...(env as any).audioContext,createBuffer}
    const session=Project.fromSkeleton({audioContext,sampleManager} as never,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    const hz=48000, input=createBuffer(1,hz*5,hz), data=input.getChannelData(0)
    for(const at of [1.25,3.75]){
        for(let i=0;i<hz*.85;i++)data[at*hz+i]=.5*Math.sin(2*Math.PI*440*i/hz)
    }
    const anchors=[0,1,2,3,4].map(i=>({source:i*1.25,target:i*1.2}))
    try{
        const result=await stretchReference({project:session,hasProfile:true,sampleManager,audioContext} as never,input as AudioBuffer,anchors,signal)
        const out=result.getChannelData(0)
        assert.equal(out.length,4.8*hz)
        for(const at of [1.2,3.6]){
            const onset=out.findIndex((x,i)=>i>(at-.25)*hz&&Math.abs(x)>.15)/hz
            assert.ok(Math.abs(onset-at)<.05,'attack at '+onset+' expected '+at)
            let periods=0
            for(let i=Math.round((at+.15)*hz);i<Math.round((at+.65)*hz);i++)if(out[i-1]<0&&out[i]>=0)periods++
            assert.ok(Math.abs(periods*2-440)<=4,'unexpected pitch '+periods*2)
        }
    }finally{session.terminate()}
}
console.log('WORK_AREA_RENDER_OK')
