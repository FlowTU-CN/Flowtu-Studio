import {tr as t} from './studio-language'
// Adapted from the editable FlowTU Studio Beta interchange sources.
// Read the actual media format and frame count. Renderers can append a partial block
// past the arrangement end, and original samples can be mono or use a different rate.
async function waveFormat(blob, label, signal) {
  if (!(blob instanceof Blob) || blob.size < 44) throw Error(t('Missing WAV audio: {0}', label))
  async function header(offset, bytes) {
    signal.throwIfAborted()
    return new DataView(await blob.slice(offset, offset + bytes).arrayBuffer())
  }
  const riff = await header(0, 12)
  if (riff.getUint32(0) !== 0x52494646 || riff.getUint32(8) !== 0x57415645)
    throw Error(t('Invalid WAV header: {0}', label))
  let channels, sampleRate, blockAlign, dataSize
  for (let offset = 12; offset + 8 <= blob.size; ) {
    const chunk = await header(offset, 24)
    const type = chunk.getUint32(0), length = chunk.getUint32(4, true)
    if (offset + 8 + length > blob.size) throw Error(t('Incomplete WAV file: {0}', label))
    if (type === 0x666d7420 && length >= 16) {
      channels = chunk.getUint16(10, true)
      sampleRate = chunk.getUint32(12, true)
      blockAlign = chunk.getUint16(20, true)
    }
    if (type === 0x64617461) dataSize = length
    if (channels && sampleRate && blockAlign && dataSize > 0 && dataSize % blockAlign === 0)
      return { channels, sampleRate, duration: dataSize / blockAlign / sampleRate }
    offset += 8 + length + (length & 1)
  }
  throw Error(t('No valid audio samples in WAV file: {0}', label))
}

function mediaName(label) {
  return String(label || 'Audio').normalize('NFC').replace(/\.[a-z0-9]{1,5}$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 72) || 'Audio'
}

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0)
  return value >>> 0
})
const knownCrc = new WeakMap()
async function fileCrc(blob, signal) {
  if (knownCrc.has(blob)) return knownCrc.get(blob)
  let value = 0xffffffff
  const blockSize = 2 * 1024 * 1024
  for (let offset = 0; offset < blob.size; offset += blockSize) {
    signal.throwIfAborted()
    const block = new Uint8Array(await blob.slice(offset, offset + blockSize).arrayBuffer())
    for (let i = 0; i < block.length; i++) value = crcTable[(value ^ block[i]) & 255] ^ (value >>> 8)
  }
  const checksum = (value ^ 0xffffffff) >>> 0
  knownCrc.set(blob, checksum)
  return checksum
}

// Classic STORE ZIP. Keep the immutable media Blobs as parts of the result.
// The local header includes the CRC and both lengths, as required by older Cubase versions.
export async function storeProjectFiles(files, signal) {
  const parts = [], directory = []
  const encoder = new TextEncoder()
  const now = new Date()
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >>> 1)
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  let offset = 0, directorySize = 0
  for (const [path, data] of files) {
    signal.throwIfAborted()
    const blob = data instanceof Blob ? data : new Blob([data])
    const name = encoder.encode(path)
    const recordSize = 30 + name.length + blob.size
    const entrySize = 46 + name.length
    if (name.length > 65535 || directory.length >= 65534 ||
        offset + recordSize + directorySize + entrySize + 22 >= 0xffffffff)
      throw Error(t('Export exceeds the ZIP size limit.'))
    const crc = await fileCrc(blob, signal)
    const local = new Uint8Array(30 + name.length)
    const l = new DataView(local.buffer)
    l.setUint32(0, 0x04034b50, true)
    l.setUint16(4, 20, true)     // minimum ZIP version
    l.setUint16(6, 0x0800, true) // UTF-8 names
    l.setUint16(10, dosTime, true)
    l.setUint16(12, dosDate, true)
    l.setUint32(14, crc, true)
    l.setUint32(18, blob.size, true)
    l.setUint32(22, blob.size, true)
    l.setUint16(26, name.length, true)
    local.set(name, 30)
    parts.push(local, blob)
    const central = new Uint8Array(entrySize)
    const c = new DataView(central.buffer)
    c.setUint32(0, 0x02014b50, true)
    c.setUint16(4, 20, true)
    central.set(local.subarray(4, 30), 6) // version through extra-field length
    c.setUint32(42, offset, true)
    central.set(name, 46)
    directory.push(central)
    offset += recordSize
    directorySize += entrySize
  }
  signal.throwIfAborted()
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, directory.length, true)
  end.setUint16(10, directory.length, true)
  end.setUint32(12, directorySize, true)
  end.setUint32(16, offset, true)
  return new Blob([...parts, ...directory, end], { type: 'application/zip' })
}

