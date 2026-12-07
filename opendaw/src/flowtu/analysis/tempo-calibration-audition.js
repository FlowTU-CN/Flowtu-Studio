// Migrated from FlowTU Studio Beta 1.0.0-beta.1; native dependencies are supplied by analysis-native.ts.
// Play both renders at unity gain. The shared playhead is in source seconds;
// the selected version maps those seconds into its own musical time.
export function auditionPlayer(onUpdate, onError) {
  let context, source, timer, startTime = 0, offset = 0, cursor = 0, clickIndex = 0
  let choice = 'A', clicksOn = true, generation = 0
  let versions = {}
  const buffers = new WeakMap()
  const ticking = new Set()
  const identity = t => t
  const version = () => versions[choice]
  const sourcePosition = () => {
    if (!source) return cursor
    const at = Math.min(version().duration, offset + Math.max(0, context.currentTime - startTime))
    return version().toSource(at)
  }
  function stop() {
    cursor = sourcePosition()
    generation++
    clearInterval(timer)
    if (source) {
      source.onended = null
      source.stop()
      source.disconnect()
      source = undefined
    }
    for (const tick of ticking) { tick.stop(); tick.disconnect() }
    ticking.clear()
    onUpdate(cursor, false, choice)
  }
  function scheduleClicks() {
    if (!source || !clicksOn) return
    const clicks = version().clicks
    const elapsed = context.currentTime - startTime + offset
    while (clickIndex < clicks.length && clicks[clickIndex].time <= elapsed + 0.13) {
      const { time, accent } = clicks[clickIndex++]
      if (time < elapsed - 0.012) continue
      const when = Math.max(context.currentTime, startTime + time - offset)
      const osc = context.createOscillator(), gain = context.createGain()
      osc.frequency.value = accent ? 1450 : 920
      gain.gain.setValueAtTime(0.0001, when)
      gain.gain.exponentialRampToValueAtTime(accent ? 0.22 : 0.14, when + 0.002)
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.04)
      osc.connect(gain).connect(context.destination)
      ticking.add(osc)
      osc.onended = () => { ticking.delete(osc); osc.disconnect(); gain.disconnect() }
      osc.start(when)
      osc.stop(when + 0.045)
    }
  }
  async function play() {
    if (!version()) return
    stop()
    const job = generation, v = version()
    try {
      context ??= new AudioContext()
      await context.resume()
      if (job !== generation) return
      let buffer = buffers.get(v.audio)
      if (!buffer) {
        const audio = v.audio
        buffer = context.createBuffer(audio.frames.length, audio.numberOfFrames, audio.sampleRate)
        audio.frames.forEach((channel, i) => buffer.getChannelData(i).set(channel.subarray(0, buffer.length)))
        buffers.set(audio, buffer)
      }
      offset = Math.max(0, v.fromSource(cursor))
      if (offset >= buffer.duration - 0.01) { cursor = 0; offset = 0 }
      clickIndex = v.clicks.findIndex(click => click.time >= offset - 0.001)
      if (clickIndex === -1) clickIndex = v.clicks.length
      startTime = context.currentTime + 0.015
      source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      source.onended = () => { stop(); cursor = 0; onUpdate(cursor, false, choice) }
      source.start(startTime, offset)
      scheduleClicks()
      timer = setInterval(() => { scheduleClicks(); onUpdate(sourcePosition(), true, choice) }, 45)
      onUpdate(cursor, true, choice)
    } catch (error) { if (job === generation) { stop(); onError(error) } }
  }
  function change(action) {
    const running = !!source
    stop()
    action()
    if (running) void play()
    else onUpdate(cursor, false, choice)
  }
  return {
    setOriginal(audio, clicks) {
      stop()
      versions.A = { audio, clicks, duration: audio.numberOfFrames / audio.sampleRate, fromSource: identity, toSource: identity }
    },
    setCalibrated(prepared) {
      stop()
      versions.B = { ...prepared, fromSource: prepared.sourceToOutput, toSource: prepared.outputToSource }
    },
    resetCalibrated() { stop(); choice = 'A'; delete versions.B; onUpdate(cursor, false, choice) },
    pause: stop,
    toggle() { if (source) stop(); else void play() },
    select(side) { if (versions[side] && side !== choice) change(() => { choice = side }) },
    seek(t) { change(() => { cursor = t }) },
    enableClicks(on) { change(() => { clicksOn = on }) },
    dispose() { stop(); versions = {}; if (context) void context.close().catch(() => {}) },
  }
}
