// Public Studio can analyse its own rendered PCM without exposing a host's Python workers.
// The renderer always supplies 16-bit little-endian linear PCM with a 44-byte WAV header.
function onsetEnvelope(wav) {
  const header=new DataView(wav), channels=header.getUint16(22,true), rate=header.getUint32(24,true)
  if(![1,2].includes(channels)||rate<8000||rate>192000)throw Error('音频格式无效。')
  const frames=new Int16Array(wav,44), stride=Math.round(rate/100)*channels
  const envelope=new Float32Array(Math.ceil(frames.length/stride))
  let prev=0,max=0
  for(let i=0;i<envelope.length;i++){
    let power=0
    // Square channels independently, including transients, so opposite phase doesn't cancel.
    const until=Math.min(frames.length,(i+1)*stride)
    for(let k=i*stride;k<until;k++){
      const x=frames[k],delta=x-(frames[k-channels]??0)
      power+=x*x+4*delta*delta
    }
    const rms=Math.sqrt(power/stride)
    max=Math.max(max,envelope[i]=Math.max(0,rms-prev))
    prev=rms
  }
  const flux=new Float32Array(envelope.length)
  if(max<8)return flux
  for(let i=0;i<envelope.length;i++){
    const v=Math.max(0,envelope[i]/max-.04)
    if(i)flux[i-1]+=.6*v
    flux[i]+=v
    if(i+1<flux.length)flux[i+1]+=.6*v
  }
  return flux
}

// Estimate each lag once. Harmonics reduce the chance of choosing a snare backbeat or a subdivision.
function pulsePeriod(data,projectBpm) {
  let energy=0
  for(const v of data)energy+=v*v
  if(data.length<180||energy<2)return
  const scores=new Float64Array(310)
  for(let lag=30;lag<scores.length;lag++){
    let total=0
    for(let i=lag;i<data.length;i++)total+=data[i]*data[i-lag]
    scores[lag]=total/energy
  }
  const score=lag=>{
    const lo=Math.floor(lag)
    return scores[lo]+(lag-lo)*(scores[lo+1]-scores[lo])
  }
  let best=0,period
  for(let lag=30;lag<=100;lag+=.25){
    const bpm=6000/lag
    const similarity=(score(lag)+.6*score(2*lag)+.3*score(3*lag))/1.9
    const prior=1+.08*Math.exp(-Math.abs(bpm-projectBpm)/5)+.07*Math.exp(-Math.abs(bpm-112)/50)
    if(similarity*prior>best){best=similarity*prior;period=lag}
  }
  if(best>=.16)return period
}

function strongest(data,center,radius) {
  const start=Math.max(0,Math.ceil(center-radius))
  let best=start
  for(let i=start+1;i<=center+radius&&i<data.length;i++)if(data[i]>data[best])best=i
  return best
}

function beatTimes(data,period) {
  // Find the phase on the opening phrase, then walk the pulse, allowing small tempo changes.
  let phase=0,best=-1
  for(let t=0;t<period;t++){
    let sum=0
    for(let i=t;i<Math.min(data.length,period*24);i+=period)sum+=data[Math.round(i)]??0
    if(sum>best){best=sum;phase=t}
  }
  if(period-phase<=3||phase<=3)phase=0
  const beats=[],strengths=[]
  let interval=period,observed=0
  for(let next=phase;next<data.length;){
    const peak=strongest(data,next,Math.min(7,interval*.12))
    const strength=data[peak]??0
    const time=strength>.055?peak:next
    if(strength>.055)observed++
    // Correct accumulated phase gradually. Suppress jiggle from a single backbeat.
    if(beats.length>3){
      const mean=(time-beats.at(-4))/4
      interval=.7*interval+.3*mean
    }
    beats.push(time)
    strengths.push(strength)
    next=time+interval
  }
  if(observed<4||observed<beats.length*.32)return
  return {beats:beats.map(t=>t/100),strengths}
}

// Estimate 3/4 vs 4/4 only if multiple bars have a consistent accent. Otherwise
// keep the project's meter or let the musician select it in the calibration panel.
function meterOf(strengths) {
  const total=strengths.reduce((s,x)=>s+x,0)
  let best=.25,meter
  for(const n of [4,3]){
    if(strengths.length<n*3)continue
    for(let i=0;i<n;i++){
      const accents=strengths.filter((_,j)=>j%n===i)
      const sum=accents.reduce((s,x)=>s+x,0)
      const mean=sum/accents.length
      const other=(total-sum)/(strengths.length-accents.length)
      const score=(mean-other)/(mean+other)
      if(score>best&&accents.filter(x=>x>other).length>=.7*accents.length){
        best=score;meter={n,i,score}
      }
    }
  }
  return meter
}

export function detectTempo(wav,projectBpm,guide) {
  function detect(input){
    const data=onsetEnvelope(input)
    const period=pulsePeriod(data,projectBpm)
    return period&&beatTimes(data,period)
  }
  const drumPulse=guide&&detect(guide)
  const pulse=drumPulse||detect(wav)
  if(!pulse)throw Error('没有检测到稳定拍点。请选一段更长、节奏更清晰的音频，例如鼓组。')
  const {beats,strengths}=pulse
  let bpm=Math.round(6000*(beats.length-1)/(beats.at(-1)-beats[0]))/100
  const rounded=Math.round(bpm)
  const distances=beats.map((t,i)=>Math.abs(t-beats[0]-i*60/rounded))
  if(Math.max(...distances)<.05&&distances.filter(d=>d<.025).length>=.85*beats.length){
    bpm=rounded
    for(let i=1;i<beats.length;i++)beats[i]=beats[0]+i*60/bpm
  }
  const meter=meterOf(strengths)
  const downbeats=meter?beats.filter((_,j)=>j%meter.n===meter.i):[]
  const meters=meter?[{time:downbeats[0],numerator:meter.n,denominator:4,beatQuarters:1,confidence:meter.score}]:[]
  const warnings=[(drumPulse?'浏览器参考同时段鼓轨估算':'浏览器根据音频拍点估算')+'，建议先试听 B。'+(meter?'':'拍号不明确，默认保留工程拍号。')]
  return {beats,bpm,downbeats,meters,tempos:[{time:0,bpm}],warnings}
}