export async function cubaseProject(exchange, signal, onMedia) {
  const { score, name, tracks, master, cubaseClips } = exchange
  const doc = document.implementation.createDocument(null, 'Project')
  function add(parent, tag, attrs = {}) {
    const element = doc.createElement(tag)
    for (const [key, value] of Object.entries(attrs)) {
      if (value != null) element.setAttribute(key, String(value))
    }
    parent.appendChild(element)
    return element
  }
  const root = doc.documentElement
  root.setAttribute('version', '1.0')
  add(root, 'Application', { name: 'FlowTU Studio', version: '1.0' })
  const transport = add(root, 'Transport')
  const initialMeter = score.meters[0] ?? { numerator: 4, denominator: 4 }
  add(transport, 'Tempo', { id: 'tempo', value: score.tempos[0]?.bpm ?? 120, unit: 'bpm' })
  add(transport, 'TimeSignature', { id: 'meter', numerator: initialMeter.numerator, denominator: initialMeter.denominator })
  const structure = add(root, 'Structure')
  const arrangement = add(root, 'Arrangement', { id: 'arrangement' })
  const lanes = add(arrangement, 'Lanes', { timeUnit: 'beats', id: 'timeline' })
  let serial = 0
  const id = () => 'id' + ++serial
  function track(label, contentType, muted, { volume = 1, pan = .5, masterChannel = false, color } = {}) {
    const trackId = id()
    const t = add(structure, 'Track', { id: trackId, name: label, contentType, loaded: true, color })
    const c = add(t, 'Channel', { id: masterChannel ? 'output' : id(), audioChannels: 2, solo: false,
      role: masterChannel ? 'master' : 'regular', destination: masterChannel ? undefined : 'output' })
    add(c, 'Mute', { id: id(), name: 'Mute', value: muted })
    add(c, 'Pan', { id: id(), name: 'Pan', value: pan, min: 0, max: 1, unit: 'normalized' })
    add(c, 'Volume', { id: id(), name: 'Volume', value: volume, min: 0, max: Math.max(2, volume), unit: 'linear' })
    return add(add(lanes, 'Lanes', { id: id(), track: trackId }), 'Clips', { id: id(), timeUnit: 'beats' })
  }

  const media = new Map()
  const sources = new Map()
  let totalBytes = 0
  async function embed(path, wav) {
    const format = await waveFormat(wav, path, signal)
    totalBytes += wav.size
    if (totalBytes >= 2 ** 31 - 65536) throw Error(t('Audio in this Cubase project exceeds 2 GiB.'))
    media.set(path, wav)
    return { ...format, path }
  }
  for (const source of cubaseClips?.sources ?? []) {
    const number = String(sources.size + 1).padStart(3, '0')
    sources.set(source.id, await embed('Audio/Source-' + number + '-' + mediaName(source.name) + '.wav', source.wav))
  }
  function addAudio(parent, file, algorithm) {
    const audio = add(parent, 'Audio', { id: id(), algorithm, channels: file.channels, sampleRate: file.sampleRate,
      duration: file.duration, timeUnit: 'seconds' })
    add(audio, 'File', { path: file.path, external: false })
  }
  const edits = cubaseClips?.audioTracks ?? []
  const noteTracks = cubaseClips?.noteTracks ?? []
  function rowIndex(lane) {
    if (lane.rowIndex != null) return lane.rowIndex
    return tracks.findIndex(row => row.unit === lane.unit && (!row.lanes || row.lanes.includes(lane.lane ?? lane.lanes?.[0])))
  }
  const printedRows = new Set(edits.filter(t => t.printPreferred).map(rowIndex))
  // An instrument print carries the Studio sound. Mixed units must likewise play
  // through their print, otherwise the instrument part would disappear.
  const noteRows = new Set(noteTracks.filter(t => t.clips.length).map(rowIndex))
  const editableRows = new Set()
  for (const lane of edits) {
    if (!lane.clips.length) continue
    const row = rowIndex(lane)
    const usePrint = row >= 0 && (printedRows.has(row) || noteRows.has(row))
    if (!usePrint) editableRows.add(row)
    const clips = track(usePrint ? lane.name + ' · Edits' : lane.name, 'audio', usePrint || !!lane.muted, lane)
    const absoluteTime = lane.clips.every(item => !item.warps?.length &&
      Number.isFinite(item.startSeconds) && Number.isFinite(item.durationSeconds))
    if (absoluteTime) clips.setAttribute('timeUnit', 'seconds')
    for (const item of lane.clips) {
      signal.throwIfAborted()
      const file = sources.get(item.sourceId)
      if (!file) throw Error(t('Missing clip source: {0}', item.name))
      const warped = item.warps?.length >= 2
      const clip = add(clips, 'Clip', { name: item.name, color: item.color,
        time: absoluteTime ? item.startSeconds : item.time, duration: absoluteTime ? item.durationSeconds : item.duration,
        enable: item.enabled, contentTimeUnit: warped ? 'beats' : 'seconds',
        playStart: warped ? 0 : item.sourceOffset,
        playStop: warped ? item.duration : (item.loopEnd == null && Number.isFinite(item.durationSeconds)
          ? item.sourceOffset + item.durationSeconds : undefined),
        loopStart: item.loopStart, loopEnd: item.loopEnd,
        fadeTimeUnit: 'seconds', fadeInTime: item.fadeIn, fadeOutTime: item.fadeOut })
      const hasGain = Number.isFinite(item.gain) && item.gain !== 1
      const content = hasGain ? add(clip, 'Lanes', { id: id() }) : clip
      if (warped) {
        const warps = add(content, 'Warps', { id: id(), timeUnit: 'beats', contentTimeUnit: 'seconds' })
        addAudio(warps, file, 'stretch')
        for (const point of item.warps) add(warps, 'Warp', { time: point.beat, contentTime: point.seconds })
      } else {
        addAudio(content, file, 'raw')
      }
      if (hasGain) {
        const gain = add(content, 'Points', { id: id(), unit: 'linear' })
        add(gain, 'Target', { expression: 'gain' })
        add(gain, 'RealPoint', { time: 0, value: item.gain, interpolation: 'hold' })
      }
    }
  }

  // Keep actual elapsed time for prints, independent of how a host reads musical tempo.
  for (const [index, item] of [...tracks, { name: 'Master · Reference', wav: master, reference: true }].entries()) {
    const reference = !!item.reference || editableRows.has(index)
    const label = reference && !item.reference ? item.name + ' · Mix reference' : item.name
    const path = item.reference ? 'Audio/Master.wav' :
      'Audio/Print-' + String(index + 1).padStart(3, '0') + '-' + mediaName(item.name) + '.wav'
    const file = await embed(path, item.wav)
    const clips = track(label, 'audio', reference)
    clips.setAttribute('timeUnit', 'seconds')
    const duration = Math.min(exchange.durationSeconds, file.duration)
    const clip = add(clips, 'Clip', { name: label, time: 0, duration, playStart: 0, playStop: duration, contentTimeUnit: 'seconds' })
    addAudio(clip, file, 'raw')
  }

  for (const voice of noteTracks) {
    if (!voice.clips.length) continue
    const clips = track(voice.name + ' · MIDI', 'notes', true, { color: voice.color })
    for (const item of voice.clips) {
      const clip = add(clips, 'Clip', { name: item.name, color: item.color, time: item.time,
        duration: item.duration, contentTimeUnit: 'beats', playStart: item.playStart ?? 0,
        playStop: item.playStop ?? (item.loopEnd == null ? (item.playStart ?? 0) + item.duration : undefined),
        loopStart: item.loopStart, loopEnd: item.loopEnd, enable: item.enabled })
      const notes = add(clip, 'Notes', { id: id(), timeUnit: 'beats' })
      for (const note of item.notes) add(notes, 'Note', { time: note.time, duration: note.duration,
        channel: note.channel, key: note.key, vel: note.velocity })
    }
  }
  for (const voice of score.tracks) {
    if (noteRows.has(rowIndex(voice)) || !voice.notes.length) continue
    const clips = track(voice.name + ' · MIDI', 'notes', true)
    const clip = add(clips, 'Clip', { name: voice.name, time: 0, duration: score.endTick / score.ppq, contentTimeUnit: 'beats' })
    const notes = add(clip, 'Notes', { id: id(), timeUnit: 'beats' })
    for (const note of voice.notes) {
      add(notes, 'Note', { time: note.start / score.ppq, duration: (note.end - note.start) / score.ppq,
        channel: voice.isDrum ? 9 : 0, key: note.pitch, vel: note.velocity / 127 })
    }
  }
  track('Master', 'audio notes', false, { masterChannel: true })
  if (score.tempos.length > 1) {
    const automation = add(arrangement, 'TempoAutomation', { timeUnit: 'beats', unit: 'bpm' })
    add(automation, 'Target', { parameter: 'tempo' })
    for (const point of score.tempos) add(automation, 'RealPoint', { time: point.tick / score.ppq, value: point.bpm, interpolation: 'hold' })
  }
  if (score.meters.length > 1) {
    const automation = add(arrangement, 'TimeSignatureAutomation', { timeUnit: 'beats' })
    add(automation, 'Target', { parameter: 'meter' })
    for (const point of score.meters) add(automation, 'TimeSignaturePoint', {
      time: point.tick / score.ppq, numerator: point.numerator, denominator: point.denominator })
  }
  const metadata = document.implementation.createDocument(null, 'MetaData')
  const title = metadata.createElement('Title')
  title.textContent = name
  metadata.documentElement.appendChild(title)
  const serialize = node => '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(node)
  for (const [path, wav] of media) onMedia?.(path, wav)
  return storeProjectFiles([['project.xml', serialize(doc)], ['metadata.xml', serialize(metadata)], ...media], signal)
}
