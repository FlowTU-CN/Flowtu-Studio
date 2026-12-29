// Native dependencies are the object passed to configureCalibrationGraph in Studio.
// Markers measure destination PPQ relative to anchor and seconds relative to audition A.
function interpolate(markers, input, output, value) {
  if (value <= markers[0][input]) return markers[0][output];
  if (value >= markers.at(-1)[input]) return markers.at(-1)[output];
  let low = 0, high = markers.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >>> 1;
    if (markers[middle][input] <= value) low = middle;
    else high = middle;
  }
  const a = markers[low], b = markers[high];
  return a[output] + (value - a[input]) * (b[output] - a[output]) / (b[input] - a[input]);
}

function fileBox(native, project, sample) {
  const id = native.uuid.parse(sample.uuid);
  return project.boxGraph.findBox(id).unwrapOrElse(() => native.createFile.create(project.boxGraph, id, file => {
    file.fileName.setValue(sample.name);
    file.endInSeconds.setValue(sample.duration);
  }));
}

function replaceSource(project, box, file, newMode) {
  const oldFile = box.file.targetVertex.unwrapOrNull()?.box;
  const oldMode = box.playMode.targetVertex.unwrapOrNull()?.box;
  // Protect the source before detaching even when another clip still shares it.
  if (oldFile && oldFile !== file) project.keepSampleInStorage(oldFile.address.uuid);
  box.file.refer(file);
  if (newMode) box.playMode.refer(newMode);
  else box.playMode.defer();
  if (oldFile && oldFile !== file && oldFile.pointerHub.isEmpty()) {
    oldFile.delete();
  }
  if (oldMode && oldMode !== newMode &&
      !oldMode.pointerHub.incoming().some(p => p.targetAddress.mapOr(a => a.equals(oldMode.address), false))) {
    oldMode.delete();
  }
}

function resetBakedControls(native, project, region) {
  const box = region.box, collection = region.optCollection.unwrapOrNull();
  // Fades, region gain/automation, loops, source offsets and prior play mode are baked into A.
  if (collection?.events.length()) {
    const fresh = collection.box.constructor.create(project.boxGraph, native.uuid.generate());
    box.events.refer(fresh.owners);
    if (collection.box.owners.pointerHub.isEmpty()) collection.box.delete();
  }
  box.waveformOffset.setValue(0);
  box.loopOffset.setValue(0);
  box.gain.setValue(0);
  region.fading.inField.setValue(0);
  region.fading.outField.setValue(0);
}

function validAudio(audio) {
  return Number.isInteger(audio?.numberOfFrames) && audio.numberOfFrames > 0 &&
    audio.sampleRate > 0 && audio.frames?.length > 0 && audio.frames.every(ch => ch.length >= audio.numberOfFrames);
}

// Undo restores the original file UUID, including source offsets and loops. A
// render of the visible selection cannot stand in for that full source file.
async function ensureWarpSource(native, service, file, check) {
  const uuid = file.address.uuid, storage = native.sampleStore.get();
  try {
    const original = await service.sampleManager.getAudioData(uuid);
    check();
    if (!validAudio(original)) throw Error('原素材不可用');
    if (!await storage.exists(uuid)) {
      check();
      await service.sampleService.importFile({
        uuid, name:file.fileName.getValue(), bpm:0, arrayBuffer:native.wave.encodeFloats(original)
      });
    }
    check();
    // Re-read from storage, bypassing the playback cache that can disappear
    // when the last reference is replaced. Never overwrite a conflicting file.
    const [saved] = await storage.load(uuid);
    if (!validAudio(saved) || saved.sampleRate !== original.sampleRate ||
        saved.numberOfFrames !== original.numberOfFrames || saved.frames.length !== original.frames.length)
      throw Error('原素材长度或声道不一致');
    for (let c = 0; c < saved.frames.length; c++) {
      const a = original.frames[c], b = saved.frames[c];
      for (let i = 0; i < saved.numberOfFrames; i++) {
        if (a[i] !== b[i]) throw Error('原素材内容不一致');
      }
    }
  } catch (cause) {
    check();
    throw Error('无法保存或核对 Warp 前的原音频，工程未修改。请检查原素材和本地存储空间。', {cause});
  }
}

function hasSignal(audio) {
  return audio.frames.some(channel => channel.some((value, i) => i < audio.numberOfFrames && Math.abs(value) > 1e-8));
}

