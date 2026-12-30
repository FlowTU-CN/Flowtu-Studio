function peaksFor(audio) {
  const step = Math.max(1, Math.round(audio.sampleRate / 100));
  const peaks = [], channels=audio.frames.slice(0,2).map(()=>[]);
  for (let from = 0; from < audio.numberOfFrames; from += step) {
    const end = Math.min(from + step, audio.numberOfFrames);
    let low = 0, high = 0;
    for (const [index,channel] of audio.frames.entries()) {
      let min=0,max=0;
      for (let i = from; i < end; i++) {
        min = Math.min(min, channel[i]);
        max = Math.max(max, channel[i]);
      }
      channels[index]?.push(Math.round(127*min),Math.round(127*max));
      low=Math.min(low,min);high=Math.max(high,max);
    }
    peaks.push(Math.round(127 * low), Math.round(127 * high));
  }
  return {peaks, channels, peakStep:step / audio.sampleRate};
}

async function digest(buffer) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export async function openTempoGrid({panel, audio, wav, name, offset, regionId, meter, projectGrid, lastBpm, platform, signal, detect, check, commit, lock,seek,onPlay,tell,rhythm,metronome}) {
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
  warp.title = '设置保调拉伸的目标速度';
  warp.setAttribute('aria-haspopup','dialog');
  const dialog=document.createElement('dialog');
  dialog.className='ft-warp-dialog';
  dialog.setAttribute('aria-label','Warp 拉伸音频');
  dialog.innerHTML=`
    <form>
      <strong>Warp 拉伸音频</strong>
      <label class="ft-clip-target">目标速度
        <input type="number" min="30" max="300" step="any" required aria-label="Warp 目标 BPM"> BPM
      </label>
      <p aria-live="polite"></p>
      <div class="ft-warp-actions">
        <label><input type="checkbox" checked>把音频速度应用到工程</label>
        <button type="button">取消</button>
        <button type="submit" class="ft-tempo-primary">确认拉伸</button>
      </div>
    </form>`;
  const bpm=dialog.querySelector('input[type=number]');
  const applyTempo=dialog.querySelector('input[type=checkbox]');
  const hint=dialog.querySelector('p');
  const confirm=dialog.querySelector('button[type=submit]');
  dialog.onkeydown=event=>event.stopPropagation();
  dialog.querySelector('button[type=button]').onclick=()=>dialog.close();
  const applyButton = document.createElement('button');
  applyButton.type = 'button';
  applyButton.className = 'ft-tempo-primary';
  applyButton.textContent = '轨道设置应用到工程';
  applyButton.title = '保留音频原速，将校准后的速度和拍号写入工程';
  const footer = document.createElement('footer');
  footer.append(feedback, warp, applyButton);
  const ai=document.createElement('button'), detail=document.createElement('button');
  const trackTools=document.createElement('div');
  let detailed=!seek, detecting=false;
  if(seek){
    panel.classList.add('ft-clip-dock');
    const tools=document.createElement('div');
    tools.className='ft-clip-placeholders';
    tools.setAttribute('aria-label','音频工具（暂未开放）');
    for(const names of [['静音','剪切','裁剪','反转'],['半音','音分'],['速度','增益']]){
      const group=document.createElement('span');
      for(const name of names){
        const button=document.createElement('button');
        button.type='button';button.disabled=true;button.textContent=name;
        group.append(button);
      }
      tools.append(group);
    }
    ai.type=detail.type='button';
    ai.className='ft-clip-detect';
    ai.title=platform?'上传完整片段检测节奏，结果可在网格编辑中预览':'检测完整片段，结果可在网格编辑中预览';
    detail.className='ft-clip-detail';
    detail.onclick=()=>{
      if(!editor?.setDetailed(!detailed))return;
      detailed=!detailed;
      controls();
      if(detailed)frame.contentWindow.focus();
    };
    ai.onclick=async()=>{
      if(!editor||detecting)return;
      detecting=true;frame.inert=true;feedback.textContent='正在检测节奏…';controls();
      try{feedback.textContent=await editor.detect();}
      catch(error){feedback.textContent=error.message;}
      finally{
        detecting=false;frame.inert=applied||signal.aborted;
        feedback.title=feedback.textContent;controls();
        if(detailed&&!frame.inert&&document.activeElement===ai)frame.contentWindow.focus();
      }
    };
    trackTools.className='ft-clip-tracks';
    trackTools.setAttribute('role','group');
    trackTools.setAttribute('aria-label','轨道显示');
    footer.prepend(tools,trackTools);
    footer.append(ai,detail);
  }
  const url = URL.createObjectURL(new Blob([wav], {type:'audio/wav'}));
  let editor, writing = false, applied = false, ready = false, gridChanged = false;
  function controls() {
    const disabled = writing || applied || signal.aborted || detecting;
    if(seek){
      panel.classList.toggle('is-detailed',detailed);
      trackTools.inert=disabled;
      detail.textContent=detailed?'收起编辑':'网格编辑';
      detail.title=detailed?'返回只读波形，保留本次编辑':'编辑节奏、拍号和小节';
      detail.setAttribute('aria-expanded',String(detailed));
      ai.textContent=detecting?'检测中…':'节奏检测';
      ai.disabled=detail.disabled=disabled||!editor;
    }
    bpm.disabled = disabled;
    warp.disabled = disabled || !ready;
    confirm.disabled = warp.disabled || !bpm.validity.valid;
    applyButton.disabled = disabled || !ready || !gridChanged;
  }
  function explainWarp() {
    controls();
    hint.textContent = !bpm.validity.valid ? '请输入 30 到 300 之间的 BPM。' : applyTempo.checked
      ? '保调拉伸音频，并将目标速度和网格拍号写入片段所在的工程区间。'
      : '仅保调拉伸此片段，起点保持原位。工程速度和拍号不变。';
  }
  warp.onclick = () => {
    bpm.value=String(+projectGrid.bpm.toFixed(4));
    applyTempo.checked=true;
    explainWarp();
    dialog.showModal();
    bpm.focus();
    bpm.select();
  };
  dialog.querySelector('form').onsubmit=event=>{
    event.preventDefault();
    if(!confirm.disabled)apply(true);
  };
  applyButton.onclick = () => apply(false);
  bpm.oninput = applyTempo.onchange = explainWarp;
  controls();
  signal.addEventListener('abort', () => {
    dialog.close();
    editor?.dispose();
    URL.revokeObjectURL(url);
    controls();
    feedback.textContent = '校准已结束，可关闭窗口。';
  }, {once:true});
  async function apply(fixed) {
    if (!editor || writing || applied || !ready || signal.aborted) return;
    try {
      check();
      if (fixed && !bpm.reportValidity()) return;
      const target = fixed ? bpm.valueAsNumber : null;
      const writeTempo = !fixed || applyTempo.checked;
      const grid = editor.snapshot({warp:fixed});
      if (!grid) {
        feedback.textContent = '当前网格与工程一致，无需写入。';
        return;
      }
      // Do not bake the clip again at unity. Sample the tail too, since a
      // tempo ramp can cross the whole clip with no interior tempo event.
      if (fixed && grid.keepProjectLength && Math.abs(lastBpm-target)<.00005 &&
          projectGrid.tempos.every(p=>Math.abs(p.bpm-target)<.00005)) {
        hint.textContent = '工程已是目标速度。请先检测节奏、调整网格或更改目标 BPM。';
        return;
      }
      if(fixed)dialog.close();
      editor.pause();
      writing = true;
      frame.inert = true;
      controls();
      footer.setAttribute('aria-busy','true');
      feedback.textContent = fixed ? '正在保调拉伸音频，关闭窗口可取消…' : '正在写入工程速度和拍号…';
      const duration = await commit(grid, target, () => {
        lock(true);
        feedback.textContent = '正在写入工程…';
      },writeTempo);
      applied = true;
      feedback.textContent = fixed
        ? (writeTempo?'Warp 已应用到工程':'仅拉伸音频，工程速度不变') + ' · ' + target + ' BPM · ' + (audio.numberOfFrames/audio.sampleRate).toFixed(2) + ' 秒 → ' + duration.toFixed(2) + ' 秒，可撤销。'
        : '已应用轨道设置，音频保留原速，可撤销。';
      // The dock reloads after a commit. Keep the result visible in Studio.
      tell?.(feedback.textContent);
    } catch (error) {
      if (!signal.aborted) (dialog.open?hint:feedback).textContent = error.message;
    } finally {
      if (writing) lock(false);
      writing = false;
      frame.inert = applied || signal.aborted;
      footer.removeAttribute('aria-busy');
      controls();
    }
  }
  frame.onload = () => {
    if (signal.aborted) return;
    try {
      const track={id, name, duration:audio.numberOfFrames/audio.sampleRate, ...peaksFor(audio)};
      editor = frame.contentWindow.connectTempoClip({
        track, url, offset, platform, projectGrid, seek, onPlay, rhythm, trackTools, metronome,
        canEditMarks:()=>!writing&&!applied&&!signal.aborted,
        historyStatus(message){feedback.textContent=message;feedback.title=message;},
        ready(value, changed) { ready = value; gridChanged = changed; controls(); },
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
      controls();
    } catch (error) {
      feedback.textContent = '打开校准台失败：' + error.message;
    }
  };
  frame.src = import.meta.env.BASE_URL + 'tempo-editor/index.html?edit=model';
  panel.append(frame, footer, dialog);
  if(seek)panel.append(applyButton);
  return {
    position:()=>editor?.position()??offset,
    follow:(time,playing)=>editor?.follow(time,playing),
    sync(grid,tail) {
      if (signal.aborted || applied) return;
      if (bpm.valueAsNumber===+projectGrid.bpm.toFixed(4)) bpm.value=String(+grid.bpm.toFixed(4));
      projectGrid=grid;
      lastBpm=tail;
      meter=[grid.meters[0].numerator,grid.meters[0].denominator];
      editor?.syncProject(grid);
      if(!writing){
        feedback.textContent='';
        if(dialog.open)explainWarp();
        else controls();
      }
    }
  };
}
