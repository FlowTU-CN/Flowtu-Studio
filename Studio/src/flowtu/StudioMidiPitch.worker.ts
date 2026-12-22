import {extractMelody, type PitchInput} from './StudioMidiPitch'

self.onmessage = ({data}: MessageEvent<PitchInput>) => {self.postMessage(extractMelody(data))}
