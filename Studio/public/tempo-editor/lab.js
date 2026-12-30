"use strict";

const $ = id => document.getElementById(id);
const audio = $("audio");
const maxTempoBpm=300;
const launchParams=new URLSearchParams(location.search);
const calibration=launchParams.get("edit")==="model";
const storagePrefix=calibration?"tempo-lab:calibration":"tempo-lab";
if(calibration)$("editedTab").textContent="本次校准";
const icons = {
  folder:"M3 7h7l2 2h9v10H3z", import:"M12 3v11m-4-4 4 4 4-4M4 15v5h16v-5",
  home:"M6 5v14m12-14-9 7 9 7z", play:"m8 4 12 8-12 8z", pause:"M8 5v14m8-14v14",
  analyze:"M3 13h3l2-8 4 15 3-13 2 6h4", snap:"M5 4v9a7 7 0 0 0 14 0V4h-4v9a3 3 0 0 1-6 0V4zm0 5h4m6 0h4",
  minus:"M5 12h14", plus:"M5 12h14m-7-7v14", undo:"m8 5-5 5 5 5M4 10h10a6 6 0 0 1 6 6v2",
  redo:"m16 5 5 5-5 5m4-5H10a6 6 0 0 0-6 6v2", signal:"M3 17h3v-6h3v8h4V5h3v9h5",
  code:"m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16", audio:"M3 10v4m4-8v12m5-16v20m5-16v12m4-8v4",
  speaker:"M3 9h4l5-4v14l-5-4H3z M15 9a5 5 0 0 1 0 6 M17.5 6a9 9 0 0 1 0 12",
  muted:"M3 9h4l5-4v14l-5-4H3z M16 9l5 6m0-6-5 6",
  bars:"M5 20V4m1 1h13l-4 4 4 4H6", meters:"M4 5h6l-5 6h6m2 8 5-15m-1 11h4m-1-3v8", beats:"M4 8v8m5-12v16m5-12v8m5-10v12",
  tempos:"M3 17h5v-5h6V7h7", grid:"M3 4v16h18M8 5v14m5-10v10m5-14v14", add:"M12 5v14M5 12h14"
};
function icon(name) {
  return '<svg aria-hidden="true" class="icon" viewBox="0 0 24 24"><path d="' + icons[name] + '"/></svg>';
}
document.querySelectorAll("[data-icon]").forEach(el => el.innerHTML = icon(el.dataset.icon));
const palette=getComputedStyle(document.documentElement);
const barColor=palette.getPropertyValue("--grid-line").trim();
const waveColor=palette.getPropertyValue("--audio").trim();
const info = {
  audio:["音频轨",waveColor], grid:["实际网格轨",barColor], meters:["拍号轨","#e6aacc"], bars:["小节轨","#b7acf0"], beats:["节拍轨","#81c2df"], tempos:["速度轨","#edb47d"]
};
const kinds = {bars:"小节线", beats:"节拍点", tempos:"速度点", meters:"拍号"};
for (const [key, [name]] of Object.entries(info)) {
  const row = document.createElement("div");
  row.className = "lane"; row.dataset.lane = key;
  row.innerHTML = '<div class="laneLabel" id="label-'+key+'">'+icon(key)+'<div><strong>'+name+'</strong><small id="count-'+key+'">—</small></div></div><canvas id="c-'+key+'" aria-label="'+name+'"></canvas>';
  if(key==="audio")$("selectionTools").before(row);else $("tracks").appendChild(row);
}
$("label-audio").append($("audioMix"));
// Start with visible downbeats even for layouts saved with the old bars:false.
const waveOptions={beats:$("showWaveBeats"),barHeads:$("showWaveBars"),unused:$("showWaveUnused")};
const waveEnabled=k=>waveOptions[k].getAttribute("aria-pressed")==="true";
let compactView=false;
const waveBand=()=>waveEnabled("beats")?22:0;
const overlayGrid=()=>!$("row-grid").hidden && $("gridPlacement").value==="overlay";
const layoutKey="tempo-lab:wave-layout";
const trackChoices=new Map();
for(const key of ["tempos","meters","bars","beats","grid"]){
  const row=$("label-"+key).parentElement;
  row.id="row-"+key;
  row.hidden=key!=="grid";
  const button=document.createElement("button");
  button.type="button";
  button.setAttribute("aria-controls",row.id);
  button.style.setProperty("--track-color",info[key][1]);
  button.innerHTML=icon(key);
  button.append(info[key][0].replace(/轨$/,""));
  button.onclick=()=>{
    row.hidden=!row.hidden;
    updateTrackVisibility();
    storeLayout();
  };
  $("trackChoices").append(button);
  trackChoices.set(key,{row,button});
}
function updateTrackVisibility(){
  if(document.documentElement.classList.contains("docked")){
    document.querySelector(".rulerlabel").textContent=compactView&&overlayGrid()?"小节":"时间轴";
  }
  let count=0;
  for(const [key,{row,button}] of trackChoices){
    button.setAttribute("aria-expanded",String(!row.hidden));
    button.title=(row.hidden?"展开":"收起")+info[key][0];
    if(!row.hidden)count++;
  }
  $("gridPlacement").hidden=$("row-grid").hidden;
  $("gridStyle").hidden=count===0;
  $("audioOnly").disabled=count===0;
  $("showAllTracks").disabled=count===trackChoices.size;
}
function showTracks(visible){
  for(const {row} of trackChoices.values())row.hidden=!visible;
  updateTrackVisibility();
  storeLayout();
}
$("audioOnly").onclick=()=>showTracks(false);
$("showAllTracks").onclick=()=>showTracks(true);
function arrangeTracks(){
  const order=$("trackOrder").value==="top"
    ?["audio","meters","bars","beats","tempos"]
    :["tempos","meters","bars","beats","audio"];
  for(const k of order)$("tracks").append(k==="audio"?$("audioWindow"):$("label-"+k).parentElement);
  $("selectionTools").before($("label-grid").parentElement);
  $("audioWindow").dataset.gridPlacement=$("gridPlacement").value;
  $("tracks").dataset.order=$("trackOrder").value;
}
function storeLayout(){
  const prefs={order:$("trackOrder").value,gridPlacement:$("gridPlacement").value,gridStyle:$("gridStyle").value};
  prefs.hiddenTracks=[...trackChoices].filter(([,choice])=>choice.row.hidden).map(([key])=>key);
  for(const k in waveOptions)prefs[k]=waveEnabled(k);
  try{localStorage.setItem(layoutKey,JSON.stringify(prefs));}catch{}
  redraw();
}
try{
  const prefs=JSON.parse(localStorage.getItem(layoutKey));
  if(prefs?.order==="top")$("trackOrder").value="top";
  if(prefs?.gridPlacement==="below")$("gridPlacement").value="below";
  if(prefs?.gridStyle==="dashed")$("gridStyle").value="dashed";
  if(Array.isArray(prefs?.hiddenTracks)){
    for(const [key,{row}] of trackChoices)row.hidden=prefs.hiddenTracks.includes(key);
  }
  for(const k in waveOptions)if(typeof prefs?.[k]==="boolean")waveOptions[k].setAttribute("aria-pressed",String(prefs[k]));
}catch{}
arrangeTracks();
updateTrackVisibility();
$("trackOrder").onchange=()=>{arrangeTracks();storeLayout();};
$("gridPlacement").onchange=()=>{arrangeTracks();storeLayout();};
$("gridStyle").onchange=storeLayout;
for(const [k,button] of Object.entries(waveOptions))button.onclick=()=>{
  button.setAttribute("aria-pressed",String(!waveEnabled(k)));
  storeLayout();
};
const audioVolume=$("audioVolume"),audioMute=$("audioMute");
const mixKey="tempo-lab:audio-volume";
let trackLevel=audioVolume.valueAsNumber;
try{
  const value=JSON.parse(localStorage.getItem(mixKey));
  if(Number.isInteger(value?.level) && value.level>0 && value.level<=100){
    trackLevel=value.level;audio.muted=value.muted===true;
  }
}catch{}
function updateTrackVolume(){
  audio.volume=trackLevel/100;
  const percent=audio.muted?0:trackLevel;
  audioVolume.value=String(percent);
  audioVolume.setAttribute("aria-valuetext",percent+"%");
  audioMute.setAttribute("aria-pressed",String(audio.muted));
  audioMute.title=audio.muted?"恢复原曲音量":"将原曲静音";
  $("speakerIcon").innerHTML=icon(audio.muted?"muted":"speaker");
  $("volumeReadout").textContent=percent+"%";
}
function saveTrackVolume(){
  try{localStorage.setItem(mixKey,JSON.stringify({level:trackLevel,muted:audio.muted}));}catch{}
}
audioVolume.oninput=()=>{
  const level=audioVolume.valueAsNumber;
  if(level>0)trackLevel=level;
  audio.muted=level===0;
  updateTrackVolume();
};
audioVolume.onchange=saveTrackVolume;
audioMute.onclick=()=>{audio.muted=!audio.muted;updateTrackVolume();saveTrackVolume();};
updateTrackVolume();
function laneAddButton(k,id,title){
  const button=document.createElement("button");
  button.type="button";button.id=id;button.className="meterAdd";button.textContent="+";
  button.title=title;button.setAttribute("aria-label",title);
  $("label-"+k).append(button);
  return button;
}
const meterAdd=laneAddButton("meters","meterAdd","在播放头设置拍号");
$("c-meters").title="双击设置拍号，拖动换拍线调整生效时间";
$("c-grid").title="拖动绿线调整小节位置，双击空白处添加小节线";
const tempoAdd=laneAddButton("tempos","tempoAdd","在播放头设置速度点");
for(const k of ["bars","beats"]){
  laneAddButton(k,k+"Add","在播放头添加"+kinds[k]).onclick=e=>{
    e.stopPropagation();addAt(k,audio.currentTime);
  };
  $("c-"+k).title="双击空白处添加"+kinds[k]+"，拖动标记可调整位置";
}
const tempoView=document.createElement("select");
tempoView.id="tempoView";
tempoView.setAttribute("aria-label","速度轨显示和试听来源");
tempoView.innerHTML='<option value="grid">网格速度</option><option value="input">输入速度</option>';
tempoView.onclick=e=>e.stopPropagation();
$("label-tempos").append(tempoView);
const tempoCanvas=$("c-tempos"),tempoColumn=document.createElement("div"),tempoActions=document.createElement("div");
let tempoAxis;
const tempoReadout=document.createElement("div");
tempoReadout.id="tempoReadout";
tempoReadout.innerHTML='<strong></strong><span></span><span></span>';
tempoColumn.className="tempoColumn";tempoActions.id="tempoActions";
tempoCanvas.replaceWith(tempoColumn);tempoColumn.append(tempoReadout,tempoActions,tempoCanvas);
tempoCanvas.title="双击设置速度点，拖动圆点调整生效位置";
const blank = () => ({bars:[],beats:[],tempos:[],meters:[]});
let track = null, analysis = null, original = blank(), edited = blank();
const projectSource=()=>analysis?.key==="project"?analysis.result:null;
const barNumber=bar=>bar+(projectSource()?.firstBar??1)-1;
let reportReady=()=>{};
let onMarkerEdit,onDetectionHistory;
let raw = false, kind = "bars", selectedId = null, snap = false, beatEditTime=null;
let undoStack = [], redoStack = [], start = 0, span = 24, generation = 0, busy = false, opening = false;
let gesture = null, rememberedX = 0, scheduledUntil = 0, soundContext, activeClicks = [];
let toastTimer, drawing = false, previousMeter = null, installedTrackId = null;
let scoreEvents = [], baselineEvents = [], gridDirty = true, baselineDirty = true;
let activeTempoPlan=[],effectiveBeats=[],effectiveBars=[],barMarkers=[],gridRanges=[];
let unusedBars=[],alignedBeats=new Map();
const beatStatus=point=>{
  const pulse=alignedBeats.get(point.time);
  return pulse?"已对齐 · 第 "+barNumber(pulse.bar)+" 小节第 "+pulse.beat+" 拍":"未对齐主拍 · 参考拍点";
};
let gridTempos=[],preferGridTempo=true;
let audioSelection=null,unscaledGrid=null;
const currentRegions=()=>raw?[]:edited.scaleRegions??[];
const scaledAt=t=>ScoreGrid.regionAt(currentRegions(),t);
const showingGridTempo=()=>!raw && preferGridTempo && gridTempos.length>0;
const tempoLaneEvents=()=>showingGridTempo()?gridTempos:data().tempos;
const gridTempoAt=t=>gridTempos[lower(gridTempos,t+1e-7)-1];
let barLabels=new Map();
const isCorrectedAt=t=>!!scaledAt(t) || !!activeTempoPlan[lower(activeTempoPlan,t+1e-7)-1]?.corrected;
const showingScoreBars=()=>$("barView").value==="score";
const barLaneEvents=()=>showingScoreBars()?effectiveBars:barMarkers;
function syncBarMarkers(){
  const d=data(),removed=new Set(d.hiddenBarIds);
  barMarkers=removed.size?d.bars.filter(n=>!removed.has(n.id)):d.bars;
  // Preserve the detector's numbering across insertions, deletions and drags.
  barLabels=new Map(original.bars.map((b,i)=>{
    const num=barNumber(i+1+(projectSource()?.firstBeat>1?1:0));
    return [b.id,projectSource()?{short:"第 "+num,title:"工程小节 "+num}:{short:"标 "+(i+1),title:"小节标记 "+(i+1)}];
  }));
  let manual=0;
  for(const b of barMarkers)if(!barLabels.has(b.id)){
    manual++;
    barLabels.set(b.id,{short:"手动 "+manual,title:"手动小节标记 "+manual});
  }
}
function markerAt(lane,time,exceptId){
  const nodes=lane==="bars"?barMarkers:edited[lane];
  return nodes.find(x=>x.id!==exceptId && Math.abs(x.time-time)<.0005);
}
function calibratedMeasures(score,ranges,indices,bars=edited.bars){
  const boundaries=ScoreGrid.alignEditedDownbeats(score,ranges,{...edited,bars},original,duration());
  const full=ScoreGrid.completeBeatMeasures(boundaries.score,ranges,edited.beats,duration(),activeTempoPlan,
    analysis?.result.bpm,edited.gridSnaps,indices);
  Object.assign(full.updates,boundaries.updates);
  return full;
}
function syncGrid(reconcile=false) {
  if (!gridDirty) return false;
  syncBarMarkers();
  if (baselineDirty) {
    baselineEvents = analysis ? ScoreGrid.build(original, duration(), analysis.result.bpm, $("gridMode").value,
      undefined,original.meters,original.bars,projectSource()) : [];
    baselineDirty = false;
  }
  activeTempoPlan=ScoreGrid.tempoPlan(data().tempos,raw?undefined:original.tempos);
  const timingMeters=original.meters.length?original.meters:edited.timingMeters??edited.meters;
  const mode=$("gridMode").value,bpm=analysis?.result.bpm;
  const clockBars=ScoreGrid.timingBars(edited.bars);
  const omitted=!raw && mode==="anchors"?ScoreGrid.discardedDownbeats({...edited,bars:clockBars},original,activeTempoPlan,bpm):new Set();
  const inputs={...edited,bars:omitted.size?clockBars.filter(n=>!omitted.has(n)):clockBars,
    beats:edited.gridSnaps?(edited.snapClockBeats??original.beats):edited.beats};
  let base=raw?baselineEvents:ScoreGrid.build(inputs,duration(),bpm,mode,activeTempoPlan,timingMeters,original.bars,projectSource());
  gridRanges=ScoreGrid.measureRanges(base,duration());
  let repaired=false;
  let snaps=edited.gridSnaps;
  function mergeSnaps(updates){
    if(!Object.keys(updates).length)return;
    if(gesture?.moved){
      snaps={...snaps,...updates};
    }else{
      initializeBeatSnaps(inputs.beats);
      snaps=Object.assign(edited.gridSnaps,updates);repaired=true;
    }
  }
  if(!raw && mode==="anchors"){
    const full=calibratedMeasures(base,gridRanges,undefined,clockBars);
    base=full.score;gridRanges=full.ranges;
    mergeSnaps(full.updates);
    if(repaired && !audio.paused)resetClicks();
  }
  let score=raw?base:ScoreGrid.applyGridSnaps(base,gridRanges,snaps,duration(),activeTempoPlan);
  if((reconcile || omitted.size) && !raw && snaps){
    const affected=new Set();
    for(const bar of omitted){
      const i=lower(base,bar.time)-1;
      if(i>=0)affected.add(base[i].bar);
    }
    const ranges=reconcile?gridRanges:gridRanges.filter(r=>affected.has(base[r.left].bar) && !snaps[r.key]);
    const updates=ScoreGrid.reconcileBeatSnaps(score,ranges,snaps,edited.beats,duration());
    if(Object.keys(updates).length){
      mergeSnaps(updates);
      score=ScoreGrid.applyGridSnaps(base,gridRanges,snaps,duration(),activeTempoPlan);
    }
  }
  if(!raw && mode==="anchors"){
    const markers=edited.bars.flatMap(b=>!b.gridLine?.displayMode?[b]:b.gridLine.base?[b.gridLine.base]:[]);
    const local=ScoreGrid.localBarGrid(score,gridRanges,markers,edited.beats,duration(),snaps,activeTempoPlan,edited.hiddenBarIds,edited.mergedGridAnchors);
    score=local.score;gridRanges=local.ranges;
    mergeSnaps(local.updates);
  }
  projectScore(score,gridRanges);
  gridDirty=false;
  return repaired;
}
function projectScore(score,ranges){
  // Input beat edits stay attached to their original bar even if an overlay
  // temporarily doubles its bar count. Use the same projection while dragging.
  unscaledGrid={score,ranges,bars:ranges.map(r=>score[r.left])};
  let scaled=ScoreGrid.scaleMeasures(score,ranges,currentRegions(),duration());
  // Some displayed downbeats exist only in the projected grid. Apply their
  // merges after scaling so the original scale calculation cannot recreate them.
  const mode=$("gridMode").value;
  const cuts=raw?[]:edited.displayMerges?.filter(c=>c.mode===mode)??[];
  const lines=raw?[]:edited.bars.filter(b=>b.gridLine?.displayMode===mode);
  if(cuts.length || lines.length){
    scaled=ScoreGrid.localBarGrid(scaled.score,scaled.ranges,lines,edited.beats,duration(),null,
      activeTempoPlan,edited.hiddenBarIds,cuts.map(c=>c.time));
  }
  gridRanges=scaled.ranges;
  setEffectiveScore(scaled.score);
}
function setEffectiveScore(score){
  scoreEvents=score;
  // All paths, including live drag previews, publish the final snapped grid here.
  gridTempos=ScoreGrid.temposFromGrid(score);
  alignedBeats=ScoreGrid.alignedBeatPulses(data().beats,score);
  syncTempoView();
  effectiveBars=scoreEvents.filter(n=>n.accent==="down");
  unusedBars=ScoreGrid.unusedBarMarkers(barMarkers,scoreEvents,gridRanges);
  const correctedPulses=scoreEvents.filter(n=>n.corrected && n.sub===1);
  const inputBeats=data().beats.filter(n=>{
    if(scaledAt(n.time))return false;
    if(!isCorrectedAt(n.time))return true;
    if(!n.manual)return false;
    const near=correctedPulses[lower(correctedPulses,n.time-.0005)];
    return !near || Math.abs(near.time-n.time)>=.0005;
  });
  effectiveBeats=sorted([...inputBeats,...correctedPulses]);
}
function invalidateGrid(baseline=false) {
  gridDirty = true;
  if (baseline) baselineDirty = true;
  resetClicks();
}
const duration = () => track?.duration || 0;
const clamp = (x,a,b) => Math.min(b,Math.max(a,x));
const data = () => raw ? original : edited;
const fmt = (t, precise=false) => {
  const ms = Math.round(Math.max(0,t || 0)*1000);
  return String(Math.floor(ms/60000)).padStart(2,"0")+":"+String(Math.floor(ms/1000)%60).padStart(2,"0")+
    (precise ? "."+String(ms%1000).padStart(3,"0") : "");
};
const sorted = nodes => nodes.sort((a,b)=>a.time-b.time);
function lower(nodes,t) {
  let lo=0, hi=nodes.length;
  while (lo<hi) { const mid=(lo+hi)>>1; if(nodes[mid].time<t) lo=mid+1; else hi=mid; }
  return lo;
}
const meterAt = t => data().meters[lower(data().meters,t+.000001)-1];
const editKey = version => storagePrefix+":v1:"+track.id+":"+version;
const keyFor = () => editKey(analysis?.key || "local");
function notify(msg) {
  $("toast").textContent=msg; $("toast").classList.add("show");
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>$("toast").classList.remove("show"),2600);
}
async function api(path, options={}) {
  const response=await fetch("/api/"+path,{cache:"no-store",...options});
  const j=await response.json();
  if(!response.ok) throw new Error(j.error || "本地服务请求失败");
  return j;
}
function status(msg,error=false) {
  $("state").textContent=msg; $("state").classList.toggle("error",error);
}
function modelNodes(r) {
  const out=blank();
  for(const [key,field] of Object.entries({bars:"downbeats",beats:"beats",meters:"meters",tempos:"tempos"})){
    out[key]=(r[field] || []).map((node,i)=>({...(typeof node==="number"?{time:node}:node), id:key+"-"+i})).filter(n=>Number.isFinite(n.time));
    sorted(out[key]);
  }
  return out;
}
function install(a,{fresh=false}={}) {
  closeMeterEditor();
  const nextOriginal=a ? modelNodes(a.result) : blank();
  const sameGrid=!fresh && a && analysis && a.key===analysis.key && installedTrackId===track.id && JSON.stringify(original)===JSON.stringify(nextOriginal);
  const previousEdits=sameGrid ? edited : null;
  analysis=a; installedTrackId=track.id; original=nextOriginal; edited=previousEdits || structuredClone(original);
  // Reopening a clip always reads today's conductor, even after an undo or a
  // move. A saved model calibration must never replace this local snapshot.
  if(!fresh && !projectSource())try {
    const saved=JSON.parse(localStorage.getItem(keyFor()));
    if(saved && Object.keys(original).every(k=>Array.isArray(saved[k]) && saved[k].every(n=>typeof n.id==="string" && Number.isFinite(n.time)))) edited=saved;
    else if(a){
      const draftKey=editKey("local");
      const draft=JSON.parse(localStorage.getItem(draftKey));
      const lanes=["bars","beats","meters","tempos"];
      if(lanes.some(lane=>draft?.[lane]?.length)){
        for(const lane of lanes){
          for(const m of draft[lane] || []){
            if(!Number.isFinite(m.time) || (lane==="tempos" && !(m.bpm>0)) ||
               (lane==="meters" && (!Number.isInteger(m.numerator) || !(m.denominator>0))))continue;
            edited[lane]=edited[lane].filter(v=>Math.abs(v.time-m.time)>=.0005);edited[lane].push(m);
          }
          sorted(edited[lane]);
        }
        if(!original.meters.length && draft.timingMeters?.length)edited.timingMeters=structuredClone(draft.timingMeters);
        if(draft.hiddenBarIds?.length)edited.hiddenBarIds=[...draft.hiddenBarIds];
        if(draft.gridSnaps)edited.gridSnaps=structuredClone(draft.gridSnaps);
        if(draft.scaleRegions?.length)edited.scaleRegions=structuredClone(draft.scaleRegions);
        localStorage.setItem(keyFor(),JSON.stringify(edited));localStorage.removeItem(draftKey);
      }
    }
  } catch {}
  const migrateBeatFits=!!edited.beatFits;
  if(migrateBeatFits){
    // Discard the obsolete locked-downbeat fits while preserving the user's input tracks.
    edited.gridSnaps??={};
    if(edited.beatTiming)edited.snapClockBeats??=edited.beatTiming;
    delete edited.beatFits;delete edited.beatTiming;
  }
  // Older saves physically removed deleted model bars. Recover their timing
  // positions without putting the deleted markers back on the visible lane.
  if(a && !edited.hiddenBarIds){
    const ids=new Set(edited.bars.map(n=>n.id));
    const missing=original.bars.filter(n=>!ids.has(n.id));
    if(missing.length){
      const recovered=missing.filter(n=>!edited.bars.some(b=>Math.abs(b.time-n.time)<.0005));
      edited.bars=sorted([...edited.bars,...structuredClone(recovered)]);
      edited.hiddenBarIds=recovered.map(n=>n.id);
    }
  }
  const modelBeatIds=new Set(original.beats.map(n=>n.id));
  for(const beat of edited.beats){
    if(!modelBeatIds.has(beat.id))beat.manual=true;
  }
  if(!original.meters.length && !edited.timingMeters?.length && edited.meters.length){
    edited.timingMeters=structuredClone(edited.meters);
  }
  if(previousEdits)storeEdit();
  undoStack=[]; redoStack=[]; selectedId=null; beatEditTime=null; raw=false; kind=calibration && a?"bars":"grid"; previousMeter=null;
  audioSelection=null;
  $("otherEdit").hidden=!a;
  if(a){
    const other=new URL(location.href);
    other.searchParams.set("track",track.id);
    if(calibration)other.searchParams.delete("edit");else other.searchParams.set("edit","model");
    $("otherEdit").href=other.href;
    $("otherEdit").textContent=calibration?"打开原编辑版":"打开模型结果的校准副本";
  }
  invalidateGrid(true);
  const repaired=syncGrid(true);
  if(migrateBeatFits){
    const model=new Map(original.beats.map(n=>[n.id,n.time]));
    const positions=[];
    for(const n of edited.beats){
      const prior=model.get(n.id);
      if(n.manual || prior!==n.time){
        positions.push(n.time);
        if(prior!==undefined)positions.push(prior);
      }
      model.delete(n.id);
    }
    if(captureBeatSnaps([...positions,...model.values()]))invalidateGrid();
  }
  if(repaired || migrateBeatFits)storeEdit();
  refresh();
}
function storeEdit() {
  if(projectSource()){
    $("saved").textContent="应用到工程后保留修改";
    return;
  }
  try { localStorage.setItem(keyFor(),JSON.stringify(edited)); $("saved").textContent="编辑已保存在此浏览器"; }
  catch { $("saved").textContent="浏览器空间不足，编辑仅保留在本页"; }
}
function refreshEdit(markersOnly,steadyGrid,reconcile=false){
  if(markersOnly){
    syncBarMarkers();
    unusedBars=ScoreGrid.unusedBarMarkers(barMarkers,scoreEvents,gridRanges);
    if($("clickMode").value==="bars" && !showingScoreBars())resetClicks();
  }else if(steadyGrid && $("clickMode").value!=="beats")gridDirty=true;
  else invalidateGrid();
  if(!markersOnly)syncGrid(reconcile);
  storeEdit();
  refresh();
}
function remember(before=structuredClone(edited),markersOnly=false,steadyGrid=false,reconcile=true) {
  undoStack.push({state:before,markersOnly,steadyGrid}); if(undoStack.length>60) undoStack.shift();
  redoStack=[];refreshEdit(markersOnly,steadyGrid,reconcile);
  onMarkerEdit?.(before);
}
function beatFitFor(time,reference){
  if(time>=duration())return null;
  const i=reference?lower(reference.bars,time+1e-7)-1:(scoreEvents[lower(scoreEvents,time+1e-7)-1]?.bar??0)-1;
  return ScoreGrid.matchBeatRange(reference?.score??scoreEvents,(reference?.ranges??gridRanges)[i],edited.beats,duration());
}
function beatFitMessage(fit){
  if(!fit)return "设置拍号和速度后可按实际小节对齐拍点";
  const prefix="第 "+barNumber(fit.bar)+" 小节 · 已标 "+fit.count+" 拍";
  if(fit.count!==fit.expected)return prefix+"，当前网格有 "+fit.expected+" 条主拍线";
  return prefix+"，"+fit.expected+" 条网格主拍线已对齐";
}
function captureBeatSnaps(positions,snaps=edited.gridSnaps,reference=unscaledGrid){
  let changed=false;
  for(const time of new Set(positions)){
    const fit=beatFitFor(time,reference);
    if(!fit?.times || fit.aligned)continue;
    snaps[fit.key]=fit.times;
    changed=true;
  }
  return changed;
}
function initializeBeatSnaps(previous){
  if(edited.gridSnaps)return;
  if(previous.length!==original.beats.length || previous.some((n,i)=>n.time!==original.beats[i].time)){
    edited.snapClockBeats=previous;
  }
  edited.gridSnaps={};
}
function rememberPoint(before,lane,positions,reference){
  if(lane!=="beats" || !gridRanges.length){remember(before);return;}
  initializeBeatSnaps(before.beats);
  beatEditTime=positions.at(-1);
  const changed=captureBeatSnaps(positions,edited.gridSnaps,reference);
  remember(before,false,!changed,false);
  notify(scaledAt(beatEditTime)?"倍率前 · "+beatFitMessage(beatFitFor(beatEditTime,unscaledGrid)):beatFitMessage(beatFitFor(beatEditTime)));
}
function applyHistory(back) {
  const from=back?undoStack:redoStack, to=back?redoStack:undoStack;
  if(raw || busy || !from.length) return;
  const {state,markersOnly,steadyGrid,source}=from.pop();
  if(source){
    // A new analysis changes the reference grid as well as the edited
    // positions. Never send this transition through the marker diff writer.
    to.push({source:analysis,state:edited});
    analysis=source;original=modelNodes(source.result);edited=state;
    selectedId=null;beatEditTime=null;audioSelection=null;previousMeter=null;
    closeMeterEditor();invalidateGrid(true);resetClicks();refresh();
    onDetectionHistory?.(back);
    return;
  }
  to.push({state:edited,markersOnly,steadyGrid});edited=state;refreshEdit(markersOnly,steadyGrid);
  onMarkerEdit?.(to.at(-1).state);
}
function setRaw(value) {
  if(raw===value) return;
  closeMeterEditor();
  if(kind==="audio")kind="grid";
  audioSelection=null;raw=value; invalidateGrid(); refresh();
}
function select(k,id=null) {kind=k;selectedId=id;beatEditTime=null;refresh();}
const laneEvents=k=>k==="grid"?scoreEvents:k==="bars"?barLaneEvents():k==="tempos"?tempoLaneEvents():data()[k];
const chosen = () => laneEvents(kind)?.find(n=>n.id===selectedId) ??
  (kind==="tempos" && showingGridTempo()?edited.tempos.find(n=>n.id===selectedId):undefined);
