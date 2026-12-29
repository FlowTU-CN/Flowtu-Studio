// Signature events in the audio engine live on whole bars. Represent the
// interval preceding the first downbeat as real, short bars. This makes the
// playback click and snapping follow the same origin as the ruler without
// trimming silence, moving the recording, or inserting a visual-only offset.
const quarter=960, smallest=quarter/8
function appendSpan(result, from, to, unit) {
  // Prefer the performance's beat unit. Preserve isolated sixteenths or
  // thirty-seconds without forcing every other bar into that subdivision.
  let left=to-from
  if(!left)return
  if(left<0 || left%smallest)throw Error('无法将弱起表示为有效拍号。')
  for(let u=unit;u>=smallest&&left;u/=2){
    const beats=Math.floor(left/u)
    if(!beats)continue
    if(left/u<2 && !Number.isInteger(left/u))continue
    let count=beats
    while(count){
      const n=Math.min(31,count)
      result.push({tick:from,n,d:quarter*4/u})
      from+=n*u
      left-=n*u
      count-=n
    }
  }
}
export function pickupPlan(track,anchor,onset,pickup,bpm,n,d,exact=false) {
  const from=track.floorToBar(anchor)
  const [oldN,oldD]=track.signatureAt(from)
  // An audio clip can begin *between* the engine's smallest meter boundaries.
  // A short bridge just before it will preserve its exact elapsed time.
  const sourceTick=from+Math.round((anchor-from)/smallest)*smallest
  const start=anchor>from && sourceTick===from ? from+smallest : sourceTick
  const lead=onset<=(exact?0:.018)?0:Math.max(smallest,Math.round(onset*bpm*quarter/60/smallest)*smallest)
  const firstBeat=start+lead, downbeat=firstBeat+pickup
  const meters=[]
  if(start!==from && start!==from+oldN*4*quarter/oldD)
    appendSpan(meters,from,start,quarter*4/oldD)
  appendSpan(meters,start,firstBeat,quarter*4/d)
  appendSpan(meters,firstBeat,downbeat,quarter*4/d)
  meters.push({tick:downbeat,n,d})
  return {start,firstBeat,downbeat,meters,from}
}

// First choose the pulse that should be accented, then move the pulse grid by
// the residual offset. A one-beat correction must not move later tempo changes
// by a whole beat. Always recalculate from the original, unedited detection.
export function withFirstDownbeat(analysis,target,duration) {
  if(!Number.isFinite(target)||target<0||target>=duration)throw Error('首个重拍需要在音频范围内。')
  const original=analysis.downbeats[0]??analysis.beats[0]
  if(Math.abs(target-original)<.00051)return analysis
  const selected=analysis.beats.reduce((best,t)=>Math.abs(t-target)<Math.abs(best-target)?t:best)
  const delta=target-selected
  const beats=analysis.beats.map(t=>t+delta).filter(t=>t>=0&&t<duration)
  if(beats.length<2)throw Error('校准后不足两个有效拍点。')
  const tempos=analysis.tempos.map((t,i)=>({...t,time:i?Math.max(0,t.time+delta):0}))
  const meters=analysis.meters.map((m,i)=>({...m,time:i?m.time+delta:target}))
  if(meters.length>1&&target>=meters[1].time)throw Error('首个重拍应在第一次变拍之前。')
  return {...analysis,beats,tempos,meters,downbeats:[target]}
}
