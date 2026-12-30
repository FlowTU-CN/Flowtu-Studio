import { curve } from './tempo-calibration-map.js'
import { captureConductor, writeConductor } from './tempo-calibration-conductor.js'
import { projectClicks } from './tempo-calibration-clicks.js'
import {consumeRhythmMarks} from '../StudioRhythmMarkers'
let native
export function configureCalibrationGraph(deps) { native=deps }
const lengthOf = audio=>audio.numberOfFrames/audio.sampleRate
export async function prepareCalibration(options) {
  const {project,service,regions,anchor,end,audio,analysis,mode,targetBpm,signal,audioOnly=false}=options
  signal.throwIfAborted()
  if (!Number.isFinite(anchor)||!(end>anchor)||!regions.length) throw Error('请选择有效的参考音频。')
  if(mode==='fixed' && (!Number.isFinite(targetBpm)||targetBpm<30||targetBpm>300))
    throw Error('目标速度需要在 30 到 300 BPM 之间。')
  if(audioOnly && (mode!=='fixed'||!analysis.exactGrid||regions.length!==1))throw Error('仅拉伸音频需要选择一个音频片段。')
  const map=curve(project,analysis,anchor,end,lengthOf(audio),mode==='fixed'?targetBpm:0,native.pickupInfo(project).first,audioOnly)
  if(audioOnly){
    const {prepareFixed}=await import('./tempo-calibration-stretch.js')
    const staged=await prepareFixed({native,project,service,regions,anchor,end,audio,signal,plan:map})
    return {project,service,options,map,staged,duration:staged.duration}
  }
  const capture=captureConductor(project)
  const clone=project.copy()
  let rendered=audio, staged, clicks,duration
  try {
    clone.editing.modify(()=>writeConductor(clone,map,capture,native))
    if(analysis.exactGrid){
      const origin=clone.tempoMap.ppqnToSeconds(map.outputAnchor)
      const firsts=new Set(analysis.downbeats)
      for(const point of map.grid){
        const seconds=clone.tempoMap.ppqnToSeconds(point.tick)-origin
        // In Warp the source beat moves to the fixed-tempo destination.
        // Follow mode instead keeps every source timestamp unchanged.
        const expected=map.warp ? map.sourceToOutput(point.sec) : point.sec
        if(Math.abs(seconds-expected)>.001 ||
            (firsts.has(point.sec) && clone.timelineBoxAdapter.signatureTrack.floorToBar(point.tick)!==point.tick)){
          throw Error('工程无法表示 '+point.sec.toFixed(3)+' 秒处的校准网格，请检查相邻拍点和小节长度。')
        }
      }
    }
    duration=map.sourceToOutput(lengthOf(audio))
    if(map.warp && Math.abs(clone.tempoMap.intervalToSeconds(map.outputAnchor,map.endTick)-duration)>.001)
      throw Error('目标速度与片段区间不匹配，未修改工程。')
    clicks=projectClicks(clone,map.outputAnchor,map.endTick)
    if (mode === 'fixed' || regions.some(region => region.timeBase === native.musicalTime || !region.isPlayModeNoStretch)) {
      const stretch = await import('./tempo-calibration-stretch.js')
      const prepareAudio = mode === 'fixed' ? stretch.prepareFixed : stretch.prepareFollow
      staged=await prepareAudio({native,project,service,regions,anchor,end,audio,signal,clone,plan:map})
      rendered=staged.audio
      if(map.warp && Math.abs(lengthOf(rendered)-duration)>.001)
        throw Error('拉伸后的音频长度与工程网格不匹配，未修改工程。')
    }
    signal.throwIfAborted()
  } catch (error) {
    await staged?.dispose?.()
    throw error
  } finally {clone.terminate()}
  const warnings=[...new Set(map.warnings??[])]
  const onset=analysis.downbeats[0]??analysis.beats[0]
  if(onset>.018)warnings.push('首个重拍位于片段内 ' + onset.toFixed(3) + ' 秒。已用预备小节对齐节拍器和小节线。')
  return {project,service,options,map,capture,staged,duration,audio:rendered,clicks,warnings,
    sourceToOutput:map.sourceToOutput,outputToSource:map.outputToSource}
}
export async function applyCalibration(p,check) {
  const {project,map,capture,options,staged,service}=p
  if(p.applied) return
  if(!service.hasProfile || service.project!==project || project.engine.isRecording.getValue()) throw Error('当前工程或录音状态已变化。')
  if(options.audioOnly){
    // Commit just the replacement sample in one undoable transaction.
    check()
    staged.apply()
    p.applied=true
    return
  }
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
    const regrid=options.mode==='follow'?native.regridAnalysis(project,scratch,map.tempoStart):undefined
    const starts=clips.map(c=>{
      if(c.tick<map.tempoStart || chosen.has(c.r)&&options.mode==='fixed')return c.tick
      return Math.round(scratch.tempoMap.secondsToPPQN(c.sec))
    })
    if(staged?.precommit)await staged.precommit()
    check()
    const startSec=project.tempoMap.ppqnToSeconds(options.anchor)
    const endSec=project.tempoMap.ppqnToSeconds(options.end)
    project.editing.modify(()=>{
      if(options.analysis.exactGrid)consumeRhythmMarks(project,startSec,endSec)
      writeConductor(project,map,capture,native)
      if(map.anchor===0)native.savePickup(project,map.firstBar)
      regrid?.()
      clips.forEach((c,i)=>{if(c.r.position!==starts[i])c.r.position=starts[i]})
      staged?.commit(project)
      const total=project.timelineBox.durationInPulses
      if(total && total.getValue()<map.endTick) total.setValue(map.endTick)
    },true)
    p.applied=true
  }finally{scratch.terminate()}
}
export function disposeCalibration(p) { p?.staged?.dispose?.() }
