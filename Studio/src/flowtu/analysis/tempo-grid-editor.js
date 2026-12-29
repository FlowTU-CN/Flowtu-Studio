function peaksFor(audio) {
  const step = Math.max(1, Math.round(audio.sampleRate / 100));
  const peaks = [];
  for (let from = 0; from < audio.numberOfFrames; from += step) {
    const end = Math.min(from + step, audio.numberOfFrames);
    let low = 0, high = 0;
    for (const channel of audio.frames) {
      for (let i = from; i < end; i++) {
        low = Math.min(low, channel[i]);
        high = Math.max(high, channel[i]);
      }
    }
    peaks.push(Math.round(127 * low), Math.round(127 * high));
  }
  return {peaks, peakStep:step / audio.sampleRate};
}

async function digest(buffer) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export async function openTempoGrid({panel, audio, wav, name, offset, regionId, meter, projectGrid, lastBpm, platform, signal, detect, check, commit, lock,seek,onPlay}) {
  const id = regionId + '-' + await digest(wav);
  check();
  const frame = document.createElement('iframe');
  frame.title = '音频节奏校准台';
  const feedback = document.createElement('output');
  feedback.setAttribute('role','status');
  const warp = document.createElement('button');
  warp.type = 'button';
  warp.className = 'ft-clip-warp';
  warp.textContent = 'Warp';
  warp.setAttribute('aria-pressed','false');
  warp.title = '按实际网格保调拉伸音频，并将片段区间设为目标速度';
  const label = document.createElement('label');
  label.className = 'ft-clip-target';
  const bpm = document.createElement('input');
  bpm.type = 'number';
  bpm.min = '30';
  bpm.max = '300';
  bpm.step = 'any';
  bpm.required = true;
  bpm.value = String(+projectGrid.bpm.toFixed(4));
  bpm.setAttribute('aria-label','Warp 目标 BPM');
  bpm.title = '默认取片段起点的工程速度，可输入 30 到 300 BPM';
  label.append('目标',bpm,'BPM');
  const applyButton = document.createElement('button');
  applyButton.type = 'button';
  applyButton.className = 'ft-tempo-primary';
  applyButton.textContent = '轨道设置应用到工程';
  const footer = document.createElement('footer');
  footer.append(feedback, warp, label, applyButton);
  const url = URL.createObjectURL(new Blob([wav], {type:'audio/wav'}));
  let editor, writing = false, applied = false, ready = false, fixed = false;
  function controls() {
    const disabled = writing || applied || signal.aborted;
    warp.disabled = disabled;
    bpm.disabled = disabled || !fixed;
    applyButton.disabled = disabled || !ready || (fixed && !bpm.validity.valid);
  }
  function explain() {
    controls();
    feedback.textContent = !fixed ? '保留音频原速，工程网格跟随片段。' :
      !bpm.validity.valid ? '请输入 30 到 300 之间的目标 BPM。' :
      '按实际网格保调拉伸整个片段，区间速度同步设置为 ' + bpm.value + ' BPM。';
  }
  warp.onclick = () => {
    fixed = !fixed;
    warp.setAttribute('aria-pressed',String(fixed));
    explain();
    if (fixed) { bpm.focus(); bpm.select(); }
  };
  bpm.oninput = explain;
  explain();
  signal.addEventListener('abort', () => {
    editor?.dispose();
    URL.revokeObjectURL(url);
    controls();
    feedback.textContent = '校准已结束，可关闭窗口。';
  }, {once:true});
  applyButton.onclick = async () => {
    if (!editor || writing || applied || !ready || signal.aborted) return;
    try {
      check();
      if (fixed && !bpm.reportValidity()) return;
      const target = fixed ? bpm.valueAsNumber : null;
      const grid = editor.snapshot({warp:fixed});
      if (!grid) {
        feedback.textContent = '当前网格与工程一致，无需写入。';
        return;
      }
      // Do not bake the clip again at unity. Sample the tail too, since a
      // tempo ramp can cross the whole clip with no interior tempo event.
      if (fixed && grid.keepProjectLength && Math.abs(lastBpm-target)<.00005 &&
          projectGrid.tempos.every(p=>Math.abs(p.bpm-target)<.00005)) {
        feedback.textContent = '工程已是目标速度。请先检测节奏、调整网格或更改目标 BPM。';
        return;
      }
      editor.pause();
      writing = true;
      frame.inert = true;
      controls();
      footer.setAttribute('aria-busy','true');
      feedback.textContent = fixed ? '正在保调拉伸音频，关闭窗口可取消…' : '正在写入工程速度和拍号…';
      const duration = await commit(grid, target, () => {
        lock(true);
        feedback.textContent = '正在写入工程…';
      });
      applied = true;
      feedback.textContent = fixed
        ? 'Warp 已应用到工程 · ' + target + ' BPM · ' + (audio.numberOfFrames/audio.sampleRate).toFixed(2) + ' 秒 → ' + duration.toFixed(2) + ' 秒，可撤销。'
        : '已应用到工程，可撤销。';
    } catch (error) {
      if (!signal.aborted) feedback.textContent = error.message;
    } finally {
      if (writing) lock(false);
      writing = false;
      frame.inert = applied || signal.aborted;
      footer.removeAttribute('aria-busy');
      controls();
    }
  };
  frame.onload = () => {
    if (signal.aborted) return;
    try {
      const track={id, name, duration:audio.numberOfFrames/audio.sampleRate, ...peaksFor(audio)};
      editor = frame.contentWindow.connectTempoClip({
        track, url, offset, platform, projectGrid, seek, onPlay,
        ready(value) { ready = value; controls(); },
        async detect() {
          check();
          const result = await detect();
          check();
          if (!Array.isArray(result.beats) || result.beats.length < 2 || !Number.isFinite(result.bpm)) throw Error('检测到的拍点不足。');
          if (!['meters','downbeats','tempos'].every(k=>Array.isArray(result[k]))) throw Error('测速结果缺少拍号、小节或速度数据。');
          const key=await digest(new TextEncoder().encode(JSON.stringify(result)));
          return {result,key:(platform?'platform-':'private-')+key,meter};
        }
      });
    } catch (error) {
      feedback.textContent = '打开校准台失败：' + error.message;
    }
  };
  frame.src = import.meta.env.BASE_URL + 'tempo-editor/index.html?edit=model';
  panel.append(frame, footer);
  return {
    position:()=>editor?.position()??offset,
    follow:(time,playing)=>editor?.follow(time,playing),
    sync(grid,tail) {
      if (signal.aborted || applied) return;
      if (!fixed || bpm.valueAsNumber===+projectGrid.bpm.toFixed(4)) bpm.value=String(+grid.bpm.toFixed(4));
      projectGrid=grid;
      lastBpm=tail;
      meter=[grid.meters[0].numerator,grid.meters[0].denominator];
      editor?.syncProject(grid);
      if(!writing)explain();
    }
  };
}
