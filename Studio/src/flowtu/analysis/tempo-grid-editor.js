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

export async function openTempoGrid({panel, audio, wav, name, offset, regionId, meter, projectGrid, platform, signal, detect, check, commit, lock}) {
  const id = regionId + '-' + await digest(wav);
  check();
  const frame = document.createElement('iframe');
  frame.title = '音频节奏校准台';
  const feedback = document.createElement('output');
  feedback.setAttribute('role','status');
  const applyButton = document.createElement('button');
  applyButton.type = 'button';
  applyButton.className = 'ft-tempo-primary';
  applyButton.textContent = '应用到工程';
  applyButton.disabled = true;
  const footer = document.createElement('footer');
  footer.append(feedback, applyButton);
  const url = URL.createObjectURL(new Blob([wav], {type:'audio/wav'}));
  let editor, writing = false, applied = false;
  signal.addEventListener('abort', () => {
    editor?.dispose();
    URL.revokeObjectURL(url);
    applyButton.disabled = true;
    feedback.textContent = '校准已结束，可关闭窗口。';
  }, {once:true});
  applyButton.onclick = async () => {
    if (!editor || writing || applied) return;
    try {
      check();
      const grid = editor.snapshot();
      if (!grid) {
        feedback.textContent = '当前网格与工程一致，无需写入。';
        return;
      }
      writing = true;
      lock(true);
      frame.inert = true;
      applyButton.disabled = true;
      feedback.textContent = '正在写入工程速度和拍号…';
      await commit(grid);
      applied = true;
      feedback.textContent = '已应用到工程，可撤销。';
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      if (writing) lock(false);
      writing = false;
      frame.inert = applied || signal.aborted;
      applyButton.disabled = applied || signal.aborted;
    }
  };
  frame.onload = () => {
    if (signal.aborted) return;
    try {
      const track={id, name, duration:audio.numberOfFrames/audio.sampleRate, ...peaksFor(audio)};
      editor = frame.contentWindow.connectTempoClip({
        track, url, offset, platform, projectGrid,
        ready(value) { applyButton.disabled = !value || applied || signal.aborted; },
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
}
