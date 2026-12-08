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
const {OfflineEngineRenderer, Project, EffectFactories, AudioContentFactory} = await import('@opendaw/studio-core')
const {InstrumentFactories, ProjectSkeleton, MetaData} = await import('@opendaw/studio-adapters')
const {exportArea} = await import('../src/flowtu/work-area-render')
const {default: JSZip} = await import('jszip')
OfflineEngineRenderer.install('worker', {wasmUrl: wasmDist})
const {AudioFileBox} = await import('@opendaw/studio-boxes')
const tone = AudioData.create(48000, 12000, 1)
tone.frames[0].forEach((_, i, channel) => {channel[i] = 0.4 * Math.sin(i / 12)})
const sampleId = UUID.generate()
const sample = {name: 'Tone', uuid: UUID.toString(sampleId), duration: .25, bpm: 0}
const env = {audioContext: {currentTime: 0, sampleRate: 48000, createGain: () => ({connect(){},disconnect(){},gain:{value:1}}),
    createStereoPanner: () => ({connect(){},disconnect(){},pan:{value:0}})}, audioWorklets: undefined,
    sampleManager: {register: () => Terminable.Empty, getOrCreate: () => ({
        uuid: sampleId, data: Option.wrap(tone), peaks: Option.None, state: {type: 'loaded'},
        subscribe: (observer: (state: {type: string}) => void) => {observer({type:'loaded'}); return Terminable.Empty}
    })}} as never
const project = Project.fromSkeleton(env, ProjectSkeleton.empty({createDefaultUser:true, createOutputMaximizer:false}))
const Q = PPQN.Quarter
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
assert.deepEqual(new Uint8Array(project.toArrayBuffer()), saved)
const {encodeProjectArchive, decodeProjectArchive} = await import('../src/flowtu/project-archive')
const settings = {display: 'time', fps: '25'} as const
const masterWav = await exportArea(project, wetArea, 'mix', true, signal, () => {})
const withMaster = await encodeProjectArchive(saved.buffer, 0, settings, [], undefined, undefined, undefined, masterWav)
const withoutMaster = await encodeProjectArchive(saved.buffer, 0, settings, [])
const portable = await JSZip.loadAsync(await withMaster.arrayBuffer(), {checkCRC32:true})
const printedMaster = WavFile.decodeFloats(await portable.file('Master.wav')!.async('arraybuffer'))
assert.equal(printedMaster.numberOfFrames, wet.numberOfFrames)
assert.deepEqual(printedMaster.frames[0], wet.frames[0], 'archive contains the wet work-area mix')
assert.equal((await JSZip.loadAsync(await withoutMaster.arrayBuffer())).file('Master.wav'), null)
for (const file of [withMaster, withoutMaster]) {
    assert.deepEqual(new Uint8Array((await decodeProjectArchive(file)).odb), saved, 'both variants reopen the same project')
}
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

const {AudioRegionBoxAdapter} = await import('@opendaw/studio-adapters')
const {applyAudioTransform} = await import('../src/flowtu/audio-transform')
const {renderAsset} = await import('../src/flowtu/take-audition')
const originalId = UUID.generate()
const source = AudioData.create(48000, 96000, 1)
source.frames[0].forEach((_, i, channel) => {channel[i] = (i < 40000 ? .55 : .12) * Math.sin(i * 2 * Math.PI * 440 / 48000)})
const samples = new Map([[UUID.toString(originalId), source]])
const sampleManager = {
    register: () => Terminable.Empty,
    getOrCreate: (uuid: UUID.Bytes) => ({uuid, data: Option.wrap(samples.get(UUID.toString(uuid))!), peaks: Option.None,
        state: {type: 'loaded'}, subscribe: (notify: (state: {type: string}) => void) => {notify({type: 'loaded'}); return Terminable.Empty}}),
    getAudioData: async (uuid: UUID.Bytes) => samples.get(UUID.toString(uuid))
}
const editor = Project.fromSkeleton({...env as object, sampleManager} as never,
    ProjectSkeleton.empty({createDefaultUser:true, createOutputMaximizer:false}))
