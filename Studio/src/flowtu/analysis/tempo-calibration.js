import {analysisStatus,analyzeWave,usePlatformTempo} from './analysis-jobs.ts'
import {analysisEndpoint} from '../studio-transport.mjs'
import {clipRhythm} from '../StudioRhythmMarkers'
import { withFirstDownbeat } from './tempo-pickup.js'
import { requestAnalysis } from './analysis-trace.js'
import { audioRegions, fingerprint } from './audio-source.js'
import { applyCalibration, disposeCalibration, prepareCalibration } from './tempo-calibration-graph.js'
import { auditionPlayer } from './tempo-calibration-audition.js'
import { projectClicks, projectGrid } from './tempo-calibration-clicks.js'
import { openTempoGrid } from './tempo-grid-editor.js'

let native
export function configureTempoCalibration(deps) { native = deps }

async function analyzeBeats(session, wav, project, anchor, end, signal) {
  if(usePlatformTempo()){
    session.trace.step('正在确认平台测速能力')
    return analyzeWave('beat-calibration',wav,signal,session.trace,true)
  }
  if (session.nativeHost) {
    const status = await analysisStatus(signal)
      .then(r => r.ok ? r.json() : null).catch(() => null)
    signal.throwIfAborted()
    if (status?.['beat-calibration']) return requestAnalysis(analysisEndpoint+'beat-calibration', wav, signal, session.trace)
  }
  if(session.editor)throw Error('未连接节奏分析服务，请检查平台登录或本机测速配置。')
  session.trace.step('beats', '浏览器本地分析')
  const bpm=project.tempoMap.getTempoAt(Math.max(anchor,native.pickupInfo(project).first))
  const ids=session.guide
  const guide=ids?.length ? await native.render(project,ids[0],44100,signal,ids,{start:anchor,end},true)
    .then(ref=>native.wave.encodeInts16(ref)).catch(()=>undefined) : undefined
  signal.throwIfAborted()
  const worker = new Worker(new URL('./tempo-detection.worker.js',import.meta.url),{type:'module'})
  let abort
  try {
    return await new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason)
      signal.addEventListener('abort',abort,{once:true})
      worker.onmessage=({data})=>data.error ? reject(new Error(data.error)) : resolve(data)
      worker.onerror=()=>reject(new Error('浏览器分析器加载失败，请刷新后重试。'))
      worker.postMessage({wav,bpm,guide}, guide?[wav,guide]:[wav])
    })
  } finally {
    signal.removeEventListener('abort',abort)
    worker.terminate()
  }
}

function clock(seconds) {
  const time = Math.max(0, Math.floor(seconds))
  return Math.floor(time / 60) + ':' + String(time % 60).padStart(2, '0')
}
const bpmText = bpm => Number(bpm.toFixed(1)).toString()
const message = error => error instanceof Error ? error.message : String(error)

function showSections(container, analysis, seek) {
  const points = new Map()
  for (const meter of analysis.meters) {
    const type = meter.denominator === 8 && [6, 9, 12].includes(meter.numerator)
      ? '复合拍' : ({ 2:'二拍子', 3:'三拍子', 4:'四拍子', 5:'五拍子', 7:'七拍子' }[meter.numerator] ?? '拍')
    points.set(meter.time, [meter.numerator + '/' + meter.denominator + ' ' + type])
  }
  for (const tempo of analysis.tempos) {
    if (!points.has(tempo.time)) points.set(tempo.time, [])
    points.get(tempo.time).push(bpmText(tempo.bpm) + ' BPM')
  }
  for (const [time, values] of [...points].sort(([a], [b]) => a - b)) {
    const row = document.createElement('button')
    row.type = 'button'
    row.textContent = clock(time) + '.' + String(Math.floor(time * 100) % 100).padStart(2, '0') + '　' + values.join('　')
    row.title = '定位试听到这个变化'
    row.onclick = () => seek(time)
    container.append(row)
  }
}

// Only offer an assumed beat unit if the detector could not settle on a meter.
// Tempo events always store quarter-note BPM, including for compound meters.
function withManualMeter(analysis, value) {
  if (!value || analysis.meters.length) return analysis
  const [numerator, denominator, beatQuarters] = value.split('/').map(Number)
  const perBar = numerator * 4 / denominator / beatQuarters
  const start = analysis.downbeats[0] ?? analysis.beats[0]
  const first = analysis.beats.reduce((best, t, i) =>
    Math.abs(t - start) < Math.abs(analysis.beats[best] - start) ? i : best, 0)
  const downbeats = analysis.beats.filter((_, index) => (index - first) % perBar === 0)
  return {
    ...analysis, downbeats, bpm: analysis.bpm * beatQuarters,
    tempos: analysis.tempos.map(point => ({ ...point, bpm: point.bpm * beatQuarters })),
    meters: [{ time: downbeats[0], numerator, denominator, beatQuarters, confidence: 1 }],
  }
}

