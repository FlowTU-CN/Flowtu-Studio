"use strict";

// The same-origin Studio dialog supplies the selected clip and owns project edits.
// All times passed through this interface are seconds relative to the rendered clip.
window.connectTempoClip = function connectTempoClip(clip) {
  let disposed = false;
  track = clip.track;
  start = 0;
  span = Math.min(24, duration());
  audio.src = clip.url;
  $("songName").textContent = track.name;
  $("songMeta").textContent = "选中的音频片段";
  $("durationTop").textContent = fmt(duration());
  $("barView").value = "anchors";
  if (clip.seek) {
    document.documentElement.classList.add("docked");
    const find=selector=>document.querySelector(selector);
    const inspector=find(".inspector"), transport=find(".transport");
    inspector.prepend(find(".songhead"));
    inspector.append(find(".gridtools"),find(".modelbox"));
    transport.insertBefore($("trackMenu"),find(".options"));
    find(".overviewrow").append(find(".viewtools"));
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
  reportReady=ready=>clip.ready(ready,ready && !matchesProjectGrid());
  $("saved").textContent="应用到工程后保留修改";
  install({key:"project",result:clip.projectGrid});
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
      install({key, result});
      $("saved").textContent="识别结果的编辑保存在此浏览器";
      if (!result.meters.length && !edited.meters.length) {
        edited.meters=[{id:"project-meter",time:result.downbeats[0] ?? result.beats[0],numerator:meter[0],denominator:meter[1],beatQuarters:1}];
        edited.timingMeters=structuredClone(edited.meters);
        invalidateGrid();
        refresh();
      }
      status((clip.platform?"FlowTU · ":"")+(result.detector || "检测完成")+(result.meters.length?"":" · 暂用工程拍号"));
    } catch (error) {
      if (!disposed) status(error.message+(projectSource()?"（保留工程网格）":"（保留上次结果）"), true);
    } finally {
      busy = false;
      if (!disposed) setButtons();
    }
  };
  return {
    dispose() { disposed = true; audio.pause(); resetClicks(); },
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
      return {
        exactGrid:true, bpm:gridTempos[0].quarterBpm,
        keepProjectLength:!!unchanged,
        projectLead:project && gridTempos[0].time===project.beats[0] ? project.leadTicks : null,
        beats:gridTempos.map(p => p.time), beatLengths:gridTempos.map(p => p.quarters),
        downbeats:effectiveBars.map(p => p.time), meters,
        tempos:gridTempos.map(p => ({time:p.time, bpm:p.quarterBpm}))
      };
    }
  };
};