const clipId = editor.editing.modify(() => {
    editor.api.setBpm(120)
    const track = editor.api.createInstrument(InstrumentFactories.Tape, {name: 'Audio transform'}).trackBox
    const audioFileBox = AudioFileBox.create(editor.boxGraph, originalId, box => {
        box.fileName.setValue('QA tone')
        box.endInSeconds.setValue(2)
    })
    const sample = {name: 'QA tone', uuid: UUID.toString(originalId), duration: 2, bpm: 0}
    AudioContentFactory.createNotStretchedRegion({boxGraph:editor.boxGraph, targetTrack:track, sample,
        audioFileBox, name:'Neighbor', position:10*Q})
    return AudioContentFactory.createNotStretchedRegion({boxGraph:editor.boxGraph, targetTrack:track, sample,
        audioFileBox, name:'QA tone', position:Q}).address.uuid
}).unwrap()
const getClip = (p = editor) => p.boxAdapters.adapterFor(p.boxGraph.findBox(clipId).unwrap(), AudioRegionBoxAdapter)
const sampleOf = () => UUID.toString(getClip().optFile.unwrap().uuid)
const service = {hasProfile:true, project:editor, sampleManager, audioContext:{sampleRate:48000},
    projectProfileService:{subscribe: () => Terminable.Empty},
    sampleService:{importFile: async ({uuid, name, arrayBuffer}: {uuid: UUID.Bytes; name: string; arrayBuffer: ArrayBuffer}) => {
        const decoded = WavFile.decodeFloats(arrayBuffer)
        samples.set(UUID.toString(uuid), decoded)
        return {uuid:UUID.toString(uuid), name, duration:decoded.numberOfFrames / decoded.sampleRate, bpm:0}
    }}} as never
const editAudio = (kind: 'pitch' | 'reverse' | 'stretch', amount: number, bounds?: {start:number;end:number}) =>
    applyAudioTransform(service, kind, [getClip()], amount, signal, undefined, bounds)
const context = () => ({start:getClip().position, end:getClip().complete})
const renderClip = () => renderAsset(editor, UUID.toString(clipId), 48000, signal, [UUID.toString(clipId)], undefined, true)
const frequency = (data: Float32Array) => {
    let cycles = 0
    for (let i = 12001; i < 24001; i++) if (data[i - 1] <= 0 && data[i] > 0) cycles++
    return cycles * 4
}
await assert.rejects(editAudio('stretch', 250), /overlap/)
assert.deepEqual(context(), {start:Q, end:5*Q})
await editAudio('stretch', 150)
assert.deepEqual(context(), {start:Q, end:7*Q})
assert.equal(sampleOf(), UUID.toString(originalId))
const stretched = await renderClip()
assert.equal(stretched.numberOfFrames, 144000)
assert.ok(Math.abs(frequency(stretched.frames[0]) - 440) <= 8, 'stretch keeps the original pitch')
await editAudio('pitch', 12)
assert.deepEqual(context(), {start:Q, end:7*Q})
assert.equal(sampleOf(), UUID.toString(originalId))
const shifted = await renderClip()
assert.ok(Math.abs(frequency(shifted.frames[0]) - 880) <= 12, 'pitch shift raises the audible frequency by one octave')
await editAudio('stretch', 100, {start:0, end:7*Q})
assert.deepEqual(context(), {start:0, end:7*Q}, 'left edge stretch holds the right edge')
assert.equal(getClip().asPlayModeSignalsmith.unwrap().transpose, 12)
await assert.rejects(applyAudioTransform(service, 'reverse', [getClip()], 1, AbortSignal.abort()), {name:'AbortError'})
assert.equal(samples.size, 1)
await editAudio('reverse', 1)
assert.deepEqual(context(), {start:0, end:7*Q})
const reversedId = sampleOf()
assert.notEqual(reversedId, UUID.toString(originalId))
const reversed = await renderClip()
const rms = (data: Float32Array, start: number, end: number) =>
    Math.sqrt(data.subarray(start, end).reduce((sum, value) => sum + value * value, 0) / (end - start))
