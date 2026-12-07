// Migrated from FlowTU Studio Beta 1.0.0-beta.1; native dependencies are supplied by analysis-native.ts.
const quarter = 960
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
export function curve(project, analysis, anchor, end, duration, fixed) {
  const a = project.timelineBoxAdapter
  const previousMeters = [...a.signatureTrack.iterateAll()].map(x=>({tick:x.accumulatedPpqn,n:x.nominator,d:x.denominator,index:x.index}))
  const existing = lastAt(previousMeters,anchor)
  const inputMeters = analysis.meters.length ? analysis.meters : [{time:0,numerator:existing.n,denominator:existing.d,beatQuarters:1}]
  const grid = []
  let pos = 0
  for (const sec of analysis.beats) {
    const meter = lastAt(inputMeters,sec+.010,'time')
    grid.push({sec,pos})
    pos += (meter.beatQuarters ?? 1)*quarter
  }
  const meter0=inputMeters[0], first=nearest(grid, analysis.downbeats[0]??grid[0].sec,'sec')
  const estimated = anchor + first.sec*quarter*analysis.bpm/60
  const firstBar = Math.max(a.signatureTrack.ceilToBar(anchor),a.signatureTrack.roundToBar(estimated))
  for (const p of grid) p.tick = Math.round(firstBar+p.pos-first.pos)
  const usable=grid.filter(p=>p.tick>anchor && p.sec>0 && p.sec<duration)
  const points=[{tick:anchor,sec:0},...usable]
  const last=points.at(-1)
  const finalTempo=analysis.tempos.at(-1)?.bpm??analysis.bpm
  points.push({tick:Math.max(last.tick+1,last.tick+Math.round((duration-last.sec)*finalTempo*quarter/60)),sec:duration})
  // Compress straight portions of the detected beat grid while retaining phase.
  const essential = new Set([0,points.length-1])
  for(const section of analysis.tempos.slice(1))essential.add(points.indexOf(nearest(points,section.time,'sec')))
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
  const tempos = fixed ? [{tick:anchor,value:fixed}] : knots.slice(1).map((p,i)=>{
    const l=knots[i];return {tick:l.tick,value:60*(p.tick-l.tick)/quarter/(p.sec-l.sec)}
  })
  const endTick=points.at(-1).tick
  const meters=analysis.meters.map((m,i)=>({tick:i ? nearest(grid,m.time,'sec').tick : firstBar,n:m.numerator,d:m.denominator}))
  const sourceToTick=s=>interpolate(points,'sec','tick',s)
  const sourceToOutput=s=>fixed?(sourceToTick(s)-anchor)*60/(fixed*quarter):s
  const outputToSource=s=>fixed?interpolate(points,'tick','sec',anchor+s*fixed*quarter/60):s
  return {anchor,end,endTick,nominalBpm:analysis.bpm,knots,grid,points,tempos,meters,previousMeters,fixed,sourceToOutput,outputToSource,sourceToTick,measureTicks:barLength({n:meter0.numerator,d:meter0.denominator})}
}
