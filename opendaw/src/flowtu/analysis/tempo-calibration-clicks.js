// Migrated from FlowTU Studio Beta 1.0.0-beta.1; native dependencies are supplied by analysis-native.ts.
// Native meter events are bar-relative. Enumerate the grid in project pulses
// first so tempo automation, pickups and compound meter survive conversion.
export function projectClicks(project, anchor, end) {
  const origin = project.tempoMap.ppqnToSeconds(anchor)
  const meters = Array.from(project.timelineBoxAdapter.signatureTrack.iterateAll())
  const clicks = []
  for (let i = 0; i < meters.length; i++) {
    const meter = meters[i]
    const until = Math.min(end, meters[i + 1]?.accumulatedPpqn ?? end)
    const compound = meter.denominator === 8 && meter.nominator >= 6 && meter.nominator % 3 === 0
    const step = 3840 / meter.denominator * (compound ? 3 : 1)
    const perBar = meter.nominator / (compound ? 3 : 1)
    if (!(step > 0 && perBar >= 1)) continue
    const first = Math.max(0, Math.ceil((anchor - meter.accumulatedPpqn) / step))
    for (let beat = first; ; beat++) {
      const tick = meter.accumulatedPpqn + step * beat
      if (tick >= until) break
      clicks.push({ time: project.tempoMap.ppqnToSeconds(tick) - origin, accent: beat % perBar === 0 })
    }
  }
  return clicks
}
