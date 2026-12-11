import assert from 'node:assert/strict'
Reflect.set(globalThis,'AudioWorkletNode',class {})
const {Snapping}=await import('../src/ui/timeline/Snapping')
const {getFrameRate}=await import('../src/flowtu/time-format')
const range={xToUnit:(x:number)=>x,unitsPerPixel:1} as never
const snapping=new Snapping(range)
const map={ppqnToSeconds:(p:number)=>p<=1920?p/1920:1+(p-1920)/960,secondsToPPQN:(s:number)=>s<=1?s*1920:1920+(s-1)*960}
const binding=snapping.registerTempoMap(map)
snapping.index=snapping.units.findIndex(unit=>unit.name==='10 ms')
assert.equal(snapping.round(1.003*1920),1930)
assert.equal(snapping.floor(1930),1930)
assert.equal(snapping.ceil(1930),1930)
assert.equal(snapping.next(1920),1930)
assert.equal(snapping.previous(1920),1901)
assert.equal(snapping.computeDelta(17,1958,17),1958-17)
snapping.index=snapping.units.findIndex(unit=>unit.name==='1 frame')
snapping.setFrameRate(getFrameRate('25'))
assert.equal(snapping.next(1920),1958)
assert.equal(snapping.previous(1920),1843)
snapping.setFrameRate(getFrameRate('29.97'))
assert.equal(snapping.round(map.secondsToPPQN(1.001)),1921)
assert.equal(snapping.next(1921),1953)
assert.equal(snapping.previous(1921),1858)
snapping.stepFiner();assert.equal(snapping.unit.name,'10 ms')
snapping.stepFiner();assert.equal(snapping.unit.name,'Off')
snapping.stepFiner();assert.equal(snapping.unit.name,'Off')
snapping.stepCoarser();assert.equal(snapping.unit.name,'10 ms')
snapping.stepCoarser();assert.equal(snapping.unit.name,'1 frame')
snapping.enabled=false
assert.equal(snapping.round(1921.3),1921)
assert.equal(snapping.next(1921),1922)
snapping.enabled=true
snapping.index=snapping.units.findIndex(unit=>unit.name==='1/4')
assert.equal(snapping.round(1000),960)
assert.equal(snapping.next(960),1920)

const {Project, AudioContentFactory} = await import('@opendaw/studio-core')
const {ProjectSkeleton, InstrumentFactories, AudioRegionBoxAdapter, NoteRegionBoxAdapter} = await import('@opendaw/studio-adapters')
const {Option, Terminable, UUID} = await import('@opendaw/lib-std')
const {AudioFileBox} = await import('@opendaw/studio-boxes')
const {clipDragSnap, locatorSnap} = await import('../src/ui/timeline/AudioClipSnap')
const env = {
    audioContext: {currentTime: 0, sampleRate: 48000,
        createGain: () => ({connect() {}, disconnect() {}, gain: {value: 1}}),
        createStereoPanner: () => ({connect() {}, disconnect() {}, pan: {value: 0}})},
    sampleManager: {getOrCreate: (uuid: unknown) => ({
        data: Option.None, peaks: Option.None, uuid, state: {type: 'idle'}, invalidate() {}, subscribe: () => Terminable.Empty
    }), register: () => Terminable.Empty}
} as never
const project = Project.fromSkeleton(env, ProjectSkeleton.empty({createDefaultUser: true, createOutputMaximizer: false}))
const {audio, midi} = project.editing.modify(() => {
    const audioTrack = project.api.createInstrument(InstrumentFactories.Tape).trackBox
    const midiTrack = project.api.createInstrument(InstrumentFactories.Vaporisateur).trackBox
    const file = AudioFileBox.create(project.boxGraph, UUID.generate(), box => box.endInSeconds.setValue(1))
    const audioBox = AudioContentFactory.createNotStretchedRegion({
        boxGraph: project.boxGraph, targetTrack: audioTrack, audioFileBox: file,
        sample: {name: 'Snap audio', duration: 1, bpm: 0} as never, position: 20000
    })
    const noteBox = project.api.createNoteRegion({trackBox: midiTrack, position: 9001, duration: 480, name: 'Snap MIDI'})
    return {audio: project.boxAdapters.adapterFor(audioBox, AudioRegionBoxAdapter),
        midi: project.boxAdapters.adapterFor(noteBox, NoteRegionBoxAdapter)}
}, true).unwrap()
const moveAudio = clipDragSnap(project, snapping, [audio], audio, 'move', audio.position)
const moveMidi = clipDragSnap(project, snapping, [midi], midi, 'move', midi.position)
const snapRange = locatorSnap(project, snapping)
const nearMidi = midi.position + 3, nearAudio = audio.position - 3
snapping.target = 'edges'
assert.equal(audio.position + moveAudio(nearMidi), midi.position)
assert.equal(midi.position + moveMidi(nearAudio), audio.position)
assert.equal(snapRange(nearMidi, false), midi.position)
assert.equal(snapRange(midi.position + 10, false), midi.position + 10)
assert.equal(snapRange(nearMidi, true), nearMidi)
assert.equal(snapping.guide.getValue(), null)
snapping.target = 'both'
assert.equal(audio.position + moveAudio(nearMidi), midi.position)
assert.equal(snapRange(1000, false), 960)
snapping.target = 'grid'
assert.equal(snapRange(nearMidi, false), snapping.round(nearMidi))
assert.equal(moveMidi(nearAudio), snapping.computeDelta(midi.position, nearAudio, midi.position))
snapping.enabled = false
assert.equal(audio.position + moveAudio(nearMidi), nearMidi)
assert.equal(snapRange(nearMidi, false), nearMidi)

binding.terminate();snapping.terminate()
console.log('TIME_SNAP_OK')
