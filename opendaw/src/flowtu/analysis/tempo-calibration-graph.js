// Migrated from FlowTU Studio Beta 1.0.0-beta.1; native dependencies are supplied by analysis-native.ts.
import { t } from '../analysis-language.ts'
import { curve } from './tempo-calibration-map.js'
import { captureConductor, writeConductor } from './tempo-calibration-conductor.js'
import { projectClicks } from './tempo-calibration-clicks.js'
let native
export function configureCalibrationGraph(deps) { native=deps }
const lengthOf = audio=>audio.numberOfFrames/audio.sampleRate
export async function prepareCalibration(options) {
  const {project,service,regions,anchor,end,audio,analysis,mode,targetBpm,signal}=options
  signal.throwIfAborted()
  if (!Number.isFinite(anchor)||!(end>anchor)||!regions.length) throw Error(t('Select valid reference audio.'))
  const map=curve(project,analysis,anchor,end,lengthOf(audio),mode==='fixed'?targetBpm:0)
  const capture=captureConductor(project)
  const clone=project.copy()
  let rendered=audio, staged, clicks,duration
  try {
    clone.editing.modify(()=>writeConductor(clone,map,capture,native))
    duration=map.sourceToOutput(lengthOf(audio))
    clicks=projectClicks(clone,anchor,map.endTick)
    if (mode === 'fixed' || regions.some(region => region.timeBase === native.musicalTime || !region.isPlayModeNoStretch)) {
      const stretch = await import('./tempo-calibration-stretch.js')
      const prepareAudio = mode === 'fixed' ? stretch.prepareFixed : stretch.prepareFollow
      staged=await prepareAudio({native,project,service,regions,anchor,end,audio,signal,clone,plan:map})
      rendered=staged.audio
    }
    signal.throwIfAborted()
  } catch (error) {
    await staged?.dispose?.()
    throw error
  } finally {clone.terminate()}
  const warnings=[...new Set(map.warnings??[])]
  const onset=analysis.downbeats[0]??0
  if(onset>.035 && map.meters[0]?.tick===anchor)warnings.push(t('Retained {0} s of lead-in. Listen to the first beat against the bar line.', onset.toFixed(2)))
  return {project,service,options,map,capture,staged,duration,audio:rendered,clicks,warnings,
    sourceToOutput:map.sourceToOutput,outputToSource:map.outputToSource}
}
export async function applyCalibration(p) {
  const {project,map,capture,options,staged,service}=p
  if(p.applied) return
  if(!service.hasProfile || service.project!==project || project.engine.isRecording.getValue()) throw Error(t('The project or recording state changed.'))
  const clips=[]
  for(const unit of project.rootBoxAdapter.audioUnits.adapters()){
    for(const lane of unit.tracks.values())for(const r of lane.regions.collection.asArray()){
      if(!(r instanceof native.audioRegion))continue
      clips.push({r,sec:project.tempoMap.ppqnToSeconds(r.position),tick:r.position})
    }
  }
  const scratch=project.copy()
  try{
    scratch.editing.modify(()=>writeConductor(scratch,map,capture,native))
    const chosen=new Set(options.regions)
    const starts=clips.map(c=>{
      if(c.tick<map.anchor || chosen.has(c.r)&&options.mode==='fixed')return c.tick
      return Math.round(scratch.tempoMap.secondsToPPQN(c.sec))
    })
    if(staged?.precommit)await staged.precommit()
    project.editing.modify(()=>{
      writeConductor(project,map,capture,native)
      clips.forEach((c,i)=>{if(c.r.position!==starts[i])c.r.position=starts[i]})
      staged?.commit(project)
      const total=project.timelineBox.durationInPulses
      if(total && total.getValue()<map.endTick) total.setValue(map.endTick)
    })
    p.applied=true
  }finally{scratch.terminate()}
}
export function disposeCalibration(p) { p?.staged?.dispose?.() }
