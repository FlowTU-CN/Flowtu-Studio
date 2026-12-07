import {tr as t} from './studio-language'
import {LoopableRegion, PPQN, WavFile} from '@opendaw/lib-dsp'
import {UUID} from '@opendaw/lib-std'
// Adapted from the editable FlowTU Studio Beta interchange sources.
// openDAW stores arrangement positions in 960 pulses per quarter note. Source
// offsets and decoded file lengths are always in seconds, including in beat mode.
const ppq = PPQN.Quarter
const toGain = db => 10 ** (db / 20)

function clipInfo(region, start, end, map) {
  return {
    name: region.box.label.getValue(),
    enabled: !region.mute,
    time: start / ppq,
    duration: (end - start) / ppq,
    startSeconds: map.ppqnToSeconds(start),
    durationSeconds: map.intervalToSeconds(start, end)
  }
}

function notesFor(region, map, channel) {
  const clip = clipInfo(region, region.position, region.complete, map)
  clip.playStart = region.loopOffset / ppq
  if (region.loopDuration > 0 && region.loopOffset + region.duration > region.loopDuration) {
    clip.loopStart = 0
    clip.loopEnd = region.loopDuration / ppq
  }
  // Keep the entire collection so a leading/trailing trim can be opened in Cubase.
  clip.notes = []
  for (const note of region.optCollection.unwrapOrNull()?.events.asArray() ?? []) {
    if (!note.velocity || !note.chance) continue
    const count = note.playCount
    for (let hit = 0; hit < count; hit++) {
      const start = Math.floor(note.computeCurveValue(hit / count) * note.duration)
      const end = Math.floor(note.computeCurveValue((hit + 1) / count) * note.duration)
      if (end > start) clip.notes.push({
        time: (note.position + start) / ppq, duration: (end - start) / ppq,
        key: Math.max(0, Math.min(127, Math.round(note.pitch))), velocity: note.velocity, channel
      })
    }
  }
  return clip
}

function warpSeconds(markers, tick) {
  const index = Math.max(0, Math.min(markers.length() - 2, markers.floorLastIndex(tick)))
  const points = markers.asArray()
  const left = points[index], right = points[index + 1]
  return left.seconds + (right.seconds - left.seconds) * (tick - left.position) / (right.position - left.position)
}

function audioFor(region, sourceId, map, hasTempoAutomation) {
  const file = region.optFile.unwrap()
  const offset = file.startInSeconds + region.waveformOffset.getValue()
  const gain = toGain(region.gain.getValue())
  const markers = region.optWarpMarkers.unwrapOrNull()
  const fades = region.fading
  function clipAt(start, end) {
    const clip = clipInfo(region, start, end, map)
    clip.sourceId = sourceId
    clip.gain = gain
    clip.fadeIn = start === region.position ? map.intervalToSeconds(start, Math.min(end, start + fades.in)) : 0
    clip.fadeOut = end === region.complete ? map.intervalToSeconds(Math.max(start, end - fades.out), end) : 0
    return clip
  }
  // An ordinary source loop is one editable event. Where tempo changes make
  // successive passes different lengths in seconds, their individual edges matter.
  if (region.isPlayModeNoStretch && region.loopDuration > 0 &&
      region.loopOffset + region.duration > region.loopDuration + 1e-7) {
    const passes = LoopableRegion.locateLoops(region, region.position, region.complete)
    const first = passes.next().value
    const period = map.intervalToSeconds(first.rawStart, first.rawEnd)
    let uniform = true
    if (hasTempoAutomation) {
      for (const pass of passes) {
        if (Math.abs(map.intervalToSeconds(pass.rawStart, pass.rawEnd) - period) > 1e-7) {
          uniform = false
          break
        }
      }
    }
    if (uniform) {
      const clip = clipAt(region.position, region.complete)
      clip.sourceOffset = offset + map.intervalToSeconds(first.rawStart, region.position)
      clip.loopStart = offset
      clip.loopEnd = offset + period
      return [clip]
    }
  }
  const clips = []
  for (const pass of LoopableRegion.locateLoops(region, region.position, region.complete)) {
    const start = pass.resultStart, end = pass.resultEnd
    const clip = clipAt(start, end)
    if (markers && markers.length() >= 2) {
      const left = start - pass.rawStart, right = end - pass.rawStart
      const points = [{ beat: 0, seconds: offset + warpSeconds(markers, left) }]
      for (const mark of markers.iterateFrom(left)) {
        if (mark.position >= right) break
        if (mark.position > left) points.push({ beat: (mark.position - left) / ppq, seconds: offset + mark.seconds })
      }
      points.push({ beat: (end - start) / ppq, seconds: offset + warpSeconds(markers, right) })
      clip.warps = points
      clip.sourceOffset = points[0].seconds
    } else {
      clip.sourceOffset = offset + map.intervalToSeconds(pass.rawStart, start)
    }
    clips.push(clip)
  }
  return clips
}

