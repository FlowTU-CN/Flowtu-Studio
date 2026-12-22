
import {UUID} from '@opendaw/lib-std'
import {Interpolation, TimeBase, WavFile} from '@opendaw/lib-dsp'
import {AudioRegionBoxAdapter} from '@opendaw/studio-adapters'
import {AudioSignalsmithBox, SignatureEventBox, AudioFileBox, WarpMarkerBox} from '@opendaw/studio-boxes'
import {SampleStorage} from '@opendaw/studio-core'
import {takeRegion} from '../scoring-model'
import {renderAsset} from '../take-audition'
import {pickupInfo,savePickup} from '../StudioConductor'
import {regridAnalysis} from '../StudioChordTrack'
import {calibrationSource} from '../LyriaCalibration'
import {configureCalibrationGraph} from './tempo-calibration-graph.js'
import {configureTempoCalibration} from './tempo-calibration.js'
export {mountTempoCalibration} from './tempo-calibration.js'
export {labels,requestAnalysis} from './analysis-trace.js'
import './tempo-calibration.css'

// Keep the standalone engine's box identities. No shell globals or cross-frame imports.
const audio={uuid:UUID, render:renderAsset, wave:WavFile}
configureTempoCalibration({...audio,pickupInfo})
configureCalibrationGraph({...audio,regridAnalysis,savePickup,pickupInfo,findRegion:takeRegion,createFile:AudioFileBox,noInterpolation:Interpolation.None,
    signatureEvent:SignatureEventBox,audioRegion:AudioRegionBoxAdapter,sampleStore:SampleStorage,calibrationSource,
    stretchBox:AudioSignalsmithBox,musicalTime:TimeBase.Musical,secondsTime:TimeBase.Seconds,
    warpMarks:{addWarpMarkers(graph,mode,markers){
        for(const {position,seconds} of markers)WarpMarkerBox.create(graph,UUID.generate(),box=>{
            box.owner.refer(mode.warpMarkers)
            box.position.setValue(position)
            box.seconds.setValue(seconds)
        })
    }}
})