export async function mountTempoCalibration(service, target, panel, session) {
  const project = service.project
  panel.innerHTML = `<p class="ft-tempo-status" role="status"></p>
    <section data-result hidden>
      <p class="ft-tempo-summary"></p>
      <details><summary>查看速度和拍号变化</summary><div class="ft-tempo-segments"></div></details>
      <p class="ft-tempo-notice" data-analysis-warnings hidden></p>
      <label data-manual-meter hidden>指定拍号　<select data-calibration-meter aria-label="指定拍号">
        <option value="">保留工程拍号</option><option value="2/4/1">2/4</option><option value="3/4/1">3/4</option>
        <option value="4/4/1">4/4</option><option value="5/4/1">5/4</option><option value="7/4/1">7/4</option>
        <option value="6/8/1.5">6/8（两大拍）</option><option value="6/8/0.5">6/8（六个八分音符）</option>
        <option value="7/8/0.5">7/8（七个八分音符）</option></select></label>
    </section>
    <section data-options hidden><h3>校准方式</h3><div class="ft-tempo-options">
      <div class="ft-tempo-row"><label>片段内首个重拍　<input type="number" min="0" step=".001" data-calibration-phase aria-label="首个重拍（秒）"> 秒</label>
        <button type="button" data-restore-phase>恢复检测值</button></div>
      <label><input type="radio" name="calibration-mode" value="follow" checked> 保留原曲速度变化，让工程网格跟随音频</label>
      <div class="ft-tempo-row"><label><input type="radio" name="calibration-mode" value="fixed"> 将音频校准至固定速度</label>
        <label data-bpm hidden><input type="number" min="30" max="300" step="0.1" data-calibration-bpm aria-label="目标 BPM"> BPM</label></div>
    </div></section>
    <section data-listen hidden><h3>A/B 试听</h3>
      <div class="ft-tempo-row"><button type="button" data-version="A" aria-pressed="true">A · 原版</button><button type="button" data-version="B" aria-pressed="false" disabled>B · 校准后</button><label class="ft-tempo-meter"><input type="checkbox" data-click checked> 节拍器</label></div>
      <p class="ft-tempo-note" data-listen-hint></p>
      <div class="ft-tempo-row ft-tempo-seek"><button type="button" data-play>播放</button><input type="range" data-seek aria-label="试听位置" min="0" step="0.01" value="0"><output class="ft-tempo-clock" aria-live="off"></output></div>
    </section>
    <p class="ft-tempo-notice" data-plan-warnings hidden></p>
    <p class="ft-tempo-note" data-project-impact hidden></p>
    <footer><button type="button" data-apply class="ft-tempo-primary" hidden disabled>应用到工程</button></footer>`
  const $ = selector => panel.querySelector(selector)
  const status = text => { $('.ft-tempo-status').textContent = text }
  const warn = (selector, lines) => { $(selector).textContent = lines.join('\n'); $(selector).hidden = !lines.length }
  const phase=$('[data-calibration-phase]')
  const resetPhase=()=>{phase.value=(analysis.downbeats[0]??analysis.beats[0]).toFixed(3)}
  const controller = new AbortController()
  const subscriptions = []
  let prepared, building, audio, analysis, span, regions, anchor, end, originalSeconds = 0
  let finished = false, committing = false, invalid = false, seeking = false, signature, writesMeter = false
  const player = auditionPlayer((pos, playing, side) => {
    const play = $('[data-play]'), label = playing ? '暂停' : '播放'
    if (play.dataset.playing !== String(playing)) {
      play.dataset.playing = String(playing)
      play.textContent = label
    }
    if (!seeking) {
      $('[data-seek]').value = String(pos)
      const clockLabel = $('.ft-tempo-clock'), time = clock(pos) + ' / ' + clock(originalSeconds)
      if (clockLabel.textContent !== time) clockLabel.textContent = time
    }
    for (const button of panel.querySelectorAll('[data-version]')) {
      const pressed = String(button.dataset.version === side)
      if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed)
    }
  }, error => status('试听失败：' + message(error)))
  const releasePrepared = () => {
    if (prepared) { disposeCalibration(prepared); prepared = undefined }
  }
  session.onDispose(() => {
    finished = true
    session.trace.stop('已关闭分析。', true)
    controller.abort()
    building?.abort()
    subscriptions.forEach(subscription => subscription.terminate())
    player.dispose()
    releasePrepared()
  })
  session.onHide(player.pause)
  function check() {
    controller.signal.throwIfAborted()
    if (invalid || !session.canEdit() || !service.hasProfile || project !== service.project || fingerprint(audioRegions(target)) !== signature) {
      if (!invalid) invalidate()
      throw new Error('音频、速度或拍号已变化。请关闭面板后重新分析。')
    }
  }
  function invalidate() {
    if (committing || finished) return
    invalid = true
    session.trace.stop('工程已变化。', true)
    controller.abort()
    building?.abort()
    player.resetCalibrated()
    releasePrepared()
    $('[data-apply]').disabled = true
    $('[data-version="B"]').disabled = true
    status('工程已变化。请关闭面板后重新分析。')
  }
  function mode() { return $('input[name="calibration-mode"]:checked').value }
  function showAnalysis(candidate) {
    const meters = [...new Set(candidate.meters.map(m => m.numerator + '/' + m.denominator))]
    const bpms = candidate.tempos.map(t => t.bpm).filter(Number.isFinite)
    const range = bpms.length > 1 ? '（' + bpmText(Math.min(...bpms)) + '–' + bpmText(Math.max(...bpms)) + '）' : ''
    const manual = $('[data-calibration-meter]').value !== ''
    $('.ft-tempo-summary').textContent = bpmText(candidate.bpm) + ' BPM ' + range + '　·　' +
      (meters.length ? meters.join(' → ') + ' 拍' + (manual ? '（手动）' : '') : '拍号待确认')
    $('.ft-tempo-segments').replaceChildren()
    showSections($('.ft-tempo-segments'), candidate, player.seek)
  }
  async function prepare() {
    if (finished || invalid) return
    building?.abort()
    const current = new AbortController()
    building = current
    player.resetCalibrated()
    releasePrepared()
    $('[data-version="B"]').disabled = true
    $('[data-apply]').disabled = true
    warn('[data-plan-warnings]', [])
    const fixed = mode() === 'fixed'
    const bpm = $('[data-calibration-bpm]').valueAsNumber
    $('[data-bpm]').hidden = !fixed
    $('[data-listen-hint]').textContent = fixed ? 'B 使用保调拉伸。可在同一乐句切换两版试听。' : 'A 使用当前工程节拍，B 使用检测后的节拍。关闭节拍器可单听原音。'
    $('[data-project-impact]').hidden = false
    $('[data-project-impact]').textContent = fixed
      ? '所选音频将按目标 BPM 拉伸。速度和拍号写入工程轨，同一时段的 MIDI 会跟随新速度。'
      : '速度和拍号写入工程轨，同一时段的 MIDI 会跟随新速度。'
    if (fixed && !(bpm >= 30 && bpm <= 300)) { status('目标速度需要在 30 到 300 BPM 之间。'); return }
    try {
      check()
      status(fixed ? '正在生成保调校正版…' : '正在准备校准后的速度与拍号轨…')
      const metered = withManualMeter(analysis, $('[data-calibration-meter]').value)
      const candidate = withFirstDownbeat(metered,phase.valueAsNumber,originalSeconds)
      showAnalysis(candidate)
      writesMeter = candidate.meters.length > 0
      const result = await prepareCalibration({ project, service, regions, anchor, end, audio, analysis: candidate,
        mode: mode(), targetBpm: bpm, signal: current.signal })
      if (finished || current.signal.aborted) { disposeCalibration(result); return }
      try { check() } catch (error) { disposeCalibration(result); throw error }
      prepared = result
      player.setCalibrated(prepared)
      $('[data-version="B"]').disabled = false
      $('[data-apply]').disabled = false
      warn('[data-plan-warnings]', result.warnings ?? [])
      status('可试听 A/B，确认后应用到工程。')
    } catch (error) {
      if (!finished && !current.signal.aborted) status('准备试听失败：' + message(error))
    }
  }
  async function apply() {
    if (!prepared || committing) return
    try {
      check()
      committing = true
      session.lock(true)
      $('[data-apply]').disabled = true
      $('section[data-options]').inert = true
      $('[data-calibration-meter]').disabled = true
      player.resetCalibrated()
      status('正在写入工程…')
      await applyCalibration(prepared,check)
      service.timeline?.primaryVisibility?.tempo?.setValue(true)
      if (writesMeter) service.timeline?.primaryVisibility?.signature?.setValue(true)
      session.onApplied()
      status('速度轨已显示。节拍器、标尺和顶部速度表将跟随工程速度与拍号。可撤销。')
      // Keep both renders available for a final comparison after committing.
      player.setCalibrated(prepared)
      $('[data-apply]').hidden = true
      subscriptions.splice(0).forEach(subscription => subscription.terminate())
    } catch (error) {
      status('应用失败：' + message(error))
      $('section[data-options]').inert = false
      $('[data-calibration-meter]').disabled = false
      if (prepared) player.setCalibrated(prepared)
      $('[data-apply]').disabled = invalid || !prepared
    } finally { committing = false; session.lock(false) }
  }
  $('[data-play]').onclick = () => player.toggle()
  for (const button of panel.querySelectorAll('[data-version]')) button.onclick = () => player.select(button.dataset.version)
  $('[data-seek]').onchange = e => player.seek(Number(e.target.value))
  $('[data-seek]').onpointerdown = e => { seeking = true; e.target.setPointerCapture(e.pointerId) }
  $('[data-seek]').oninput = e => {
    $('.ft-tempo-clock').textContent = clock(Number(e.target.value)) + ' / ' + clock(originalSeconds)
  }
  $('[data-seek]').onlostpointercapture = () => { seeking = false }
  $('[data-click]').onchange = e => player.enableClicks(e.target.checked)
  $('[data-apply]').onclick = apply
  phase.onchange=prepare
  $('[data-restore-phase]').onclick=()=>{resetPhase();void prepare()}
  for (const field of panel.querySelectorAll('[name="calibration-mode"],[data-calibration-bpm]')) field.onchange = prepare
  $('[data-calibration-meter]').onchange = () => {
    const updated = withManualMeter(analysis, $('[data-calibration-meter]').value)
    showAnalysis(updated)
    $('[data-calibration-bpm]').value = String(Math.max(30, Math.min(300, Math.round(updated.bpm))))
    void prepare()
  }
  try {
    if (project.engine.isRecording.getValue()) throw new Error('请先结束录音，再校准速度。')
    if (!session.editor && project.engine.isPlaying.getValue()) project.engine.stop()
    span = audioRegions(target)
    regions = target.region ? span : span.filter(region => !region.mute)
    if (!regions.length) throw new Error('请选中含音频的片段或轨道。')
    if (regions.some(region => region.optFile.isEmpty())) throw new Error('选区中有不可用的音频文件。')
    signature = fingerprint(span)
    anchor = Math.round(Math.min(...span.map(region => region.position)))
    end = Math.round(Math.max(...span.map(region => region.complete)))
    let observing = false
    let gridView, pendingFrame, version=0
    const content=fingerprint(span,true)
    const change = () => {
      if (!observing || finished || invalid || committing) return
      if (!session.editor) return invalidate()
      // One edit can emit several notifications before the new tempo map and
      // seconds-based region endpoints agree. Read them after the transaction.
      version++
      if (pendingFrame) return
      pendingFrame=requestAnimationFrame(()=>{
        pendingFrame=0
        if (finished || invalid || committing || !audioRegions(target).length) return
        anchor=Math.round(regions[0].position)
        end=Math.round(regions[0].complete)
        const duration=project.tempoMap.intervalToSeconds(anchor,end)
        if (!gridView || content!==fingerprint(span,true) || !regions[0].isPlayModeNoStretch ||
            Math.abs(duration-originalSeconds)>.002) {
          session.editor.reload(gridView?.position()??session.editor.offset)
          return
        }
        signature=fingerprint(span)
        gridView.sync(projectGrid(project,anchor,end,native.pickupInfo(project)),project.tempoMap.getTempoAt(end-1))
      })
    }
    if(session.editor)session.onDispose(()=>cancelAnimationFrame(pendingFrame))
    subscriptions.push(project.tempoMap.subscribe(change), project.timelineBoxAdapter.signatureTrack.subscribe(change))
    for (const region of span) {
      if (region.subscribeChange) subscriptions.push(region.subscribeChange(() => {
        if (fingerprint(audioRegions(target)) !== signature) change()
      }))
    }
    observing = true
    const ids = regions.map(region => native.uuid.toString(region.uuid))
    session.trace.step('render')
    status('正在读取选中的音频…')
    audio = await native.render(project, ids[0], 44100, controller.signal, ids, { start: anchor, end }, true)
    check()
    // The offline renderer returns full audio blocks. Its last block can contain
    // padding past the cut, which must not push a restoration event into the next clip.
    const frames=Math.round(project.tempoMap.intervalToSeconds(anchor,end)*audio.sampleRate)
    if(frames>0&&frames!==audio.numberOfFrames&&Math.abs(frames-audio.numberOfFrames)<audio.sampleRate*.035){
      audio={sampleRate:audio.sampleRate,numberOfFrames:frames,numberOfChannels:audio.frames.length,
        frames:audio.frames.map(channel=>{
          if(channel.length>=frames)return channel.subarray(0,frames)
          const padded=new Float32Array(frames)
          padded.set(channel)
          return padded
        })}
    }
    originalSeconds = audio.numberOfFrames / audio.sampleRate
    $('[data-seek]').max = String(originalSeconds)
    player.setOriginal(audio, projectClicks(project, anchor, end))
    const wav = native.wave.encodeInts16({ sampleRate: audio.sampleRate, length: audio.numberOfFrames,
      numberOfChannels: audio.frames.length, getChannelData: i => audio.frames[i] })
    if (session.editor) {
      panel.classList.add('ft-clip-grid');
      for (const child of panel.children) child.hidden = true;
      session.trace.finish();
      const metronome=service.engine.preferences.createMutableObservableValue('metronome','enabled')
      session.onDispose(()=>metronome.terminate())
      gridView=await openTempoGrid({
        metronome,
        rhythm:clipRhythm(project,()=>project.tempoMap.ppqnToSeconds(anchor),originalSeconds),
        panel, audio, wav, name:session.editor.name, offset:session.editor.offset, regionId:ids[0], signal:controller.signal, check,
        seek:time=>session.editor.seek(project.tempoMap.ppqnToSeconds(anchor)+time),
        onPlay:()=>{if(project.engine.isPlaying.getValue())project.engine.stop()},
        projectGrid:projectGrid(project,anchor,end,native.pickupInfo(project)),
        lastBpm:project.tempoMap.getTempoAt(Math.max(anchor,end-1)),
        meter:project.timelineBoxAdapter.signatureTrack.signatureAt(anchor), lock:session.lock, tell:session.editor.tell,
        platform:usePlatformTempo(),
        detect:async () => {
          try { return await analyzeBeats(session, wav, project, anchor, end, controller.signal) }
          finally { session.trace.finish() }
        },
        commit:async (candidate,targetBpm,onWrite,applyTempo=true) => {
          check();
          const before=version
          if(pendingFrame)throw Error('正在同步工程网格，请稍后再应用。')
          const plan = await prepareCalibration({project, service, regions, anchor, end, audio,
            analysis:candidate, mode:targetBpm==null?'follow':'fixed', audioOnly:!applyTempo, targetBpm, signal:controller.signal});
          try {
            check();
            if(version!==before)throw Error('工程网格已变动，请核对后重新应用。')
            onWrite();
            committing = true;
            await applyCalibration(plan, ()=>{check();if(version!==before)throw Error('工程已变化，请重新应用。')});
            if(applyTempo){
              service.timeline?.primaryVisibility?.tempo?.setValue(true);
              service.timeline?.primaryVisibility?.signature?.setValue(true);
            }
            subscriptions.splice(0).forEach(subscription => subscription.terminate());
            if(applyTempo)session.onApplied();
            session.editor.reload(gridView.position())
            return plan.duration;
          } finally { committing = false; disposeCalibration(plan); }
        }
      });
      session.editor.bind((seconds,playing)=>gridView.follow(seconds-project.tempoMap.ppqnToSeconds(anchor),playing))
      return;
    }
    status('正在检测拍点、速度变化和拍号…')
    const result = await analyzeBeats(session, wav, project, anchor, end, controller.signal)
    check()
    analysis = result
    if (!Array.isArray(analysis.beats) || analysis.beats.length < 2 || !Number.isFinite(analysis.bpm)) {
      throw new Error(analysis.warnings?.join(' ') || '没有检测到足够清晰的拍点。')
    }
    resetPhase()
    showAnalysis(analysis)
    session.trace.finish($('.ft-tempo-summary').textContent + ' · ' + analysis.beats.length + ' 个拍点', {
      beats: [analysis.beats.length + ' 个拍点', Array.isArray(analysis.downbeats) ? analysis.downbeats.length + ' 个重拍' : ''].filter(Boolean).join(' · '),
      tempo: $('.ft-tempo-summary').textContent,
    })
    warn('[data-analysis-warnings]', analysis.warnings ?? [])
    $('[data-manual-meter]').hidden = analysis.meters.length > 0
    $('[data-calibration-bpm]').value = String(Math.max(30, Math.min(300, Math.round(analysis.bpm))))
    for (const section of panel.querySelectorAll('[data-result],[data-options],[data-listen],[data-apply]')) section.hidden = false
    await prepare()
  } catch (error) {
    if (!controller.signal.aborted) { session.trace.stop(error); status(message(error)) }
  }
}
