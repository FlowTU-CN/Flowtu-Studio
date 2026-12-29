// Native meter events are bar-relative. Enumerate the grid in project pulses
// first so tempo automation, pickups and compound meter survive conversion.
function* projectPulses(project, anchor, end, from = anchor) {
  const origin = project.tempoMap.ppqnToSeconds(anchor)
  const meters = Array.from(project.timelineBoxAdapter.signatureTrack.iterateAll())
  for (let i = 0; i < meters.length; i++) {
    const meter = meters[i]
    const until = Math.min(end, meters[i + 1]?.accumulatedPpqn ?? end)
    // Detection may group 6/8 as two dotted quarters, but the worklet
    // clicks every eighth. A/B preview must use the same six subdivisions.
    const step = 3840 / meter.denominator
    const perBar = meter.nominator
    if (!(step > 0 && perBar >= 1)) continue
    const first = Math.max(0, Math.ceil((from - meter.accumulatedPpqn) / step))
    for (let beat = first; ; beat++) {
      const tick = meter.accumulatedPpqn + step * beat
      if (tick >= until) break
      yield {tick, time:project.tempoMap.ppqnToSeconds(tick)-origin, beat:beat%perBar+1,
        bar:meter.accumulatedBars+Math.floor(beat/perBar)+1}
    }
  }
}

export function projectClicks(project, anchor, end) {
  return Array.from(projectPulses(project,anchor,end), p=>({time:p.time,accent:p.beat===1}))
}

// Snapshot the active conductor, not the clip's own sample BPM. Use the engine
// clock for each pulse, including tempo curves and clips cut between beats.
export function projectGrid(project, anchor, end, pickup) {
  const clock=project.tempoMap, timeline=project.timelineBoxAdapter, track=timeline.signatureTrack
  const origin=clock.ppqnToSeconds(anchor)
  const seconds=tick=>clock.ppqnToSeconds(tick)-origin
  const bpm=clock.getTempoAt(anchor)
  const tempos=[{time:0,bpm}]
  if(timeline.box.tempoTrack.enabled.getValue() && timeline.tempoTrackEvents.nonEmpty()){
    for(const {position} of timeline.tempoTrackEvents.unwrap().events.asArray()){
      if(position<=anchor || position>=end)continue
      tempos.push({time:seconds(position),bpm:clock.getTempoAt(position)})
    }
  }
  const from=pickup.first<end ? Math.max(anchor,pickup.first) : anchor
  const meterAt=(time,[numerator,denominator])=>({time,numerator,denominator,
    beatQuarters:4/denominator,groups:Array(numerator).fill(1)})
  const meters=[meterAt(0,track.signatureAt(from))]
  for(const {accumulatedPpqn:tick} of track.iterateAll()){
    if(tick>from && tick<end)meters.push(meterAt(seconds(tick),track.signatureAt(tick)))
  }
  const pulses=Array.from(projectPulses(project,anchor,end,from))
  const first=pulses[0]
  return {bpm,tempos,meters,beats:pulses.map(p=>p.time),downbeats:pulses.filter(p=>p.beat===1).map(p=>p.time),
    firstBeat:first?.beat??1, firstBar:(first?.bar??1)-pickup.bars, leadTicks:first?first.tick-anchor:0,
    nextBeatTime:first ? seconds(pulses.at(-1).tick + 3840/meters.at(-1).denominator) : null}
}