function sourceBar(event){
  if(!event)return null;
  if(event.barMarkerId)return barMarkers.find(b=>b.id===event.barMarkerId)??null;
  const bars=barMarkers,n=bars[lower(bars,event.time-1e-6)];
  if(n && Math.abs(n.time-event.time)<=1e-6)return n;
  const index=event.bar-1,anchor=gridRanges[index]?.anchorTime;
  if(event.source!=="localBeat" || anchor==null)return null;
  const candidate=bars[lower(bars,anchor-.0005)];
  return candidate && ScoreGrid.boundaryIndex(candidate,scoreEvents,gridRanges)===index?candidate:null;
}
function linkedBeatFor(marker){
  const direct=markerAt("beats",marker.time);
  if(direct)return direct;
  // A previously fitted downbeat can be just off the original bar marker.
  // Only use its beat if the grid has linked that exact boundary to this marker.
  const i=ScoreGrid.boundaryIndex(marker,scoreEvents,gridRanges);
  const pulse=i>=0 && scoreEvents[gridRanges[i].left];
  if(pulse?.source==="localBeat")return markerAt("beats",pulse.time);
}
function placeBar(n,before,reference){
  const linked=reference?.beat;
  if(linked){
    linked.time=n.time;
    linked.manual=true;
    sorted(edited.beats);
  }
  const prev=before.bars.find(b=>b.id===n.id);
  const score=reference?.score??scoreEvents,ranges=reference?.ranges??gridRanges;
  // An explicit grid drag identifies the exact edge. Do not infer a new
  // split from the number of input beats in either adjacent measure.
  if(reference?.boundary!=null){
    const r=ranges[reference.boundary],mode=$("gridMode").value;
    const projected=mode==="tempo" || (r ? score[r.left].rangeFactor || score[r.left-1]?.rangeFactor : scaledAt(n.time));
    const old=prev?.gridLine;
    if(old && (!projected || old.displayMode===mode))n.gridLine=old;
    else{
      n.gridLine={clockTime:old?old.clockTime:prev?.time??null,replaces:r?.anchorTime??null};
      if(projected){
        n.gridLine.displayMode=mode;
        if(old)n.gridLine.base=prev;
      }
    }
    initializeBeatSnaps(before.beats);
    return true;
  }
  if($("gridMode").value!=="anchors")return false;
  const requested=n.time;
  if(!ScoreGrid.placeBarLine(n,prev,score,ranges,edited.beats,duration(),reference?.initial,!!linked))return false;
  if(markerAt("bars",n.time,n.id))n.time=requested;
  initializeBeatSnaps(before.beats);
  return true;
}
function commitBar(n,before,reference){
  const placed=placeBar(n,before,reference);
  sorted(edited.bars);kind="bars";selectedId=n.id;
  remember(before,false,false,!placed);
  if(placed){
    const line=effectiveBars.find(p=>p.barMarkerId===n.id);
    if(line)notify("第 "+barNumber(line.bar)+" 小节从 "+fmt(line.time,true)+" 开始，已核对两侧拍点");
  }
}
function addAt(k,t,fromGrid=false) {
  if(raw || opening || !track) return;
  const time=snapTime(t,k,null);
  const split=fromGrid?{boundary:-1}:undefined;
  if(fromGrid){
    const exists=effectiveBars.find(b=>Math.abs(b.time-time)<.0005);
    if(exists){select("grid",exists.id);return;}
    if(time>=duration() || (scoreEvents.length && time<scoreEvents[0].time)){
      notify("请在现有网格范围内添加小节线");return;
    }
  }
  if(k==="bars" && edited.displayMerges?.length){
    const match=edited.displayMerges.find(c=>c.mode===$("gridMode").value && Math.abs(c.time-time)<.0005);
    if(match){
      const before=structuredClone(edited);
      edited.displayMerges=edited.displayMerges.filter(c=>c!==match);
      remember(before,false,false,false);
      select("grid",effectiveBars.find(p=>Math.abs(p.time-time)<.0005)?.id);
      return;
    }
  }
  let n=markerAt(k,time);
  if(!n && k==="bars")n=edited.bars.find(x=>Math.abs(x.time-time)<.0005);
  if(n && k==="bars" && edited.hiddenBarIds?.includes(n.id)){
    const before=structuredClone(edited);
    edited.hiddenBarIds=edited.hiddenBarIds.filter(id=>id!==n.id);
    if(n.gridLine || n.mergedAnchor!=null){
      delete n.mergedAnchor;
      kind=k;selectedId=n.id;remember(before,false,false,false);
    }else if((fromGrid || $("gridMode").value==="anchors") && !effectiveBars.some(b=>Math.abs(b.time-n.time)<.0005))commitBar(n,before,split);
    else{kind=k;selectedId=n.id;remember(before,true);}
  }else if(n && k==="bars" && (fromGrid || $("gridMode").value==="anchors") && !n.gridLine){
    commitBar(n,structuredClone(edited),split);
  }else if(n){
    select(k,n.id);notify("该位置已有"+kinds[k]+"，已选中");
  }else{
    const before=structuredClone(edited);
    n={time,id:crypto.randomUUID(),manual:true};
    edited[k].push(n);
    if(k==="bars")commitBar(n,before,split);
    else{sorted(edited[k]);kind=k;selectedId=n.id;rememberPoint(before,k,[n.time]);}
  }
  if(fromGrid){
    const line=effectiveBars.find(p=>sourceBar(p)?.id===n.id);
    if(line)select("grid",line.id);
  }else if(k==="bars" && showingScoreBars()){
    const bar=effectiveBars.find(p=>sourceBar(p)?.id===n.id);
    if(bar)select("bars",bar.id);
    else{
      setBarView("anchors",n.id);
      notify("已在「小节标记」中选中这条线，可试听或调整位置");
    }
  }
}
function canMergeLine(event){
  return !raw && event?.accent==="down" && event.bar>1;
}
function removeMark() {
  if(raw || kind==="audio") return;
  if(kind==="tempos" && showingGridTempo()){
    const point=chosen();
    if(!point?.manual){notify("圆点显示网格主拍速度。双击设置速度点，上下拖动调整 BPM。");return;}
    const before=structuredClone(edited),source=original.tempos.find(n=>n.id===point.id);
    if(source)edited.tempos[edited.tempos.indexOf(point)]={...source};
    else edited.tempos=edited.tempos.filter(n=>n!==point);
    sorted(edited.tempos);selectedId=null;remember(before,false,false,false);return;
  }
  const selected=chosen(),scoreBar=kind==="grid" || (kind==="bars" && showingScoreBars());
  if(scoreBar && !canMergeLine(selected))return;
  const node=scoreBar?sourceBar(selected):selected;
  if(!node && !scoreBar)return;
  const before=structuredClone(edited);
  if(kind==="bars" || scoreBar){
    const follow=$("gridMode").value==="anchors";
    const boundary=scoreBar?selected.bar-1:ScoreGrid.hideBarMarker(edited,node,scoreEvents,gridRanges,follow);
    if(scoreBar){
      if(node?.gridLine?.displayMode===$("gridMode").value){
        ScoreGrid.hideBarMarker(edited,node,scoreEvents,gridRanges,true);
      }else if(!follow || selected.rangeFactor || scoreEvents[gridRanges[boundary].left-1]?.rangeFactor){
        (edited.displayMerges??=[]).push({time:gridRanges[boundary].anchorTime,mode:$("gridMode").value});
      }else if(!ScoreGrid.mergeGridBoundary(edited,scoreEvents,gridRanges,boundary,node))return;
    }
    const previousCount=effectiveBars.length;
    const start=gridRanges[boundary-1] && scoreEvents[gridRanges[boundary-1].left].time;
    selectedId=null;
    remember(before,!scoreBar && (!follow || (boundary<1 && !node?.gridLine)),false,false);
    if(start!=null && effectiveBars.length<previousCount){
      const fit=beatFitFor(start);
      const result=fit?.aligned?fit.count+" 个拍点已对齐":fit?fit.count+" 个拍点，"+fit.expected+" 条主拍线":"已重新核对拍点";
      notify("已合并为第 "+barNumber(boundary)+" 小节，"+result);
    }else notify("已删除小节标记");
    return;
  }
  edited[kind]=edited[kind].filter(n=>n.id!==node.id);
  selectedId=null;rememberPoint(before,kind,[node.time]);
}
function snapTime(t,k,id,carryingBeat=false) {
  t=clamp(t,0,duration());
  if(!snap || carryingBeat)return Math.min(duration(),Math.round(t*1000)/1000);
  const beats=k==="beats"?data().beats:effectiveBeats, i=lower(beats,t);
  const near=beats.slice(Math.max(0,i-2),i+2).filter(n=>!(k==="beats"&&n.id===id)).sort((a,b)=>Math.abs(a.time-t)-Math.abs(b.time-t))[0];
  return near && Math.abs(near.time-t)<=Math.min(.15,span*.012) ? near.time : t;
}
function setButtons(){
  $("dragHint").textContent=raw?"单击波形定位":"拖动绿线调整小节 · 空白处拖选 · 双击添加小节线";
  $("detect").disabled=!track || busy || opening;
  $("detectLabel").textContent=busy?"检测中…":analysis && !projectSource()?"重新检测":"检测节奏";
  reportReady(!busy && !raw && gridTempos.length>=2);
  $("play").disabled=!track || opening; $("home").disabled=!track || opening;
  $("rawBtn").disabled=!analysis; $("rawTab").disabled=!analysis;
  $("editedTab").setAttribute("aria-pressed",String(!raw));$("rawTab").setAttribute("aria-pressed",String(raw));
  $("undo").disabled=raw || !undoStack.length;$("redo").disabled=raw || !redoStack.length;
  $("snap").disabled=raw || !track || opening;
  meterAdd.disabled=!track || opening || raw;
  tempoAdd.disabled=meterAdd.disabled;
  $("barsAdd").disabled=$("beatsAdd").disabled=meterAdd.disabled;
}
function closeMeterEditor(){
  const pop=$("meterEditor");
  if(pop.matches(":popover-open"))pop.hidePopover();
}
function meterForm(marker,position,popup=false){
  const initial=marker || meterAt(position) || data().meters[0] || {numerator:4,denominator:4,beatQuarters:1};
  const form=document.createElement("form");
  form.className="meterForm";
  form.innerHTML='<label class="field">生效位置（秒）<input name="at" type="number" min="0" step="any" required></label>'+
    '<div class="fieldrow"><label class="field">拍号<input name="signature" list="meterPresets" maxlength="9" required autocomplete="off"></label>'+
    '<label class="field">主拍分组<input name="groups" maxlength="64" autocomplete="off"></label></div>'+
    '<details><summary>检测拍单位</summary><label class="field">每检测拍的四分音符数<input name="quarters" type="number" min="0.0625" max="16" step="any" required></label></details>'+
    '<div class="formError" role="alert"></div>';
  const {at,signature,groups,quarters}=form.elements;
  at.max=duration();at.value=Math.min(duration(),+position.toFixed(6));
  signature.value=initial.numerator+"/"+initial.denominator;
  const auto=ScoreGrid.grouping({numerator:initial.numerator}).join("+");
  const current=initial.groups?.join("+");
  groups.value=current===auto?"":current||"";
  quarters.value=initial.beatQuarters??1;
  const error=form.querySelector(".formError");
  const fraction=()=>signature.value.trim().replaceAll("／","/").match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
  const updateHint=()=>{
    const count=Number(fraction()?.[1]);
    groups.placeholder=count>0 && count<=32?ScoreGrid.grouping({numerator:count}).join("+"):"留空自动";
    error.textContent="";
  };
  updateHint();signature.addEventListener("input",()=>{
    if(projectSource() && groups.value===current && initial.groups.every(v=>v===1))groups.value="";
    updateHint();
  });
  if(raw){for(const input of form.querySelectorAll("input"))input.disabled=true;return form;}
  const row=document.createElement("div");row.className="actionrow";
  row.innerHTML='<button type="submit">应用拍号</button>';
  if(marker){
    const del=document.createElement("button");del.type="button";del.textContent="删除";
    del.onclick=()=>{closeMeterEditor();kind="meters";selectedId=marker.id;removeMark();};row.append(del);
  }
  if(popup){
    const cancel=document.createElement("button");cancel.type="button";cancel.textContent="取消";
    cancel.onclick=closeMeterEditor;row.append(cancel);
  }
  form.append(row);
  form.onsubmit=e=>{
    e.preventDefault();
    if(!track || raw || opening)return;
    const match=fraction(),num=Number(match?.[1]),den=Number(match?.[2]);
    if(num<1 || num>32 || ![1,2,4,8,16,32,64].includes(den)){
      error.textContent="请输入有效拍号，例如 3/4 或 6/8。";signature.focus();return;
    }
    const parts=groups.value.trim().replaceAll("＋","+");
    const pattern=parts?parts.split("+").map(v=>Number(v.trim())):null;
    if(pattern && (!pattern.every(v=>Number.isInteger(v)&&v>0) || pattern.reduce((a,b)=>a+b,0)!==num)){
      error.textContent="分组之和须为 "+num+"，留空可自动分组。";groups.focus();return;
    }
    const time=at.valueAsNumber;
    if(edited.meters.some(m=>m.id!==marker?.id && Math.abs(m.time-time)<.0005)){
      error.textContent="该位置已有拍号，请编辑已有标记。";at.focus();return;
    }
    const before=structuredClone(edited);
    const n=marker?edited.meters.find(m=>m.id===marker.id):{id:crypto.randomUUID()};
    if(!n){closeMeterEditor();return;}
    if(quarters.valueAsNumber!==(initial.beatQuarters??1))n.customBeatUnit=true;
    Object.assign(n,{time,numerator:num,denominator:den,beatQuarters:quarters.valueAsNumber});
    if(pattern)n.groups=pattern;else delete n.groups;
    if(!original.meters.length && !edited.meters.length)edited.timingMeters=[structuredClone(n)];
    if(!marker)edited.meters.push(n);
    sorted(edited.meters);kind="meters";selectedId=n.id;closeMeterEditor();remember(before);
  };
  return form;
}
function openMeterEditor(time,marker,anchorX,anchorY){
  if(!track || opening || raw)return;
  const position=marker?.time??snapTime(time,"meters",null);
  marker ||= edited.meters.find(m=>Math.abs(m.time-position)<.0005);
  closeMeterEditor();select("meters",marker?.id??null);
  const form=meterForm(marker,marker?.time??position,true);
  showPointForm(marker?"编辑拍号":"在此设置拍号",form,anchorX,anchorY,form.elements.signature);
}
function showPointForm(caption,form,anchorX,anchorY,input){
  const pop=$("meterEditor"),title=document.createElement("h3");
  title.textContent=caption;pop.dataset.lane=kind;pop.setAttribute("aria-label",caption);
  pop.replaceChildren(title,form);pop.showPopover();
  const rect=pop.getBoundingClientRect();
  pop.style.left=clamp(anchorX,8,Math.max(8,innerWidth-rect.width-8))+"px";
  pop.style.top=(anchorY+8+rect.height<=innerHeight-8?anchorY+8:Math.max(8,anchorY-rect.height-8))+"px";
  input.focus({preventScroll:true});input.select();
}
meterAdd.onclick=e=>{
  e.stopPropagation();
  const rect=meterAdd.getBoundingClientRect();
  openMeterEditor(audio.currentTime,null,rect.right,rect.top);
};
function applyTempo(marker,time,bpm){
  if(!track || opening || raw)return false;
  if(marker){
    marker=edited.tempos.find(n=>n.id===marker.id);
    if(!marker)return false;
  }
  if(!Number.isFinite(bpm) || bpm<1 || bpm>maxTempoBpm || !Number.isFinite(time) || time<0 || time>duration())return false;
  if(edited.tempos.some(n=>n.id!==marker?.id && Math.abs(n.time-time)<.0005)){
    notify("该位置已有速度点");return false;
  }
  const before=structuredClone(edited),node=marker || {id:crypto.randomUUID()};
  node.time=time;node.bpm=bpm;node.manual=true;
  if(!marker)edited.tempos.push(node);
  sorted(edited.tempos);kind="tempos";selectedId=node.id;closeMeterEditor();remember(before,false,false,false);
  return true;
}
function tempoForm(marker,time,popup=false){
  const form=document.createElement("form");form.className="meterForm";
  form.innerHTML='<label class="field">生效位置（秒）<input name="at" type="number" min="0" step="any" required></label>'+
    '<label class="field">四分音符速度（BPM）<input name="bpm" type="number" min="1" max="'+maxTempoBpm+'" step="any" required></label>';
  const {at,bpm}=form.elements;at.max=duration();at.value=Math.min(duration(),+time.toFixed(6));
  const inferred=showingGridTempo()?gridTempoAt(time)?.quarterBpm:null;
  bpm.value=marker?.bpm ?? (inferred>=1 && inferred<=maxTempoBpm?+inferred.toFixed(6):null) ?? data().tempos[lower(data().tempos,time+1e-7)-1]?.bpm ?? analysis?.result.bpm ?? "";
  if(raw){at.disabled=true;bpm.disabled=true;return form;}
  const actions=document.createElement("div");actions.className="actionrow";actions.innerHTML='<button type="submit">应用速度</button>';
  if(marker){
    const del=document.createElement("button");del.type="button";del.textContent="删除";
    del.onclick=()=>{closeMeterEditor();if(showingGridTempo()&&!marker.manual)setTempoView(false);kind="tempos";selectedId=marker.id;removeMark();};actions.append(del);
  }
  if(popup){
    const cancel=document.createElement("button");cancel.type="button";cancel.textContent="取消";cancel.onclick=closeMeterEditor;actions.append(cancel);
  }
  form.append(actions);
  form.onsubmit=e=>{
    e.preventDefault();
    const t=Math.abs(at.valueAsNumber-time)<.00000051?time:at.valueAsNumber;
    applyTempo(marker,t,bpm.valueAsNumber);
  };
  return form;
}
function openTempoEditor(time,marker,x,y){
  if(!track || opening || raw)return;
  const t=marker?.time??snapTime(time,"tempos",null);
  if(showingGridTempo())marker=null;
  marker ||= edited.tempos.find(n=>Math.abs(n.time-t)<.0005);
  closeMeterEditor();select("tempos",showingGridTempo()?gridTempoAt(t)?.id:marker?.id??null);
  const form=tempoForm(marker,marker?.time??t,true);
  showPointForm(marker?"编辑速度点":"在此设置速度点",form,x,y,form.elements.bpm);
}
tempoAdd.onclick=e=>{
  e.stopPropagation();const r=tempoAdd.getBoundingClientRect();openTempoEditor(audio.currentTime,null,r.right,r.top);
};
function panel() {
  const area=$("markerPanel"), n=chosen();
  area.style.setProperty("--marker",info[kind][1]);
  area.replaceChildren();
  const title=document.createElement("h3");
  if(kind==="audio" && audioSelection){
    title.textContent="选区网格倍率";area.append(title);
    const dl=document.createElement("dl");dl.className="gridFacts";
    const {start:a,end:b}=audioSelection;
    const ranges=currentRegions().filter(r=>r.start<b-1e-7 && r.end>a+1e-7);
    const rate=!ranges.length?"1×":ranges.length===1 && ranges[0].start<=a+1e-7 && ranges[0].end>=b-1e-7?
      factorName(ranges[0].factor):"分段倍率";
    const count=points=>lower(points,b-1e-7)-lower(points,a-1e-7);
    const source=unscaledGrid.score.filter(p=>p.sub===1);
    for(const [label,value] of [["选区时长",(b-a).toFixed(3)+" 秒"],["当前倍率",rate],
      ["主拍数",count(source)+" → "+count(gridTempos)],["小节起点",count(unscaledGrid.bars)+" → "+count(effectiveBars)]]){
      const dt=document.createElement("dt"),dd=document.createElement("dd");
      dt.textContent=label;dd.textContent=value;dl.append(dt,dd);
    }
    const hint=document.createElement("p");
    hint.textContent="左侧为原网格，右侧为选区调整后。倍率按当前主拍叠乘，原曲保持原速。可输入 1.5 或 2/3，点「整小节」可扩展到小节线。";
    area.append(dl,hint);
    for(const r of ranges){
      const pick=document.createElement("button");pick.className="addMark";
      pick.textContent=fmt(r.start,true)+" – "+fmt(r.end,true)+"  "+factorName(r.factor);
      pick.onclick=()=>selectAudio(r.start,r.end);area.append(pick);
    }
    return;
  }
  const scoreBar=kind==="bars" && showingScoreBars();
  if(kind==="tempos" && showingGridTempo() && !n?.manual){
    title.textContent=n?"第 "+barNumber(n.bar)+" 小节 · 第 "+n.beat+" 拍":"网格速度";
    area.append(title);
    if(n){
      const facts=[["主拍速度",n.bpm.toFixed(2)+" BPM"],["起点",fmt(n.time,true)]];
      if(n.nextTime!==null)facts.push(["下一主拍",fmt(n.nextTime,true)],["主拍间隔",((n.nextTime-n.time)*1000).toFixed(1)+" ms"]);
      else facts.push(["末拍速度","沿用上一拍"]);
      if(n.quarters!==1)facts.push(["折算四分音符",n.quarterBpm.toFixed(2)+" BPM"]);
      if(n.barBpm)facts.push(["小节均速",n.barBpm.toFixed(2)+" BPM"]);
      const dl=document.createElement("dl");dl.className="gridFacts";
      for(const [key,val] of facts){
        const dt=document.createElement("dt"),dd=document.createElement("dd");
        dt.textContent=key;dd.textContent=val;dl.append(dt,dd);
      }
      area.append(dl);
    }
    const hint=document.createElement("p");
    hint.textContent="上下拖动圆点调整速度，双击空白处新增速度点。菱形表示手动速度点，按 Delete 可撤销该点的调整。";
    const input=document.createElement("button");input.className="addMark";input.textContent="编辑输入速度与倍率";
    input.onclick=()=>setTempoView(false);
    area.append(hint,input);
    return;
  }
  if(kind==="grid" || scoreBar){
    title.textContent=n?"第 "+barNumber(n.bar)+" 小节"+(scoreBar?"":" · 第 "+n.beat+" 拍"):scoreBar?"实际小节":info.grid[0];
    area.append(title);
    if(n){
      const dl=document.createElement("dl");dl.className="gridFacts";
      const facts=[
        ["网格位置",fmt(n.time,true)],["拍号",n.meter.numerator+"/"+n.meter.denominator],
        ["分组",n.groups.join("+")],["分母单位","第 "+n.unit+" 个"],
        ["力度",{down:"小节重拍",secondary:"次重拍",beat:"普通主拍",sub:"拍内细分"}[n.accent]],
        ["定位来源",{project:"工程网格",bar:"小节起点",meter:"换拍号",beat:"检测拍点",localBeat:"本小节拍点对齐",interpolated:"拍间推算",tempo:"速度推算",range:"选区倍率"}[n.source]]
      ];
      if(scoreBar){
        const end=effectiveBars[lower(effectiveBars,n.time+.000001)]?.time ?? duration();
        const tempo=gridTempoAt(n.time);
        facts.unshift(["小节结束",fmt(end,true)],["小节时长",(end-n.time).toFixed(3)+" 秒"]);
        if(tempo)facts.push(["起点主拍速度",tempo.bpm.toFixed(2)+" BPM"]);
        if(tempo?.barBpm)facts.push(["小节均速",tempo.barBpm.toFixed(2)+" BPM"]);
      }
      const base=baselineEvents.find(p=>p.id===n.id);
      if(!raw && base){const ms=Math.round((n.time-base.time)*1000);facts.push(["与原始同编号位置",(ms>0?"+":"")+ms+" ms"]);}
      for(const [key,val] of facts){const dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=key;dd.textContent=val;dl.append(dt,dd);}
      area.append(dl);
    }
    if(canMergeLine(n)){
      const i=n.bar-1,prev=scoreEvents[gridRanges[i-1].left],end=scoreEvents[gridRanges[i].right]?.time??duration();
      const count=lower(edited.beats,end-1e-7)-lower(edited.beats,prev.time-1e-7);
      const summary=document.createElement("p");
      summary.textContent="合并范围内有 "+count+" 个拍点，左侧 "+prev.meter.numerator+"/"+prev.meter.denominator+
        " 需要 "+prev.groups.length+" 个主拍。"+(count===prev.groups.length?"":"合并后仍需校准拍点。");
      const del=document.createElement("button");del.className="addMark";
      del.textContent="删除小节线 · 合并第 "+barNumber(n.bar-1)+"、"+barNumber(n.bar)+" 小节";
      del.title="删除这条实际分界（Delete）";del.onclick=removeMark;area.append(summary,del);
    }
    if(scoreBar){
      const hint=document.createElement("p");hint.textContent="每条线对应实际网格的一次小节重拍。「试听小节线」播放这些位置。";area.append(hint);
      if(track && !raw){
        const add=document.createElement("button");add.className="addMark";add.textContent="在播放头添加小节线";
        add.onclick=()=>$("barsAdd").click();area.append(add);
      }
      if(data().bars.length || analysis){
        const anchor=sourceBar(n),btn=document.createElement("button");btn.className="addMark";
        btn.textContent=anchor && !raw?"编辑同位置的小节标记":"查看小节标记";
        btn.onclick=()=>{setBarView("anchors",anchor?.id);};area.append(btn);
      }
      return;
    }
    const hint=document.createElement("p");
    hint.textContent=!analysis && !scoreEvents.length?"检测节奏，或手动设置拍号和速度，即可生成网格。":$("gridMode").value==="anchors"?
      "网格跟随实拍，手动改速的区间按新 BPM 连续数拍。改拍号沿用这些主拍的位置。":"网格按速度轨连续走拍。自定义拍号在已有主拍上重新分小节。";
    area.append(hint);
    if(analysis && $("gridMode").value==="anchors" && data().bars.length && scoreEvents.some(p=>p.accent==="down" && p.time>data().bars.at(-1).time+.0001)){
      const tail=document.createElement("p");tail.textContent="末条检测或编辑小节线之后的网格按速度推算，点小节线可查看定位来源。";area.append(tail);
    }
    if(analysis&&!n){const note=document.createElement("p");note.textContent="拖动波形或"+info.grid[0]+"上的绿线调整小节位置，双击空白处添加小节线。选中绿线后按 Delete 合并两侧小节。";area.append(note);}
    if(analysis && !raw && data().meters.length){
      const edit=document.createElement("button");edit.className="addMark";edit.textContent="编辑此处拍号与分组";
      edit.onclick=()=>{const meter=n?.meter || meterAt(audio.currentTime) || data().meters[0];select("meters",meter.id);};
      area.append(edit);
    }
    return;
  }
  const markerName=kind==="bars"?"小节标记":kinds[kind];
  if(kind==="bars" && n)title.textContent=barLabels.get(n.id).title;
  else title.textContent=n?markerName+" "+(data()[kind].indexOf(n)+1):kind==="bars"?"小节标记":info[kind][0];
  area.append(title);
  if(n && kind==="meters"){
    area.append(meterForm(n,n.time));
  }else if(n && kind==="tempos"){
    area.append(tempoForm(n,n.time));
  }else if(n) {
    const form=document.createElement("form");
    const field=(caption,value,step,min,max)=>{
      const label=document.createElement("label");label.className="field";label.textContent=caption;
      const el=document.createElement("input");el.type="number";el.step=step;el.min=min;el.max=max;el.required=true;el.disabled=raw;el.value=value;
      label.append(el);form.append(label);return el;
    };
    const time=field("位置（原音频秒）",Math.min(duration(),+n.time.toFixed(6)),"any",0,duration());
    if(!raw){
      const row=document.createElement("div");row.className="actionrow";
      row.innerHTML='<button type="submit">应用修改</button><button type="button">删除</button>';
      if(kind==="bars"){
        const merge=$("gridMode").value==="anchors" && ScoreGrid.boundaryIndex(n,scoreEvents,gridRanges)>0;
        row.lastChild.textContent=merge?"删除并合并":"删除标记";
      }
      row.lastChild.onclick=removeMark;form.append(row);
      form.onsubmit=e=>{
        e.preventDefault();
        if(markerAt(kind,+time.value,n.id)){notify("该位置已有同类标记");return;}
        const beat=kind==="bars" && n.time!==+time.value && linkedBeatFor(n);
        if(beat && markerAt("beats",+time.value,beat.id)){notify("目标位置已有节拍点，小节和拍点未移动");return;}
        const before=structuredClone(edited),oldTime=n.time;n.time=+time.value;
        if(kind==="bars"){commitBar(n,before,{beat,initial:oldTime});return;}
        if(kind==="beats" && oldTime!==n.time)n.manual=true;
        sorted(edited[kind]);rememberPoint(before,kind,[oldTime,n.time]);
      };
    }
    area.append(form);
  }
  if(n){
    const source=original[kind].find(x=>x.id===n.id);
    const note=document.createElement("p");
    const diff=source ? Math.round((n.time-source.time)*1000) : 0;
    note.textContent=source?(projectSource()?"工程位置 ":"模型位置 ")+source.time.toFixed(3)+" 秒"+(diff?" · "+(diff>0?"推后 ":"提前 ")+Math.abs(diff)+" ms":""):"手动添加";area.append(note);
    if(kind==="beats"){
      const status=document.createElement("p");
      status.id="beatStatus";area.append(status);
    }
    if(kind==="bars" && !raw){
      const beat=linkedBeatFor(n);
      if(beat){
        const hint=document.createElement("p");
        hint.textContent="移动时带动节拍 "+(edited.beats.indexOf(beat)+1);
        area.append(hint);
      }
    }
    if(kind==="bars" && scoreEvents.length){
      const status=document.createElement("p"),used=!unusedBars.includes(n);
      status.textContent=used?"已采用 · 实际小节线":"未采用 · 参考标记";
      status.style.color=used?"var(--green)":"var(--bars)";
      area.append(status);
      const i=lower(scoreEvents,n.time);
      const [nearest]=scoreEvents.slice(Math.max(0,i-1),i+1).sort((a,b)=>Math.abs(a.time-n.time)-Math.abs(b.time-n.time));
      const offset=Math.round((n.time-nearest.time)*1000),position=document.createElement("p");
      position.textContent="最近网格位置：第 "+barNumber(nearest.bar)+" 小节 · 第 "+nearest.beat+" 拍"+
        (nearest.sub>1?" · 细分 "+nearest.sub:"")+(offset?"（标记"+(offset>0?"晚 ":"早 ")+Math.abs(offset)+" ms）":"（重合）");
      area.append(position);
      if(!raw && $("gridMode").value==="anchors"){
        const boundary=ScoreGrid.boundaryIndex(n,scoreEvents,gridRanges);
        if(boundary<0){
          const fit=beatFitFor(n.time);
          if(fit){
            const counts=document.createElement("p");
            counts.textContent="第 "+barNumber(fit.bar)+" 小节内有 "+fit.count+" 个拍点，当前有 "+fit.expected+" 条主拍线。";
            area.append(counts);
          }
          const split=document.createElement("button");
          split.className="addMark";split.textContent="从这里另起小节";
          split.onclick=()=>commitBar(n,structuredClone(edited));area.append(split);
        }else{
          for(const i of [boundary-1,boundary]){
            if(i<0)continue;
            const fit=ScoreGrid.matchBeatRange(scoreEvents,gridRanges[i],edited.beats,duration());
            const summary=document.createElement("p");
            const state=fit.aligned?"已对齐":fit.count===fit.expected?"首拍待对齐":"应有 "+fit.expected+" 个";
            summary.textContent="第 "+barNumber(fit.bar)+" 小节 · "+fit.count+" 个拍点，"+state;
            if(fit.aligned)summary.style.color="var(--green)";
            area.append(summary);
          }
        }
      }
    }
  } else {
    const desc=document.createElement("p");
    desc.textContent=raw?"点击标记查看原始位置和数值。":kind==="tempos"?"连续速度点的最高 BPM 比最低值高出不超过 8% 时合为一段。选择范围可批量调整倍率，双击速度点可单独编辑。":kind==="meters"?"双击轨道设置拍号，拖动换拍线可调整生效时间。":"点左侧 + 在播放头添加，或双击轨道空白处。拖动标记可调整位置。";area.append(desc);
  }
  if(!raw && track){
    const el=document.createElement("button");el.className="addMark";
    el.textContent=kind==="meters"?"在播放头设置拍号":"在播放头添加"+kinds[kind];
    el.onclick=()=>kind==="meters"?meterAdd.click():kind==="tempos"?tempoAdd.click():addAt(kind,audio.currentTime);area.append(el);
  }
  if(kind==="beats" && !raw && track){
    const status=document.createElement("p");
    status.id="beatRangeInfo";area.append(status);
  }
  if(analysis){
    const locked=$("gridMode").value==="anchors";
    const impact={meters:"换拍号沿用已有主拍和 BPM，只重排小节、重音和拍内细分。换拍点落在两拍之间时，从下一主拍起算。",
      bars:locked?"双击波形另起小节。单击波形上的绿线，按 Delete 合并两侧小节。":"按速度推演时，从首个计时位置按 BPM 数拍。删除小节标记仅影响标记轨的显示和试听。",
      beats:"当小节内的主拍线和节拍点数量相等时，网格会依次吸附到拍点，包括第一拍。选择「"+$("clickMode").options[0].textContent+"」可听到结果。",
      tempos:"从这个速度点到下一个速度点，主拍和小节重音按新 BPM 与当前拍号重算。"};
    const note=document.createElement("p");note.textContent=impact[kind];area.append(note);
  }
}
function refresh(){
  syncGrid();setButtons();syncSelectionTools();panel();
  for(const k of Object.keys(info)){
    $("label-"+k).classList.toggle("chosen",k===kind);
    if(k==="bars"){updateBarCount();continue;}
    if(k==="tempos"){
      syncTempoView();
      // Refresh the ranges before the next input. A delayed form reset can
      // otherwise erase a ratio typed between an edit and the next draw.
      if(!showingGridTempo())drawTempoActions();
      continue;
    }
    $("count-"+k).textContent=k==="audio" ? (track?(track.channels?.length===1?"MONO":"STEREO"):"—") : k==="grid" ? (scoreEvents.length ? scoreEvents.at(-1).bar+" 小节":"—") : k==="meters" ? (track?data().meters.length+" 段":"—") : (track ? data()[k].length+" 拍":"—");
  }
  if(currentRegions().length || activeTempoPlan.some(n=>n.corrected))$("count-beats").textContent="上校正 · 下输入";
  const r=analysis?.result;
  const project=!!projectSource();
  $("rawTab").textContent=project?"工程原始":"模型原始";
  $("bpmTop").previousElementSibling.textContent=project?"工程速度":"模型速度";
  document.querySelector(".modelbar h2").textContent=project?"工程网格":"模型返回";
  document.querySelector("#jsonDialog h2").textContent=project?"工程原始网格":"模型原始响应";
  $("modelName").textContent=r?.detector||"";
  $("bpmTop").textContent=Number.isFinite(r?.bpm)?r.bpm.toFixed(2):"—";
  const mi=$("modelInfo");mi.replaceChildren();
  if(r){
    const s=document.createElement("div");s.className="modelstats";
    for(const [value,label] of [[r.downbeats.length,"小节起点"],[r.beats.length,"节拍点"],[r.tempos.length,"速度点"],[r.meters.length,"拍号记录"],[Number.isFinite(r.confidence)?Math.round(r.confidence*100)+"%":"—","置信度"]]){
      if(project && label==="置信度")continue;
      const item=document.createElement("span"),v=document.createElement("b");v.textContent=value;item.append(v,label);s.append(item);
    }mi.append(s);
    if(r.warnings?.length){const p=document.createElement("p");p.className="warn";p.textContent=r.warnings.join(" ");mi.append(p);}
  }else mi.textContent="等待完整音频的测速结果";
  previousMeter=null;redraw();
}
async function loadTrack(request,rememberTrack=true,analyzeAfter=false){
  closeMeterEditor();
  let shouldAnalyze=false;
  const g=++generation;opening=true;busy=false;audio.pause();resetClicks();status("正在准备完整音频");setButtons();
  try{
    const t=await request;
    if(g!==generation)return;
    track=t; audio.src="/api/audio/"+t.id; audio.load(); start=0;span=Math.min(24,t.duration);
    $("barView").value=calibration?"anchors":"score";
    try{
      const pref=localStorage.getItem(storagePrefix+":bar-view:"+t.id);
      if(pref==="anchors" || pref==="score")$("barView").value=pref;
    }catch{}
    $("songName").textContent=t.name.replace(/\.[^.]+$/,"");$("songMeta").textContent=t.name+"  ·  44.1 kHz  ·  双声道";
    $("durationTop").textContent=fmt(t.duration);$("saved").textContent="编辑保存在此浏览器";
    if([...$("library").options].some(o=>o.value===t.name))$("library").value=t.name;else $("library").value="";
    if(rememberTrack){try{localStorage.setItem(storagePrefix+":last",t.id);}catch{}}
    const url=new URL(location.href);
    if(url.searchParams.has("track") && url.searchParams.get("track")!==t.id){
      url.searchParams.set("track",t.id);url.searchParams.delete("at");window.history.replaceState(null,"",url);
    }
    install(t.analysis);status(t.analysis?"已载入模型结果":"音频已就绪");
    const job=await api("jobs/"+t.id);if(g!==generation)return;
    if(job.state==="working"){busy=true;poll(t.id,g);}
    else if(job.state==="done" && t.analysis?.key!==job.analysis.key){install(job.analysis);status("测速完成");}
    else if(job.state==="error")status(job.message,true);
    if(analyzeAfter && !busy){
      if(analysis)status("已载入这首音频的完整识别结果");
      else shouldAnalyze=true;
    }
  }catch(e){if(g===generation)status(e.message,true);}
  finally{if(g===generation){opening=false;setButtons();redraw();}}
  if(shouldAnalyze && g===generation)await detectTrack();
}
async function poll(id,g){
  try{
    while(g===generation){
      const j=await api("jobs/"+id);if(g!==generation)return;
      if(j.state==="done"){install(j.analysis);status("测速完成");return;}
      if(j.state!=="working")throw new Error(j.message || "测速任务已停止");
      status(j.message);await new Promise(ok=>setTimeout(ok,1100));
    }
  }catch(e){if(g===generation)status(e.message,true);}
  finally{if(g===generation){busy=false;setButtons();}}
}
async function detectTrack(){
  if(!track || busy || opening)return;
  const g=generation,id=track.id;busy=true;setButtons();status("提交完整音频");
  try{await api("analyze/"+id,{method:"POST"});if(g===generation)await poll(id,g);}
  catch(e){if(g===generation){busy=false;setButtons();status(e.message,true);}}
}
$("detect").onclick=detectTrack;
const openLibrary=name=>loadTrack(api("open",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name})}));
$("library").onchange=e=>{if(e.target.value)openLibrary(e.target.value);};
function importAudio(files,analyzeAfter){
  if(files.length!==1){notify("请每次拖入一个音频文件");return;}
  const file=files[0],formats=$("file").accept.split(",");
  if(!formats.some(ext=>file.name.toLowerCase().endsWith(ext))){notify("支持的音频格式："+formats.join("、"));return;}
  if(!file.size || file.size>256*1024*1024){notify("请选择非空且不超过 256 MiB 的音频文件");return;}
  return loadTrack(api("import",{method:"POST",headers:{"X-Filename":encodeURIComponent(file.name)},body:file}),true,analyzeAfter);
}
let analyzeSelection=false;
function pickAudio(analyzeAfter){analyzeSelection=analyzeAfter;$("file").click();}
$("import").onclick=()=>pickAudio(false);
$("dropAudio").onclick=()=>pickAudio(true);
$("file").onchange=e=>{
  if(e.target.files.length)importAudio(e.target.files,analyzeSelection);
  e.target.value="";
};
const audioWindow=$("audioWindow");
const fileDrag=e=>Array.from(e.dataTransfer?.types || []).includes("Files");
document.addEventListener("dragover",e=>{
  if(!fileDrag(e))return;
  e.preventDefault();
  const inside=audioWindow.contains(e.target);
  e.dataTransfer.dropEffect=inside?"copy":"none";
  audioWindow.classList.toggle("dragging",inside);
});
audioWindow.addEventListener("dragleave",e=>{
  if(!audioWindow.contains(e.relatedTarget))audioWindow.classList.remove("dragging");
});
document.addEventListener("drop",e=>{
  if(!fileDrag(e))return;
  e.preventDefault();audioWindow.classList.remove("dragging");
  if(audioWindow.contains(e.target))importAudio(e.dataTransfer.files,true);
});
$("editedTab").onclick=()=>setRaw(false);$("rawTab").onclick=()=>setRaw(true);
$("undo").onclick=()=>applyHistory(true);$("redo").onclick=()=>applyHistory(false);
$("rawBtn").onclick=()=>{if(analysis){$("jsonText").textContent=JSON.stringify(analysis,null,2);$("jsonDialog").showModal();}};
$("closeJson").onclick=()=>$("jsonDialog").close();
$("snap").onclick=()=>{snap=!snap;$("snap").setAttribute("aria-pressed",String(snap));};

