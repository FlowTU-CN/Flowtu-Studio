import {TempoRange} from '../../tempo-range.js'
export function captureConductor(project) {
  const t = project.timelineBoxAdapter
  const signatureTrack = t.signatureTrack
  const tempoEnabled = t.box.tempoTrack.enabled.getValue()
  const meters = Array.from(signatureTrack.iterateAll(), item => ({
    tick:item.accumulatedPpqn, n:item.nominator, d:item.denominator,
    box:item.index < 0 ? null : signatureTrack.adapterAt(item.index).unwrap().box
  }))
  if (!signatureTrack.enabled) {
    for (let i = 0; i < signatureTrack.size; i++) {
      const event = signatureTrack.adapterAt(i).unwrap()
      const previous = meters.at(-1)
      meters.push({tick: previous.tick + barSize(previous) * event.relativePosition,
        n: event.nominator, d: event.denominator, box: event.box})
    }
  }
  const values = t.tempoTrackEvents.unwrap().events.asArray().map(e => ({
    tick:e.position, index:e.index, value:e.value, interpolation:e.interpolation, adapter:e
  }))
  const lastRegion=project.rootBoxAdapter.audioUnits.adapters().reduce((last,unit)=>unit.tracks.values().reduce((edge,track)=>track.regions.collection.asArray().reduce((v,r)=>Math.max(v,r.complete),edge),last),0)
  return { project,lastRegion,bpm:t.box.bpm.getValue(), tempoEnabled, values, meters, signatureEnabled:signatureTrack.enabled,
    hiddenMeters:Array.from({length:signatureTrack.size}, (_,i)=>signatureTrack.adapterAt(i).unwrapOrNull()?.box).filter(Boolean) }
}
const barSize = m => 3840 * m.n / m.d
const sameMeter = (a,b) => a.n === b.n && a.d === b.d
const lastAt = (a,t) => a.filter(x=>x.tick<=t).at(-1)
const incoming = (a,t) => a.find(x=>x.tick>t)
function cutInterpolation(shape, part) {
  if(shape.type !== 'curve') return shape
  const s=Math.min(1-1e-12,Math.max(1e-12,shape.slope))
  return {type:'curve',slope:1/(1+Math.exp(Math.log((1-s)/s)*part))}
}
function writeTempo(project, plan, snap, deps) {
  const t=project.timelineBoxAdapter, collection=t.tempoTrackEvents.unwrap(), none=deps.noInterpolation
  const start=plan.tempoStart??plan.anchor, end=plan.end, finish=plan.endTick, delta=finish-end
  const active=snap.values
  const oldValue=tick=>project.tempoMap.getTempoAt(tick)
  const before=lastAt(active,start-1), beforeNext=incoming(active,start-1)
  const after=lastAt(active,end), afterNext=incoming(active,end)
  const restore=oldValue(end), leftValue=start>0?oldValue(start-1):snap.bpm
  const additions=new Map()
  const add=(tick,value,interpolation=none)=>additions.set(tick,{position:tick,index:0,value,interpolation})
  if(!before&&start>0)add(0,leftValue)
  // A previously unconnected ramp must not start interpolating towards the new stroke.
  if(before && !beforeNext && before.interpolation.type!=='none')before.adapter.interpolation=none
  if(before && beforeNext && before.interpolation.type!=='none' && before.tick < start-1) {
    const part=(start-1-before.tick)/(beforeNext.tick-before.tick)
    before.adapter.interpolation=cutInterpolation(before.interpolation,part)
    add(start-1,leftValue)
  }
  for(const point of plan.tempos) if(point.tick>=start&&point.tick<finish)add(point.tick,point.value,point.interpolation)
  // Warp is local even on the final clip. Resume the previous clock at the
  // rendered end, reusing an existing boundary event if there is one.
  if((plan.resume || plan.warp || snap.lastRegion > end + 0.5 || active.some(v => v.tick >= end) || snap.meters.some(m => m.tick >= end)) && !active.some(v=>v.tick===end)) {
    const shape=after&&afterNext ? cutInterpolation(after.interpolation,(afterNext.tick-end)/(afterNext.tick-after.tick)) : none
    add(finish,restore,shape)
  }
  // Remove original interior events before shifting the later ones. Detached
  // native adapters are unsubscribed when the surrounding transaction commits.
  for(const v of snap.values) {
    if(v.tick>=start && v.tick<end) v.adapter.box.delete()
    else if(v.tick>=end && delta) {
      // Moving the tail in place can collide with another event still indexed
      // at the destination during the transaction (especially after a merge).
      if(plan.resume){
        v.adapter.box.delete()
        add(v.tick+delta,v.value,v.interpolation)
      }else v.adapter.box.position.setValue(v.tick+delta)
    }
  }
  for(const point of additions.values())collection.createEvent(point)
  t.box.tempoTrack.enabled.setValue(true)
  if (start === 0) t.box.bpm.setValue(plan.fixed || plan.nominalBpm)
  const values=Array.from(additions.values(),p=>p.value)
  const track=t.box.tempoTrack
  if(values.length) {
    track.minBpm.setValue(Math.min(track.minBpm.getValue(),Math.floor(Math.min(...values))))
    track.maxBpm.setValue(Math.max(track.maxBpm.getValue(),Math.ceil(Math.max(...values))))
  }
}
function writeMeters(project, plan, snap, deps) {
  if(!plan.meters?.length)return
  const t=project.timelineBoxAdapter, sig=t.signatureTrack
  const start=plan.meterStart??plan.anchor,end=plan.end,finish=plan.endTick,delta=finish-end
  const oldMeters=snap.meters
  const after=oldMeters.filter(m=>m.tick>=end).map(m=>({...m,tick:m.tick+delta}))
  const base={...oldMeters[0]}
  const result=[base,...oldMeters.slice(1).filter(m=>m.tick<start)]
  const restored=lastAt(oldMeters,end)
  const warnings=plan.warnings??(plan.warnings=[])
  const report=(oldTick,newTick)=>{if(Math.abs(oldTick-newTick)>.5){
    const note='拍号只能在小节边界切换。选区结尾或后续的拍号已对齐到最近的可用小节。'
    if(!warnings.includes(note))warnings.push(note)
  }}
  const emit=(meter,kind)=>{
    const prev=result.at(-1)
    if(meter.tick===0){Object.assign(base,{n:meter.n,d:meter.d});return}
    if(kind==='detected'&&sameMeter(prev,meter))return
    const bars=(meter.tick-prev.tick)/barSize(prev)
    const count=(kind==='detected'||kind==='restore')?Math.ceil(bars-1e-8):Math.max(1,Math.round(bars))
    if(count<1) {
      if(kind==='detected'&&meter.tick===prev.tick&&!prev.box){Object.assign(prev,{n:meter.n,d:meter.d});return}
      if(kind==='restore'&&sameMeter(prev,meter))return
      throw new Error('选区拍号边界与已有小节过近，无法保留原有拍号位置。')
    }
    const tick=prev.tick+count*barSize(prev)
    if(kind==='detected'&&tick>=finish)return
    if(kind!=='detected')report(meter.tick,tick)
    result.push({...meter,tick,count})
  }
  for(const m of plan.meters.filter(m=>m.tick>=start&&m.tick<finish))emit(m,'detected')
  const continues=plan.resume||plan.warp||snap.lastRegion>end+.5||snap.values.some(p=>p.tick>=end)||after.length>0
  if(continues&&!after.some(m=>m.tick===finish)&&!sameMeter(result.at(-1),restored)) {
    const prev=result.at(-1)
    const nextBar=prev.tick+Math.ceil((finish-prev.tick)/barSize(prev)-1e-8)*barSize(prev)
    if(!after.length||nextBar<after[0].tick-.5)emit({tick:finish,n:restored.n,d:restored.d},'restore')
    else report(finish,after[0].tick)
  }
  for(const m of after)emit(m,'existing')
  // Validate all placements before starting any signature mutations.
  const retained=new Set(result.map(m=>m.box).filter(Boolean))
  for(const box of snap.hiddenMeters)if(!retained.has(box))box.delete()
  const source=t.box.signature
  source.nominator.setValue(base.n);source.denominator.setValue(base.d)
  sig.object.enabled.setValue(true)
  result.slice(1).forEach((m,i)=>{
    const prev=result[i],bars=Math.round((m.tick-prev.tick)/barSize(prev))
    const set=box=>{box.index.setValue(i);box.relativePosition.setValue(bars);box.nominator.setValue(m.n);box.denominator.setValue(m.d)}
    if(m.box)set(m.box)
    else deps.signatureEvent.create(project.boxGraph,deps.uuid.generate(),box=>{set(box);box.events.refer(sig.object.events)})
  })
}
export function writeConductor(project,plan,capture,deps) {
  if(capture.project!==project) capture=captureConductor(project)
  const warnings = plan.warnings ??= []
  const addWarning = message => { if (!warnings.includes(message)) warnings.push(message) }
  if (!capture.tempoEnabled && capture.values.length)
    addWarning('应用后将启用原先关闭的速度轨，选区以外已保存的速度节点也会生效。')
  if (plan.meters?.length && !capture.signatureEnabled && capture.hiddenMeters.length)
    addWarning('应用后将启用原先关闭的拍号轨，选区以外已保存的拍号也会生效。')
  // Reject instead of clipping the tempo and silently shifting later beats.
  if (plan.tempos.some(p=>p.value>TempoRange.max+1e-6) ||
      ((plan.tempoStart??plan.anchor)===0 && (plan.fixed||plan.nominalBpm)>TempoRange.max+1e-6))
    throw Error('局部速度超过 300 BPM，请调整拍点或速度后再应用。')
  // Signature feasibility is checked before tempo mutations.
  writeMeters(project,plan,capture,deps)
  writeTempo(project,plan,capture,deps)
}
