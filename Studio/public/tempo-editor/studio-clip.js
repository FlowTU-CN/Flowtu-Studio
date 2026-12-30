"use strict";

// Keep the same source selector and scheduler when switching editor modes.
function mountClipMetronome(controls,metronome) {
  const mode=$("clickMode");
  const group=document.createElement("div");
  group.className="clip-metro";
  group.innerHTML=`
    <button type="button" aria-label="节拍器">
      <svg aria-hidden="true" width="17" height="17" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M10 3h4l6 18H4ZM6 16h12m-7 2 7-13M8 8h2"/></svg>
    </button>
    <div class="metro-source">
      <svg aria-hidden="true" width="13" height="13" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
    </div>`;
  const toggle=group.querySelector("button");
  group.querySelector(".metro-source").append(mode);
  controls.append(group);
  let lastSource="grid";
  function sync() {
    const enabled=mode.value!=="off";
    if(enabled)lastSource=mode.value;
    toggle.setAttribute("aria-pressed",String(enabled));
    toggle.title=enabled?"关闭节拍器 · "+mode.selectedOptions[0].textContent:"开启节拍器";
    mode.title="节拍器试听来源 · "+mode.selectedOptions[0].textContent;
  }
  toggle.onclick=()=>{
    mode.value=mode.value==="off"?lastSource:"off";
    mode.dispatchEvent(new Event("change"));
  };
  mode.addEventListener("change",()=>{
    sync();
    const enabled=mode.value!=="off";
    if(metronome&&metronome.getValue()!==enabled)metronome.setValue(enabled);
  });
  if(metronome&&!metronome.getValue())mode.value="off";
  $("gridDensity").disabled=mode.value!=="grid";
  sync();
  return metronome?.subscribe(()=>{
    const enabled=metronome.getValue();
    if(enabled===(mode.value!=="off"))return;
    mode.value=enabled?lastSource:"off";
    mode.dispatchEvent(new Event("change"));
  });
}