function view(left,width=span){
  if(!track)return;
  span=clamp(width,Math.min(1,duration()),duration());start=clamp(left,0,duration()-span);redraw();
}
function zoom(factor,anchor){
  if(!track)return;
  const newSpan=clamp(span*factor,Math.min(1,duration()),duration());
  const at=anchor ?? (audio.currentTime>=start && audio.currentTime<=start+span ? audio.currentTime:start+span/2);
  view(at-(at-start)*newSpan/span,newSpan);
}
$("zoomIn").onclick=()=>zoom(.64);$("zoomOut").onclick=()=>zoom(1/.64);$("fit").onclick=()=>view(0,duration());
function canvasInfo(canvas) {
  const w=canvas.clientWidth,h=canvas.clientHeight;if(!w || !h)return null;
  const ratio=window.devicePixelRatio||1;
  if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);}
  const c=canvas.getContext("2d");c.setTransform(ratio,0,0,ratio,0,0);c.clearRect(0,0,w,h);
  c.font='11px Consolas, "Microsoft YaHei", monospace';c.textBaseline="middle";
  return {c,w,h};
}
const line=(c,x,y,x2,y2,color,width=1)=>{
  c.strokeStyle=color;c.lineWidth=width;c.beginPath();c.moveTo(x,y);c.lineTo(x2,y2);c.stroke();
};
function textAt(c,s,x,y,color){c.fillStyle=color;c.fillText(s,x,y);}
function renderPeaks(c,w,h,left,width,color,peaks=track?.peaks){
  if(!track || !width)return;
  const {peakStep}=track,scale=width/(w*peakStep),base=left/peakStep;
  c.fillStyle=color;
  for(let x=0;x<w;x++){
    const i=Math.floor(base+x*scale),end=Math.min(peaks.length/2,Math.max(i+1,Math.floor(base+(x+1)*scale)));
    let lo=0,hi=0;
    for(let j=i;j<end;j++){lo=Math.min(lo,peaks[j*2]);hi=Math.max(hi,peaks[j*2+1]);}
    const y=h/2-hi*h/286; c.fillRect(x,y,1,Math.max(.7,(hi-lo)*h/286));
  }
}
const xpos=(t,w)=>(t-start)*w/span;
function ticks(w){
  const min=span*65/Math.max(1,w),steps=[.1,.2,.5,1,2,5,10,15,30,60,120,300,600];
  return steps.find(n=>n>=min) || 600;
}
// Scope dashes to guides. Marker stems, the playhead and bar boundaries on audio stay solid.
function withGridStyle(c,render){
  if($("gridStyle").value!=="dashed")return render();
  c.save();c.setLineDash([5,4]);
  try{render();}finally{c.restore();}
}
function grid(c,w,h,ruler=false){
  if(compactView && ruler && overlayGrid()){
    let last=-Infinity;
    visible(effectiveBars,w,(p,i,x)=>{
      if(x-last<29)return;
      line(c,x+.5,5,x+.5,h,"#535961");
      textAt(c,String(barNumber(p.bar)),x+5,12,"#bcc1c8");
      last=x;
    });
    return;
  }
  const step=ticks(w),sub=step/5;
  for(let i=Math.ceil(start/sub-1e-7);i*sub<=start+span+.00001;i++){
    const t=i*sub,x=Math.round(xpos(t,w))+.5,major=i%5===0;
    if(!ruler && !major)continue;
    line(c,x,ruler?(major?h-11:h-5):0,x,h,major?"#343c3e":"#363d40");
    if(ruler && major)textAt(c,step<1?fmt(t,true).slice(0,-2):fmt(t),x+4,12,"#a8b3b4");
  }
}
function visible(nodes,w,fn){
  const a=lower(nodes,start-1e-6),b=lower(nodes,start+span+1e-6);
  for(let i=a;i<b;i++)fn(nodes[i],i,xpos(nodes[i].time,w));
}
function head(c,w,h,ruler=false){
  if(!track || audio.currentTime<start || audio.currentTime>start+span)return;
  const x=clamp(xpos(audio.currentTime,w),.7,w-.7);
  line(c,x,ruler?16:0,x,h,"#deefbb",1.4);
  if(ruler){c.fillStyle="#c8ef9e";c.beginPath();c.moveTo(x-5,17);c.lineTo(x+5,17);c.lineTo(x+5,23);c.lineTo(x,28);c.lineTo(x-5,23);c.closePath();c.fill();}
}
function drawScore(c,w,h) {
  if(overlayGrid()){
    let lastLabel=-Infinity;
    visible(scoreEvents,w,(p,i,x)=>{
      const down=p.accent==="down",sub=p.sub>1;
      const active=kind==="grid" && p.id===selectedId;
      line(c,x,0,x,down?h:sub?5:10,active?"#fff":down?barColor:sub?"#5a5348":"#938675",down?2.4:1);
      const next=scoreEvents[i+1];
      const space=next?xpos(next.time,w)-x:w-x;
      let label=down?"第"+barNumber(p.bar)+"小节":String(p.beat);
      if(down && space<c.measureText(label).width+9)label=String(barNumber(p.bar))+".1";
      if(!sub && (down || space>21) && x>=lastLabel){
        textAt(c,label,x+4,down?13:19,down?barColor:"#c4b8aa");
        lastLabel=x+8+c.measureText(label).width;
      }
    });
    return;
  }
  let lastBar=-65,lastLabel=-25,lastTick=-3;
  const current=scoreEvents[lower(scoreEvents,audio.currentTime+1e-7)-1];
  visible(scoreEvents,w,(p,i,x)=>{
    const down=p.accent==="down",sub=p.accent==="sub";
    const selected=kind==="grid" && p.id===selectedId;
    if(!down && !selected && x-lastTick<2)return;
    lastTick=x;
    const color=selected?"#fff":down?barColor:sub?"#857968":p.accent==="secondary"?"#d2b78b":"#b3a58f";
    const top=down?5:sub?49:p.accent==="secondary"?29:35;
    line(c,x,top,x,h-4,color,selected?3:down?2.4:1);
    if(down && x-lastBar>48){textAt(c,"第"+barNumber(p.bar)+"小节",x+5,13,barColor);lastBar=x;}
    const label=sub?"·"+p.sub:String(p.beat);
    const next=scoreEvents[i+1],dx=next?xpos(next.time,w)-x:w;
    if((down || x-lastLabel>13) && (!sub || dx>12)){
      textAt(c,label,x+3,sub?54:37,color);lastLabel=x;
    }
    if(p===current || selected){c.fillStyle=color;c.fillRect(x-2,h-6,5,4);}
  });
}
const meterText=m=>m.numerator+"/"+m.denominator;
const meterBadgeWidth=m=>meterText(m).length*7+14;
function drawMeters(c,w,h){
  const meters=data().meters;
  for(let i=Math.max(0,lower(meters,start)-1);i<meters.length;i++){
    const n=meters[i],x=xpos(n.time,w);
    if(x>w)break;
    const left=Math.max(0,x),right=Math.min(w,meters[i+1]?xpos(meters[i+1].time,w):w);
    if(right<=left)continue;
    const selected=kind==="meters" && n.id===selectedId;
    c.fillStyle=selected?"#483343":i%2?"#312731":"#2b242c";
    c.fillRect(left,5,right-left,h-10);
    line(c,left,h-7,right,h-7,selected?"#e9b4d4":"#785f71");
    if(x>=0)line(c,x,4,x,h-5,selected?"#fff":"#dfadcd",selected?2.5:1.5);
    const bw=meterBadgeWidth(n);
    c.save();c.beginPath();c.rect(left,3,right-left,h-6);c.clip();
    if(x>=0){
      c.fillStyle=selected?"#945f80":"#62465a";c.fillRect(x+2,8,bw-2,21);
      textAt(c,meterText(n),x+7,18,"#f8e8f3");
    }else{
      textAt(c,meterText(n)+" · 延续",left+5,18,"#c2a4b8");
    }
    const groups=ScoreGrid.grouping(n);
    if(groups.some(v=>v>1))textAt(c,groups.join("+"),left+(x<0?75:bw+7),18,"#d6bacd");
    c.restore();
  }
}
function readTempoFactor(text){
  const value=text.normalize("NFKC").trim().replace(/[×x]$/i,"").trim().replaceAll("⁄","/");
  const parts=value.split("/").map(p=>p.trim());
  if(parts.length>2 || !parts.every(p=>/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(p)))return NaN;
  const [num,den=1]=parts.map(Number);
  return num>0 && den>0 && Number.isFinite(num) && Number.isFinite(den)?num/den:NaN;
}
const factorName=f=>f===.5?"½×":String(+f.toPrecision(6))+"×";
function syncSelectionTools(){
  const tools=$("selectionTools");
  tools.hidden=raw || !audioSelection;
  if(tools.hidden)return;
  const {start:a,end:b}=audioSelection;
  for(const [field,t] of [[$("selectionStart"),a],[$("selectionEnd"),b]]){
    field.max=duration();field.value=String(Math.min(duration(),+t.toFixed(6)));
    field.setCustomValidity("");
  }
  $("resetScale").disabled=!currentRegions().some(r=>r.start<b-1e-7 && r.end>a+1e-7);
  $("selectBars").disabled=!effectiveBars.length;
}
function selectAudio(a,b){
  if(raw || !track || !Number.isFinite(a) || !Number.isFinite(b))return;
  const left=clamp(Math.min(a,b),0,duration()),right=clamp(Math.max(a,b),0,duration());
  if(right-left<1e-6)return;
  audioSelection={start:left,end:right};select("audio");
}
function clearAudioSelection(){
  audioSelection=null;
  if(kind==="audio")select("grid");else{syncSelectionTools();redraw();}
}
function readSelection(){
  const from=$("selectionStart"),to=$("selectionEnd");
  from.setCustomValidity("");to.setCustomValidity("");
  if(!from.reportValidity() || !to.reportValidity())return false;
  if(from.valueAsNumber>=to.valueAsNumber){
    to.setCustomValidity("终点必须晚于起点");to.reportValidity();return false;
  }
  const a=from.valueAsNumber,b=to.valueAsNumber;
  if(Math.abs(a-audioSelection.start)>1e-6 || Math.abs(b-audioSelection.end)>1e-6)selectAudio(a,b);
  return true;
}
function changeRange(multiplier){
  if(raw || !audioSelection || !track || opening || !readSelection())return;
  const {start:a,end:b}=audioSelection;
  if(multiplier!==null && gridTempos.length<2){notify("请先检测节奏或建立实际网格");return;}
  const count=points=>lower(points,b-1e-7)-lower(points,a-1e-7);
  const oldCount=count(gridTempos);
  let regions;
  try{
    regions=ScoreGrid.scaleRegions(currentRegions(),a,b,multiplier);
    if(multiplier!==null){
      const preview=ScoreGrid.scaleMeasures(unscaledGrid.score,unscaledGrid.ranges,regions,duration());
      const main=preview.score.filter(p=>p.sub===1);
      if(!oldCount && !count(main)){notify("选区没有主拍，请扩大范围");return;}
    }
  }catch(err){notify(err.message);return;}
  if(JSON.stringify(regions)===JSON.stringify(currentRegions()))return;
  const before=structuredClone(edited);
  if(regions.length)edited.scaleRegions=regions;else delete edited.scaleRegions;
  if(edited.displayMerges)edited.displayMerges=edited.displayMerges.filter(c=>c.time<a || c.time>b);
  kind="audio";selectedId=null;preferGridTempo=true;
  remember(before,false,false,false);
  const countNow=count(gridTempos);
  notify((multiplier===null?"已恢复选区":"选区 "+factorName(multiplier))+" · "+oldCount+" → "+countNow+" 个主拍");
}
for(const el of [$("selectionStart"),$("selectionEnd")]){
  el.oninput=()=>{el.setCustomValidity("");$("selectionEnd").setCustomValidity("");};
  el.onchange=()=>{if(audioSelection)readSelection();};
  el.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();readSelection();}};
}
$("selectionTools").querySelectorAll("button[data-scale]").forEach(btn=>btn.onclick=()=>changeRange(+btn.dataset.scale));
$("selectionFactor").oninput=e=>e.target.setCustomValidity("");
$("selectionTools").onsubmit=e=>{
  e.preventDefault();
  const input=$("selectionFactor"),value=readTempoFactor(input.value);
  if(!Number.isFinite(value) || value<=0){
    input.setCustomValidity("请输入正数或分数，如 1.5 或 2/3");input.reportValidity();return;
  }
  changeRange(value);
};
$("resetScale").onclick=()=>changeRange(null);
$("clearSelection").onclick=clearAudioSelection;
$("selectBars").onclick=()=>{
  if(!audioSelection || !readSelection())return;
  const l=lower(effectiveBars,audioSelection.start+1e-7)-1,r=lower(effectiveBars,audioSelection.end-1e-7);
  selectAudio(effectiveBars[l]?.time??0,effectiveBars[r]?.time??duration());
};
function selectionTime(t){
  if(!snap || !gridTempos.length)return t;
  const i=lower(gridTempos,t);
  const candidates=[gridTempos[i-1]?.time,gridTempos[i]?.time,0,duration()].filter(Number.isFinite);
  return candidates.sort((a,b)=>Math.abs(a-t)-Math.abs(b-t))[0];
}
function drawSelection(c,w,h,k){
  if(raw)return;
  if(k==="audio" || k==="grid"){
    for(const r of currentRegions()){
      const a=Math.max(0,xpos(r.start,w)),b=Math.min(w,xpos(r.end,w));
      if(b<=a)continue;
      c.fillStyle="#edb47d18";c.fillRect(a,0,b-a,h);
      line(c,a,h-2,b,h-2,"#edb47d",3);
      if(k==="audio"){
        const tag=factorName(r.factor),width=Math.min(b-a,c.measureText(tag).width+14);
        c.fillStyle="#473426";c.fillRect(a,0,width,19);
        if(width>c.measureText(tag).width+4)textAt(c,tag,a+5,10,"#ffd4a2");
      }
    }
  }
  if(!audioSelection)return;
  const a=xpos(audioSelection.start,w),b=xpos(audioSelection.end,w);
  c.fillStyle=k==="audio"?"#93eabd38":"#93eabd0c";c.fillRect(a,0,b-a,h);
  for(const x of [a,b])line(c,x,0,x,h,k==="audio"?"#ddffec":"#8dc8b060",k==="audio"?2:1);
  if(k==="audio"){
    c.fillStyle="#ddffec";c.fillRect(a,h/2-11,5,22);c.fillRect(b-5,h/2-11,5,22);
    const label=fmt(audioSelection.start,true)+" – "+fmt(audioSelection.end,true);
    const width=c.measureText(label).width+14;
    if(Math.min(b,w)-Math.max(0,a)>width+6){
      const x=Math.max(0,a)+3;c.fillStyle="#12281ff0";c.fillRect(x,h-23,width,19);
      textAt(c,label,x+7,h-13,"#d5f5e5");
    }
  }
}
// Bound the spread of the whole run so a gradual tempo ramp cannot join distant speeds.
function tempoRuns(points){
  const runs=[];
  for(const point of points){
    let run=runs.at(-1);
    if(!run || Math.max(run.max,point.bpm)>Math.min(run.min,point.bpm)*1.08){
      run={time:point.time,min:point.bpm,max:point.bpm,points:[]};
      runs.push(run);
    }
    run.points.push(point);
    run.min=Math.min(run.min,point.bpm);
    run.max=Math.max(run.max,point.bpm);
  }
  return runs;
}
tempoActions.innerHTML='<div class="tempoChip"><select aria-label="输入速度范围" title="连续速度点的最高与最低 BPM 相差不超过 8% 时归为一段"></select><button data-factor=".5">½×</button><button data-factor="2">2×</button><form class="tempoFactor"><input name="ratio" aria-label="自定义速度倍率" placeholder="自定倍率" maxlength="32" autocomplete="off" required><button>应用</button></form></div>';
const runSelect=tempoActions.querySelector("select"),ratioForm=tempoActions.querySelector("form");
const ratioInput=ratioForm.elements.ratio;
let renderedTempoPlan,runs=[];
runSelect.onchange=()=>{
  const run=runs[runSelect.selectedIndex];
  if(run){select("tempos",run.points[0].id);seek(run.time);}
};
function scaleTempoRun(factor){
  if(!track || raw || opening || showingGridTempo())return;
  const points=edited.tempos,run=tempoRuns(points)[runSelect.selectedIndex];
  if(!run || run.points[0].id!==runSelect.value)return;
  if(!(factor>0) || !Number.isFinite(factor)){notify("请输入正数或分数，例如 1.5 或 2/3");return;}
  if(run.min*factor<1 || run.max*factor>maxTempoBpm){notify("整段速度须在 1 至 300 BPM 之间");return;}
  if(factor===1)return;
  const before=structuredClone(edited);
  for(const point of run.points)point.bpm*=factor;
  kind="tempos";selectedId=run.points[0].id;
  ratioInput.blur();ratioForm.reset();remember(before);
  notify("已调整 "+run.points.length+" 个速度点 · "+factorName(factor));
}
for(const btn of tempoActions.querySelectorAll("[data-factor]"))btn.onclick=()=>scaleTempoRun(Number(btn.dataset.factor));
ratioForm.onsubmit=e=>{e.preventDefault();scaleTempoRun(readTempoFactor(ratioInput.value));};
function syncTempoView(){
  const auto=showingGridTempo();
  tempoView.disabled=raw || !gridTempos.length;
  tempoView.value=auto?"grid":"input";
  tempoReadout.hidden=!auto;
  tempoActions.hidden=auto;
  tempoCanvas.title="上下拖动调整 BPM，按住 Shift 微调，双击设置速度点。"+(auto?"菱形是手动速度点。":"左右拖动调整生效位置。");
  $("count-tempos").textContent=track?tempoLaneEvents().length+(auto?" 拍":" 点"):"—";
}
function setTempoView(auto){
  preferGridTempo=auto;
  closeMeterEditor();
  if($("clickMode").value==="tempos")resetClicks();
  const points=tempoLaneEvents(),point=points[lower(points,audio.currentTime+1e-7)-1];
  select("tempos",point?.id);
}
tempoView.onchange=()=>setTempoView(tempoView.value==="grid");
function gridTempoReadout(){
  const control=kind==="tempos" && chosen();
  if(control?.manual){
    const next=edited.tempos[edited.tempos.indexOf(control)+1];
    return [control.bpm.toFixed(2)+" BPM",fmt(control.time,true)+" – "+(next?fmt(next.time,true):"片段末尾"),"手动速度 · 四分音符"];
  }
  // Use the dragged marker, even when the transport is parked elsewhere.
  // Keep both intervals visible while the aligned beat is selected and paused.
  const moving=gesture?.moved && (gesture.k==="bars" || gesture.k==="beats");
  const point=moving?edited[gesture.k].find(p=>p.id===gesture.id):audio.paused && kind==="beats"?chosen():null;
  if(point){
    const index=lower(gridTempos,point.time-1e-7),node=gridTempos[index];
    if(index>0 && node?.nextTime!=null && Math.abs(node.time-point.time)<1e-7){
      return ["前段 "+gridTempos[index-1].bpm.toFixed(2)+" BPM","后段 "+node.bpm.toFixed(2)+" BPM",
        "第 "+barNumber(node.bar)+" 小节 · 第 "+node.beat+" 拍"+(node.barBpm?" · 均速 "+node.barBpm.toFixed(2)+" BPM":"")];
    }
  }
  const n=gridTempoAt(audio.currentTime);
  if(!n)return ["— BPM","首拍前",""];
  return [n.bpm.toFixed(2)+" BPM", "第 "+barNumber(n.bar)+" 小节 · 第 "+n.beat+" 拍",
    n.nextTime===null?"末拍沿用上一拍":n.barBpm?"小节均速 "+n.barBpm.toFixed(2)+" BPM":""];
}
function drawTempoActions(){
  if(showingGridTempo()){
    gridTempoReadout().forEach((s,i)=>{const el=tempoReadout.children[i];if(el.textContent!==s)el.textContent=s;});
    return;
  }
  const points=data().tempos;
  if(renderedTempoPlan!==activeTempoPlan){
    renderedTempoPlan=activeTempoPlan;runs=tempoRuns(points);
    runSelect.replaceChildren(...runs.map((r,i)=>{
      const bpm=+r.min.toFixed(2)+(r.min===r.max?"":"–"+(+r.max.toFixed(2)));
      return new Option(fmt(r.time,true)+" – "+fmt(runs[i+1]?.time??duration(),true)+" · "+bpm+" BPM · "+r.points.length+" 点",r.points[0].id);
    }));
    for(const el of tempoActions.querySelectorAll("select,button,input"))el.disabled=raw||!runs.length;
    ratioForm.reset();
  }
  const time=(kind==="tempos"?chosen()?.time:null)??audio.currentTime;
  const index=Math.max(0,lower(runs,time+1e-7)-1);
  if(runs.length && runSelect.selectedIndex!==index)runSelect.selectedIndex=index;
}
function drawBeatFlags(c,w,h){
  c.fillStyle="#202426";c.fillRect(0,0,w,h);
  line(c,0,h-.5,w,h-.5,"#414846");
  const beats=data().beats;
  visible(beats,w,(p,i,x)=>{
    const active=!compactView && kind==="beats" && p.id===selectedId;
    const gap=Math.min(p.time-(beats[i-1]?.time??-Infinity),(beats[i+1]?.time??Infinity)-p.time)*w/span;
    const width=active?6:Math.min(5,Math.floor((gap-2)/2));
    if(!alignedBeats.has(p.time)){
      // A small triangle shares the flag's tip and full hit area, even at song zoom.
      c.fillStyle=active?"#ffffff":"#c2c9ce";
      if(width<2){c.fillRect(Math.floor(x),h-6,1,4);return;}
      const y=h-(active?11:8);
      c.beginPath();c.moveTo(x-width,y);c.lineTo(x+width,y);c.lineTo(x,h-2);c.closePath();
      c.fill();
      if(active){c.strokeStyle="#fff";c.lineWidth=1;c.stroke();}
      return;
    }
    const color=active?"#fff3d7":"#ffa52c";
    if(width<2){
      line(c,Math.floor(x)+.5,9,Math.floor(x)+.5,h-2,"#ffa52cc9");return;
    }
    c.beginPath();c.moveTo(x-width,4);c.lineTo(x+width,4);
    c.lineTo(x+width,h-7);c.lineTo(x,h-2);c.lineTo(x-width,h-7);c.closePath();
    c.fillStyle=color;c.fill();c.strokeStyle=active?"#ffb140":"#100f0d";c.lineWidth=active?2:1;c.stroke();
  });
}
function drawWave(c,w,h){
  const band=waveBand();
  if(band)drawBeatFlags(c,w,band);
  c.save();c.translate(0,band);h-=band;
  c.beginPath();c.rect(0,0,w,h);c.clip();
  const channels=track?.channels?.length?track.channels:[track?.peaks];
  const height=h/channels.length;
  for(const [i,peaks] of channels.entries()){
    c.save();c.translate(0,i*height);
    if(i)line(c,0,.5,w,.5,"#394656");
    line(c,0,height/2,w,height/2,"#344153");
    c.globalAlpha=.88;
    renderPeaks(c,w,height,start,span,waveColor,peaks);
    c.restore();
  }
  if(overlayGrid()){
    let last=-Infinity;
    withGridStyle(c,()=>visible(scoreEvents,w,(p,i,x)=>{
      if(p.accent==="down" || x-last<(p.sub>1?10:5))return;
      last=x;
      const px=Math.floor(x)+.5;
      line(c,px,0,px,h,compactView?"#e0e6ef2e":p.sub>1?"#ffdeb13d":"#ffdfaa91",1);
    }));
  }
  if(!compactView)drawSelection(c,w,h,"audio");
  const selected=compactView?null:chosen();
  // Draw on top of the waveform. The dark outline keeps both line styles
  // readable on peaks and in silence, including during a range selection.
  function mark(x,color,width){
    line(c,x,0,x,h,"#101721aa",width+1.8);
    line(c,x,0,x,h,color,width);
  }
  if(waveEnabled("unused")){
    c.save();c.setLineDash([5,4]);
    visible(unusedBars,w,(p,i,x)=>{
      const active=kind==="bars" && p===selected;
      mark(x,active?"#f2eaff":"#c6baff",active?2.5:1.4);
    });
    c.restore();
  }
  if(selected && !["bars","audio"].includes(kind) && !(kind==="grid" && selected.accent==="down") &&
    (kind!=="beats" || waveEnabled("beats"))){
    const x=xpos(selected.time,w);
    if(x>=0 && x<=w && !(kind==="beats" && alignedBeats.get(selected.time)?.accent==="down" && waveEnabled("barHeads"))){
      const ink=kind==="beats"?(alignedBeats.has(selected.time)?"#ffb140":"#d3d9de"):info[kind][1];
      mark(x,ink,1.5);
    }
  }
  // Paint the applied downbeats last, above selections and optional guides.
  c.setLineDash([]);
  let lastText=-Infinity;
  if(waveEnabled("barHeads"))visible(effectiveBars,w,(p,i,x)=>{
    if(compactView){
      line(c,Math.floor(x)+.5,0,Math.floor(x)+.5,h,"#a5f4dcbd",1);
      return;
    }
    const active=selected===p || (kind==="bars" && selected && sourceBar(p)===selected);
    const gap=((effectiveBars[i+1]?.time??duration())-p.time)*w/span;
    mark(x,barColor,active?4:gap<14?1.5:2.6);
    if(active){
      c.fillStyle="#f3fffa";c.fillRect(x-5,0,10,8);c.fillRect(x-5,h-8,10,8);
    }
    if((overlayGrid() && !onClipSeek) || x-lastText<41 || gap<41 || scaledAt(p.time))return;
    const label=String(barNumber(p.bar)),unit=c.measureText(label).width+9;
    if(x+unit+1>w)return;
    c.fillStyle=active?"#abffdf":barColor;c.fillRect(x,0,unit,16);
    textAt(c,label,x+4,8,"#082b24");lastText=x;
  });
  c.restore();
}
function drawLane(k,range){
  const ctx=canvasInfo($("c-"+k));if(!ctx)return;
  const {c,w,h}=ctx,d=data(),color=info[k][1];
  c.fillStyle=k==="audio"?"#161d26":k==="grid"?"#172522":"#171b1e";c.fillRect(0,0,w,h);
  if(k!=="audio" && !(k==="grid" && overlayGrid()))withGridStyle(c,()=>grid(c,w,h));
  if(range && (k==="grid" || k==="beats")){
    const left=xpos(range.start,w),right=xpos(range.end,w);
    c.fillStyle="#82c5dd18";c.fillRect(left,0,right-left,h);
    line(c,left,0,left,h,"#91c3d9",1.5);
    line(c,right,0,right,h,"#91c3d9");
  }
  if(k==="audio"){
    drawWave(c,w,h);
  }else if(k==="grid"){withGridStyle(c,()=>drawScore(c,w,h));}
  else if(k==="meters"){drawMeters(c,w,h);}
  else if(track){
    const nodes=laneEvents(k), isActive=n=>n.id===selectedId && kind===k;
    if(k==="bars"){
      let last=-55;
      visible(nodes,w,(n,i,x)=>{
        const active=isActive(n);
        line(c,x,6,x,h-4,active?"#fff":color,active?2.5:1);
        c.fillStyle=active?"#fff":color;c.fillRect(x,6,4,5);
        if(x-last>48 || active){
          const label=showingScoreBars()?String(barNumber(n.bar)):barLabels.get(n.id).short;
          textAt(c,label,x+5,22,active?"#fff":"#cbc3ec");last=x;
        }
      });
    }else if(k==="beats"){
      const middle=h*.55;
      line(c,0,middle,w,middle,"#35444b");
      visible(scoreEvents,w,(p,i,x)=>{
        if(!p.corrected || p.sub!==1)return;
        line(c,x,3,x,16,p.accent==="down"?barColor:"#b3a58f",p.accent==="down"?2.5:1.5);
      });
      let last=-36;
      visible(nodes,w,(n,i,x)=>{
        const active=isActive(n),by=lower(effectiveBars,n.time-.028);
        const bar=effectiveBars[by] && Math.abs(effectiveBars[by].time-n.time)<.028;
        const corrected=isCorrectedAt(n.time),length=corrected?6:bar?17:10;
        const inRange=range && n.time>=range.start-1e-7 && n.time<range.end-1e-7;
        const aligned=alignedBeats.has(n.time);
        line(c,x,middle-length,x,middle+length,active?"#fff":!aligned?"#858d93":inRange?"#a9daed":corrected?"#577078":bar?color:"#618c9d",active?3:1.5);
        c.fillStyle=active?"#fff":!aligned?"#c2c9ce":inRange?"#c5e9fa":color;
        if(n.manual)c.fillRect(x-3,middle-3,6,6);
        else{c.beginPath();c.arc(x,middle,active?4:2.1,0,Math.PI*2);c.fill();}
        if((bar || span<7 || active)&&x-last>30){textAt(c,String(i+1),x+3,h-8,"#91acb8");last=x;}
      });
    }else{
      const a=Math.max(0,lower(nodes,start)-1);
      // Keep the scale fixed under the pointer while the grid is regenerated.
      const labels=nodes.slice(a,lower(nodes,start+span+1e-7)).map(n=>n.bpm.toFixed(2));
      const bpms=labels.map(Number);
      const auto=showingGridTempo(),current=auto && gridTempoAt(audio.currentTime);
      const handles=auto?edited.tempos.filter(p=>p.manual && p.time>=start && p.time<=start+span):[];
      const displayBpm=p=>p.bpm/(gridTempoAt(p.time)?.quarters||1);
      const values=bpms.concat(handles.map(displayBpm));
      const lo=Math.min(...values),hi=Math.max(...values);
      tempoAxis=gesture?.axis??{center:(lo+hi)/2,step:Math.max(1,(hi-lo)/(h*.39))};
      const levelAt=bpm=>clamp(h*.625-(bpm-tempoAxis.center)/tempoAxis.step,5,h-5);
      const y=i=>levelAt(bpms[i-a]);
      let last=-70;
      for(let i=a;i<nodes.length && nodes[i].time<=start+span;i++){
        const n=nodes[i],x=xpos(n.time,w),end=nodes[i+1]?xpos(nodes[i+1].time,w):w,level=y(i);
        const focus=isActive(n) || current===n;
        if(auto && current===n){c.fillStyle="#edb47d10";c.fillRect(x,0,end-x,h);}
        line(c,Math.max(0,x),level,Math.min(w,end),level,focus?color:"#ae815b",focus?2:1.5);
        if(x>=0){
          if(i>a)line(c,x,y(i-1),x,level,"#ae815b");
          c.fillStyle=focus?"#fff":color;c.beginPath();c.arc(x,level,focus?4:auto && n.accent!=="down"?2:3.5,0,Math.PI*2);c.fill();
        }
        if(Math.max(0,x)-last>46 || isActive(n)){
          const labelX=Math.max(0,x)+5;
          const label=labels[i-a];
          if(end>labelX+c.measureText(label).width+2 || isActive(n)){textAt(c,label,labelX,Math.max(10,level-12),color);last=labelX;}
        }
      }
      for(const p of handles){
        const x=xpos(p.time,w),level=levelAt(displayBpm(p));
        line(c,x,0,x,h,"#edb47d77");
        c.save();c.translate(x,level);c.rotate(Math.PI/4);
        c.fillStyle=isActive(p)?"#fff":"#ffb465";c.fillRect(-4,-4,8,8);
        c.strokeStyle="#422f20";c.strokeRect(-4,-4,8,8);c.restore();
      }
    }
  }
  if(k!=="audio")drawSelection(c,w,h,k);
  head(c,w,h);
}
let overviewBuffer=null, overviewKey="";
function drawOverview(){
  const ctx=canvasInfo($("overview"));if(!ctx||!track)return;
  const {c,w,h}=ctx,key=track.id+"-"+w+"-"+h+"-"+devicePixelRatio;
  if(key!==overviewKey){
    overviewKey=key;overviewBuffer=document.createElement("canvas");overviewBuffer.width=w;overviewBuffer.height=h;
    renderPeaks(overviewBuffer.getContext("2d"),w,h,0,duration(),"#637e99");
  }
  c.drawImage(overviewBuffer,0,0);
  if(audioSelection && !raw){
    const {start:a,end:b}=audioSelection;c.fillStyle="#93eabd55";c.fillRect(a*w/duration(),0,(b-a)*w/duration(),h);
  }
  const x=start/duration()*w,vw=span/duration()*w;
  c.fillStyle="#a7df9b23";c.fillRect(x,2,vw,h-4);c.strokeStyle="#a9ca94";c.lineWidth=1;
  c.strokeRect(x+.5,2.5,Math.max(1,vw-1),h-5);
  const p=audio.currentTime/duration()*w;line(c,p,0,p,h,"#dfedc9",1.5);
}
function draw(){
  drawing=false;
  syncGrid();
  updateBarCount();
  if(!$("row-tempos").hidden)drawTempoActions();
  const ruler=canvasInfo($("ruler"));
  if(ruler){grid(ruler.c,ruler.w,ruler.h,true);head(ruler.c,ruler.w,ruler.h,true);}
  const editingBeats=!compactView && kind==="beats" && !raw;
  const status=$("beatStatus"),point=status && kind==="beats" && chosen();
  if(point){
    const text=beatStatus(point);
    if(status.textContent!==text){
      status.textContent=text;
      status.style.color=alignedBeats.has(point.time)?"#ffb140":"#c2c9ce";
    }
  }
  const range=editingBeats?beatFitFor(chosen()?.time??beatEditTime??audio.currentTime):null;
  for(const k of Object.keys(info))drawLane(k,range);
  const rangeInfo=$("beatRangeInfo");
  if(rangeInfo){
    let desc="此位置没有实际小节";
    if(range){
      desc="第 "+barNumber(range.bar)+" 小节 · "+range.count+" 个拍点 / "+range.expected+" 条主拍线。范围从 "+
        fmt(range.start,true)+" 到 "+fmt(range.end,true)+" 之前。";
      if(range.firstTime!==null){
        const delay=Math.round((range.firstTime-range.start)*1000);
        desc+=delay?"首个拍点在第一拍后 "+delay+" ms，已计入。":"首个拍点与第一拍对齐。";
      }
      if(range.aligned)desc+="全部主拍已对齐。";
    }
    if(rangeInfo.textContent!==desc)rangeInfo.textContent=desc;
  }
  drawOverview();
  $("rangeText").textContent=track ? fmt(start)+" – "+fmt(start+span)+"  /  "+fmt(duration()) : "—";
  $("clock").textContent=fmt(audio.currentTime,true);
  // Browser seeks are sample-quantized. A locate on a tempo boundary can
  // come back a fraction of a sample before the requested beat.
  const cursor=audio.currentTime+(projectSource()?1/44100:1e-7);
  const at=scoreEvents[lower(scoreEvents,cursor)-1];
  const local=activeTempoPlan[lower(activeTempoPlan,cursor)-1];
  if(projectSource()){
    const tempo=original.tempos[lower(original.tempos,cursor)-1];
    const label=(tempo?.bpm??projectSource().bpm).toFixed(2);
    if($("bpmTop").textContent!==label)$("bpmTop").textContent=label;
  }
  const position=at?"第 "+barNumber(at.bar)+" 小节 · 第 "+at.beat+" 拍"+(at.sub>1?" · 细分 "+at.sub:""):scoreEvents.length?"首个小节前":"—";
  $("scorePosition").textContent=local?.corrected && !showingGridTempo()?position+" · 输入 "+Number(local.bpm.toFixed(4))+" BPM":position;
  const active=at?.meter || (!scoreEvents.length && meterAt(audio.currentTime)),m=active || data().meters[0],s=m?m.numerator+"/"+m.denominator:"—";
  if($("clipPosition")){
    const bpm=gridTempoAt(cursor)?.quarterBpm??local?.bpm??projectSource()?.bpm;
    const counter=at?String(barNumber(at.bar)).padStart(3,"0")+" "+String(at.beat).padStart(2,"0"):"—  —";
    const speed=Number.isFinite(bpm)?Number(bpm.toFixed(2))+" bpm":"— bpm";
    if($("clipPosition").textContent!==counter)$("clipPosition").textContent=counter;
    if($("clipBpm").textContent!==speed)$("clipBpm").textContent=speed;
    if($("clipMeter").textContent!==s)$("clipMeter").textContent=s;
  }
  const label=!active && m?"首个拍号":"当前拍号";
  if(label+s!==previousMeter){$("meterLabel").textContent=label;$("meterTop").textContent=s;previousMeter=label+s;}
}
function redraw(){if(!drawing){drawing=true;requestAnimationFrame(draw);}}
new ResizeObserver(redraw).observe($("tracks"));
let onClipSeek;
function seek(t){
  if(!track)return;
  audio.currentTime=clamp(t,0,duration());resetClicks();redraw();
  onClipSeek?.(audio.currentTime);
}
function hit(k,t,y,w){
  if(k==="beats" && y<=17 && isCorrectedAt(t)){
    const reach=7*span/w;
    const adjacent=scoreEvents.slice(lower(scoreEvents,t-reach),lower(scoreEvents,t+reach+1e-7));
    const p=adjacent.filter(n=>n.corrected && n.sub===1).sort((a,b)=>Math.abs(a.time-t)-Math.abs(b.time-t))[0];
    if(p)return ["grid",p];
  }
  const nodes=laneEvents(k) || [];
  if(k==="tempos" && showingGridTempo()){
    const reach=6*span/w;
    const near=list=>list.slice(lower(list,t-reach),lower(list,t+reach+1e-7));
    const nearest=list=>list.sort((a,b)=>Math.abs(a.time-t)-Math.abs(b.time-t))[0];
    return [k,nearest(near(edited.tempos).filter(n=>n.manual))??nearest(near(nodes))];
  }
  const i=lower(nodes,t);
  const candidates=[nodes[i-1],nodes[i]].filter(Boolean);
  const nearest=candidates.sort((a,b)=>Math.abs(a.time-t)-Math.abs(b.time-t))[0];
  if(nearest && Math.abs(nearest.time-t)*w/span<=7)return [k,nearest];
  if(k==="meters" && y>=8 && y<=29){
    const prev=nodes[i-1];
    if(prev && prev.time>=start && (t-prev.time)*w/span<=meterBadgeWidth(prev))return [k,prev];
  }
  return [k,null];
}
function gridBarAt(t,w,onWave=false){
  const i=lower(effectiveBars,t),left=effectiveBars[i-1],right=effectiveBars[i];
  const p=left && (!right || t-left.time<right.time-t)?left:right;
  // Keep the middle half of each bar available for range selection when zoomed out.
  const radius=onWave && left && right?Math.min(6,(right.time-left.time)*w/span/4):6;
  return p && p.time>=start && p.time<=start+span && Math.abs(p.time-t)*w/span<=radius?p:null;
}
const waveBarAt=(t,w)=>waveEnabled("barHeads")?gridBarAt(t,w,true):null;
const barDragTitle=bar=>"第 "+barNumber(bar.bar)+" 小节 · 拖动调整小节线"+(canMergeLine(bar)?" · Delete 合并":"");
function pointerTime(e,el){const r=el.getBoundingClientRect();return clamp(start+(e.clientX-r.left)*span/r.width,0,duration());}
for(const k of Object.keys(info)){
  const el=$("c-"+k);
  $("label-"+k).onclick=()=>{if(!compactView && k!=="audio")select(k);};
  el.onpointerdown=e=>{
    if(e.button!==0 || !track)return;
    el.setPointerCapture(e.pointerId);
    const t=pointerTime(e,el),r=el.getBoundingClientRect();
    if(compactView){seek(t);gesture={mode:"scrub",el};return;}
    const flagRow=k==="audio" && e.clientY-r.top<waveBand();
    const waveBody=k==="audio" && !flagRow && !raw && !opening;
    // Visible bar lines take priority over starting or resizing a waveform selection.
    const line=k==="grid"?gridBarAt(t,r.width):waveBody?waveBarAt(t,r.width):null;
    if(waveBody && !line){
      const prior=audioSelection;
      const edge=prior && [prior.start,prior.end].find(v=>Math.abs(v-t)*r.width/span<=6);
      const anchor=edge!=null?(edge===prior.start?prior.end:prior.start):selectionTime(t);
      const tag=e.clientY-r.top-waveBand()<=20?scaledAt(t):null;
      gesture={mode:"selection",el,anchor,x:e.clientX,at:t,prior,tag,moved:false};
      return;
    }
    if(waveBody && line)audioSelection=null;
    // Use the same beat-edit gesture as the input lane. The flag strip
    // always edits the source point, including in a scaled region.
    const [target,n]=line?["grid",line]:flagRow?hit("beats",t,18,r.width):k==="audio"?[k,null]:hit(k,t,e.clientY-r.top,r.width);
    if(n){
      if(target==="tempos" && !raw && !opening){
        const auto=showingGridTempo(),marker=auto?markerAt("tempos",n.time):n;
        select(target,n.id);
        gesture={mode:"tempo",el,k:target,auto,axis:tempoAxis,initial:n.time,at:t,x:e.clientX,y:e.clientY,
          id:marker?.id,bpm:n.quarterBpm??n.bpm,quarters:auto?(n.quarters??gridTempoAt(n.time)?.quarters??1):1};
        return;
      }
      const editable=line || (target==="bars" && showingScoreBars())?sourceBar(n):n;
      const create=!editable && (line || (target==="bars" && $("gridMode").value==="anchors"));
      const readOnly=raw || opening || (target==="grid" && !line) || (!editable&&!create);
      select(target,n.id);
      gesture={mode:readOnly?"raw":"mark",el,k:line?"bars":target,id:editable?.id,create:!!create,
        boundary:line?line.bar-1:undefined,x:e.clientX,at:t,initial:n.time,moved:false,before:null};
    }else{
      if(k!=="audio" || flagRow)select(target);
      seek(t);gesture={mode:"scrub",el};
    }
  };
  el.onpointermove=e=>{
    if(compactView){
      if(gesture?.el===el && gesture.mode==="scrub")seek(pointerTime(e,el));
      return;
    }
    if(k==="tempos" && !gesture){
      const r=el.getBoundingClientRect();
      el.style.cursor=!raw && hit(k,pointerTime(e,el),e.clientY-r.top,r.width)[1]?"ns-resize":"crosshair";
    }
    if(k==="grid" && !gesture){
      const bar=gridBarAt(pointerTime(e,el),el.getBoundingClientRect().width);
      el.style.cursor=raw?"pointer":bar?"ew-resize":"crosshair";
      el.title=raw?"查看原始网格":bar?barDragTitle(bar):"双击添加小节线";
    }
    if(k==="audio" && !gesture){
      const r=el.getBoundingClientRect(),t=pointerTime(e,el);
      const onFlags=e.clientY-r.top<waveBand();
      const point=onFlags && hit("beats",t,18,r.width)[1];
      const edge=audioSelection && [audioSelection.start,audioSelection.end].some(v=>Math.abs(v-t)*r.width/span<=6);
      const bar=!onFlags && !raw && !opening && waveBarAt(t,r.width);
      el.style.cursor=onFlags?(point?(raw?"pointer":"ew-resize"):"crosshair"):raw?"pointer":bar||edge?"ew-resize":"text";
      const title=onFlags?(point?"节拍 "+(data().beats.indexOf(point)+1)+" · "+fmt(point.time,true)+" · "+beatStatus(point)+(raw?"":" · 拖动调整")
        :raw?"原始节拍":"双击空白处添加拍点"):raw?"点击波形定位":bar?barDragTitle(bar):"单击定位，双击添加小节线，拖选调整倍率";
      if(el.title!==title)el.title=title;
    }
    if(!gesture || gesture.el!==el)return;
    const t=pointerTime(e,el);
    if(gesture.mode==="selection"){
      if(!gesture.moved && Math.abs(e.clientX-gesture.x)<4)return;
      gesture.moved=true;
      const a=gesture.anchor,b=selectionTime(t);
      audioSelection=Math.abs(a-b)>1e-6?{start:Math.min(a,b),end:Math.max(a,b)}:null;
      redraw();return;
    }
    if(gesture.mode==="scrub"){seek(t);return;}
    if(gesture.mode==="tempo"){
      const g=gesture,dy=g.y-e.clientY,dx=e.clientX-g.x;
      if(!g.moved){
        if(Math.max(Math.abs(dy),g.auto?0:Math.abs(dx))<3)return;
        g.vertical=g.auto || Math.abs(dy)>=Math.abs(dx);
        g.before=structuredClone(edited);
        if(!g.id){
          g.id=crypto.randomUUID();
          edited.tempos.push({id:g.id,time:g.initial,bpm:g.bpm});
          sorted(edited.tempos);
        }
        selectedId=g.id;g.moved=true;
      }
      const point=edited.tempos.find(n=>n.id===g.id);
      point.manual=true;
      if(g.vertical){
        const step=e.shiftKey ? .1 : Math.min(2,g.axis?.step??1);
        point.bpm=clamp(+(g.bpm+dy*step*g.quarters).toFixed(2),1,maxTempoBpm);
      }else{
        point.time=snapTime(g.initial+t-g.at,"tempos",g.id);
        sorted(edited.tempos);
      }
      invalidateGrid();redraw();return;
    }
    if(gesture.mode!=="mark" || (!gesture.moved && Math.abs(e.clientX-gesture.x)<3))return;
    if(!gesture.moved){
      gesture.before=structuredClone(edited);
      if(gesture.create){
        gesture.id=crypto.randomUUID();
        edited.bars.push({id:gesture.id,manual:true,time:gesture.initial});
      }
      if(gesture.k==="beats")gesture.beatGrid=unscaledGrid;
      if(gesture.k==="bars"){
        // Latch once, before any sorting. Crossing another beat must not pick it up.
        const beat=linkedBeatFor({id:gesture.id,time:gesture.initial});
        gesture.barGrid={score:scoreEvents,ranges:gridRanges,initial:gesture.initial,beat,boundary:gesture.boundary};
      }
    }
    const n=edited[gesture.k].find(x=>x.id===gesture.id);
    const linked=gesture.barGrid?.beat;
    const targetTime=snapTime(gesture.initial+t-gesture.at,gesture.k,n.id,!!linked);
    gesture.moved=true;
    if(gesture.boundary!=null){
      const {score,ranges,boundary}=gesture.barGrid;
      const left=boundary?score[ranges[boundary-1].left].time:-Infinity;
      const right=score[ranges[boundary].right]?.time??duration();
      gesture.outside=targetTime<=left+.0005 || targetTime>=right-.0005;
      if(gesture.outside)return;
    }
    gesture.blocked=linked && markerAt("beats",targetTime,linked.id);
    if(gesture.blocked)return;
    n.time=targetTime;
    if(gesture.k==="beats")n.manual=true;
    if(gesture.barGrid)gesture.placed=placeBar(n,gesture.before,gesture.barGrid);
    sorted(edited[gesture.k]);
    if(gesture.beatGrid){
      const reference=gesture.beatGrid,positions=[gesture.initial,n.time];
      const indices=new Set(positions.map(t=>lower(reference.bars,t+1e-7)-1));
      const full=$("gridMode").value==="anchors"
        ?calibratedMeasures(reference.score,reference.ranges,indices)
        :{score:reference.score,ranges:reference.ranges,updates:{}};
      gesture.fitReference={score:full.score,ranges:full.ranges,bars:full.score.filter(p=>p.accent==="down")};
      captureBeatSnaps(positions,full.updates,gesture.fitReference);
      projectScore(ScoreGrid.applyGridSnaps(full.score,full.ranges,full.updates,duration(),activeTempoPlan),full.ranges);
      if(!audio.paused)resetClicks();
    }else invalidateGrid();
    redraw();
  };
  const end=cancel=>{
    if(!gesture || gesture.el!==el)return;
    const g=gesture;gesture=null;
    if(g.mode==="tempo"){
      if(!g.moved){if(!cancel)seek(g.initial);return;}
      const point=edited.tempos.find(n=>n.id===g.id);
      const overlap=markerAt("tempos",point.time,g.id);
      if(cancel || overlap || (g.vertical?Math.abs(point.bpm-g.bpm)<.005:point.time===g.initial)){
        edited=g.before;selectedId=null;invalidateGrid();refresh();
        if(overlap)notify("该位置已有速度点");
      }else remember(g.before,false,false,false);
      return;
    }
    if(g.mode==="selection"){
      if(cancel){audioSelection=g.prior;redraw();return;}
      if(g.moved && audioSelection){selectAudio(audioSelection.start,audioSelection.end);return;}
      if(g.tag){selectAudio(g.tag.start,g.tag.end);return;}
      clearAudioSelection();if(kind==="grid" && selectedId)select("grid");seek(g.at);return;
    }
    if(g.moved){
      const n=edited[g.k].find(x=>x.id===g.id),overlap=markerAt(g.k,n.time,n.id);
      if(cancel||overlap||g.blocked||g.outside){
        edited=g.before;invalidateGrid();refresh();
        if(g.outside)notify("请在相邻小节线之间拖动");
        else if(g.blocked)notify("目标位置已有节拍点，小节和拍点未移动");
        else if(overlap)notify("该位置已有同类标记");
      }
      else{
        if(g.k==="bars"){
          remember(g.before,false,false,!g.placed);
          if(g.boundary!=null || showingScoreBars()){
            const moved=effectiveBars.find(p=>p.barMarkerId===n.id || Math.abs(p.time-n.time)<1e-6);
            select(g.boundary!=null?"grid":"bars",moved?.id??null);
          }
        }else rememberPoint(g.before,g.k,[g.initial,n.time],g.fitReference??g.beatGrid);
      }
    }else if(!cancel && (g.mode==="raw"||g.mode==="mark")){
      seek(g.initial);
      if(k==="audio" && g.boundary===0)notify("起始小节线没有前一小节可合并");
    }
  };
  el.onpointerup=()=>end(false);el.onpointercancel=()=>end(true);
  el.ondblclick=e=>{
    if(!track || opening || raw || compactView)return;
    if(k==="audio"){
      const r=el.getBoundingClientRect(),t=pointerTime(e,el);
      if(e.clientY-r.top<waveBand()){
        if(!hit("beats",t,18,r.width)[1])addAt("beats",t);
      }else if(!waveBarAt(t,r.width)){
        addAt("bars",t);
      }
      return;
    }
    if(k==="grid"){
      const t=pointerTime(e,el);
      if(!gridBarAt(t,el.getBoundingClientRect().width))addAt("bars",t,true);
      return;
    }
    const r=el.getBoundingClientRect(),t=pointerTime(e,el),[target,n]=hit(k,t,e.clientY-r.top,r.width);
    if(k==="meters")openMeterEditor(t,n,e.clientX,e.clientY);
    else if(k==="tempos")openTempoEditor(t,n,e.clientX,e.clientY);
    else if(k==="bars" && n && !showingScoreBars() && !n.gridLine && $("gridMode").value==="anchors")commitBar(n,structuredClone(edited));
    else if(!n)addAt(target,t);
  };
}
const ruler=$("ruler");
ruler.onpointerdown=e=>{if(e.button===0){ruler.setPointerCapture(e.pointerId);seek(pointerTime(e,ruler));}};
ruler.onpointermove=e=>{if(ruler.hasPointerCapture(e.pointerId))seek(pointerTime(e,ruler));};
const overview=$("overview");
function overviewTime(e){const r=overview.getBoundingClientRect();return clamp((e.clientX-r.left)/r.width*duration(),0,duration());}
overview.onpointerdown=e=>{
  if(!track || e.button!==0)return;
  const at=overviewTime(e);rememberedX=at>=start && at<=start+span ? at-start : span/2;
  overview.setPointerCapture(e.pointerId);view(at-rememberedX);
};
overview.onpointermove=e=>{if(overview.hasPointerCapture(e.pointerId))view(overviewTime(e)-rememberedX);};
overview.ondblclick=e=>seek(overviewTime(e));
for(const el of [ruler,...Object.keys(info).map(k=>$("c-"+k))]){
  el.addEventListener("wheel",e=>{
    if(!track)return;e.preventDefault();
    if(e.ctrlKey || e.metaKey)zoom(e.deltaY>0?1.2:1/1.2,pointerTime(e,el));
    else view(start+(e.deltaX||e.deltaY)*span/el.clientWidth);
  },{passive:false});
}