assert.ok(rms(reversed.frames[0], 120000, 140000) > 2 * rms(reversed.frames[0], 12000, 24000), 'reverse puts the louder phrase last')
editor.editing.undo()
assert.equal(sampleOf(), UUID.toString(originalId))
assert.equal(getClip().asPlayModeSignalsmith.unwrap().transpose, 12)
editor.editing.redo()
assert.equal(sampleOf(), reversedId)
const reopenedEdit = editor.copy()
assert.equal(UUID.toString(getClip(reopenedEdit).optFile.unwrap().uuid), reversedId)
assert.deepEqual([getClip(reopenedEdit).position, getClip(reopenedEdit).complete], [0, 7*Q])
reopenedEdit.terminate()
editor.terminate()

const {collectScore, exchangeMidi, exportExchange} = await import('../src/flowtu/daw-exchange')
const {exportTracks} = await import('../src/flowtu/work-area-render')
const roundTrip = await Project.loadAnyVersion(env, saved.buffer.slice(0))
const score = collectScore(roundTrip, 3 * Q, exportTracks(roundTrip))
assert.equal(score.meters[0].numerator, 4)
assert.equal(score.tracks[0].notes[0].start, Q)
assert.equal(score.tracks[0].notes[0].pitch, 63)
assert.equal(new TextDecoder().decode(exchangeMidi(score).subarray(0, 4)), 'MThd')
const fetchBefore = globalThis.fetch
let requests = 0
try {
    globalThis.fetch = async (input, init) => {
        assert.equal(input, '/api/e/me/studio/daw-exchange/aaf')
        assert.equal(init?.redirect, 'error')
        assert.equal(init?.method, 'POST')
        requests++
        const zip = await JSZip.loadAsync(await (init?.body as Blob).arrayBuffer(), {checkCRC32:true})
        const manifest = JSON.parse(await zip.file('tracks.json')!.async('string'))
        assert.equal(manifest.tracks.length, 4)
        for (const i of manifest.tracks.keys()) {
            const wav = await zip.file(i + '.wav')!.async('arraybuffer')
            const header = new DataView(wav)
            assert.equal(header.getUint16(20,true), 1, 'PCM samples')
            assert.equal(header.getUint16(22,true), 2, 'stereo channels')
            assert.equal(header.getUint32(24,true), 48000)
            assert.equal(header.getUint16(34,true), 24)
            assert.equal(wav.byteLength, 72000 * 6 + 44, 'tracks are aligned from project zero')
        }
        // Converter test double with the Compound File Binary signature.
        return new Response(new Uint8Array([208,207,17,224,161,177,26,225,1]), {
            headers: {'Content-Type':'application/octet-stream'}
        })
    }
    await assert.rejects(exportExchange(roundTrip, 'QA', 'logic', false, AbortSignal.abort(), () => {}), {name:'AbortError'})
    assert.equal(requests, 0)
    const phases: string[] = []
    const result = await exportExchange(roundTrip, 'QA', 'logic', false, signal, () => {}, phase => phases.push(phase))
    const zip = await JSZip.loadAsync(await result.arrayBuffer(), {checkCRC32:true})
    assert.deepEqual(Object.keys(zip.files), ['QA.aaf','Master.wav','Notes and Tempo.mid','Read me.txt'])
    assert.equal(requests, 1)
    assert.deepEqual(phases, ['converting','packaging'])
    globalThis.fetch = async () => {
        requests++
        return new Response(null, {status:429,headers:{'Retry-After':'7'}})
    }
    await assert.rejects(exportExchange(roundTrip, 'QA', 'protools', false, signal, () => {}), /Try again in 7 seconds/)
    assert.equal(requests, 2, 'a busy converter must not repeat the upload')
} finally {globalThis.fetch = fetchBefore; roundTrip.terminate()}

const {parseDeckTransfer} = await import('../src/flowtu/flowdeck-transfer')
const {deckChanges, reconcileDeck} = await import('../src/flowtu/FlowDeckTransfer')
const handoff = {projectKey:'QA', selected:'node', returnUrl:'/projects/qa#canvas',
    clips:[{id:'a', at:.5, start:.25, end:1.5, sourceEnd:2, track:{label:'Clip', audioUrl:'/qa.wav'}}],
    files:{a:new Blob([new Uint8Array([1])])}}
