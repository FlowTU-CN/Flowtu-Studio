"use strict";

// All musical distances in the clock are measured in quarter notes.
const ScoreGrid = (() => {
  const EPS = 1e-7;
  function firstAt(nodes, value, key = "time") {
    let lo = 0, hi = nodes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (nodes[mid][key] < value) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  function clockFor(tempos, initialBpm) {
    const segments = [{time: 0, quarter: 0, bpm: initialBpm}];
    for (const node of tempos) {
      if (!(node.bpm > 0) || !Number.isFinite(node.bpm) || node.time < 0) continue;
      const prev = segments.at(-1);
      if (node.time === prev.time) prev.bpm = node.bpm;
      else segments.push({time: node.time, bpm: node.bpm, quarter: prev.quarter + (node.time - prev.time) * prev.bpm / 60});
    }
    return {
      quarters(t) {
        const s = segments[Math.max(0, firstAt(segments, t + EPS) - 1)];
        return s.quarter + (t - s.time) * s.bpm / 60;
      },
      seconds(q) {
        const s = segments[Math.max(0, firstAt(segments, q + EPS, "quarter") - 1)];
        return s.time + (q - s.quarter) * 60 / s.bpm;
      }
    };
  }
  function grouping(m) {
    const n = m.numerator;
    if (Array.isArray(m.groups) && m.groups.every(v => Number.isInteger(v) && v > 0) && m.groups.reduce((a,b) => a+b, 0) === n) return m.groups;
    if (n > 3 && n % 3 === 0) return Array(n / 3).fill(3);
    return Array(n).fill(1);
  }
  function notationFor(m,groups){
    return groups.flatMap((size,g)=>Array.from({length:size},(_,sub)=>{
      const secondary=groups.some(v=>v>1) || (m.numerator===4 && g===2);
      const accent=sub?"sub":g===0?"down":secondary?"secondary":"beat";
      return {beat:g+1,sub:sub+1,accent};
    }));
  }
  // A bar line fixes each end. Interior detected pulses may bend the timing
  // between them. A missing pulse leaves its score position available.
  function mapBar(start, end, stop, length, pulse, beats, clock, followBeats, pulseAt, requireEveryPulse=false) {
    const q0 = clock.quarters(start), q1 = clock.quarters(end);
    const scale = (q1 - q0) / length;
    const anchors = [{pos: 0, q: q0, source: "bar"}];
    if (followBeats && pulse > 0) {
      for (let pos = 0; pos < length - EPS;) {
        const step = pulseAt(clock.seconds(q0 + pos * scale), pulse);
        pos += step;
        if (pos >= length - EPS) break;
        const expected = q0 + pos * scale;
        const i = firstAt(beats, clock.seconds(expected));
        let best, error = step * scale * (requireEveryPulse ? .25 : .48);
        for (const b of [beats[i-1], beats[i]]) {
          if (!b || b.time <= start + EPS || b.time >= Math.min(end, stop) - EPS) continue;
          const q = clock.quarters(b.time), dist = Math.abs(q - expected);
          if (dist <= error) { best = {pos, q, source: "beat"}; error = dist; }
        }
        if (best) anchors.push(best);
        else if (requireEveryPulse) return null;
      }
    }
    if(requireEveryPulse && anchors.length===1)return null;
    anchors.push({pos: length, q: q1});
    function pointAt(pos) {
      const i = firstAt(anchors, pos - EPS, "pos"), right = anchors[i];
      if (Math.abs(right.pos - pos) < EPS) return {time: clock.seconds(right.q), source: right.source};
      const left = anchors[i-1];
      const q = left.q + (right.q - left.q) * (pos - left.pos) / (right.pos - left.pos);
      return {time: clock.seconds(q), source: followBeats ? "interpolated" : "tempo"};
    }
    function positionAt(time) {
      const q = clock.quarters(time);
      const i = firstAt(anchors, q - EPS, "q"), right = anchors[Math.min(i,anchors.length-1)];
      if (!i || Math.abs(q - right.q) < EPS) return right.pos;
      const left = anchors[i-1];
      return left.pos + (q-left.q) * (right.pos-left.pos) / (right.q-left.q);
    }
    return {pointAt,positionAt};
  }
  function tempoPlan(nodes, model) {
    const byId = new Map((model || []).map(n=>[n.id,n]));
    return nodes.map(n=>{
      const ref = byId.get(n.id);
      const corrected = model != null && (!ref || Math.abs(ref.bpm-n.bpm)>EPS || Math.abs(ref.time-n.time)>EPS);
      return {...n, corrected, referenceBpm:ref?.bpm ?? (model == null ? n.bpm : null)};
    });
  }
  // Project the final grid onto the tempo lane. Never feed this derived
  // clock back into tempoPlan: a new input there would override beat anchors.
  function temposFromGrid(score){
    const points=[];
    for(const p of score){
      if(p.sub!==1 || !Number.isFinite(p.time) || p.time<0 ||
        (points.length && p.time-points.at(-1).time<=EPS))continue;
      points.push({id:"pulse-"+p.id,time:p.time,bar:p.bar,beat:p.beat,accent:p.accent,
        quarters:p.groups[p.beat-1]*4/p.meter.denominator});
    }
    if(points.length<2)return [];
    let first=0;
    for(let i=0;i<points.length;i++){
      const p=points[i],next=points[i+1];
      // The recording may stop mid-beat. Its end is not a measured pulse.
      p.nextTime=next?.time??null;
      p.bpm=next?60/(next.time-p.time):points[i-1].quarterBpm/p.quarters;
      p.quarterBpm=p.bpm*p.quarters;
      if(next && next.bar!==p.bar){
        const mean=60*(i-first+1)/(next.time-points[first].time);
        for(let j=first;j<=i;j++)points[j].barBpm=mean;
        first=i+1;
      }
    }
    return points;
  }
  // Non-overlapping, half-open audio ranges. A cut fragment keeps its old
  // phase origin so restoring the middle never rephases the right fragment.
  function scaleRegions(regions,start,end,multiplier){
    if(!Number.isFinite(start) || !Number.isFinite(end) || start<0 || end-start<=EPS ||
        (multiplier!==null && (!Number.isFinite(multiplier) || multiplier<=0)))throw new RangeError("选区或倍率无效");
    const cuts=[...new Set([start,end,...regions.flatMap(r=>[r.start,r.end])])].sort((a,b)=>a-b);
    const result=[];
    for(let i=0;i+1<cuts.length;i++){
      const a=cuts[i],b=cuts[i+1],prior=regionAt(regions,(a+b)/2);
      const inside=a>=start && b<=end;
      const factor=inside && multiplier===null?1:(prior?.factor??1)*(inside?multiplier:1);
      if(!Number.isFinite(factor) || factor<=EPS)throw new RangeError("倍率超出可用范围");
      if(Math.abs(factor-1)<EPS || b-a<=EPS)continue;
      const origin=prior?.origin??start,last=result.at(-1);
      if(last && last.end===a && last.origin===origin && Math.abs(last.factor-factor)<EPS)last.end=b;
      else result.push({start:a,end:b,factor,origin});
    }
    return result;
  }
  function regionAt(regions,t){
    if(!regions?.length)return null;
    const r=regions[firstAt(regions,t+EPS,"start")-1];
    return r && t<r.end-EPS?r:null;
  }
  // Resample in main-beat coordinates, after all local fixes. A fractional
  // beat is interpolated between its actual neighbours, never a global BPM.
  function scaleMeasures(score,ranges,regions,duration){
    if(!regions?.length || !ranges.length)return {score,ranges};
    const pulses=score.filter(p=>p.sub===1);
    if(pulses.length<2)return {score,ranges};
    const period=i=>pulses[i+1]?pulses[i+1].time-pulses[i].time:pulses[i].time-pulses[i-1].time;
    const scaled=[],byTime=new Map(ranges.map(r=>[score[r.left].time,r]));
    let ri=0,meterStart=0,sourceIndex=0;
    for(let i=0;i<pulses.length;i++){
      const p=pulses[i],step=period(i),until=Math.min(duration,p.time+step);
      if(i && !sameNotation(p.meter,pulses[i-1].meter))meterStart=i;
      while(regions[ri]?.end<=p.time+EPS)ri++;
      if(!regionAt(regions,p.time))scaled.push({p,time:p.time,sourceIndex});
      for(let j=ri;j<regions.length && regions[j].start<until-EPS;j++){
        const r=regions[j],factor=r.factor;
        // A freehand cut must not shift every original pulse by a fraction.
        // Use the first actual pulse at or after the selection as beat zero.
        const origin=Math.max(meterStart,firstAt(pulses,(r.origin??r.start)-EPS));
        const lo=i+Math.max(0,(r.start-p.time)/step),hi=i+(Math.min(until,r.end)-p.time)/step;
        const first=Math.ceil(origin+(lo-origin)*factor-EPS),limit=origin+(hi-origin)*factor;
        if(!Number.isSafeInteger(first) || !Number.isSafeInteger(Math.ceil(limit)) || limit-first+scaled.length>100000)
          throw new RangeError("选区生成的拍点过多，请减小倍率或缩短选区");
        for(let k=first;k<limit-EPS;k++){
          const offset=origin+(k-origin)/factor-i;
          const time=Math.abs(offset)<EPS?p.time:p.time+offset*step;
          if(time<r.start-EPS || time>=r.end-EPS || time>=duration-EPS)continue;
          scaled.push({p,time,region:r,sourceIndex});
        }
      }
      do{sourceIndex++;}while(score[sourceIndex]?.sub>1);
    }
    const out=[];
    let bar=0,group=0;
    for(let i=0;i<scaled.length;i++){
      const {p,time,region,sourceIndex}=scaled[i],prior=scaled[i-1],next=scaled[i+1];
      const down=p.accent==="down" && time===p.time;
      if(!prior || !sameNotation(p.meter,prior.p.meter) ||
          (down && (!region || region!==prior.region)))group=0;
      else group=(group+1)%p.groups.length;
      if(!i && !region)group=p.beat-1;
      if(!i || group===0)bar++;
      const size=p.groups[group],unit=p.groups.slice(0,group).reduce((s,v)=>s+v,0);
      const edge=next?.time??duration;
      const notation=notationFor(p.meter,p.groups);
      for(let sub=0;sub<size;sub++){
        const old=score[sourceIndex+sub];
        const unchanged=!region && group===p.beat-1;
        if(unchanged && (!old || old.sub!==sub+1))break;
        const t=unchanged?old.time:time+(Math.min(edge,region?.end??edge)-time)*sub/size;
        if(t>=edge-EPS || t>=duration-EPS)break;
        const atom=notation[unit+sub];
        const event={...(unchanged?old:p),...atom,time:t,bar,unit:unit+sub+1,id:bar+"."+atom.beat+"."+atom.sub};
        if(region){event.corrected=true;event.rangeFactor=region.factor;event.source="range";}
        if(group!==0 || sub || time!==p.time)delete event.barMarkerId;
        out.push(event);
      }
    }
    const nextRanges=measureRanges(out,duration);
    for(const r of nextRanges){
      const p=out[r.left],base=byTime.get(p.time);
      if(base && (out[r.right]?.time??duration)===(score[base.right]?.time??duration) &&
          !out.slice(r.left,r.right).some(e=>e.rangeFactor)){
        r.key=base.key;r.anchorTime=base.anchorTime;
      }else r.key="scaled:"+r.key;
    }
    return {score:out,ranges:nextRanges};
  }
  // A manual meter restart takes effect on the next pulse. A deleted detector
  // beat and its old downbeat can otherwise generate an entire bar in the
  // fraction of a beat just before that restart.
  function discardedDownbeats(edited,model,plan,globalBpm){
    const omitted=new Set();
    const meterById=new Map(model.meters.map(m=>[m.id,m]));
    const barById=new Map(model.bars.map(b=>[b.id,b]));
    const beatIds=new Set(edited.beats.map(b=>b.id));
    for(const meter of edited.meters){
      if(meterById.get(meter.id)?.time===meter.time)continue;
      const right=firstAt(edited.bars,meter.time-EPS);
      if(right<2 || right>=edited.bars.length)continue;
      const bar=edited.bars[right-1],next=edited.bars[right];
      if(bar.manual || barById.get(bar.id)?.time!==bar.time)continue;
      const tempo=plan[firstAt(plan,bar.time+EPS)-1];
      const bpm=tempo?.bpm??globalBpm;
      const unit=model.meters[firstAt(model.meters,bar.time+EPS)-1]?.beatQuarters??1;
      if(tempo?.corrected || !(bpm>0) || next.time-bar.time>=.5*unit*60/bpm)continue;
      const beat=model.beats[firstAt(model.beats,bar.time-EPS)];
      if(beat && Math.abs(beat.time-bar.time)<=EPS && !beatIds.has(beat.id))omitted.add(bar);
    }
    return omitted;
  }
  function handoffBars(bars, referenceBars, meters, plan) {
    const omit=new Set(), modelById=new Map(referenceBars.map(n=>[n.id,n]));
    for(let i=1;i<plan.length;i++){
      const point=plan[i],prev=plan[i-1];
      if(!prev.corrected || point.corrected || Math.abs(prev.bpm-point.bpm)>EPS)continue;
      const quarter=60/point.bpm, boundary=firstAt(bars,point.time-EPS);
      if(!bars[boundary] || Math.abs(bars[boundary].time-point.time)>EPS)continue;
      for(let j=boundary;j+2<bars.length;j+=2){
        const [a,b,c]=bars.slice(j,j+3);
        const mi=firstAt(meters,a.time+EPS)-1,m=meters[mi];
        if(!m || c.time>(meters[mi+1]?.time??Infinity)+EPS || c.time>(plan[i+1]?.time??Infinity)+EPS)break;
        // Keep hand-placed or moved anchors. Only reconcile adjacent model
        // half-bars when together they span one bar at the continuing BPM.
        if([a,b,c].some(n=>Math.abs((modelById.get(n.id)?.time??-Infinity)-n.time)>EPS))break;
        const length=m.numerator*4/m.denominator*quarter,tolerance=Math.min(quarter/4,length/8);
        if(Math.abs(b.time-a.time-length/2)>tolerance || Math.abs(c.time-b.time-length/2)>tolerance ||
           Math.abs(c.time-a.time-length)>tolerance)break;
        omit.add(b);
      }
    }
    return omit.size?bars.filter(n=>!omit.has(n)):bars;
  }
  // Adjacent model downbeats may enclose several bars when the detector misses
  // a downbeat. An edited or deleted input anchor keeps its explicit span.
  function modelSpanLength(start,end,barLength,pulse,clock,modelBars){
    const elapsed=clock.quarters(end)-clock.quarters(start);
    const count=Math.round(elapsed/barLength);
    if(count<2 || Math.abs(elapsed-count*barLength)>Math.min(barLength/8,pulse/2))return barLength;
    const i=firstAt(modelBars,start-EPS);
    if(!modelBars[i+1] || Math.abs(modelBars[i].time-start)>EPS || Math.abs(modelBars[i+1].time-end)>EPS)return barLength;
    return count*barLength;
  }
  function buildTiming(d, duration, globalBpm, mode, plan, meters, pulseAt, includeNextPulse, modelBars) {
    const events = [];
    if (!meters.length || !duration) return events;
    const origin = Math.max(d.bars[0]?.time ?? 0, meters[0].time, globalBpm ? 0 : (d.tempos[0]?.time ?? 0));
    if(origin >= duration - EPS)return events;
    const locked = mode === "anchors";
    const reference = locked ? plan.filter(n=>n.referenceBpm!=null).map(n=>({time:n.time,bpm:n.referenceBpm})) : d.tempos;
    const initialBpm = globalBpm || reference[0]?.bpm || d.tempos[0]?.bpm;
    if (!(initialBpm > 0)) return events;
    const clock = clockFor(reference, initialBpm);
    let start = origin, bar = 1, phase = 0, meterIndex = 0, barIndex = 0;
    while (includeNextPulse || start < duration - EPS) {
      while (meterIndex + 1 < meters.length && meters[meterIndex+1].time <= start + EPS) meterIndex++;
      while (barIndex < d.bars.length && d.bars[barIndex].time <= start + EPS) barIndex++;
      const m = meters[meterIndex], groups = grouping(m), unit = 4 / m.denominator, length = m.numerator * unit;
      const nextBar = locked ? d.bars[barIndex]?.time : undefined;
      const end = nextBar ?? clock.seconds(clock.quarters(start) + length);
      const nextMeter = meters[meterIndex+1]?.time ?? Infinity;
      const stop = Math.min(end, nextMeter, includeNextPulse ? Infinity : duration);
      if(stop <= start + EPS)break;
      const atBar = Math.abs((d.bars[0]?.time ?? -1) - start) < EPS || (locked && Math.abs((d.bars[barIndex-1]?.time ?? -1) - start) < EPS);
      const atMeter = Math.abs(m.time - start) < EPS;
      const pulse=m.beatQuarters ?? 1;
      const spanLength=locked && nextBar!==undefined && end<=nextMeter+EPS
        ? modelSpanLength(start,end,length,pulse,clock,modelBars) : length;
      // Use the longer span only if the input beat track confirms its pulses.
      const confirmed=spanLength>length ? mapBar(start,end,end,spanLength,pulse,d.beats,clock,true,pulseAt,true) : null;
      const map=confirmed ?? mapBar(start,end,stop,length,pulse,d.beats,clock,locked,pulseAt);
      const notation=notationFor(m,groups);
      // Split the source bar at tempo changes. Carry score phase across the
      // split, even when the change lands between two written beats.
      for(let from=start;from<stop-EPS;){
        const next=firstAt(plan,from+EPS,"time");
        const tempo=plan[next-1], until=Math.min(stop,plan[next]?.time ?? Infinity);
        const override=Boolean(tempo?.corrected && locked);
        const hardBar=from===start && atBar && !override;
        const hardMeter=from===start && atMeter;
        if(hardBar || hardMeter){
          if(phase>EPS){
            const last=events.at(-1);
            const near=Math.min(.065,(60/(tempo?.bpm||initialBpm))*unit*.09);
            if(locked && hardBar && last?.corrected && last.bar===bar && last.accent==="down" &&
               last.source==="tempo" && from-last.time<=near){
              events.pop();
            }else bar++;
          }
          phase=0;
        }
        const basePos=map.positionAt(from);
        const elapsed=override?(until-from)*tempo.bpm/60 : map.positionAt(until)-basePos;
        const limit=phase+elapsed;
        for(let j=Math.ceil((phase-EPS)/unit);j*unit<limit-EPS;j++){
          const delta=j*unit-phase, index=j%m.numerator;
          const point=override?{time:from+delta*60/tempo.bpm,source:"tempo"}:map.pointAt(basePos+delta);
          if(Math.abs(point.time-from)<EPS && (hardBar || hardMeter))point.source=hardBar?"bar":"meter";
          else if(point.source==="bar")point.source="tempo";
          const num=bar+Math.floor(j/m.numerator), atom=notation[index];
          events.push({...point,...atom,bar:num,unit:index+1,groups,meter:m,corrected:!!tempo?.corrected,
            id:num+"."+atom.beat+"."+atom.sub});
          if(includeNextPulse && atom.sub===1 && point.time>=duration-EPS)return events;
        }
        const wholeBars=Math.floor((limit+EPS)/length);
        bar+=wholeBars;phase=Math.max(0,limit-wholeBars*length);
        from=until;
      }
      start = stop;
    }
    return events;
  }
  function sameNotation(a,b) {
    return a.time===b.time && a.numerator===b.numerator && a.denominator===b.denominator &&
      grouping(a).join("+")===grouping(b).join("+");
  }
  // Each group consumes one existing main pulse. Additional written units
  // interpolate inside that pulse, using its original subdivision timing.
  function regroup(timing, meters, duration, plan) {
    const events=[];
    let bar=0, group=0, previousMeter=null, mi=0;
    for(let i=0;i<timing.length;){
      const pulse=timing[i];
      if(pulse.time>=duration-EPS)break;
      let end=i+1;
      while(end<timing.length && timing[end].sub!==1)end++;
      const next=timing[end];
      if(!next)break;
      while(mi+1<meters.length && meters[mi+1].time<=pulse.time+EPS)mi++;
      const m=meters[mi];
      if(m.time<=pulse.time+EPS){
        const groups=grouping(m), originalGrouping=sameNotation(m,pulse.meter);
        const meterChange=m!==previousMeter;
        if(meterChange || group===groups.length || (originalGrouping && pulse.accent==="down")){
          group=!i && originalGrouping ? pulse.beat-1 : 0;bar++;
        }
        const size=groups[group], sourceSize=pulse.groups[pulse.beat-1];
        const precedingUnits=groups.slice(0,group).reduce((a,b)=>a+b,0);
        for(let sub=0;sub<size;sub++){
          if(originalGrouping && group+1===pulse.beat && i+sub>=end)break;
          const pos=sub*sourceSize/size;
          const leftIndex=Math.min(Math.floor(pos),end-i-1), left=timing[i+leftIndex];
          const right=timing[i+leftIndex+1], rightPos=right===next?sourceSize:leftIndex+1;
          const time=left.time+(right.time-left.time)*(pos-leftIndex)/(rightPos-leftIndex);
          if(time>=duration-EPS)break;
          const secondary=groups.some(v=>v>1) || (m.numerator===4 && group===2);
          const accent=sub?"sub":group===0?"down":secondary?"secondary":"beat";
          let source=pos===leftIndex?left.source:"interpolated";
          if(!sub && meterChange && source!=="bar")source="meter";
          events.push({time,source,bar,beat:group+1,sub:sub+1,unit:precedingUnits+sub+1,groups,meter:m,
            accent,corrected:!!plan[firstAt(plan,time+EPS)-1]?.corrected,id:bar+"."+(group+1)+"."+(sub+1)});
        }
        group++;previousMeter=m;
      }
      i=end;
    }
    return events;
  }
  // The native clock already knows every pulse. Do not try to infer a new
  // downbeat at time zero or quantize a ramp from the list of tempo changes.
  // Keep the native pulses before the edit (including a partial first bar).
  // Integrate quarter-note BPM between control points, carrying the fraction
  // of the current beat across changes instead of restarting the beat there.
  function retimeProject(project,meters,plan,duration,includeNext){
    const change=plan.find(p=>p.corrected)?.time;
    if(change==null)return includeNext && project.nextBeatTime!=null?[...project.beats,project.nextBeatTime]:project.beats;
    const clock=clockFor(plan,project.bpm);
    const times=project.beats.filter(time=>time<=change+EPS);
    let time=times.at(-1)??project.beats[0],mi=0;
    if(!times.length)times.push(time);
    while(time<duration-EPS){
      while(mi+1<meters.length && meters[mi+1].time<=time+EPS)mi++;
      const next=clock.seconds(clock.quarters(time)+4/meters[mi].denominator);
      time=Math.min(next,meters[mi+1]?.time??Infinity);
      if(includeNext || time<duration-EPS)times.push(time);
    }
    return times;
  }
  function projectTiming(project,meters,times){
    const events=[];
    let mi=0,bar=1,beat=project.firstBeat;
    for(const time of times){
      if(beat>meters[mi].numerator){beat=1;bar++;}
      while(mi+1<meters.length && meters[mi+1].time<=time+EPS){
        mi++;
        if(beat!==1){bar++;beat=1;}
      }
      const meter=meters[mi],groups=meter.groups;
      const accent=beat===1?"down":beat===3 && meter.numerator===4?"secondary":"beat";
      events.push({time,bar,beat,unit:beat,sub:1,meter,groups,accent,source:"project",id:bar+"."+beat+".1"});
      beat++;
    }
    return events;
  }
  function build(d, duration, globalBpm, mode, plan=tempoPlan(d.tempos), timingMeters=d.meters, modelBars=d.bars, project=null) {
    const valid=m=>Number.isInteger(m.numerator) && m.numerator>0 && m.numerator<=32 && m.denominator>0;
    const meters=d.meters.filter(valid), reference=timingMeters.filter(valid);
    if(!meters.length || !reference.length)return [];
    const changed=meters.length!==reference.length || meters.some((m,i)=>!sameNotation(m,reference[i]));
    if(project && project.beats.length && mode==="anchors" &&
      (plan.length===project.tempos.length || plan.some(p=>p.corrected))){
      const beats=retimeProject(project,reference,plan,duration,changed);
      const timing=projectTiming(project,reference,beats);
      for(const event of timing)if(plan[firstAt(plan,event.time+EPS)-1]?.corrected){
        event.corrected=true;event.source="tempo";
      }
      return changed?regroup(timing,meters,duration,plan):timing;
    }
    const referenceById=new Map(reference.filter(m=>m.id!=null).map(m=>[m.id,m]));
    const units=meters.map(m=>{
      const ref=referenceById.get(m.id);
      const explicit=m.customBeatUnit || (ref && m.beatQuarters!==ref.beatQuarters);
      return {time:m.time,step:explicit && m.beatQuarters>0?m.beatQuarters:null};
    });
    const pulseAt=(time,fallback)=>units[firstAt(units,time+EPS)-1]?.step ?? fallback;
    const bars=mode==="anchors"?handoffBars(d.bars,modelBars,reference,plan):d.bars;
    const timing=buildTiming({...d,bars},duration,globalBpm,mode,plan,changed?reference:meters,pulseAt,changed,modelBars);
    return changed?regroup(timing,meters,duration,plan):timing;
  }
  function rangeKey(start,end,mainCount,unitCount){
    return [Math.round(start.time*1e6),Math.round(end*1e6),start.meter.numerator,
      start.meter.denominator,start.groups.join("+"),mainCount,unitCount].join("/");
  }
  function measureRanges(score,duration){
    const ranges=[];
    for(let left=0;left<score.length;){
      const start=score[left],main=[];
      let right=left;
      while(right<score.length && score[right].bar===start.bar){
        if(score[right].sub===1)main.push(right);
        right++;
      }
      const end=score[right]?.time??duration;
      const key=rangeKey(start,end,main.length,right-left);
      ranges.push({left,right,main,key,anchorTime:start.time});
      left=right;
    }
    return ranges;
  }
  function fullMeasureKey(range,start){
    const geometry=range.key.split("/").slice(0,-2);
    return [...geometry,start.groups.length,start.meter.numerator].join("/");
  }
  // Resolve shared downbeats before counting either bar. An edited downbeat
  // may lead its original timestamp while still being the same input pulse.
  function alignEditedDownbeats(score,ranges,edited,model,duration){
    let events=score;
    const updates={},beats=edited.beats;
    const originalBarTimes=new Map(model.bars.map(b=>[b.id,b.time]));
    for(let i=ranges.length-1;i>=0;i--){
      const r=ranges[i],start=score[r.left];
      if(start.corrected)continue;
      const at=firstAt(beats,start.time-EPS),early=beats[at-1],after=beats[at];
      const end=events[r.right]?.time??duration;
      const saved=edited.gridSnaps?.[fullMeasureKey(r,start)]??edited.gridSnaps?.[r.key];
      let time=saved?.[0]<start.time-EPS?saved[0]:start.time;
      if(early?.manual && (!after || start.time-early.time<after.time-start.time)){
        const anchor=edited.bars[firstAt(edited.bars,r.anchorTime-EPS)];
        const atAnchor=anchor && Math.abs(anchor.time-r.anchorTime)<=EPS;
        const originalTime=atAnchor?(originalBarTimes.get(anchor.id)??r.anchorTime):r.anchorTime;
        const ref=model.beats[firstAt(model.beats,originalTime-EPS)];
        const sameBeat=ref && ref.id!=null && ref.id===early.id && Math.abs(ref.time-originalTime)<=EPS;
        const movedAnchor=atAnchor && (anchor.manual || Math.abs(originalTime-r.anchorTime)>EPS);
        const gap=Math.abs(r.anchorTime-early.time);
        const adjacentGap=Math.min(start.time-(score[r.left-1]?.time??-Infinity),(score[r.left+1]?.time??end)-start.time);
        const count=firstAt(beats,end-EPS)-(at-1);
        // A short right measure must not strand its downbeat in a complete
        // left measure. Only take a nearby, identified downbeat, not an
        // unrelated fifth beat or a note next to an existing downbeat.
        const prev=i>0?events[ranges[i-1].left]:null;
        const leftFull=prev && !prev.corrected && start.time-early.time<=.03 &&
          at-1-firstAt(beats,prev.time-EPS)===prev.groups.length &&
          (!after || after.time-start.time>.03);
        if(gap<adjacentGap/2 && (sameBeat || (movedAnchor && gap<=.03)) &&
           (count===start.groups.length || leftFull)){
          time=early.time;
        }
      }
      if(time>=start.time-EPS || time<0 || time<=(events[r.left-1]?.time??-Infinity)+EPS)continue;
      if(events===score)events=score.slice();
      events[r.left]={...start,time,source:"localBeat"};
      if(r.main.length===start.groups.length){
        const fit=matchBeatRange(events,r,beats,duration);
        if(fit.times && fit.times[0]===time && !saved?.every((v,j)=>v===fit.times[j]))updates[r.key]=fit.times;
      }
    }
    return {score:events,updates};
  }
  // Regrouping may leave a complete edited measure with only the pulses of
  // the old meter. Restore its missing lines only inside its existing edges.
  function completeBeatMeasures(score,ranges,beats,duration,plan,bpm,snaps,indices=ranges.keys()){
    const replacements=new Map(),updates={};
    let clock;
    for(const i of indices){
      const r=ranges[i];
      if(!r || r.right===score.length)continue;
      const start=score[r.left],end=score[r.right].time,{groups,meter}=start;
      if(r.main.length>=groups.length || start.corrected)continue;
      const key=fullMeasureKey(r,start);
      const saved=snaps?.[key];
      const count=firstAt(beats,end-EPS)-firstAt(beats,start.time-EPS);
      if(!saved && count!==groups.length)continue;
      if(plan.slice(firstAt(plan,start.time+EPS),firstAt(plan,end-EPS)).some(p=>p.corrected))continue;
      const initialBpm=bpm||plan[0]?.bpm;
      if(!(initialBpm>0))continue;
      clock??=clockFor(plan,initialBpm);
      const first=clock.quarters(start.time),elapsed=clock.quarters(end)-first;
      const length=meter.numerator*4/meter.denominator;
      if(Math.abs(elapsed-length)>Math.min(length/8,(meter.beatQuarters??1)/2))continue;
      const full=notationFor(meter,groups).map((atom,j)=>({...start,...atom,unit:j+1,
        id:start.bar+"."+atom.beat+"."+atom.sub,time:j?clock.seconds(first+elapsed*j/meter.numerator):start.time,
        source:j?"interpolated":start.source}));
      if(count===groups.length && (!saved || saved[0]<start.time-EPS || saved.at(-1)>=end-EPS)){
        const fit=matchBeatRange(full,measureRanges(full,end)[0],beats,end);
        updates[key]=fit.times;
      }
      replacements.set(i,full);
    }
    if(!replacements.size)return {score,ranges,updates};
    const expanded=ranges.flatMap((r,i)=>replacements.get(i)??score.slice(r.left,r.right));
    const nextRanges=measureRanges(expanded,duration);
    // During a drag the displayed times may already differ from the storage keys.
    nextRanges.forEach((r,i)=>{
      r.key=replacements.has(i)?fullMeasureKey(ranges[i],expanded[r.left]):ranges[i].key;
      r.anchorTime=ranges[i].anchorTime;
    });
    return {score:expanded,ranges:nextRanges,updates};
  }
  // Compare individual source markers to the final, ordered main pulses. An
  // extra beat must not turn off its aligned neighbours in an incomplete bar.
  function alignedBeatPulses(beats,score){
    const aligned=new Map();
    let i=0;
    for(const beat of beats){
      while(i<score.length && (score[i].sub!==1 || score[i].time<beat.time-EPS))i++;
      if(i===score.length)break;
      if(Math.abs(score[i].time-beat.time)<=EPS)aligned.set(beat.time,score[i++]);
    }
    return aligned;
  }
  // Read the lines that are actually displayed. A clipped bar may contain
  // fewer main beats than its nominal meter. A point on the right belongs to the next bar.
  function matchBeatRange(score,range,beats,duration){
    if(!range)return null;
    const {left,right,main,key}=range,start=score[left],end=score[right]?.time??duration;
    const points=beats.slice(firstAt(beats,start.time-EPS),firstAt(beats,end-EPS));
    const match={bar:start.bar,key,start:start.time,end,firstTime:points[0]?.time??null,
      count:points.length,expected:main.length,aligned:false,times:null};
    if(points.length!==main.length || !main.length)return match;
    match.aligned=main.every((i,b)=>Math.abs(score[i].time-points[b].time)<=EPS);
    const times=[];
    for(let b=0;b<main.length;b++){
      const first=main[b],next=main[b+1]??right;
      const from=points[b].time,to=points[b+1]?.time??end;
      const oldFrom=score[first].time,oldTo=score[next]?.time??duration;
      times.push(from);
      for(let k=first+1;k<next;k++){
        times.push(from+(to-from)*(score[k].time-oldFrom)/(oldTo-oldFrom));
      }
    }
    match.times=times;
    return match;
  }
  function applyGridSnaps(score,ranges,snaps,duration,plan=[]){
    if(!snaps || !Object.keys(snaps).length)return score;
    const events=score.slice();
    let upper=duration;
    // Validate against the next rendered line, including after a tempo or meter edit.
    for(let i=ranges.length-1;i>=0;i--){
      const {left,right,key}=ranges[i],times=snaps[key];
      if(Array.isArray(times) && times.length===right-left && times[0]>=score[left].time-EPS &&
         times.every((t,k)=>Number.isFinite(t) && t<upper && (!k || t>times[k-1]))){
        for(let k=left;k<right;k++){
          const p=score[k],time=times[k-left];
          if(Math.abs(p.time-time)<=EPS)continue;
          events[k]={...p,time,source:p.sub===1?"localBeat":"interpolated",
            corrected:plan.length?!!plan[firstAt(plan,time+EPS)-1]?.corrected:p.corrected};
        }
      }
      upper=events[left].time;
    }
    return events;
  }
  function reconcileBeatSnaps(score,ranges,snaps,beats,duration){
    // A moved right edge changes the range key. Match previously edited bars
    // by their start and notation, then check the beats in the new visible range.
    function sameStartAndNotation(key){
      const parts=key.split("/");
      parts.splice(1,1);
      return parts.join("/");
    }
    const previous=new Set(Object.keys(snaps).map(sameStartAndNotation));
    const updates={};
    for(const range of ranges){
      if(range.main.some(i=>score[i].corrected))continue;
      if(!previous.has(sameStartAndNotation(range.key)))continue;
      const fit=matchBeatRange(score,range,beats,duration);
      if(fit.times && !fit.aligned)updates[range.key]=fit.times;
    }
    return updates;
  }
  // Keep the detector clock intact. A user-placed bar line acts on the
  // displayed measures *after* regrouping, never on the source beat count.
  function timingBars(bars){
    if(!bars.some(b=>b.gridLine))return bars;
    return bars.flatMap(b=>!b.gridLine?[b]:b.gridLine.clockTime==null?[]:
      [{...b,time:b.gridLine.clockTime}]).sort((a,b)=>a.time-b.time);
  }
  function placeBarLine(marker,previous,score,ranges,beats,duration,at=previous?.time??marker.time,carryingBeat=false){
    if(!ranges.length || marker.time>=duration-EPS)return false;
    const start=i=>score[ranges[i].left].time;
    let old=boundaryIndex({id:marker.id,time:at},score,ranges);
    if(marker.time<start(0)-EPS && old!==0)return false;
    // Moving an adjacent reference into a double-length visible measure
    // should split that measure, not consume its already-correct neighbour.
    const i=ranges.findLastIndex((_,j)=>start(j)<=marker.time+EPS);
    if(i>=0 && old>=0 && !previous?.gridLine){
      const lo=firstAt(beats,start(i)-EPS),hi=firstAt(beats,(i+1<ranges.length?start(i+1):duration)-EPS);
      const n=score[ranges[i].left].groups.length;
      if(hi-lo===2*n && marker.time>beats[lo+n-1].time+EPS && marker.time<=beats[lo+n].time+.03)old=-1;
    }
    marker.gridLine=previous?.gridLine??{
      clockTime:previous?.time??null,
      replaces:old<0?null:ranges[old].anchorTime
    };
    // The user already supplied the downbeat. Never snap the pair to a third marker.
    if(carryingBeat)return true;
    // A slightly late mouse release must not assign the intended downbeat
    // to the left measure. Only aid placement when BOTH groups are complete.
    const adjacent=ranges.map((_,i)=>i).filter(i=>i!==old);
    const right=adjacent.find(i=>start(i)>marker.time+EPS);
    const left=adjacent.findLast(i=>start(i)<marker.time-EPS);
    if(left!==undefined && !adjacent.some(i=>Math.abs(start(i)-marker.time)<.0005)){
      const lo=firstAt(beats,start(left)-EPS),hi=firstAt(beats,right==null?duration-EPS:start(right)-EPS);
      const n=score[ranges[left].left].groups.length;
      const next=old>left && (right==null||old<right)?old:left;
      if(hi-lo===n+score[ranges[next].left].groups.length){
        const split=beats[lo+n].time,prev=beats[lo+n-1].time;
        if(marker.time>prev+EPS && marker.time<=split+Math.min(.03,(split-prev)/2))marker.time=split;
      }
    }
    return true;
  }
  function matchesBoundary(marker,p,r){
    return !p.barMarkerId && (Math.abs(p.time-marker.time)<.0005 ||
      (p.source==="localBeat" && Math.abs(r.anchorTime-marker.time)<.0005 && Math.abs(p.time-marker.time)<=.03));
  }
  function boundaryIndex(marker,score,ranges){
    const linked=marker.id==null?-1:ranges.findIndex(r=>score[r.left].barMarkerId===marker.id);
    if(linked>=0)return linked;
    return ranges.findIndex(r=>matchesBoundary(marker,score[r.left],r));
  }
  // The waveform follows exactly the boundaries that the editor can merge.
  // Index by time and marker ID once per grid edit, not on every playback frame.
  function unusedBarMarkers(markers,score,ranges){
    const linked=new Set(),used=new Set();
    for(const r of ranges){
      const p=score[r.left];
      if(p.barMarkerId!=null){linked.add(p.barMarkerId);continue;}
      const reach=p.source==="localBeat"?.03:.0005;
      for(let i=firstAt(markers,p.time-reach-EPS);i<markers.length && markers[i].time<=p.time+reach+EPS;i++){
        if(matchesBoundary(markers[i],p,r))used.add(markers[i]);
      }
    }
    return markers.filter(m=>!linked.has(m.id) && !used.has(m));
  }
  function hideBarMarker(edit,marker,score,ranges,follow){
    const index=follow?boundaryIndex(marker,score,ranges):-1;
    // An unedited model marker can also coincide with a real downbeat.
    // Keep its timing data for the detector clock and suppress only this
    // displayed boundary. Legacy hidden reference markers remain harmless.
    if(index>0 && !marker.gridLine)marker.mergedAnchor=ranges[index].anchorTime;
    edit.hiddenBarIds=[...(edit.hiddenBarIds??[]),marker.id];
    return index;
  }
  // An actual downbeat can exist without a corresponding visible marker.
  // Store its original time rather than its ordinal, which changes on merge.
  function mergeGridBoundary(edit,score,ranges,index,marker){
    if(index<1 || !ranges[index])return false;
    if(marker && boundaryIndex(marker,score,ranges)===index){
      hideBarMarker(edit,marker,score,ranges,true);
    }else{
      const anchor=ranges[index].anchorTime;
      edit.mergedGridAnchors=[...new Set([...(edit.mergedGridAnchors??[]),anchor])];
    }
    return true;
  }
  function localBarGrid(score,ranges,bars,beats,duration,snaps,plan=[],hiddenBarIds=[],mergedGridAnchors=[]){
    const hidden=new Set(hiddenBarIds);
    const suppressed=new Set(mergedGridAnchors);
    for(const b of bars)if(hidden.has(b.id) && b.mergedAnchor!=null)suppressed.add(b.mergedAnchor);
    const manual=bars.filter(b=>b.gridLine && b.time<duration-EPS);
    const updates={};
    if((!manual.length && !suppressed.size) || !ranges.length)return {score,ranges,updates};
    const original=ranges.map((r,i)=>({time:score[r.left].time,template:score[r.left],r,i}));
    const edges=original.filter(e=>!e.i || !suppressed.has(e.r.anchorTime));
    const removed=[];
    for(const marker of manual){
      const {time,gridLine}=marker;
      const old=original.find(e=>e.r.anchorTime===gridLine.replaces);
      const move=old && time>(original[old.i-1]?.time??-Infinity)+EPS &&
        time<(original[old.i+1]?.time??duration)-EPS;
      if(time<original[0].time-EPS && !move)continue;
      // A moved downbeat replaces its old position. Deleting it must
      // neither reinstate that edge nor keep the new cut as a ghost.
      if(move && edges.includes(old) && (old.i || !hidden.has(marker.id)))edges.splice(edges.indexOf(old),1);
      if(hidden.has(marker.id)){removed.push(time);continue;}
      const existing=edges.find(e=>Math.abs(e.time-time)<.0005);
      if(existing){existing.marker=marker;continue;}
      const source=move?old:original[Math.max(0,firstAt(original,time+EPS)-1)];
      // Splitting a partial first measure starts a full measure at beat one.
      edges.push({time,template:move?source.template:{...source.template,unit:1},marker});
    }
    edges.sort((a,b)=>a.time-b.time);
    const events=[],nextRanges=[],localSnaps={};
    function fitMeasure(range,end){
      const {left,main,key}=range,time=events[left].time;
      const fit=matchBeatRange(events,range,beats,end);
      const saved=snaps?.[key];
      if(fit.times && (!saved || !saved.every((t,j)=>Math.abs(t-fit.times[j])<EPS))){
        // Preserve both outer edges. The right edge belongs to the next bar.
        const next=main[1]??events.length;
        const until=fit.times[next-left]??end;
        for(let j=left;j<next;j++)fit.times[j-left]=time+(until-time)*(j-left)/(next-left);
        if(!saved || !saved.every((t,j)=>Math.abs(t-fit.times[j])<EPS))updates[key]=fit.times;
      }
      if(updates[key] || saved)localSnaps[key]=updates[key]??saved;
    }
    for(let i=0;i<edges.length;i++){
      const {time,template,r,marker}=edges[i],end=edges[i+1]?.time??duration;
      const bar=i+1,left=events.length;
      const unchanged=r && Math.abs((score[r.right]?.time??duration)-end)<=EPS;
      // A removed split can expose a parent whose positions came from the
      // frozen beat clock. Recheck it against the current blue points only.
      const merged=unchanged && removed.some(t=>t>time+EPS && t<end-EPS);
      const complete=merged && firstAt(beats,end-EPS)-firstAt(beats,time-EPS)===template.groups.length;
      if(unchanged && !(complete && r.main.length!==template.groups.length)){
        for(const p of score.slice(r.left,r.right)){
          events.push(p.bar===bar?p:{...p,bar,id:bar+"."+p.beat+"."+p.sub});
        }
        if(marker)events[left]={...events[left],barMarkerId:marker.id};
        const range={...r,left,right:events.length,main:r.main.map(j=>left+j-r.left)};
        nextRanges.push(range);
        if(complete && !matchBeatRange(events,range,beats,end).aligned)fitMeasure(range,end);
        continue;
      }
      const {meter,groups}=template,main=[];
      const notation=notationFor(meter,groups).slice(template.unit-1);
      for(const [j,atom] of notation.entries()){
        const t=time+(end-time)*j/notation.length;
        if(atom.sub===1)main.push(events.length);
        events.push({...atom,bar,unit:template.unit+j,meter,groups,time:t,id:bar+"."+atom.beat+"."+atom.sub,
          corrected:!!plan[firstAt(plan,t+EPS)-1]?.corrected,
          source:j?"interpolated":marker?"bar":template.source,
          ...(!j && marker?{barMarkerId:marker.id}:{})});
      }
      // Do not let these fits enter reconciliation for the unsplit parent.
      const key="local:"+rangeKey(events[left],end,main.length,notation.length);
      const range={left,right:events.length,main,key,anchorTime:r?.anchorTime??time};
      nextRanges.push(range);
      // Re-read the actual blue markers in [start, end), not the model's
      // frozen clock. If a beat is later removed, preserve the last good fit.
      fitMeasure(range,end);
    }
    const aligned=applyGridSnaps(events,nextRanges,localSnaps,duration,plan);
    return {score:aligned,ranges:nextRanges,updates};
  }
  return {build,grouping,tempoPlan,temposFromGrid,scaleRegions,regionAt,scaleMeasures,discardedDownbeats,measureRanges,alignEditedDownbeats,completeBeatMeasures,alignedBeatPulses,matchBeatRange,applyGridSnaps,reconcileBeatSnaps,timingBars,placeBarLine,boundaryIndex,unusedBarMarkers,hideBarMarker,mergeGridBoundary,localBarGrid};
})();
if (typeof module !== "undefined" && module.exports) module.exports = ScoreGrid;
