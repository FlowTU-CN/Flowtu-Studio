import {configureDettato, audioRegions, fingerprint} from './dettato-studio.js'
import {configureAudioTools, audioToolItems as tools, chordAnalysisItems as chords, openChordAnalysis, addCalibrationButton} from './tempo-calibration-entry.js'
import {configureChordAnalysis} from './chord-analysis.js'
import {configureChordRuler, createChordRuler} from './chord-ruler.js'
import {configureCalibrationGraph} from './tempo-calibration-graph.js'
import {canAnalyze, loadAnalysisCapabilities} from '../analysis-capabilities.ts'

export function configureAnalysis(native, graph, ruler) {
  configureDettato(native);configureAudioTools(native);configureChordAnalysis(native)
  configureCalibrationGraph(graph);configureChordRuler({...ruler,openAnalysis:openChordAnalysis})
}
export function analysisMenuItems(service,target) {
  return tools(service,target).concat(canAnalyze({kind:'chords'})?chords(service,target):[])
}
export function installAnalysisButton(host,service) {
  const mounted=addCalibrationButton(host,service)
  void loadAnalysisCapabilities().catch(()=>{})
  return {terminate:()=>mounted.remove()}
}
export {createChordRuler,audioRegions}
export const analysisFingerprint=target=>fingerprint(audioRegions(target))
