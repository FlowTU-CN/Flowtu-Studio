// Migrated from FlowTU Studio Beta 1.0.0-beta.1; native dependencies are supplied by analysis-native.ts.
import { t } from '../analysis-language.ts'
// Standard MIDI files use the same 960 PPQ grid as Studio. Include the project
// lead-in so individual stems can all be dropped at bar 1 in another DAW.
const PPQ = 960
const utf8 = new TextEncoder()
const nameBytes = value => {
  const text = utf8.encode(value)
  return [0xff, 0x03, ...variableLength(text.length), ...text]
}

function variableLength(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 0x0fffffff) {
    throw new Error(t('MIDI event position exceeds the file limit.'))
  }
  const bytes = [value & 127]
  while ((value = Math.floor(value / 128)) > 0) bytes.unshift(0x80 | (value & 127))
  return bytes
}

function chunk(bytes) {
  const n = bytes.length
  return [new Uint8Array([77, 84, 114, 107, n >>> 24, n >>> 16, n >>> 8, n]), new Uint8Array(bytes)]
}

function midiPart(track, channel, port, tickAt) {
  const events = []
  for (const [id, note] of track.notes.entries()) {
    const start = tickAt(note.start)
    const end = Math.max(start + 1, tickAt(note.start + note.duration))
    events.push({ id, at: start, on: true, pitch: note.pitch, velocity: note.velocity })
    events.push({ id, at: end, on: false, pitch: note.pitch, velocity: 0 })
  }
  events.sort((a, b) => a.at - b.at || Number(a.on) - Number(b.on))
  const bytes = [0, ...nameBytes(track.name), 0, 0xff, 0x21, 1, port,
                 0, 0xc0 | channel, track.program]
  let last = 0
  for (const event of events) {
    bytes.push(...variableLength(event.at - last), (event.on ? 0x90 : 0x80) | channel, event.pitch, event.velocity)
    last = event.at
  }
  bytes.push(0, 0xff, 0x2f, 0)
  return { chunks: chunk(bytes), ticks: events.map(event => event.at), endOrder: nestedNoteEnds(events) }
}

// SMF note-offs identify a pitch, not a particular sounding copy of it. Studio's
// reader pairs them FIFO. Remember which releases belong to nested unisons so
// importing our own files can recover their exact durations from the MIDI ticks.
function nestedNoteEnds(events) {
  const pending = new Map(), decodedOrder = [], releaseIndex = []
  for (const event of events) {
    if (event.on) {
      if (!pending.has(event.pitch)) pending.set(event.pitch, [])
      pending.get(event.pitch).push(event.id)
    } else {
      releaseIndex[event.id] = decodedOrder.length
      decodedOrder.push(pending.get(event.pitch).shift())
    }
  }
  const order = new Map()
  decodedOrder.forEach((id, index) => {
    if (releaseIndex[id] !== index) order.set(index, releaseIndex[id])
  })
  return order
}

function tempoTrack(tempoMap, ticks) {
  // A MIDI tempo event is stepped. Use the elapsed project time between note
  // boundaries to represent even a curved tempo ramp at the actual note times.
  const ordered = [...ticks].sort((a, b) => a - b)
  const bytes = [0, ...nameBytes('Tempo')]
  let last = 0, previous = -1
  for (let i = 0; i < ordered.length; i++) {
    const at = ordered[i], next = ordered[i + 1]
    const us = Math.max(1, Math.min(0xffffff, Math.round(next !== undefined
      ? (tempoMap.ppqnToSeconds(next) - tempoMap.ppqnToSeconds(at)) * 1000000 * PPQ / (next - at)
      : 60000000 / tempoMap.getTempoAt(at))))
    if (us !== previous) {
      bytes.push(...variableLength(at - last), 0xff, 0x51, 3, us >>> 16, us >>> 8 & 255, us & 255)
      previous = us
      last = at
    }
  }
  bytes.push(0, 0xff, 0x2f, 0)
  return chunk(bytes)
}

export function midiFiles({ anchor, name, tracks, tempoMap }) {
  const anchorSeconds = tempoMap.ppqnToSeconds(anchor)
  const tickAt = seconds => Math.max(0, Math.round(tempoMap.secondsToPPQN(anchorSeconds + seconds)))
  const ticks = new Set([0, Math.max(0, Math.round(anchor))])
  let melodic = 0, drums = 0
  const parts = tracks.map(track => {
    const voice = track.isDrum ? drums++ : melodic++
    const channel = track.isDrum ? 9 : voice % 15 + (voice % 15 >= 9 ? 1 : 0)
    const part = midiPart(track, channel, track.isDrum ? voice : Math.floor(voice / 15), tickAt)
    for (const tick of part.ticks) ticks.add(tick)
    return part
  })
  const tempo = tempoTrack(tempoMap, ticks)
  function file(instruments) {
    const count = instruments.length + 1
    const header = new Uint8Array([77, 84, 104, 100, 0, 0, 0, 6, 0, 1, count >>> 8, count & 255, PPQ >>> 8, PPQ & 255])
    return new Blob([header, ...tempo, ...instruments.flat()], { type: 'audio/midi' })
  }
  const safe = s => s.replace(/[/\\:*?"<>|\x00-\x1f]/g, '_').trim().slice(0, 100) || 'MIDI'
  return {
    name: safe(name), merged: file(parts.map(part => part.chunks)),
    stems: parts.map((part, i) => ({
      name: String(i + 1).padStart(2, '0') + '-' + safe(tracks[i].name) + '.mid', file: file([part.chunks]),
      voiceName: tracks[i].name, program: tracks[i].program, isDrum: tracks[i].isDrum,
      noteCount: tracks[i].notes.length, endOrder: part.endOrder,
    })),
  }
}

async function stemArchive(files, Zip) {
  if (!files.archive) {
    const zip = new Zip()
    for (const part of files.stems) zip.file(part.name, await part.file.arrayBuffer())
    files.archive = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 3 } })
  }
  return files.archive
}

/** Read the generated .mid files through Studio's own MIDI importer.
 * Files have absolute song ticks. Note regions have their own source anchor,
 * so subtract that anchor exactly once, preserving every voice's leading rest.
 */
export async function unpackMidiStems(files, { Zip, readMidi, anchor, durationTicks }) {
  const blob = await stemArchive(files, Zip)
  const archive = await Zip.loadAsync(await blob.arrayBuffer(), { checkCRC32: true })
  const voices = []
  for (const part of files.stems) {
    const entry = archive.file(part.name)
    if (!entry) throw new Error(t('Missing file in MIDI archive: {0}', part.name))
    const parsed = readMidi(await entry.async('arraybuffer'))
    if (parsed.notes.length !== part.noteCount) throw new Error(t('MIDI note count mismatch: {0}', part.name))
    const notes = parsed.notes.map((note, index) => {
      const position = note.position - anchor
      const release = parsed.notes[part.endOrder.get(index) ?? index]
      const duration = release.position + release.duration - note.position
      if (release.pitch !== note.pitch || !Number.isSafeInteger(position) || !Number.isSafeInteger(duration) ||
          position < 0 || duration < 1 || position + duration > durationTicks) {
        throw new Error(t('MIDI notes outside source clip: {0}', part.name))
      }
      return { ...note, position, duration }
    })
    voices.push({ name: part.voiceName, program: part.program, isDrum: part.isDrum, notes })
  }
  return voices
}

export async function downloadMidi(data, split = false) {
  const files = data.files ?? midiFiles(data)
  const blob = split ? await stemArchive(files, data.Zip) : files.merged
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = files.name + (split ? '-MIDI.zip' : '.mid')
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