function resetClicks(){
  scheduledUntil=0;
  for(const node of activeClicks){try{node.stop();}catch{}}
  activeClicks=[];
}
async function enableSound(){
  if($("clickMode").value==="off")return;
  soundContext ||= new AudioContext();
  if(soundContext.state==="suspended")await soundContext.resume();
}
const clickVoices={
  down:{hz:1720,level:.64,decay:.015},
  secondary:{hz:1240,level:.48,decay:.012},
  beat:{hz:1020,level:.43,decay:.011},
  sub:{hz:800,level:.24,decay:.008}
};
const clickBuffers=new Map();
function woodblock(accent){
  if(clickBuffers.has(accent))return clickBuffers.get(accent);
  const {hz,level,decay}=clickVoices[accent];
  const rate=soundContext.sampleRate;
  const buffer=soundContext.createBuffer(1,Math.ceil(7*decay*rate),rate);
  const samples=buffer.getChannelData(0);
  for(let i=0;i<samples.length;i++){
    const t=i/rate,phase=2*Math.PI*hz*t;
    const body=Math.sin(phase)*Math.exp(-t/decay);
    const shell=Math.sin(2.68*phase)*Math.exp(-t/.0055);
    const strike=Math.sin(2*Math.PI*4200*t)*Math.exp(-t/.0016);
    const envelope=Math.min(1,t/.00065,(samples.length-1-i)/(.001*rate));
    samples[i]=level*envelope*(.70*body+.33*shell+.20*strike);
  }
  clickBuffers.set(accent,buffer);
  return buffer;
}
function clickAt(when,accent){
  const source=soundContext.createBufferSource();
  source.buffer=woodblock(accent);
  source.connect(soundContext.destination);activeClicks.push(source);
  source.onended=()=>{source.disconnect();activeClicks=activeClicks.filter(n=>n!==source);};
  source.start(when);
}
function scheduleClicks(){
  const mode=$("clickMode").value;
  if(!soundContext || soundContext.state!=="running" || mode==="off" || !track || audio.paused || audio.seeking || audio.readyState<3)return;
  const now=audio.currentTime,from=Math.max(scheduledUntil,now-.015),to=Math.min(now+.11,duration());
  if(to<=from)return;
  const d=data(),anchor=soundContext.currentTime;
  const tick=(t,accent)=>clickAt(anchor+Math.max(0,t-now),accent);
  syncGrid();
  if(mode==="grid"){
    const all=$("gridDensity").value==="all";
    for(let i=lower(scoreEvents,from);i<scoreEvents.length && scoreEvents[i].time<to;i++){
      const p=scoreEvents[i];if(all || p.sub===1)tick(p.time,p.accent);
    }
  }else if(mode==="tempos" && showingGridTempo()){
    // Each output point is one real main pulse. Never restart the
    // metronome on each BPM change or extrapolate clicks past the last pulse.
    for(let i=lower(gridTempos,from);i<gridTempos.length && gridTempos[i].time<to;i++){
      const n=gridTempos[i];tick(n.time,n.accent);
    }
  }else if(mode==="tempos"){
    const a=Math.max(0,lower(d.tempos,from)-1);
    for(let i=a;i<d.tempos.length && d.tempos[i].time<to;i++){
      const node=d.tempos[i],step=60/node.bpm,end=Math.min(to,d.tempos[i+1]?.time??to);
      if(!(step>0))continue;
      for(let j=Math.max(0,Math.ceil((from-node.time)/step-1e-9));node.time+j*step<end;j++)tick(node.time+j*step,j===0?"down":"beat");
    }
  }else{
    const nodes=mode==="bars"?barLaneEvents():effectiveBeats;
    for(let i=lower(nodes,from);i<nodes.length && nodes[i].time<to;i++){
      const t=nodes[i].time,b=effectiveBars[lower(effectiveBars,t-.025)];
      tick(t,nodes[i].accent || (mode==="bars" || (b && Math.abs(b.time-t)<.025)?"down":"beat"));
    }
  }
  scheduledUntil=to;
}
$("gridMode").onchange=()=>{invalidateGrid(true);if(syncGrid(true))storeEdit();refresh();};
function updateBarCount(){
  const label=track?barLaneEvents().length+(showingScoreBars()?" 小节":" 个标记"):"—";
  if($("count-bars").textContent!==label)$("count-bars").textContent=label;
}
function setBarView(view,id=null){
  $("barView").value=view;
  if(track){try{localStorage.setItem(storagePrefix+":bar-view:"+track.id,view);}catch{}}
  if($("clickMode").value==="bars")resetClicks();
  select("bars",id);
}
$("barView").onchange=e=>setBarView(e.target.value);
$("gridDensity").onchange=()=>{resetClicks();scheduleClicks();};
$("clickMode").onchange=async()=>{$("gridDensity").disabled=$("clickMode").value!=="grid";resetClicks();try{await enableSound();scheduleClicks();}catch{notify("浏览器未能启动节拍器");}};
async function togglePlay(){
  if(!track || opening)return;
  if(!audio.paused){audio.pause();return;}
  try{await enableSound();if(audio.ended)seek(0);await audio.play();}
  catch{notify("浏览器无法播放当前音频");}
}
$("play").onclick=togglePlay;$("home").onclick=()=>{seek(0);view(0);};
function transport(){
  const playing=!audio.paused && !audio.ended;
  $("play").innerHTML=icon(playing?"pause":"play");$("play").setAttribute("aria-label",playing?"暂停":"播放");
  if(!playing)resetClicks();redraw();
}
audio.addEventListener("play",transport);audio.addEventListener("playing",scheduleClicks);audio.addEventListener("pause",transport);audio.addEventListener("ended",transport);
audio.addEventListener("timeupdate",redraw);audio.addEventListener("seeked",()=>{resetClicks();redraw();});
audio.addEventListener("waiting",resetClicks);
setInterval(()=>{
  if(audio.paused || !track)return;
  if(!gesture && (audio.currentTime<start-.12 || audio.currentTime>start+span))view(audio.currentTime-.05*span);
  scheduleClicks();redraw();
},32);
document.addEventListener("keydown",e=>{
  if(gesture?.mode==="tempo"){
    if(e.key==="Escape"){e.preventDefault();gesture.el.onpointercancel();}
    return;
  }
  if(compactView && (["Delete","Backspace","Escape"].includes(e.key) ||
      ((e.ctrlKey||e.metaKey)&&["y","z"].includes(e.key.toLowerCase())))){
    e.preventDefault();return;
  }
  if(e.code==="Space" && e.target.closest("#trackMenu button,.clip-metro button"))return;
  if(e.key==="Escape" && audioSelection && !$("meterEditor").matches(":popover-open") && !$("jsonDialog").open){
    if(gesture?.mode==="selection")gesture=null;
    clearAudioSelection();return;
  }
  if(e.code==="Space" && (e.target===audioMute || e.target.closest("#waveTools button")))return;
  if($("jsonDialog").open || $("meterEditor").matches(":popover-open") || ["INPUT","SELECT","TEXTAREA"].includes(e.target.tagName))return;
  const cmd=e.ctrlKey||e.metaKey;
  if(cmd && e.key.toLowerCase()==="z"){e.preventDefault();applyHistory(!e.shiftKey);}
  else if(cmd && e.key.toLowerCase()==="y"){e.preventDefault();applyHistory(false);}
  else if(e.code==="Space"){e.preventDefault();togglePlay();}
  else if(e.key==="Delete" || e.key==="Backspace"){if(chosen()&&!raw){e.preventDefault();removeMark();}}
  else if(e.key==="Home"){e.preventDefault();seek(0);view(0);}
  else if(e.key==="ArrowLeft" || e.key==="ArrowRight"){
    if(!track)return;e.preventDefault();const t=audio.currentTime+(e.key==="ArrowLeft"?-1:1)*(e.shiftKey?5:.1);
    seek(t);if(t<start || t>start+span)view(t-span/2);
  }
});
async function init(){
  const initialGeneration=generation;
  refresh();
  try{
    const lib=await api("library");
    for(const name of lib.names){
      const o=document.createElement("option");o.value=name;o.textContent=name;$("library").append(o);
    }
    if(generation!==initialGeneration)return;
    let last=launchParams.get("track");
    if(!last){try{last=localStorage.getItem(storagePrefix+":last");}catch{}}
    if(last && /^[a-f0-9]{64}$/.test(last)){
      const old=await api("track/"+last).catch(()=>null);
      if(generation!==initialGeneration)return;
      if(old){
        await loadTrack(Promise.resolve(old));
        const at=Number(launchParams.get("at"));
        if(generation===initialGeneration+1 && old.id===launchParams.get("track") &&
           launchParams.has("at") && Number.isFinite(at) && at>=0 && at<old.duration){
          const lane=launchParams.get("lane");
          if(lane==="bars"){
            view(at-2.8,5);seek(at);
            const i=lower(barMarkers,at);
            const nearest=barMarkers.slice(Math.max(0,i-1),i+1).sort((a,b)=>Math.abs(a.time-at)-Math.abs(b.time-at))[0];
            $("barView").value="anchors";
            select("bars",nearest && Math.abs(nearest.time-at)<.15?nearest.id:null);
          }else{
            view(at-2,12);seek(at);
            if(lane==="beats")select("beats");
          }
        }
        return;
      }
    }
    const name=lib.names.includes("冷淡.m4a")?"冷淡.m4a":lib.names[0];
    if(name)await openLibrary(name);else status("请导入音频");
  }catch(e){if(generation===initialGeneration)status(e.message,true);}
}
if(!document.documentElement.hasAttribute("data-studio-clip"))init();