function shapeAudio(audio, frameCount, skip = 0) {
  if (!validAudio(audio) || frameCount <= 0) throw Error('渲染器返回的音频为空。');
  if (!skip && audio.numberOfFrames === frameCount) return audio;
  if (skip && audio.numberOfFrames < skip + frameCount - 1) throw Error('Warp 渲染长度不足，未修改工程。');
  const frames = audio.frames.map(channel => {
    const out = new Float32Array(frameCount);
    out.set(channel.subarray(skip, skip + frameCount));
    return out;
  });
  return {sampleRate:audio.sampleRate, numberOfFrames:frameCount, numberOfChannels:frames.length, frames};
}

// Match the bundled openDAW Signalsmith preset (stretch.rs) and per-region
// voice staggering (audio_region_player.rs). Keep this render-only clock out
// of the project, the musical markers and the source timing used for undo.
const block = 4096, hop = block / 4, quantum = 128;
function padWarpSource(audio) {
  const numberOfFrames = audio.numberOfFrames + 2 * block;
  const frames = audio.frames.map(channel => {
    const padded = new Float32Array(numberOfFrames);
    padded.set(channel.subarray(0, audio.numberOfFrames), block);
    return padded;
  });
  return {sampleRate:audio.sampleRate, numberOfChannels:frames.length, numberOfFrames, frames};
}

function warpRenderClock(local, uuid, rate, secondsPerTick) {
  const phase = uuid.reduce((sum, byte) => sum + byte, 0) % (hop / quantum) * quantum;
  const skip = block + phase;
  const last = local.at(-1), duration = last.position * secondsPerTick;
  const length = last.position + Math.ceil(skip / rate / secondsPerTick);
  const secondsAt = frame => {
    if (frame <= 0) return frame / rate;
    if (frame / rate >= duration) return last.seconds + frame / rate - duration;
    return interpolate(local, 'position', 'seconds', frame / rate / secondsPerTick);
  };
  // The engine advances its source cursor once per FFT hop. Integrate the
  // exact source distance over each hop straddling a marker, including the
  // transitions to and from the silent padding. Straight runs need no knots.
  const changes = new Set();
  for (const mark of local) {
    const i = Math.floor(mark.position * secondsPerTick * rate / hop);
    changes.add(i);
    changes.add(i + 1);
  }
  const markers = [{position:0, seconds:0}];
  let ratio = 1;
  const append = position => {
    const prev = markers.at(-1);
    markers.push({position, seconds:prev.seconds + (position - prev.position) * secondsPerTick * ratio});
  };
  for (const i of changes) {
    const next = (secondsAt((i+1)*hop) - secondsAt(i*hop)) * rate / hop;
    if (Math.abs(next - ratio) < 1e-8) continue;
    // The stream reads half a block ahead. Change the rate halfway between
    // successive reads so rounding to PPQ cannot move it to an adjacent hop.
    append(Math.round((skip + i*hop - block/2 - hop/2) / rate / secondsPerTick));
    ratio = next;
  }
  append(length);
  return {markers, length, skip};
}

function validateInputs(markers, duration) {
  if (!Array.isArray(markers) || markers.length < 2 || markers[0].seconds !== 0 ||
      markers[0].position !== 0 || Math.abs(markers.at(-1).seconds - duration) > 0.01)
    throw Error('请提供包含选区两端的速度锚点。');
  markers.forEach(({position, seconds}, i) => {
    if (!Number.isSafeInteger(position) || !Number.isFinite(seconds) ||
        (i > 0 && (position <= markers[i - 1].position || seconds <= markers[i - 1].seconds)))
      throw Error('速度锚点必须严格递增且具有唯一 PPQ。');
  });
}

