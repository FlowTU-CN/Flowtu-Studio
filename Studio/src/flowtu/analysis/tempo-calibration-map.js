import {TempoRange} from '../../tempo-range.js'
import {pickupPlan} from './tempo-pickup.js'
const quarter = 960
// A partial beat rounded up to the next tick can falsely exceed the BPM ceiling.
function partialTicks(seconds,bpm){
  const ticks=seconds*bpm*quarter/60
  return bpm>TempoRange.max ? Math.round(ticks) :
    Math.min(Math.round(ticks),Math.floor(seconds*TempoRange.max*quarter/60+1e-6))
}
const barLength = m => m.n * 4 * quarter / m.d
const lastAt = (items, tick, field = 'tick') => items.findLast(x => x[field] <= tick) ?? items[0]
const nearest = (items, v, key) => items.reduce((a, b) => Math.abs(b[key] - v) < Math.abs(a[key] - v) ? b : a, items[0])
function interpolate(knots, entry, exit, value) {
  const i = knots.findIndex(k => k[entry] >= value)
  if (i === 0) return knots[0][exit]
  if (i < 0) return knots.at(-1)[exit]
  const a = knots[i-1], b = knots[i]
  return a[exit] + (b[exit]-a[exit])*(value-a[entry])/(b[entry]-a[entry])
}
export function curve(project, analysis, anchor, end, duration, fixed, firstDownbeat=0, audioOnly=false) {
  const a = project.timelineBoxAdapter
  const previousMeters = [...a.signatureTrack.iterateAll()].map(x=>({tick:x.accumulatedPpqn,n:x.nominator,d:x.denominator,index:x.index}))
  const existing = lastAt(previousMeters,Math.max(anchor,firstDownbeat))
  const inputMeters = analysis.meters.length ? analysis.meters : [{time:0,numerator:existing.n,denominator:existing.d,beatQuarters:1}]
  const grid = []
  let pos = 0
  for (const [index,sec] of analysis.beats.entries()) {
    const meter = lastAt(inputMeters,sec+.010,'time')
    grid.push({sec,pos})
    pos += (analysis.exactGrid ? analysis.beatLengths[index] : meter.beatQuarters ?? 1)*quarter
  }
  const meter0=inputMeters[0], first=nearest(grid, analysis.downbeats[0]??grid[0].sec,'sec')
  const bpm0=analysis.tempos[0]?.bpm??analysis.bpm
  // A project-derived clip may start on e.g. beat 3, or between two ticks of
  // the signature grid. Keep that phase instead of inserting pickup bars.
  const lead=analysis.projectLead??-1
  const firstTick=anchor+lead, downbeat=firstTick+first.pos
  const keepPhase=analysis.exactGrid && Number.isInteger(lead) && lead>=0 &&
    (!analysis.downbeats.length || a.signatureTrack.floorToBar(downbeat)===downbeat)
  // A local render has no bar-boundary constraint. Keep an off-grid clip at
  // its exact start and preserve the lead-in without writing pickup bars.
  const localLead=lead>=0 ? lead : grid[0].sec>0 ? Math.max(1,Math.round(grid[0].sec*bpm0*quarter/60)) : 0
  const phase=audioOnly
    ? {from:anchor,start:anchor,firstBeat:anchor+localLead,downbeat:anchor+localLead+first.pos,meters:[]}
    : keepPhase
    ? {from:downbeat,start:anchor,firstBeat:firstTick,downbeat,
      meters:analysis.downbeats.length?[{tick:downbeat,n:meter0.numerator,d:meter0.denominator}]:[]}
    : pickupPlan(a.signatureTrack,anchor,grid[0].sec,first.pos,bpm0,meter0.numerator,meter0.denominator,analysis.exactGrid)
  const start=phase.start,offset=phase.firstBeat>start?grid[0].sec:0
  for(const p of grid)p.tick=phase.firstBeat+p.pos
  // Compare against the detected phase, not an artificial beat at file zero.
  // This keeps constant-tempo songs constant through the very last measure.
  const secondsAt=tick=>offset+(tick-phase.firstBeat)*60/(quarter*analysis.bpm)
  const steady=!analysis.exactGrid && analysis.tempos.every(t=>Math.abs(t.bpm-analysis.bpm)<.01)&&
    grid.every(p=>Math.abs(p.sec-secondsAt(p.tick))<=.027)
  if(steady)for(const p of grid)p.sec=secondsAt(p.tick)
  const usable=grid.filter(p=>p.tick>start && p.sec>0 && p.sec<duration)
  const points=[{tick:start,sec:0},...usable]
  const last=points.at(-1)
  const finalTempo=analysis.tempos.at(-1)?.bpm??analysis.bpm
  // The native conductor knows the length of a partial last beat, including
  // any tempo automation after its onset. Preserve it when flattening the grid.
  const warp=Boolean(fixed && analysis.exactGrid)
  const finish=warp && analysis.keepProjectLength ? end : last.tick+partialTicks(duration-last.sec,finalTempo)
  points.push({tick:Math.max(last.tick+1,finish),sec:duration})
  // A speed handle may sit between two pulses. Split that interval at the
  // authored time instead of writing one average BPM across the whole beat.
  if(!fixed && analysis.tempoControls?.length){
    let right=points.length-1
    for(const {time,bpm} of [...analysis.tempoControls].reverse()){
      while(right>0 && points[right-1].sec>time)right--
      const b=points[right],a=points[right-1]
      if(!a || time<=a.sec+1e-7 || time>=b.sec-1e-7)continue
      const tick=b.tick-partialTicks(b.sec-time,bpm)
      if(tick>a.tick && tick<b.tick)points.splice(right,0,{tick,sec:time})
    }
  }
  // Compress straight portions of the detected beat grid while retaining phase.
  const essential = new Set([0,points.length-1])
  if(offset&&usable.length)essential.add(1)
  if(analysis.exactGrid)points.forEach((_,i)=>essential.add(i))
  else for(const section of analysis.tempos.slice(1))essential.add(points.indexOf(nearest(points,section.time,'sec')))
  for(const section of inputMeters.slice(1))essential.add(points.indexOf(nearest(points,section.time,'sec')))
  const reduce=(a,b)=>{
    if(b<=a+1)return
    const left=points[a], right=points[b]
    let index=a, max=0
    for(let i=a+1;i<b;i++){
      const c=points[i]
      const y=left.sec+(right.sec-left.sec)*(c.tick-left.tick)/(right.tick-left.tick)
      if(Math.abs(y-c.sec)>max){max=Math.abs(y-c.sec);index=i}
    }
    if(max>0.027){essential.add(index);reduce(a,index);reduce(index,b)}
  }
  const base=[...essential].sort((x,y)=>x-y)
  base.slice(1).forEach((b,i)=>reduce(base[i],b))
  const knots=[...essential].sort((x,y)=>x-y).map(i=>points[i])
  const tempos = fixed ? [{tick:start,value:fixed}] : steady ?
    [...(offset?[{tick:start,value:60*(phase.firstBeat-start)/quarter/offset}]:[]),{tick:phase.firstBeat,value:analysis.bpm}]
    : knots.slice(1).map((p,i)=>{
      const l=knots[i];return {tick:l.tick,value:60*(p.tick-l.tick)/quarter/(p.sec-l.sec)}
    })
  // Do not turn every generated beat into a new speed change on reopening.
  if(!fixed && analysis.tempoControls?.length){
    for(let i=tempos.length-1;i>0;i--){
      if(Math.abs(tempos[i].value-tempos[i-1].value)<1e-7)tempos.splice(i,1)
    }
  }
  let tempoStart=anchor
  if(start!==anchor){
    // Re-time only the end of the preceding incomplete beat. Outside that
    // bridge we retain the existing tempo curve and all PCM timestamps.
    const lastBeat=phase.from+Math.max(0,Math.floor((Math.min(anchor,start)-1-phase.from)/quarter))*quarter
    tempoStart=Math.max(0,Math.min(lastBeat,start-240,anchor-240))
    const bridge=60*(start-tempoStart)/quarter/project.tempoMap.intervalToSeconds(tempoStart,anchor)
    if(bridge<30||bridge>TempoRange.max+1e-6)throw Error('片段起点太靠近工程开头，请连同开头的音频一起校准。')
    tempos.unshift({tick:tempoStart,value:bridge})
  }
  const endTick=points.at(-1).tick
  const meters=!audioOnly && (phase.meters.length>1||analysis.meters.length) ?
    [...phase.meters,...analysis.meters.slice(1).map(m=>({tick:nearest(grid,m.time,'sec').tick,n:m.numerator,d:m.denominator}))] : []
  if(meters.length&&!analysis.meters.length){
    // A new pickup must not silently erase later time signatures when the
    // detector could not identify a meter. Keep their relative bar positions.
    const before=Math.max(phase.from,firstDownbeat)
    for(const {tick,n,d} of previousMeters){
      if(tick>Math.max(before,anchor)&&tick<end)meters.push({tick:phase.downbeat+tick-before,n,d})
    }
  }
  const sourceToTick=s=>interpolate(points,'sec','tick',s)
  const sourceToOutput=s=>fixed?(sourceToTick(s)-start)*60/(fixed*quarter):s
  const outputToSource=s=>fixed?interpolate(points,'tick','sec',start+s*fixed*quarter/60):s
  return {anchor,end,endTick,warp,outputAnchor:start,meterStart:phase.from,tempoStart,firstBar:phase.downbeat,
    nominalBpm:analysis.bpm,knots,grid,points,tempos,meters,previousMeters,fixed,sourceToOutput,outputToSource,sourceToTick,measureTicks:barLength({n:meter0.numerator,d:meter0.denominator})}
}