// The same-origin Studio dialog supplies the selected clip and owns project edits.
// All times passed through this interface are seconds relative to the rendered clip.
window.connectTempoClip = function connectTempoClip(clip) {
  let disposed = false, metroSubscription;
  track = clip.track;
  start = 0;
  span = Math.min(24, duration());
  audio.src = clip.url;
  $("songName").textContent = track.name;
  $("songMeta").textContent = "选中的音频片段";
  $("durationTop").textContent = fmt(duration());
  $("barView").value = "anchors";
  const choices=$("trackChoices");
  const setDetailed=enabled=>{
    if(!clip.seek || disposed || gesture || busy)return false;
    closeMeterEditor();
    if(!enabled && raw)setRaw(false);
    const inspector=document.querySelector(".inspector");
    if(inspector.matches(":popover-open"))inspector.hidePopover();
    compactView=!enabled;
    document.documentElement.classList.toggle("compact",compactView);
    const grid=trackChoices.get("grid");
    grid.row.hidden=!enabled;
    if(enabled)choices.append(grid.button);
    else $("waveTools").append(grid.button);
    for(const key of ["audio","grid"]){
      $("c-"+key).style.cursor="";
      $("c-"+key).title=compactView?"点击或拖动定位":"";
    }
    updateTrackVisibility();
    redraw();
    return true;
  };
  if (clip.seek) {
    document.documentElement.classList.add("docked");
    const find=selector=>document.querySelector(selector);
    const inspector=find(".inspector"), transport=find(".transport");
    inspector.prepend(find(".songhead"));
    inspector.append(find(".gridtools"),find(".modelbox"));
    transport.insertBefore($("trackMenu"),find(".options"));
    // Reuse the lane buttons and their visibility state in Studio's top tool row.
    clip.trackTools?.append(choices);
    $("waveTools").prepend(find("#waveTools [role=group]"));
    find(".overviewrow").append(find(".viewtools"));
    const reserved=document.createElement("aside");
    reserved.className="agent-space";
    reserved.setAttribute("aria-hidden","true");
    find(".workspace").append(reserved);
    inspector.popover="auto";
    inspector.id="clipInspector";
    const parameters=document.createElement("button");
    parameters.textContent="编辑参数";
    parameters.popoverTargetElement=inspector;
    parameters.id="clipParameters";
    const history=find(".history");
    for(const btn of history.querySelectorAll("button"))btn.setAttribute("aria-label",btn.textContent.trim());
    transport.append(history,parameters);
    onDetectionHistory=back=>clip.historyStatus?.(back?"已撤销节奏检测，恢复检测前的网格":"已重做节奏检测");
    info.grid[0]="工程网格";
    $("label-grid").querySelector("strong").textContent="工程网格";
    $("c-grid").setAttribute("aria-label","工程网格");
    const grid=trackChoices.get("grid");
    grid.button.lastChild.textContent="工程网格";
    $("gridPlacement").title="工程网格位置";
    $("gridPlacement").setAttribute("aria-label","工程网格位置");
    $("clickMode").options[0].textContent="试听工程网格";
    $("clock").insertAdjacentHTML("beforebegin",'<span id="clipPosition" title="小节 · 拍"></span>');
    $("clock").insertAdjacentHTML("afterend",'<span class="clip-timing" title="播放头处的网格速度和拍号"><span id="clipBpm"></span><span id="clipMeter"></span></span>');
    metroSubscription=mountClipMetronome(find(".controls"),clip.metronome);
    $("gridPlacement").options[0].textContent="工程网格叠在波形上";
    $("gridPlacement").options[1].textContent="工程网格独立在下";
    for(const [key,button] of Object.entries(waveOptions)){
      button.title={beats:"显示或隐藏节拍标签",barHeads:"显示或隐藏小节起始线",unused:"显示或隐藏未采用的小节记号"}[key];
    }
    const channels=document.createElement("div");
    channels.className="channel-labels";
    for(const name of track.channels?.length===2?["L","R"]:["M"]){
      const label=document.createElement("span");label.textContent=name;channels.append(label);
    }
    $("label-audio").append(channels);
    setDetailed(false);
  }
  for (const selector of [".topbar", "#otherEdit", "#dropAudio"]) {
    document.querySelector(selector).style.display = "none";
  }
  // Files are owned by the parent project in the embedded editor.
  audioWindow.addEventListener("drop", event => {
    event.preventDefault();
    event.stopPropagation();
  });
  // The target BPM only affects Warp. Follow is available when the actual
  // grid differs from the project, including after detection or undo.
  function matchesProjectGrid(){
    return !!projectSource() && $("gridMode").value==="anchors" &&
      scoreEvents.length===baselineEvents.length && scoreEvents.every((p,i)=>{
        const old=baselineEvents[i];
        return p.time===old.time && p.beat===old.beat && p.sub===old.sub && p.bar===old.bar &&
          p.meter.numerator===old.meter.numerator && p.meter.denominator===old.meter.denominator;
      });
  }
  // Restore marker edits in clip seconds. Project timing comes from syncProject.
  let importing=false, lastMarks="";
  function editMark(lane,from,to){
    const k=lane==="bar"?"bars":"beats";
    if(from===null){
      if(!markerAt(k,to))addAt(k,to);
      return;
    }
    const n=markerAt(k,from);
    if(!n){
      if(to!==null && !markerAt(k,to))addAt(k,to);
      return;
    }
    kind=k;selectedId=n.id;
    if(to===null){removeMark();return;}
    const beat=k==="bars"?linkedBeatFor(n):null;
    const time=snapTime(to,k,n.id,!!beat);
    if(markerAt(k,time,n.id) || (beat && markerAt("beats",time,beat.id))){
      return;
    }
    const before=structuredClone(edited);
    n.time=time;n.manual=true;
    if(k==="bars")commitBar(n,before,{initial:from,beat});
    else{
      sorted(edited.beats);
      rememberPoint(before,k,[from,time],unscaledGrid);
    }
  }
  function publishMarks(){
    if(!clip.rhythm || disposed || importing)return;
    const bars=barMarkers.map(n=>({time:n.time,manual:!!n.manual,
      label:n.manual?"":barLabels.get(n.id)?.short.replace(/^\D+/,"")}));
    const beats=data().beats.map(n=>({time:n.time,manual:!!n.manual,
      label:n.manual?"":String(alignedBeats.get(n.time)?.beat??"")}));
    const signature=JSON.stringify([bars,beats]);
    if(signature===lastMarks)return;
    lastMarks=signature;
    clip.rhythm.publish(bars,beats,()=>!busy&&!raw&&!gesture&&clip.canEditMarks?.()!==false,edits=>{
      if(!disposed && !raw && !busy && clip.canEditMarks?.()!==false)loadMarks(edits);
    });
  }
  // Capture only the user's marker edits. Installing a detector result or a
  // project grid must never create hundreds of independent project markers.
  if(clip.rhythm)onMarkerEdit=before=>{
    if(disposed || importing || raw)return;
    const edits=[];
    for(const lane of ["bar","beat"]){
      const hidden=new Set(lane==="bar"?before.hiddenBarIds:[]);
      const old=new Map(before[lane+"s"].filter(n=>!hidden.has(n.id)).map(n=>[n.id,n.time]));
      for(const {id,time} of lane==="bar"?barMarkers:edited.beats){
        const from=old.get(id)??null;
        if(from!==time)edits.push({lane,from,to:time});
        old.delete(id);
      }
      for(const from of old.values())edits.push({lane,from,to:null});
    }
    clip.rhythm.record(edits);
  };
  function loadMarks(edits){
    if(!clip.rhythm)return;
    const wasSnapping=snap;
    importing=true;
    snap=false;
    try{
      const list=edits??clip.rhythm.initial();
      // A committed grid already contains the retiming. Restore the separate
      // input points in one pass, without splitting bars or fitting again.
      if(!edits && projectSource() && list.some(c=>c.committed)){
        initializeBeatSnaps(original.beats);
        for(const {lane,from,to,manual,committed} of list){
          if(!committed)continue;
          const points=lane==="bar"?edited.bars:edited.beats;
          if(from!==null){
            const i=points.findIndex(n=>Math.abs(n.time-from)<.0005);
            if(i>=0)points.splice(i,1);
          }
          if(to!==null){
            const mark=points.find(n=>Math.abs(n.time-to)<.0005);
            if(mark)mark.manual=manual;
            else points.push({time:to,manual,id:crypto.randomUUID()});
          }
        }
        sorted(edited.beats);sorted(edited.bars);
        invalidateGrid();syncGrid();
      }
      for(const {lane,from,to,manual,committed} of list){
        if(!edits && committed && projectSource())continue;
        if(committed && !projectSource() && !manual)continue;
        editMark(lane,from,to);
        if(to!==null && manual===false){
          const mark=markerAt(lane==="bar"?"bars":"beats",to);
          if(mark)mark.manual=false;
        }
      }
    }finally{
      snap=wasSnapping;
      importing=false;
      undoStack=[];redoStack=[];selectedId=null;lastMarks="";
      refresh();
    }
  }
  reportReady=ready=>{
    clip.ready(ready,ready && !matchesProjectGrid());
    publishMarks();
  };
  $("saved").textContent="应用到工程后保留修改";
  install({key:"project",result:clip.projectGrid});
  loadMarks();
  // Keep the full source for analysis. Start the view at the clicked point
  // in clip-relative seconds, including when the clip is offset in the project.
  if (clip.offset > 0 && clip.offset < duration()) {
    view(clip.offset - span / 2);
    seek(clip.offset);
  }
  status(clip.platform?"已读工程网格 · 检测时上传完整片段":"已读取工程网格 · 可直接编辑");
  onClipSeek=clip.seek;
  if(clip.onPlay)audio.addEventListener("play",clip.onPlay);
  let lastTime, draft;
  const restore=document.createElement("button");
  restore.textContent="恢复草稿";
  restore.hidden=true;
  restore.onclick=()=>{
    if(!draft || busy)return;
    const saved=draft;
    draft=null;restore.hidden=true;
    install(saved.analysis.key==="project"?{key:"project",result:clip.projectGrid}:saved.analysis);
    edited=saved.edited;
    invalidateGrid(true);syncGrid(true);refresh();
    status("已恢复未应用的草稿，请核对拍点");
  };
  $("rawTab").after(restore);
  $("detect").onclick = async () => {
    if (busy || disposed) return;
    busy = true;
    setButtons();
    status("正在检测节拍和拍号…");
    try {
      const {result, key, meter} = await clip.detect();
      if (disposed) return;
      // Explicit detection starts from the response, even when the content
      // hash matches a cached draft. The previous draft stays in local undo.
      const history=undoStack.slice(-59);
      history.push({source:analysis,state:edited});
      install({key, result},{fresh:true});
      $("saved").textContent="识别结果的编辑保存在此浏览器";
      if (!result.meters.length && !edited.meters.length) {
        edited.meters=[{id:"project-meter",time:result.downbeats[0] ?? result.beats[0],numerator:meter[0],denominator:meter[1],beatQuarters:1}];
        edited.timingMeters=structuredClone(edited.meters);
        invalidateGrid();
        refresh();
      }
      undoStack=history;
      resetClicks();
      status((clip.platform?"FlowTU · ":"")+(result.detector || "检测完成")+(result.meters.length?"":" · 暂用工程拍号"));
    } catch (error) {
      if (!disposed) status(error.message+(projectSource()?"（保留工程网格）":"（保留上次结果）"), true);
    } finally {
      busy = false;
      if (!disposed) setButtons();
    }
  };
  return {
    setDetailed,
    async detect(){
      const previous=JSON.stringify(scoreEvents.map(n=>[n.time,n.bar,n.beat]));
      await $("detect").onclick();
      if(disposed)return "";
      if($("state").classList.contains("error"))return $("state").textContent;
      const same=previous===JSON.stringify(scoreEvents.map(n=>[n.time,n.bar,n.beat]));
      return "检测完成 · "+Number(analysis.result.bpm.toFixed(2))+" BPM · "+(same?"网格无变化":"未应用");
    },
    dispose() { disposed = true; metroSubscription?.terminate(); clip.rhythm?.close(); audio.pause(); resetClicks(); },
    position:()=>audio.currentTime,
    follow(time,playing){
      if(disposed || !Number.isFinite(time) || time===lastTime)return;
      lastTime=time;
      if(playing && !audio.paused)audio.pause();
      if(!audio.paused || gesture || time<0 || time>duration())return;
      if(Math.abs(audio.currentTime-time)>(playing ? .033 : 1/44100)){
        audio.currentTime=time;
        if(time<start || time>start+span)view(time-span*(playing ? .12 : .5));
        redraw();
      }
    },
    syncProject(grid){
      if(disposed)return;
      if(!projectSource() || undoStack.length) {
        draft={analysis,edited:structuredClone(edited)};
        restore.hidden=false;
      }
      clip.projectGrid=grid;
      $("gridMode").value="anchors";
      install({key:"project",result:grid});
      loadMarks();
      resetClicks();
      status(draft?"已同步工程 · 可恢复草稿":"已同步工程网格");
    },
    pause() { audio.pause(); resetClicks(); },
    snapshot({warp=false}={}) {
      if (busy || raw || !analysis) throw Error("请先回到本次校准，核对网格。");
      syncGrid();
      if (gridTempos.length < 2) throw Error("请先设置拍号，使实际网格至少包含两个主拍。");
      const project=projectSource();
      // Opening the editor and applying an unchanged grid must not replace
      // existing ramps with a series of step events.
      const unchanged=matchesProjectGrid();
      if(unchanged && !warp)return null;
      const meters = [];
      for (const [i, range] of gridRanges.entries()) {
        const head = scoreEvents[range.left];
        if(head.accent!=="down" && effectiveBars.length)continue;
        // Native signature events are bar-relative. A shortened bar needs its
        // actual written length so the following downbeat lands on the grid.
        const units = i + 1 === gridRanges.length ? head.meter.numerator :
          range.main.reduce((total,j) => total + scoreEvents[j].groups[scoreEvents[j].beat-1], 0);
        const previous = meters.at(-1);
        if (previous?.numerator !== units || previous.denominator !== head.meter.denominator) {
          meters.push({time:head.time, numerator:units, denominator:head.meter.denominator});
        }
      }
      const controls=edited.tempos.filter(p=>p.manual && !scaledAt(p.time)).map(({time,bpm})=>({time,bpm}));
      return {
        exactGrid:true, bpm:gridTempos[0].quarterBpm,
        ...(controls.length?{tempoControls:controls}:{}),
        keepProjectLength:!!unchanged,
        projectLead:project && gridTempos[0].time===project.beats[0] ? project.leadTicks : null,
        beats:gridTempos.map(p => p.time), beatLengths:gridTempos.map(p => p.quarters),
        downbeats:effectiveBars.map(p => p.time), meters,
        tempos:gridTempos.map(p => ({time:p.time, bpm:p.quarterBpm}))
      };
    }
  };
};
