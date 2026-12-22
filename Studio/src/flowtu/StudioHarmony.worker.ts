import {analyzeSpectrum, type AnalysisInput} from './StudioHarmonyDSP'
self.onmessage=({data}:MessageEvent<AnalysisInput>)=>{ self.postMessage(analyzeSpectrum(data)) }