async function readSource(project, file, signal, availableBytes) {
  const pcm = file.data.unwrapOrNull() ?? await project.sampleManager.getAudioData(file.uuid)
  signal.throwIfAborted()
  if (!Number.isSafeInteger(pcm.numberOfFrames) || pcm.numberOfFrames < 1 ||
      !(pcm.sampleRate > 0) || !pcm.frames.length || !pcm.frames.every(ch => ch.length >= pcm.numberOfFrames)) {
    throw Error(t('Cannot decode source audio: {0}', file.fileName))
  }
  if (44 + pcm.numberOfFrames * pcm.frames.length * 4 >= availableBytes) {
    throw Error(t('Source audio and track renders exceed the 2 GiB Cubase export limit.'))
  }
  // Reuse the complete decoded source, including material outside all current
  // clip edges. Float PCM preserves its samples when the source has 32-bit audio.
  return {
    id: UUID.toString(file.uuid), name: file.fileName,
    wav: new Blob([WavFile.encodeFloats(pcm)], { type: 'audio/wav' }),
    channels: pcm.frames.length, sampleRate: pcm.sampleRate, duration: pcm.numberOfFrames / pcm.sampleRate
  }
}

export async function collectCubaseClips(project, rows, signal, renderedBytes = 0) {
  const audioTracks = [], noteTracks = [], sources = new Map()
  const units = project.rootBoxAdapter.audioUnits.adapters()
  const solo = units.some(unit => unit.isInstrument && unit.box.solo.getValue())
  const hasTempoAutomation = project.timelineBoxAdapter.box.tempoTrack.enabled.getValue()
  const byId = new Map(units.map(unit => [UUID.toString(unit.uuid), unit]))
  let availableBytes = 2 ** 31 - 65536 - renderedBytes
  for (const [rowIndex, row] of rows.entries()) {
    const unit = byId.get(row.unit)
    const preset = unit.input.adapter().unwrapOrNull()
    const isDrum = preset?.soundfont?.unwrapOrNull?.()?.presets?.[preset.presetIndex]?.header.bank === 128
    const hasProcessing = unit.audioEffects.unwrapOrNull()?.adapters().some(effect => effect.enabledField.getValue()) ||
      unit.auxSends.adapters().length > 0
    for (const lane of unit.tracks.values()) {
      const laneId = UUID.toString(lane.uuid)
      const index = row.lanes.indexOf(laneId)
      if (index < 0) continue
      const common = {
        unit: row.unit, lane: laneId, rowIndex, name: index === 0 ? row.name : row.name + ' (' + (index + 1) + ')',
        muted: unit.box.mute.getValue() || (solo && !unit.box.solo.getValue()) || !lane.enabled.getValue(),
        volume: toGain(unit.box.volume.getValue()), pan: (unit.box.panning.getValue() + 1) / 2
      }
      const audio = { ...common, clips: [], printPreferred: !!hasProcessing }, midi = { ...common, clips: [] }
      for (const region of lane.regions.collection.asArray()) {
        signal.throwIfAborted()
        if (!(region.duration > 0)) continue
        if (region.isNoteRegion()) {
          midi.clips.push(notesFor(region, project.tempoMap, isDrum ? 9 : 0))
          continue
        }
        if (!region.isAudioRegion()) continue
        const file = region.optFile.unwrapOrNull()
        if (!file) throw Error(t('Missing clip source: {0}', region.box.label.getValue() || common.name))
        const id = UUID.toString(file.uuid)
        if (!sources.has(id)) {
          const source = await readSource(project, file, signal, availableBytes)
          sources.set(id, source)
          availableBytes -= source.wav.size
        }
        const clips = audioFor(region, id, project.tempoMap, hasTempoAutomation)
        for (const clip of clips) audio.clips.push(clip)
        // DAWs differ in warp algorithms, fade curves and expression handling.
        // Preserve Studio's playback using its print when those controls matter.
        if (!region.isPlayModeNoStretch || region.gain.getValue() !== 0 || region.fading.hasFading ||
            region.optCollection.unwrapOrNull()?.events.length() || !clips.length ||
            clips.some(c => c.sourceOffset < 0 || c.loopStart < 0 ||
              (c.loopEnd ?? c.sourceOffset + c.durationSeconds) > file.endInSeconds + 1 / sources.get(id).sampleRate)) {
          audio.printPreferred = true
        }
      }
      if (audio.clips.length) audioTracks.push(audio)
      if (midi.clips.length) noteTracks.push(midi)
    }
  }
  return { audioTracks, noteTracks, sources: [...sources.values()] }
}
