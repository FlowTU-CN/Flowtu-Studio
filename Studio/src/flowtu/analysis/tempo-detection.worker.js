import {detectTempo} from './tempo-detection.js'
self.onmessage=({data})=>{
  try {self.postMessage(detectTempo(data.wav,data.bpm,data.guide))}
  catch(error){self.postMessage({error:error.message})}
}