async function prepareAudio({native, project, service, regions, audio, anchor, end, markers, targetBpm, signal, outputAnchor = anchor, follow = false, warp = false}) {
  if (!validAudio(audio) || !regions.length || (!follow && (!Number.isFinite(targetBpm) || targetBpm < 30 || targetBpm > 300)))
    throw Error('无效的速度校准选区。');
  const sourceDuration = audio.numberOfFrames / audio.sampleRate;
  validateInputs(markers, sourceDuration);
  const ticks = markers.at(-1).position, rate = audio.sampleRate;
  const dest = seconds => interpolate(markers, 'seconds', 'position', seconds);
  const source = position => interpolate(markers, 'position', 'seconds', position);
  const base = project.tempoMap.ppqnToSeconds(anchor);
  const selected = follow ? regions.filter(region =>
    region.box.timeBase.getValue() === native.musicalTime || region.box.playMode.targetVertex.nonEmpty()
  ) : regions;
  const sources = selected.map(region => ({
    file:region.box.file.targetVertex.unwrapOrNull()?.box,
    carry:native.calibrationSource?.(project,region),
    id:native.uuid.toString(region.uuid), label:region.box.label.getValue(), position:region.position,
    end:region.complete, from:Math.max(0, project.tempoMap.ppqnToSeconds(region.position) - base),
    to:Math.min(sourceDuration, project.tempoMap.ppqnToSeconds(region.complete) - base)
  }));
  if (sources.some(s => s.to <= s.from)) throw Error('部分片段在所选范围以外。');
  const scratch = new Map(), retained = new Set();
  let disposed = false, applied = false, copy, output, secondsPerTick;
  const items = [];
  function check() {
    signal?.throwIfAborted();
    if (disposed || !service.hasProfile || service.project !== project) throw Error('工程或试听已关闭。');
  }
  async function drop(key) {
    const id = scratch.get(key);
    if (!id || retained.has(key)) return;
    scratch.delete(key);
    service.sampleManager.remove(id);
    await native.sampleStore.get().deleteItem(id);
  }
  async function clean() {
    for (const key of [...scratch.keys()]) {
      try { await drop(key); } catch (error) { console.warn('清理速度校准试听失败', error); }
    }
  }
  async function store(pcm, label) {
    check();
    const id = native.uuid.generate(), key = native.uuid.toString(id);
    // Independent IDs allow cancellation cleanup without evicting a sample owned by another project.
    scratch.set(key, id);
    const sample = await service.sampleService.importFile({uuid:id, name:label, bpm:0, arrayBuffer:native.wave.encodeFloats(pcm)});
    await service.sampleManager.getAudioData(id);
    check();
    return sample;
  }
  try {
    check();
    if (warp) {
      for (const file of new Set(sources.map(s => s.file))) {
        if (!file) throw Error('找不到 Warp 前的原音频，工程未修改。');
        await ensureWarpSource(native, service, file, check);
        check();
      }
    }
    if (!follow) {
      copy = project.copy();
      copy.editing.modify(() => {
        copy.timelineBox.bpm.setValue(targetBpm);
        copy.timelineBox.tempoTrack.enabled.setValue(false);
      });
      secondsPerTick = copy.tempoMap.intervalToSeconds(0, ticks) / ticks;
      if (!(secondsPerTick > 0)) throw Error('无法建立校准速度映射。');
    }
    for (const s of sources) {
      check();
      const fullSpan = regions.length === 1 && Math.abs(s.position - anchor) < .51 && Math.abs(s.end - end) < .51;
      const a = fullSpan ? audio : await native.render(project, s.id, rate, signal, [s.id], {start:s.position, end:s.end}, true);
      const start = Math.round(dest(s.from)), finish = Math.round(dest(s.to));
      if (follow) {
        const sample = await store(a, s.label + ' · 保留原速');
        items.push({id:s.id, sample, start, finish});
        continue;
      }
      const aSample = await store(warp ? padWarpSource(a) : a, s.label + ' · 校准参考');
      if (finish <= start) throw Error('片段短于一个音乐刻度。');
      const span = finish - start;
      const srcSeconds = a.numberOfFrames / a.sampleRate;
      // Native section rendering can round the last sample. Scale the clipped endpoints to exact PCM extent.
      const local = [{position:0, seconds:0}];
      for (const mark of markers) {
        if (mark.position > start && mark.position < finish && mark.seconds > s.from && mark.seconds < s.to) {
          local.push({position:mark.position - start, seconds:(mark.seconds - s.from) * srcSeconds / (s.to - s.from)});
        }
      }
      local.push({position:span, seconds:srcSeconds});
      const render = warp ? warpRenderClock(local, native.uuid.parse(s.id), rate, secondsPerTick)
        : {markers:local, length:span, skip:0};
      copy.editing.modify(() => {
        const r = native.findRegion(copy, s.id), graph = copy.boxGraph;
        if (!r) throw Error('无法在试听副本中定位片段。');
        const playMode = native.stretchBox.create(graph, native.uuid.generate(), mode => mode.transpose.setValue(0));
        native.warpMarks.addWarpMarkers(graph, playMode, render.markers);
        const box = r.box;
        resetBakedControls(native, copy, r);
        replaceSource(copy, box, fileBox(native, copy, aSample), playMode);
        box.timeBase.setValue(native.musicalTime);
        box.position.setValue(start);
        box.duration.setValue(render.length);
        box.loopDuration.setValue(render.length);
      });
      // Render from a committed graph. render() internally snapshots it and isolates the selected region.
      const b = await native.render(copy, s.id, rate, signal, [s.id], {start, end:start + render.length}, true);
      check();
      const frameStart = Math.round(start * secondsPerTick * rate);
      const frameEnd = Math.round(finish * secondsPerTick * rate);
      const pcm = shapeAudio(b, frameEnd - frameStart, render.skip);
      if (warp && !hasSignal(pcm)) throw Error('Warp 结果为静音，已保留原音频和工程网格。');
      const sample = await store(pcm, s.label + ' · ' + Number(targetBpm.toFixed(2)) + ' BPM');
      const clock = local.map(({position,seconds}) => ({source:seconds, target:position*secondsPerTick}));
      clock.at(-1).target = sample.duration;
      items.push({id:s.id, sample, start, finish, frameStart, pcm, clock});
    }
    const totalFrames = Math.round(ticks * secondsPerTick * rate);
    if (follow) {
      output = audio;
    } else if (items.length === 1 && items[0].frameStart === 0 && items[0].pcm.numberOfFrames === totalFrames) {
      output = items[0].pcm;
    } else {
      const channels = Math.max(...items.map(i => i.pcm.frames.length));
      const frames = Array.from({length:channels}, () => new Float32Array(totalFrames));
      for (const item of items) {
        for (let ch = 0; ch < channels; ch++) {
          const src = item.pcm.frames[Math.min(ch, item.pcm.frames.length - 1)];
          for (let j = 0; j < item.pcm.numberOfFrames; j++) frames[ch][item.frameStart+j] += src[j];
        }
      }
      output = {sampleRate:rate, numberOfChannels:channels, numberOfFrames:totalFrames, frames};
    }
    for (const item of items) delete item.pcm;
  } catch (error) {
    copy?.terminate();
    copy = null;
    await clean();
    throw error;
  } finally {
    copy?.terminate();
  }
  const bKeys = new Set(items.map(item => item.sample.uuid));
  try {
    for (const key of [...scratch.keys()]) if (!bKeys.has(key)) await drop(key);
    check();
  } catch (error) { await clean(); throw error; }
  function validateProject() {
    check();
    const targets = items.map(i => native.findRegion(project, i.id));
    if (targets.some(r => !r?.box.isAttached())) throw Error('选中的音频片段已变化。');
    if (warp && targets.some((r, i) => r.box.file.targetVertex.unwrapOrNull()?.box !== sources[i].file))
      throw Error('Warp 期间原素材已变化，请重新校准。');
    return targets;
  }
  function commit(current) {
    if (current !== project || !current.boxGraph.inTransaction()) throw Error('需要在原工程的同步编辑事务中应用校准。');
    const targets = validateProject();
    items.forEach(({sample, start, clock}, index) => {
      const region = targets[index], box = region.box;
      const file = fileBox(native, project, sample);
      sources[index].carry?.(file,clock);
      resetBakedControls(native, project, region);
      replaceSource(project, box, file, null);
      box.timeBase.setValue(native.secondsTime);
      box.position.setValue(outputAnchor + start);
      box.duration.setValue(sample.duration);
      box.loopDuration.setValue(sample.duration);
    });
    // The caller may roll its enclosing transaction back. Only retain files after successful commit.
    queueMicrotask(() => {
      if (items.length && items.every(({id,sample}) => native.findRegion(project,id)?.box.file.targetVertex
          .mapOr(v => native.uuid.toString(v.box.address.uuid) === sample.uuid, false))) {
        applied = true;
        for (const {sample} of items) {
          retained.add(sample.uuid);
          project.keepSampleInStorage(native.uuid.parse(sample.uuid));
        }
      }
    });
  }
  return {
    audio:output, duration:output.numberOfFrames / output.sampleRate,
    sourceToOutput:seconds => follow ? seconds : dest(seconds) * secondsPerTick,
    outputToSource:seconds => follow ? seconds : source(seconds / secondsPerTick),
    precommit:validateProject, commit,
    apply(writeGrid) {
      check();
      if (applied) return;
      if (writeGrid?.constructor.name === 'AsyncFunction') throw Error('工程编辑事务必须同步执行。');
      validateProject();
      project.editing.modify(() => {
        writeGrid?.(project);
        commit(project);
      }, true);
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      await Promise.resolve(); // let a successful synchronous transaction retain its files first
      await clean();
      scratch.clear();
      items.length = 0;
    }
  };
}

export const prepareFixedAudio = prepareAudio;
export {fileBox, replaceSource, resetBakedControls};

export function prepareFixed({plan, ...options}) {
  const markers = plan.points.map(({sec,tick}) => ({seconds:sec, position:tick - plan.outputAnchor}));
  return prepareFixedAudio({...options, markers, outputAnchor:plan.outputAnchor, targetBpm:plan.fixed, warp:plan.warp});
}

export function prepareFollow({plan, ...options}) {
  const markers = plan.points.map(({sec,tick}) => ({seconds:sec, position:tick - plan.outputAnchor}));
  return prepareAudio({...options, markers, outputAnchor:plan.outputAnchor, follow:true});
}