const origin = 'https://studio.example'
assert.equal(parseDeckTransfer(handoff, origin).returnUrl, origin + '/projects/qa#canvas')
assert.throws(() => parseDeckTransfer({...handoff, returnUrl:'//foreign.example/qa'}, origin), /invalid/)
assert.throws(() => parseDeckTransfer({...handoff, files:{}}, origin), /invalid/)
assert.throws(() => parseDeckTransfer({...handoff, clips:[...handoff.clips, ...handoff.clips]}, origin), /invalid/)
const hostSnapshot = await Project.loadAnyVersion(env, saved.buffer.slice(0))
const hostClip = hostSnapshot.rootBoxAdapter.audioUnits.adapters().flatMap(unit => unit.tracks.values())
    .flatMap(track => track.regions.collection.asArray()).find(region => region.label === 'Recorded')!
assert.ok(hostClip instanceof AudioRegionBoxAdapter)
const hostDeck = parseDeckTransfer({...handoff, preserveStudioEdits:true}, origin)
const anchor = {id:'a', source:'/qa.wav', regionId:UUID.toString(hostClip.uuid),
    sampleId:UUID.toString(sampleId), at:1.5, start:.25, end:1.5, sourceEnd:2}
hostSnapshot.editing.modify(() => hostClip.box.position.setValue(3 * Q))
const reopenedAnchors = await reconcileDeck(hostSnapshot, {} as never, hostDeck, [anchor])
assert.equal(hostClip.position, 3 * Q, 'a source node opening again preserves the local Studio position')
hostSnapshot.editing.modify(() => hostClip.box.delete())
const {changes, regions} = deckChanges(hostSnapshot, reopenedAnchors, true)
assert.deepEqual(changes, [{id:'a', deleted:true}])
assert.deepEqual(await reconcileDeck(hostSnapshot, {} as never, hostDeck, regions), [anchor], 'deleted Studio clip is retained as a deletion')
assert.equal(hostSnapshot.boxGraph.findBox(hostClip.uuid).isEmpty(), true)
hostSnapshot.terminate()
const arrangementProject = Project.fromSkeleton(env, ProjectSkeleton.empty({createDefaultUser:true, createOutputMaximizer:false}))
const arrangementService = {
    sampleService: {importFile: async () => ({...sample, duration:2})},
    sampleManager: {getAudioData: async () => tone}
} as never
const secondClip = {id:'b', at:2, start:0, end:.75, sourceEnd:2, track:{label:'Second', audioUrl:'/second.wav'}}
const arranged = parseDeckTransfer({...handoff, studioScope:['arrangement'],
    clips:[{...handoff.clips[0], end:0}, secondClip], files:{...handoff.files,b:handoff.files.a},
    fullLengthIds:['a']}, origin)
const arrangementAnchors = await reconcileDeck(arrangementProject, arrangementService, arranged, [])
assert.deepEqual(arrangementAnchors.map(({id,at,start,end}) => ({id,at,start,end})), [
    {id:'a', at:.5, start:.25, end:2}, {id:'b', at:2, start:0, end:.75}
])
const moved = parseDeckTransfer({...arranged, clips:[{...arranged.clips[0], at:1}, secondClip]}, origin)
const movedAnchors = await reconcileDeck(arrangementProject, arrangementService, moved, arrangementAnchors)
assert.equal(movedAnchors[0].regionId, arrangementAnchors[0].regionId, 'moving a full-length arrangement clip reuses its sound')
assert.deepEqual(deckChanges(arrangementProject, movedAnchors).changes, [
    {id:'a', at:1, start:.25, end:2}, {id:'b', at:2, start:0, end:.75}
])
assert.deepEqual(parseDeckTransfer({...arranged, studioScope:['node','node','stems']}, origin).studioScope, ['node','node','stems'])
arrangementProject.terminate()
console.log('WORK_AREA_RENDER_OK')
