import assert from 'node:assert/strict'
import {Worker} from 'node:worker_threads'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

const [root, workerFile, wasmDist] = process.argv.slice(2)
Reflect.set(globalThis, 'AudioWorkletNode', class {})
// Adapt both actual browser workers for Node. The synthesizer, offline DSP, pitch extraction,
// metadata, track placement and undo history run through the regular studio modules.
Reflect.set(globalThis, 'Worker', class {
    readonly worker: Worker
    onmessage?: (message: object) => void
    onerror?: (error: unknown) => void
    constructor(url: URL | string) {
        const pitch = String(url).includes('StudioMidiPitch.worker'), harmony = String(url).includes('StudioHarmony.worker')
        this.worker = new Worker(BOOT, {eval: true, workerData: {engine: join(root, 'engine/engine.wasm'),
            worker: harmony ? new URL('./harmony.mjs',import.meta.url).href : pitch ? new URL('./pitch.mjs', import.meta.url).href : pathToFileURL(workerFile).href}})
        this.worker.on('message', data => this.onmessage?.({data}))
        this.worker.on('error', error => {console.error(error);this.onerror?.(error)})
    }
    postMessage(message: unknown, ports: never[]) {this.worker.postMessage(message, ports)}
    terminate() {this.worker.terminate()}
})
const BOOT = [
    "const {parentPort,workerData} = require('node:worker_threads')",
    "globalThis.self = parentPort",
    "globalThis.fetch = async path => new Response(await require('node:fs/promises').readFile(",
    "path.endsWith('/wasm/engine.wasm') ? workerData.engine : path))",
    "import(workerData.worker)"
].join('\n')
const {Option, Terminable, UUID} = await import('@opendaw/lib-std')
const {PPQN, AudioData, WavFile} = await import('@opendaw/lib-dsp')
const {OfflineEngineRenderer, Project, AudioContentFactory} = await import('@opendaw/studio-core')
const {InstrumentFactories, ProjectSkeleton, MetaData, NoteRegionBoxAdapter} = await import('@opendaw/studio-adapters')
const {AudioFileBox} = await import('@opendaw/studio-boxes')
const {audioToStudioMidi, createStudioMidi, createStudioMidiFromPrompt} = await import('../src/flowtu/StudioMidi')
const {extractMelody} = await import('../src/flowtu/StudioMidiPitch')
const {renderAsset} = await import('../src/flowtu/take-audition')
const {takeRegion} = await import('../src/flowtu/scoring-model')
const {liteTracks} = await import('../src/flowtu/lite-track-edit')
const {studioTintMap,assignStudioTint,studioSwatches,automaticTint,nextStudioTint,setNewTrackPalette,newTrackPalette} = await import('../src/flowtu/StudioPalette')
OfflineEngineRenderer.install('worker', {wasmUrl: wasmDist})
const tone = AudioData.create(48000, 48000, 2)
tone.frames[0].forEach((_, i, channel) => {
    channel[i] = .4 * Math.sin(2 * Math.PI * i / 48000 * (i < 24000 ? 220 : 440))
    tone.frames[1][i] = -channel[i]
})
const sampleId = UUID.generate()
const sample = {name: 'Tone', uuid: UUID.toString(sampleId), duration: 1, bpm: 0}
const samples = new Map([[sample.uuid,tone]])
const {studioSoundfont}=await import('../src/flowtu/StudioSoundfonts')
const loadModule=createRequire(join(wasmDist, 'index.js'))
Reflect.set(globalThis,'window',globalThis)
const {SoundFont2}=loadModule('soundfont2/lib/SoundFont2.js')
Reflect.deleteProperty(globalThis,'window')
const loadedFonts=new Map()
const soundfontManager={getOrCreate(uuid:typeof sampleId){
    const key=UUID.toString(uuid), font=studioSoundfont(key)!
    if(!loadedFonts.has(key))loadedFonts.set(key,new SoundFont2(new Uint8Array(readFileSync(join(root,'public',font.url)))))
    return {uuid,soundfont:Option.wrap(loadedFonts.get(key)),state:{type:'loaded'},
        subscribe(observer:(state:{type:string})=>void){
            queueMicrotask(()=>observer({type:'loaded'}))
            return Terminable.Empty
        }}
}}
const env = {soundfontManager,audioContext: {currentTime: 0, sampleRate: 48000, createGain: () => ({connect(){},disconnect(){},gain:{value:1}}),
    createStereoPanner: () => ({connect(){},disconnect(){},pan:{value:0}})}, audioWorklets: undefined,
    sampleManager: {register: () => Terminable.Empty, getOrCreate: (uuid: typeof sampleId) => ({
        uuid, data: Option.wrap(samples.get(UUID.toString(uuid))), peaks: Option.None, state: {type: 'loaded'},
        subscribe: (observer: (state: {type: string}) => void) => {observer({type:'loaded'}); return Terminable.Empty}
    })}} as never
