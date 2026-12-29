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
  for (const selector of [".topbar", "#otherEdit", "#dropAudio"]) {
    document.querySelector(selector).style.display = "none";
  }
  // Files are owned by the parent project in the embedded editor.
  audioWindow.addEventListener("drop", event => {
    event.preventDefault();
    event.stopPropagation();
  });
  install(null);
  // Keep the full source for analysis. Start the view at the clicked point
  // in clip-relative seconds, including when the clip is offset in the project.
  if (clip.offset > 0 && clip.offset < duration()) {
    view(clip.offset - span / 2);
    seek(clip.offset);
  }
  status(clip.platform?"检测时上传完整片段到 FlowTU":"点击检测节奏");
  $("detect").onclick = async () => {
    if (busy || disposed) return;
    busy = true;
    setButtons();
    clip.ready(false);
    status("正在检测节拍和拍号…");
    try {
      const {result, key, meter} = await clip.detect();
      if (disposed) return;
      install({key, result});
      if (!result.meters.length && !edited.meters.length) {
        edited.meters=[{id:"project-meter",time:result.downbeats[0] ?? result.beats[0],numerator:meter[0],denominator:meter[1],beatQuarters:1}];
        edited.timingMeters=structuredClone(edited.meters);
        invalidateGrid();
        refresh();
      }
      status((clip.platform?"FlowTU · ":"")+(result.detector || "检测完成")+(result.meters.length?"":" · 暂用工程拍号"));
    } catch (error) {
      if (!disposed) status(error.message+(analysis?"（保留上次结果）":""), true);
    } finally {
      busy = false;
      if (!disposed) {
        setButtons();
        clip.ready(Boolean(analysis));
      }
    }
  };
  return {
    dispose() { disposed = true; audio.pause(); resetClicks(); },
    snapshot() {
      if (busy || raw || !analysis) throw Error("请先在编辑版本检测并核对网格。");
      syncGrid();
      if (gridTempos.length < 2) throw Error("请先设置拍号，使实际网格至少包含两个主拍。");
      const meters = [];
      for (const [i, range] of gridRanges.entries()) {
        const head = scoreEvents[range.left];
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
        beats:gridTempos.map(p => p.time), beatLengths:gridTempos.map(p => p.quarters),
        downbeats:effectiveBars.map(p => p.time), meters,
        tempos:gridTempos.map(p => ({time:p.time, bpm:p.quarterBpm}))
      };
    }
  };
};
