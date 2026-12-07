// Migrated from FlowTU Studio Beta 1.0.0-beta.1; native dependencies are supplied by analysis-native.ts.
import { t } from '../analysis-language.ts'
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
  box.file.refer(file);
  if (newMode) box.playMode.refer(newMode);
  else box.playMode.defer();
  if (oldFile && oldFile !== file && oldFile.pointerHub.isEmpty()) {
    // Keep source contents available to the editor's undo history.
    project.keepSampleInStorage(oldFile.address.uuid);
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

function shapeAudio(audio, frameCount) {
  if (!validAudio(audio) || frameCount <= 0) throw Error(t('The renderer returned empty audio.'));
  if (audio.numberOfFrames === frameCount) return audio;
  const frames = audio.frames.map(channel => {
    const out = new Float32Array(frameCount);
    out.set(channel.subarray(0, Math.min(audio.numberOfFrames, frameCount)));
    return out;
  });
  return {sampleRate:audio.sampleRate, numberOfFrames:frameCount, numberOfChannels:frames.length, frames};
}

function validateInputs(markers, duration) {
  if (!Array.isArray(markers) || markers.length < 2 || markers[0].seconds !== 0 ||
      markers[0].position !== 0 || Math.abs(markers.at(-1).seconds - duration) > 0.01)
    throw Error(t('Include tempo anchors at both ends of the selection.'));
  markers.forEach(({position, seconds}, i) => {
    if (!Number.isSafeInteger(position) || !Number.isFinite(seconds) ||
        (i > 0 && (position <= markers[i - 1].position || seconds <= markers[i - 1].seconds)))
      throw Error(t('Tempo anchors must increase strictly and have unique tick positions.'));
  });
}

async function prepareAudio({native, project, service, regions, audio, anchor, end, markers, targetBpm, signal, follow = false}) {
  if (!validAudio(audio) || !regions.length || (!follow && (!Number.isFinite(targetBpm) || targetBpm < 30 || targetBpm > 300)))
    throw Error(t('Invalid tempo calibration range.'));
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
    id:native.uuid.toString(region.uuid), label:region.box.label.getValue(), position:region.position,
    end:region.complete, from:Math.max(0, project.tempoMap.ppqnToSeconds(region.position) - base),
    to:Math.min(sourceDuration, project.tempoMap.ppqnToSeconds(region.complete) - base)
  }));
  if (sources.some(s => s.to <= s.from)) throw Error(t('Some clips are outside the selected range.'));
  const scratch = new Map(), retained = new Set();
  let disposed = false, applied = false, copy, output, secondsPerTick;
  const items = [];
  function check() {
    signal?.throwIfAborted();
    if (disposed || !service.hasProfile || service.project !== project) throw Error(t('The project or preview has closed.'));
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
    if (!follow) {
      copy = project.copy();
      copy.editing.modify(() => {
        copy.timelineBox.bpm.setValue(targetBpm);
        copy.timelineBox.tempoTrack.enabled.setValue(false);
      });
      secondsPerTick = copy.tempoMap.intervalToSeconds(0, ticks) / ticks;
      if (!(secondsPerTick > 0)) throw Error(t('Could not map the calibrated tempo.'));
    }
    for (const s of sources) {
      check();
      const fullSpan = regions.length === 1 && Math.abs(s.position - anchor) < .51 && Math.abs(s.end - end) < .51;
      const a = fullSpan ? audio : await native.render(project, s.id, rate, signal, [s.id], {start:s.position, end:s.end}, true);
      const start = Math.round(dest(s.from)), finish = Math.round(dest(s.to));
      if (follow) {
        const sample = await store(a, t('{0} · Original tempo', s.label));
        items.push({id:s.id, sample, start, finish});
        continue;
      }
      const aSample = await store(a, t('{0} · Calibration reference', s.label));
      if (finish <= start) throw Error(t('The clip is shorter than one musical tick.'));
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
      copy.editing.modify(() => {
        const r = native.findRegion(copy, s.id), graph = copy.boxGraph;
        if (!r) throw Error(t('The clip was not found in the preview copy.'));
        const playMode = native.stretchBox.create(graph, native.uuid.generate(), mode => mode.transpose.setValue(0));
        native.warpMarks.addWarpMarkers(graph, playMode, local);
        const box = r.box;
        resetBakedControls(native, copy, r);
        replaceSource(copy, box, fileBox(native, copy, aSample), playMode);
        box.timeBase.setValue(native.musicalTime);
        box.position.setValue(start);
        box.duration.setValue(span);
        box.loopDuration.setValue(span);
      });
      // Render from a committed graph. render() internally snapshots it and isolates the selected region.
      const b = await native.render(copy, s.id, rate, signal, [s.id], {start, end:finish}, true);
      check();
      const frameStart = Math.round(start * secondsPerTick * rate);
      const frameEnd = Math.round(finish * secondsPerTick * rate);
      const pcm = shapeAudio(b, frameEnd - frameStart);
      const sample = await store(pcm, s.label + ' · ' + Number(targetBpm.toFixed(2)) + ' BPM');
      items.push({id:s.id, sample, start, finish, frameStart, pcm});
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
    if (targets.some(r => !r?.box.isAttached())) throw Error(t('The selected audio clips changed.'));
    return targets;
  }
  function commit(current) {
    if (current !== project || !current.boxGraph.inTransaction()) throw Error(t('Apply calibration in the original project\'s editing transaction.'));
    const targets = validateProject();
    items.forEach(({sample, start}, index) => {
      const region = targets[index], box = region.box;
      resetBakedControls(native, project, region);
      replaceSource(project, box, fileBox(native, project, sample), null);
      box.timeBase.setValue(native.secondsTime);
      box.position.setValue(anchor + start);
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
      if (writeGrid?.constructor.name === 'AsyncFunction') throw Error(t('Project edits must run synchronously.'));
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
  const markers = plan.points.map(({sec,tick}) => ({seconds:sec, position:tick - options.anchor}));
  return prepareFixedAudio({...options, markers, targetBpm:plan.fixed});
}

export function prepareFollow({plan, ...options}) {
  const markers = plan.points.map(({sec,tick}) => ({seconds:sec, position:tick - options.anchor}));
  return prepareAudio({...options, markers, follow:true});
}