const {checkStudioSounds}=await import('./studio-sounds.fixture')
await checkStudioSounds(env,root,process.env.FLOWTU_SOUND_DEMO,loadedFonts,SoundFont2)
const {checkHumPiano}=await import('./hum-piano.fixture')
await checkHumPiano(env,samples)
const p = Project.fromSkeleton(env, ProjectSkeleton.empty({createDefaultUser:true, createOutputMaximizer:false}))
{
    const all = studioSwatches.flatMap(group=>group.colors.map(([,hex])=>hex))
    assert.equal(all.length,60)
    assert.equal(new Set(all).size,60)
    assert.ok(all.every(hex=>/^#[a-f0-9]{6}$/.test(hex)))
    const mist = studioSwatches.find(group=>group.id==='mist')!.colors.map(([,hex])=>hex)
    assert.deepEqual(new Set(mist),new Set(Array.from({length:20},(_,i)=>automaticTint(i))))
    assert.equal(automaticTint(20),'#8fb7cf','legacy tracks keep their original default sequence')
    const mixed = Array.from({length:60},(_,i)=>nextStudioTint('mixed',i,new Set()))
    assert.deepEqual(new Set(mixed),new Set(all))
    assert.equal(nextStudioTint('mixed',0,new Set(mixed.slice(0,3))),mixed[3])
    assert.equal(nextStudioTint('mixed',60,new Set(mixed)),mixed[0])
    setNewTrackPalette('mixed')
    const demo = Project.fromSkeleton(env, ProjectSkeleton.empty({createDefaultUser:true, createOutputMaximizer:false}))
    demo.editing.modify(()=>{
        for(let index=0;index<4;index++)assignStudioTint(demo,demo.api.createInstrument(InstrumentFactories.Tape).audioUnitBox)
    },true)
    const tints = [...studioTintMap(demo).values()]
    assert.equal(new Set(tints).size,4,'four tracks in the same edit receive distinct colors')
    demo.editing.undo()
    assert.equal(studioTintMap(demo).size,0)
    demo.editing.redo()
    assert.deepEqual([...studioTintMap(demo).values()], tints)
    assert.deepEqual(tints, mixed.slice(0,4))
    const emptyTarget=liteTracks(demo)[1]
    assert.equal(emptyTarget.clips.length,0)
    const generated=createStudioMidi(demo,{start:2.5,end:4.5,trackId:emptyTarget.id,placement:'insert'},'MIDI 贝斯')
    assert.equal(liteTracks(demo)[2].id,generated.selection.trackId,'insert right below the empty selected track')
    assert.equal(generated.selection.start,2.5)
    assert.equal(generated.selection.end,4.5)
    demo.editing.undo()
    assert.deepEqual([...studioTintMap(demo).values()],tints)
    setNewTrackPalette('mist')
    assert.equal(newTrackPalette(),'mist')
    demo.editing.modify(()=>{assignStudioTint(demo,demo.api.createInstrument(InstrumentFactories.Tape).audioUnitBox)},true)
    const extended = [...studioTintMap(demo).values()]
    assert.deepEqual(extended.slice(0,4),tints,'new preference must not recolor existing tracks')
    assert.ok(mist.some(hex=>hex===extended[4]))
    setNewTrackPalette('mixed')
    demo.terminate()
}
const Q = PPQN.Quarter
p.editing.modify(() => {
    p.api.setBpm(120)
    const tape = p.api.createInstrument(InstrumentFactories.Tape, {name: 'Original'})
    const audioFileBox = AudioFileBox.create(p.boxGraph, sampleId, box => {
        box.fileName.setValue(sample.name)
        box.endInSeconds.setValue(sample.duration)
    })
    AudioContentFactory.createNotStretchedRegion({boxGraph:p.boxGraph, targetTrack:tape.trackBox,
        sample, audioFileBox, name:'Recorded', position:2*Q})
    MetaData.store(p.rootBox, 'F♯m', 'flowtu:workbench:key')
    MetaData.store(p.rootBox, [{at:2*Q, name:'Dmaj9'}, {at:6*Q,name:'C♯m7'}], 'flowtu:timeline:Chords:v1')
})
const service = {project:p, hasProfile:true, sampleService: {
    importFile:async ({name,arrayBuffer}:{name:string;arrayBuffer:ArrayBuffer})=>{
        const data = WavFile.decodeFloats(arrayBuffer), key = UUID.toString(await UUID.sha256(arrayBuffer))
        assert(data.frames[0].some(x=>Math.abs(x)>.05))
        samples.set(key,data)
        return {name,uuid:key,duration:data.numberOfFrames/data.sampleRate}
    }
},sampleManager:{getAudioData:async (uuid:typeof sampleId)=>samples.get(UUID.toString(uuid))}} as never
const id = liteTracks(p)[0].clips[0].id

// Verify CPU rendering of a pitch-preserving fixed-tempo preview and restoration
// of the original audio on undo. OPFS is simulated with the test sample map.
{
    await import('../src/flowtu/analysis/runtime.js')
    const {prepareCalibration,applyCalibration,disposeCalibration}=await import('../src/flowtu/analysis/tempo-calibration-graph.js')
    const {fingerprint}=await import('../src/flowtu/analysis/audio-source.js')
    const {SampleStorage}=await import('@opendaw/studio-core')
    const previous=SampleStorage.get
    // Keep disk bytes separate from the live playback cache. Initially the
    // original recording is only in memory.
    const disk=new Map<string,ArrayBuffer>()
    Reflect.set(SampleStorage,'get',()=>({
        exists:async (uuid:typeof sampleId)=>disk.has(UUID.toString(uuid)),
        load:async (uuid:typeof sampleId)=>[WavFile.decodeFloats(disk.get(UUID.toString(uuid))!)],
        deleteItem:async (uuid:typeof sampleId)=>{samples.delete(UUID.toString(uuid));disk.delete(UUID.toString(uuid))}
    }))
    const mock={hasProfile:true,project:p,sampleManager:{getAudioData:(id:typeof sampleId)=>samples.get(UUID.toString(id)),remove(){}},
        sampleService:{importFile:async({uuid,arrayBuffer,name}:{uuid:typeof sampleId;arrayBuffer:ArrayBuffer;name:string})=>{
            const decoded=WavFile.decodeFloats(arrayBuffer),key=UUID.toString(uuid)
            disk.set(key,arrayBuffer)
            samples.set(key,decoded)
            return {uuid:key,duration:decoded.numberOfFrames/decoded.sampleRate,name}
        }}}
    const signal=AbortSignal.timeout(10000),regions=[takeRegion(p,id)]
    const source=fingerprint(regions)
    const analysis={beats:[0,.5],bpm:120,downbeats:[0],tempos:[{time:0,bpm:120}],meters:[{time:0,numerator:4,denominator:4,beatQuarters:1}]}
    const audio=await renderAsset(p,id,44100,signal,[id],{start:2*Q,end:4*Q},true)
    const prepared=await prepareCalibration({project:p,service:mock,regions,anchor:2*Q,end:4*Q,audio,analysis,mode:'fixed',targetBpm:96,signal})
    assert(Math.abs(prepared.duration-1.25)<.001)
    assert(prepared.audio.frames[0].some((x:number)=>Math.abs(x)>.05))
    await applyCalibration(prepared,()=>{})
    assert.equal(p.tempoMap.getTempoAt(2*Q),96)
    p.editing.undo()
    assert.equal(p.tempoMap.getTempoAt(2*Q),120)
    assert.equal(fingerprint([takeRegion(p,id)]),source)
    await disposeCalibration(prepared)
    // Retained for redo, only the temporary bounce should have been released.
    assert.equal(samples.size,2)
    for(const key of samples.keys())if(key!==sample.uuid)samples.delete(key)

    // A manually corrected off-centre beat is a source marker, not the
    // destination time. Write only this clip's tempo, including on the last clip.
    const grid={...analysis,exactGrid:true,projectLead:0,beats:[0,.55],beatLengths:[1,1],
        tempos:[{time:0,bpm:60/.55},{time:.55,bpm:60/.45}]}
    const prepareWarp=(input:typeof audio,analysis:typeof grid,targetBpm:number)=>prepareCalibration({
        project:p,service:mock,regions:[takeRegion(p,id)],anchor:2*Q,end:4*Q,
        audio:input,analysis,mode:'fixed',targetBpm,signal:AbortSignal.timeout(10000)})
    disk.set(sample.uuid,WavFile.encodeFloats(AudioData.create(48000,48000,2)))
    await assert.rejects(prepareWarp(audio,grid,96),/原音频/)
    assert.equal(fingerprint([takeRegion(p,id)]),source)
    assert.equal(p.tempoMap.getTempoAt(2*Q),120)
    disk.delete(sample.uuid)
    const cannotSave={...mock,sampleService:{importFile:async()=>{throw Error('storage full')}}}
    await assert.rejects(prepareCalibration({project:p,service:cannotSave,regions:[takeRegion(p,id)],
        anchor:2*Q,end:4*Q,audio,analysis:grid,mode:'fixed',targetBpm:96,signal:AbortSignal.timeout(10000)}),/原音频/)
    assert.equal(fingerprint([takeRegion(p,id)]),source)
    assert.equal(p.tempoMap.getTempoAt(2*Q),120)
    await assert.rejects(prepareWarp(AudioData.create(audio.sampleRate,audio.numberOfFrames,2),grid,96),/静音/)
    assert.equal(fingerprint([takeRegion(p,id)]),source)
    assert.equal(p.tempoMap.getTempoAt(2*Q),120)
    const warp=await prepareWarp(audio,grid,96)
    assert.deepEqual(WavFile.decodeFloats(disk.get(sample.uuid)!).frames,tone.frames)
    assert.equal(warp.sourceToOutput(.55),.625)
    assert.equal(warp.outputToSource(.625),.55)
    assert.equal(warp.duration,1.25)
    assert.equal(warp.audio.numberOfFrames,Math.round(1.25*warp.audio.sampleRate))
    assert(warp.audio.frames[0].some((x:number)=>Math.abs(x)>.05))
    await applyCalibration(warp,()=>{})
    assert.equal(p.tempoMap.getTempoAt(2*Q-1),120)
    assert.equal(p.tempoMap.getTempoAt(2*Q),96)
    assert.equal(p.tempoMap.getTempoAt(4*Q-1),96)
    assert.equal(p.tempoMap.getTempoAt(4*Q),120)
    const warped=takeRegion(p,id)
    assert.equal(warped.position,2*Q)
    assert(Math.abs(p.tempoMap.ppqnToSeconds(warped.complete)-2.25)<.001)
    await disposeCalibration(warp)
    const firstPrint=fingerprint([warped])
    const second=await prepareWarp(warp.audio,{...grid,bpm:96,beats:[0,.625],
        tempos:[{time:0,bpm:96}]},100)
    await applyCalibration(second,()=>{})
    await disposeCalibration(second)
    assert.equal(p.tempoMap.getTempoAt(2*Q),100)
    // Evict all decoded audio and reload only the retained sources.
    for(const key of samples.keys())samples.set(key,WavFile.decodeFloats(disk.get(key)!))
    p.editing.undo()
    assert.equal(p.tempoMap.getTempoAt(2*Q),96)
    assert.equal(fingerprint([takeRegion(p,id)]),firstPrint)
    p.editing.undo()
    assert.equal(p.tempoMap.getTempoAt(2*Q),120)
    assert.equal(fingerprint([takeRegion(p,id)]),source)
    const restored=await renderAsset(p,id,44100,AbortSignal.timeout(10000),[id],{start:2*Q,end:4*Q},true)
    assert.deepEqual(restored.frames,audio.frames)
    p.editing.redo()
    assert.equal(fingerprint([takeRegion(p,id)]),firstPrint)
    assert.equal(p.tempoMap.getTempoAt(2*Q),96)
    p.editing.undo()
    assert.equal(fingerprint([takeRegion(p,id)]),source)
    for(const key of samples.keys())if(key!==sample.uuid)samples.delete(key)
    Reflect.set(SampleStorage,'get',previous)
}

const selection = {clipId: id, start: 1, end: 2}
function region(clipId:string) {
    const value = takeRegion(p, clipId)
    assert(value instanceof NoteRegionBoxAdapter)
    return value
}
const events = (clipId:string) => region(clipId).optCollection.unwrap().events.asArray()
for (const prompt of ['写 4 小节 MIDI 贝斯，低音区，带切分节奏','生成 4 小节 MIDI 温暖电钢琴和弦',
    '生成一段 MIDI','写两小节高音区上行 MIDI 琶音','33 小节的电钢琴']) {
    const result = await createStudioMidiFromPrompt(service, selection, prompt)
    assert.equal(result.selection.start, 1)
    assert.equal(result.selection.end, selection.end)
    assert(events(result.selection.clipId!).every(note=>note.complete<=2*Q))
    assert(result.noteCount > 0)
    const pcm = await renderAsset(p, result.selection.clipId!, 48000, AbortSignal.timeout(10000))
    assert(pcm.frames[0].some(n => Math.abs(n) > 1e-5))
    p.editing.undo()
    assert.equal(liteTracks(p).length,1)
}
const atCursor={start:1,end:1,trackId:liteTracks(p)[0].id}
const created = createStudioMidi(p, atCursor, '写两小节高音区上行 MIDI 琶音')
const createdId = created.selection.clipId!
assert.equal(created.selection.start, 1)
assert.equal(created.selection.end, 5)
assert.equal(liteTracks(p)[1].id, created.selection.trackId)
assert.equal(studioTintMap(p).size, 1)
assert.equal(events(createdId)[0].pitch, 74)
assert.equal(events(createdId)[8].pitch, 73)
assert(events(createdId)[1].pitch > events(createdId)[0].pitch)
assert.equal(region(createdId).mute, false)
assert.equal(takeRegion(p, id)?.mute, false)
const midiAudio = await renderAsset(p, createdId, 48000, AbortSignal.timeout(10000))
assert(midiAudio.frames[0].some(n => Math.abs(n) > 1e-5))
p.editing.undo()
assert.equal(liteTracks(p).length, 1)
assert.equal(studioTintMap(p).size, 0)
p.editing.redo()
assert.equal(events(createdId).length, created.noteCount)
const original = events(createdId)[0]
p.editing.modify(() => {original.box.pitch.setValue(69)},true)
assert.equal(events(createdId)[0].pitch,69)
p.editing.undo()
assert.equal(events(createdId)[0].pitch,74)

const bass = createStudioMidi(p, atCursor, '2-bar sparse bass')
assert.equal(events(bass.selection.clipId!)[0].pitch, 38)
assert.equal(bass.noteCount,4)
const plan = {tone:'lead' as const, notes:[{beat:.5, pitch:66, length:4, velocity:.7}]}
const model = createStudioMidi(p, selection, 'test 8 bars', {...plan,bars:8})
assert.equal(model.selection.end,selection.end)
const note = events(model.selection.clipId!)[0]
assert.equal(note.pitch, 66)
assert.equal(note.position, Q/2)
assert.equal(note.duration, Q*1.5)
const variant = await createStudioMidiFromPrompt(service,model.selection,'生成一段切分节奏的 MIDI 电钢琴变奏')
const altered = events(variant.selection.clipId!)
assert.equal(altered.length, 2)
assert(altered.every(event=>event.pitch === note.pitch))
assert(altered[0].position>note.position)
assert.equal(events(model.selection.clipId!).length, 1)
p.editing.undo()
const before = liteTracks(p).length
assert.throws(() => createStudioMidi(p, selection, 'x', {...plan, notes:[{...plan.notes[0], velocity:2}]}),/无效/)
assert.throws(() => createStudioMidi(p, atCursor, '33 小节的电钢琴'), /32/)
await assert.rejects(audioToStudioMidi(service, id, AbortSignal.abort()), {name:'AbortError'})
assert.deepEqual(extractMelody({sampleRate:48000, frames:[new Float32Array(9600)]}), [])
assert.equal(liteTracks(p).length,before)
// Under three seconds, the reference has handles/padding but the user's area is unchanged.
const {redrawReference}=await import('../src/flowtu/WorkbenchAudio')
const {timelineSources}=await import('../src/flowtu/StudioSource')
const slice={clipId:id,trackId:liteTracks(p)[0].id,start:1.5,end:2}
assert.equal(timelineSources().find(p,{...slice,placement:'insert'}),undefined)
await assert.rejects(audioToStudioMidi(service,id,undefined,{...slice,clipId:'other'}),/选区/)
const {watchStudioTarget}=await import('../src/flowtu/StudioTarget')
let liveArea={...slice}
const watchArea=watchStudioTarget(p,slice,()=>liveArea,()=>true)
watchArea.check()
const transcribing=audioToStudioMidi(service,id,undefined,slice,watchArea.valid)
liveArea={...slice,start:1.6}
await assert.rejects(transcribing,/选区/)
assert.equal(liteTracks(p).length,before)
liveArea={...slice,trackId:'other'}
assert.throws(watchArea.check,/选区/)
watchArea.terminate()
const {musicContext}=await import('../src/flowtu/generation-audio')
const explicitRange=musicContext(p,slice,90,false,8)
assert.equal(explicitRange.start,slice.start)
assert.equal(explicitRange.duration,slice.end-slice.start)
const win=timelineSources().find(p,slice)!.window!
const ref=await redrawReference(service,win,AbortSignal.timeout(10000))
const view=new DataView(await ref.arrayBuffer())
const stride=view.getUint16(22,true)*2,rate=view.getUint32(24,true)
assert.ok((ref.size-44)/stride/rate>=3)
assert.equal(win.offset,.5)
assert.equal(win.length,.5)
assert.ok(Math.abs(view.getInt16(44+stride*101,true))>100)
assert.ok(Math.abs(view.getInt16(44+stride*(rate+101),true))<2)
const partial=await audioToStudioMidi(service,id,undefined,slice)
assert.equal(partial.selection.start,1.5)
assert.equal(partial.selection.end,2)
assert.deepEqual(events(partial.selection.clipId!).map(n=>n.pitch),[69])
p.editing.undo()
const melody = await audioToStudioMidi(service,id)
assert.equal(melody.selection.start,1)
assert.equal(melody.selection.end,2)
assert.deepEqual(events(melody.selection.clipId!).map(n => n.pitch), [57,69])
assert.equal(liteTracks(p)[0].clips[0].id,id)
assert.equal(liteTracks(p)[1].id,melody.selection.trackId)
p.editing.undo()
assert.equal(liteTracks(p).length,before)

const drums = await createStudioMidiFromPrompt(service,selection,'生成 2 小节 MIDI 鼓组，disco')
assert.equal(samples.size,1,'GM drums use the bundled bank instead of synthesized one-shots')
assert.equal(drums.selection.end,selection.end)
assert.deepEqual([...new Set(events(drums.selection.clipId!).map(note=>note.pitch))].sort(), [36,38,42,46])
const drumsPcm = await renderAsset(p,drums.selection.clipId!,48000,AbortSignal.timeout(10000))
assert(drumsPcm.frames[0].some(n=>Math.abs(n)>.0001))
p.editing.undo()
assert.equal(liteTracks(p).length,before)
p.editing.redo()
const replay = await renderAsset(p,drums.selection.clipId!,48000,AbortSignal.timeout(10000))
assert(replay.frames[0].some(n=>Math.abs(n)>.0001))
p.editing.undo()
const paused = createStudioMidiFromPrompt(service,selection,'写一段 MIDI 鼓')
const pending = audioToStudioMidi(service,id)
p.editing.modify(() => {takeRegion(p,id)!.position = 4*Q}, true)
await assert.rejects(paused, /变化/)
await assert.rejects(pending, /变化/)
assert.equal(liteTracks(p).length,before)
p.terminate()
const {analyzeStudioHarmony}=await import('../src/flowtu/StudioHarmony')
const {reviseStudioMidi,isStudioMidiRevision}=await import('../src/flowtu/StudioMidi')
const demo=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
const host={...service,project:demo} as never
demo.editing.modify(()=>{
    // Deliberate disagreement between the 120 BPM project and a 96 BPM recording.
    demo.api.setBpm(120)
    for(const [i,title] of ['Private_name_人声','钢琴','鼓组'].entries()){
        const pcm=AudioData.create(48000,5*48000,1)
        for(let j=0;j<pcm.numberOfFrames;j++){
            const t=j/48000, beat=Math.floor(t/.625), phase=t-beat*.625
            const osc=(pitch:number)=>Math.sin(2*Math.PI*440*2**((pitch-69)/12)*phase)
            pcm.frames[0][j]=i===0?osc([69,65,74,69,67,71,74,67][beat])*.33:
                i===1?(beat<4?osc(50)+osc(53)+osc(57):osc(55)+osc(59)+osc(62))*.19:
                .9*Math.exp(-phase*75)*osc(43)
        }
        const uid=UUID.generate(),key=UUID.toString(uid)
        samples.set(key,pcm)
        const tape=demo.api.createInstrument(InstrumentFactories.Tape,{name:title})
        const audioFileBox=AudioFileBox.create(demo.boxGraph,uid,box=>{
            box.fileName.setValue(title);box.endInSeconds.setValue(5)
        })
        AudioContentFactory.createNotStretchedRegion({boxGraph:demo.boxGraph,targetTrack:tape.trackBox,
            sample:{name:title,uuid:key,duration:5,bpm:0},audioFileBox,name:title,position:2*Q})
    }
},true)
const vocal=liteTracks(demo)[0]
const span={trackId:vocal.id,clipId:vocal.clips[0].id,start:1,end:6}
const harmony=await analyzeStudioHarmony(host,span)
assert.match(harmony.summary,/96 BPM.+Dm.+G/)
assert.equal(harmony.projectBpm,120)
assert(Math.abs(harmony.bpm-96)<=1)
assert(harmony.confidence.bpm>.35)
assert.deepEqual(harmony.chords.map(c=>c.name),['Dm','G'])
assert(harmony.melody.length>=6)
assert(!JSON.stringify(harmony).includes('Private_name'))
const {scoreContext}=await import('../src/flowtu/StudioActions')
const guide=scoreContext(harmony)
assert.match(guide,/120 BPM/)
assert.match(guide,/Chords by quarter beat.+Dm.+G/)
assert.match(guide,/Reference phrase/)
assert(!guide.includes('Private_name'))
assert(guide.length<=1450)
assert(!isStudioMidiRevision('不要给我简单一点'))
const line=await createStudioMidiFromPrompt(host,span,'帮我配一段贝斯',undefined,0,undefined,harmony)
assert.equal(liteTracks(demo)[1].id,line.selection.trackId)
assert.equal(line.selection.start,1)
assert.equal(line.selection.end,6)
const lineId=line.selection.clipId!
const bassNotes=()=>takeRegion(demo,lineId)!.optCollection.unwrap().events.asArray()
assert.equal(bassNotes()[0].pitch,38)
assert(bassNotes().some(n=>n.position===5*Q&&n.pitch===43))
assert(isStudioMidiRevision('简单一点'))
assert(!isStudioMidiRevision('再配一段简单的贝斯'))
const {prepareMidiRevision}=await import('../src/flowtu/StudioMidiRevision')
assert(isStudioMidiRevision('简单一点。只修改刚才的贝斯 MIDI，每小节留两个低音，四小节一共八个音，保留原来的和声，不新建轨道。'))
assert(isStudioMidiRevision('不要新建轨道，把刚才的贝斯 MIDI 改成每小节两个音'))
assert(!isStudioMidiRevision('新建一条简单一点的贝斯 MIDI'))
assert(!isStudioMidiRevision('不要修改刚才的贝斯 MIDI'))
assert.throws(()=>prepareMidiRevision(demo,lineId,{...line.selection,clipId:'other'}),/选区/)
assert.throws(()=>reviseStudioMidi(demo,lineId,'轻一点',undefined,{...line.selection,trackId:vocal.id}),/选区/)
const planEdit=prepareMidiRevision(demo,lineId,line.selection)
assert.match(planEdit.guide(720),/beat\/pitch\/length\/velocity/)
assert(planEdit.guide(720).length<=720)
assert(!planEdit.guide(720).includes(lineId))
const revisionModel={notes:[{beat:0,pitch:38,velocity:.84,length:1},{beat:5,pitch:43,velocity:.79,length:1}]}
assert.throws(()=>planEdit.apply({notes:[{...revisionModel.notes[0],length:17}]}),/超出/)
const remoteEdit=planEdit.apply(revisionModel)
assert.equal(remoteEdit.noteCount,2)
assert.deepEqual(remoteEdit.selection,line.selection)
assert.equal(liteTracks(demo).length,4)
assert.throws(()=>planEdit.apply(revisionModel),/已变化/)
const {stepTimelineHistory,setTimelineSelection,getAudioRange}=await import('../src/flowtu/timeline-selection')
const originalLane=liteTracks(demo)[1].track
const spanTicks={start:demo.tempoMap.secondsToPPQN(line.selection.start),end:demo.tempoMap.secondsToPPQN(line.selection.end)}
setTimelineSelection(demo,spanTicks,originalLane)
assert.ok(stepTimelineHistory(demo,'undo'))
assert.equal(bassNotes().length,line.noteCount)
assert.equal(getAudioRange(demo)?.track,originalLane)
assert.ok(stepTimelineHistory(demo,'redo'))
assert.equal(bassNotes().length,2)
assert.equal(getAudioRange(demo)?.start,spanTicks.start)
assert.equal(getAudioRange(demo)?.end,spanTicks.end)
assert.ok(stepTimelineHistory(demo,'undo'))
const partialLine=reviseStudioMidi(demo,lineId,'轻一点',undefined,{...line.selection,start:2,end:4})
assert.equal(partialLine.selection.start,2)
assert.equal(partialLine.selection.end,4)
assert.equal(liteTracks(demo)[1].clips.length,3)
assert.equal(takeRegion(demo,partialLine.selection.clipId!)?.position,4*Q)
demo.editing.undo()
assert.equal(liteTracks(demo)[1].clips.length,1)
assert.equal(bassNotes().length,line.noteCount)
const simpler=reviseStudioMidi(demo,lineId,'简单一点')
assert(simpler.noteCount<line.noteCount)
assert.deepEqual(simpler.selection,line.selection)
const more=reviseStudioMidi(demo,lineId,'再简单一点')
assert(more.noteCount<simpler.noteCount)
assert.equal(liteTracks(demo).length,4)
demo.editing.undo()
assert.equal(bassNotes().length,simpler.noteCount)
demo.editing.undo()
assert.equal(bassNotes().length,line.noteCount)
demo.editing.undo()
assert.equal(liteTracks(demo).length,3)
const counter=await createStudioMidiFromPrompt(host,span,'根据选中的主旋律，配一段 MIDI 和声',undefined,0,undefined,harmony)
const backing=takeRegion(demo,counter.selection.clipId!)!.optCollection.unwrap().events.asArray()
assert.equal(backing.length,harmony.melody.length)
assert([3,4].includes(backing[0].pitch-harmony.melody[0].pitch))
demo.editing.undo()
demo.editing.modify(()=>{
    MetaData.store(demo.rootBox,'F♯m','flowtu:workbench:key')
    MetaData.store(demo.rootBox,[{at:0,name:'Amaj7'},{at:6*Q,name:'F♯m9'}],'flowtu:timeline:Chords:v1')
},true)
const marked=await analyzeStudioHarmony(host,{...span,start:2,end:4})
assert.equal(marked.key,'F♯m')
assert.equal(marked.bpm,120)
assert.match(marked.summary,/工程 120 BPM/)
assert(!scoreContext(marked,true).includes('96 BPM'))
const performanceGuide=scoreContext(harmony,true)
assert.match(performanceGuide,/96 BPM/)
assert(!performanceGuide.includes('120 BPM'))
assert.deepEqual(marked.chords,[{name:'Amaj7',beat:0,confidence:1},{name:'F♯m9',beat:2,confidence:1}])
const sliced=await createStudioMidiFromPrompt(host,{trackId:vocal.id,start:2,end:4},'帮我配一段贝斯',undefined,0,undefined,marked)
assert.equal(liteTracks(demo)[1].id,sliced.selection.trackId)
assert.equal(sliced.selection.start,2)
assert.equal(sliced.selection.end,4)
// A soloed stem is the edit target, not the entire score. Read live background pitches
// even when explicit Chords exist. The surrounding phrases must never leak into the MIDI.
const percussion=liteTracks(demo).find(row=>row.label==='鼓组')!
demo.editing.modify(()=>{
    vocal.unit.input.label='Private_guitar_title'
    vocal.unit.box.solo.setValue(true)
    percussion.unit.box.mute.setValue(true)
    MetaData.store(demo.rootBox,[{at:0,name:'Dm7'},{at:4*Q,name:'A7/E',end:5*Q},
        {at:5*Q,name:'Dmaj7'},{at:8*Q,name:'G7'}],'flowtu:timeline:Chords:v1')
},true)
const local=await analyzeStudioHarmony(host,{...span,start:2,end:4})
assert.deepEqual(local.chords.map(c=>[c.name,c.beat]),[['A7/E',0],['Dmaj7',1]])
assert(local.tracks.includes('Keys')&&local.tracks.includes('Bass')&&!local.tracks.includes('Drums'))
assert.match(local.surroundings!,/Target Guitar.+Before: Dm7.+Inside: A7\/E > Dmaj7.+After: G7/)
assert.match(local.surroundings!,/Phrase MIDI: [\d ]+\[edit\] [\d ]+/)
assert.match(local.surroundings!,/Keys [A-G]/)
assert.match(scoreContext(local,true,true),/Target Guitar.+Before: Dm7.+Inside: A7\/E > Dmaj7.+After: G7/)
assert(!scoreContext(local,true,true).includes('Private'))
assert.match(local.surroundings!,/Bass [A-G]/)
assert(local.surroundings!.length<=650&&!JSON.stringify(local).includes('Private'))
assert(local.melody.length>1&&local.melody.every(n=>n.beat>=0&&n.beat+n.length<=4.001))
const manual=await analyzeStudioHarmony(host,{...span,start:2,end:4},undefined,true)
assert.deepEqual(manual.tracks,['Guitar'])
assert.equal(manual.surroundings,undefined)
assert.notEqual(manual.confidence.key,1)
assert(!manual.chords.some(c=>c.confidence===1))

// A performed 96 BPM pulse may guide an uncalibrated project, but cannot override a tempo map.
demo.editing.undo()
demo.editing.undo()
demo.editing.undo()
const {Interpolation}=await import('@opendaw/lib-dsp')
demo.editing.modify(()=>{
    demo.timelineBox.tempoTrack.enabled.setValue(true)
    demo.timelineBoxAdapter.tempoTrackEvents.unwrap().createEvent({position:0,index:0,value:120,interpolation:Interpolation.None})
},true)
const anchored=await analyzeStudioHarmony(host,span)
assert.equal(anchored.bpm,120)
assert.equal(anchored.confidence.bpm,0)
assert.match(anchored.surroundings!,/Drums @/)

// A blank destination still reads adjacent measures, tempo events and slash chords.
demo.editing.modify(()=>{
    demo.timelineBoxAdapter.tempoTrackEvents.unwrap().createEvent({position:4*Q,index:0,value:96,interpolation:Interpolation.None})
    demo.timelineBoxAdapter.signatureTrack.createEvent(4*Q,3,4)
    demo.timelineBox.signatureTrack.enabled.setValue(true)
    demo.api.createInstrument(InstrumentFactories.Tape,{name:'Empty'})
    MetaData.store(demo.rootBox,[{at:0,name:'Am7♭5'},{at:3*Q,name:'D7sus4/A'},
        {at:4*Q,name:'Gm'},{at:7*Q,name:'B♭maj9/D'},{at:10*Q,name:'E7'}],'flowtu:timeline:Chords:v1')
},true)
const blank=liteTracks(demo).find(row=>row.label==='Empty')!
const empty=await analyzeStudioHarmony(host,{trackId:blank.id,start:demo.tempoMap.ppqnToSeconds(3*Q),end:demo.tempoMap.ppqnToSeconds(7*Q)})
assert.deepEqual(empty.chords.map(c=>[c.name,c.beat]),[['D7sus4/A',0],['Gm',1]])
assert.match(empty.surroundings!,/Before: Am7♭5.+After: B♭maj9\/D.+0.5s=96bpm 3\/4/)
assert(!empty.surroundings!.includes('E7'))
assert(empty.tracks.includes('Vocals')&&empty.tracks.includes('Keys'))
const inside=await analyzeStudioHarmony(host,{trackId:blank.id,start:demo.tempoMap.ppqnToSeconds(5*Q),end:demo.tempoMap.ppqnToSeconds(6*Q)})
assert.match(inside.surroundings!,/Start 1 quarter beats into the bar. Next downbeat at 1.25s/)
assert.equal(inside.meter,'3/4')
assert.equal(inside.bpm,96)
assert.deepEqual(inside.chords.map(c=>[c.name,c.beat]),[['Gm',0]])
demo.terminate()

{
    const {toolSnapshot,applyDawTools}=await import('../src/flowtu/StudioDawTools')
    const {seedSongTempo}=await import('../src/flowtu/StudioConductor')
    const demo=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    demo.editing.modify(()=>{
        seedSongTempo(demo,100,.1)
        demo.api.createInstrument(InstrumentFactories.Tape,{name:'Audio'})
    },true)
    const start={start:0,end:0}
    const command='写两小节 MIDI 贝斯，新轨改名，加混响、压缩和均衡器，第 1 轨改名并加延迟，主输出加限幅'
    const snapshot=()=>toolSnapshot(demo,start,command)
    const notes=Array.from({length:16},(_,i)=>({beat:i*.5,length:.33,pitch:40+i%3,velocity:.7}))
    const result=applyDawTools(demo,snapshot(),{kind:'tools',steps:[
        {op:'rename',track:1,name:'海风'},{op:'color',track:1,hex:'#33ffff'},
        {op:'volume',track:1,value:-9},{op:'panning',track:1,value:.2},
        {op:'midi',tone:'bass',bars:2,notes},
        {op:'rename',track:-1,name:'渡口'},{op:'reverb',track:-1,wet:-18,decay:.28},
        {op:'eq',track:-1,hz:230,db:-3,q:.9},
        {op:'compressor',track:-1,ratio:3,threshold:-24,attack:15,release:100,makeup:0},
        {op:'delay',track:1,wet:-21,feedback:.22},
        {op:'maximizer',track:0,threshold:-1}
    ]},start,command,()=>true)
    assert.equal(toolSnapshot(demo,start,'写两小节钢琴 MIDI，参考工程和弦，新轨命名为夜色，推子设为 -12 dB，挂轻微的混响。').destination,-1)
    assert.equal(toolSnapshot(demo,result.midi!.selection,'把选中轨道的推子降低 2 dB，挂一个轻微的压缩器。').destination,2)
    assert.equal(result.midi?.noteCount,16)
    assert.ok(Math.abs(result.midi!.selection.start-.1)<.001&&Math.abs(result.midi!.selection.end-4.9)<.001)
    assert.match(result.summary,/渡口.*EQ 230 Hz.*Compressor.*Reverb/)
    assert.match(result.summary,/海风.*#33ffff.*-9 dB.*R20%.*Delay/)
    assert.match(result.summary,/Master.*Maximizer/)
    demo.editing.undo()
    assert.deepEqual(liteTracks(demo).map(r=>r.label),['Audio'])
    assert.equal(snapshot().inventory[0].fx,'{}')
    demo.editing.redo()
    assert.deepEqual(liteTracks(demo).map(r=>r.label),['海风','渡口'])
    const target=snapshot().rows[1]
    const fxCount=()=>target.unit.box.audioEffects.pointerHub.incoming().length
    const count=fxCount()
    assert.equal(count,3)
    applyDawTools(demo,snapshot(),{kind:'tools',steps:[{op:'reverb',track:2,wet:-24,decay:.5}]},start,'再改混响',()=>true)
    assert.equal(fxCount(),count)
    assert.equal(JSON.parse(snapshot().inventory[1].fx).reverb.wet,-24)
    for(const valid of [true,false]){
        assert.throws(()=>applyDawTools(demo,snapshot(),{kind:'tools',steps:[
            {op:'rename',track:1,name:'WRONG'},{op:'volume',track:1,value:valid?9:0}
        ]},start,'调整第一轨',()=>valid))
        assert.equal(liteTracks(demo)[0].label,'海风')
    }
    demo.terminate()
}
{
    const {toolSnapshot,applyDawTools,wantsDawTools}=await import('../src/flowtu/StudioDawTools')
    const {insertAirwindowsBox,airwindowsControls}=await import('../src/flowtu/Airwindows')
    const demo=Project.fromSkeleton(env,ProjectSkeleton.empty({createDefaultUser:true,createOutputMaximizer:false}))
    demo.editing.modify(()=>{
        const box=demo.api.createInstrument(InstrumentFactories.Tape,{name:'Vocal'}).audioUnitBox
        insertAirwindowsBox(demo,box,'debess') // existing, manually inserted effect
    },true)
    const area={start:0,end:0,trackId:liteTracks(demo)[0].id}
    const snapshot=(s='')=>toolSnapshot(demo,area,s)
    const run=(s:string,steps:import('../src/flowtu/StudioDawTools').DawPlan['steps'],saved=snapshot(s))=>
        applyDawTools(demo,saved,{kind:'tools',steps},area,s,()=>true)
    const controls=(obj:Record<string,number>)=>Object.entries(obj).map(([key,value])=>({key,value}))
    for(const s of ['挂 DeBess','ToTape6','ClipOnly2','旁通','Head Bump 12%'])assert.ok(wantsDawTools(s))
    assert.ok(!wantsDawTools('只处理选区，挂 DeBess'))
    const debess={input:3,output:-.5,mix:80,intense:15,depth:35,sharp:12,filter:23,sense:1}
    const tape={input:-12,output:12,mix:70,soften:48,flutter:0,headBump:61}
    const clip={input:2,output:-1,mix:100}
    const manual=snapshot().air.get(1)![0].device
    const result=run('人声 DeBess 和 ToTape6，主输出 ClipOnly2',[
        {op:'debess',track:1,instance:0,enabled:null,params:controls(debess)},
        {op:'totape6',track:1,instance:0,enabled:true,params:controls(tape)},
        {op:'cliponly2',track:0,instance:0,enabled:true,params:controls(clip)}
    ])
    const state=(op:string,track=1)=>snapshot().inventory.find(r=>r.track===track)!.air!.filter(d=>d.op===op)
    assert.equal(snapshot().air.get(1)![0].device,manual)
    assert.deepEqual(state('debess')[0].params,debess)
    assert.deepEqual(state('totape6')[0].params,tape)
    assert.deepEqual(state('cliponly2',0)[0].params,clip)
    assert.match(result.summary,/DeBess #1 ON.*Listen Δ 1.*ToTape6 #1 ON.*Head bump 61%/)
    assert.match(result.summary,/Master.*ClipOnly2 #1 ON.*Output -1 dB/)
    demo.editing.undo()
    assert.equal(snapshot().air.get(1)!.length,1)
    assert.equal(snapshot().air.get(0)!.length,0)
    assert.equal(state('debess')[0].params.intense,0)
    demo.editing.redo()
    assert.deepEqual(state('debess')[0].params,debess)
    const change={op:'totape6' as const,track:1,instance:1,enabled:false,params:controls({flutter:15})}
    run('旁通选中轨道 ToTape6 并修改 Flutter',[{...change,track:0}])
    assert.deepEqual(state('totape6'),[{op:'totape6',instance:1,enabled:false,params:{...tape,flutter:15}}])
    const stale=snapshot()
    run('再挂一个 ToTape6',[{...change,instance:-1,enabled:true,params:[]}])
    assert.throws(()=>run('旁通 ToTape6',[change],stale))
    assert.throws(()=>run('把第一轨的 ToTape6 旁通',[change]))
    assert.throws(()=>run('Bypass ToTape6 on track #1',[change]))
    assert.throws(()=>run('Bypass ToTape6 on the first track',[change]))
    assert.throws(()=>run('旁通第二个 ToTape6',[change]))
    assert.throws(()=>run('修改 ToTape6',[{...change,instance:0}]))
    const modify={...change,instance:2,enabled:null,params:controls({flutter:16})}
    run('修改第二个 ToTape6',[modify])
    assert.deepEqual(state('totape6').map(s=>[s.enabled,s.params.flutter]),[[false,15],[true,16]])
    const previous=snapshot()
    const second=previous.air.get(1)!.find(d=>d.state.instance===2)!.device
    demo.editing.modify(()=>airwindowsControls(second).find(c=>c.key==='flutter')!.value.setValue(.17),true)
    assert.throws(()=>run('修改 ToTape6 #2',[modify],previous))
    for(const params of [controls({flutter:101}),controls({input:-13}),controls({unknown:3}),[...modify.params,...modify.params]]){
        assert.throws(()=>run('修改 ToTape6 #2',[{op:'volume',track:1,value:-13},{...modify,params}]))
        assert.equal(state('totape6')[1].params.flutter,17)
        assert.notEqual(snapshot().inventory[0].volume,-13)
    }
    const midi=run('写一小节钢琴 MIDI，挂 ClipOnly2',[
        {op:'cliponly2',track:1,instance:0,enabled:null,params:controls({input:4})},
        {op:'midi',bars:1,tone:'keys',notes:[{beat:0,length:1,pitch:60,velocity:.8}]}
    ])
    assert.match(midi.summary,/ClipOnly2 #1 ON.*Input 4 dB/)
    assert.equal(state('cliponly2',2)[0].params.input,4)
    assert.equal(state('cliponly2').length,0)
    demo.terminate()
}
console.log('STUDIO_MIDI_OK')
