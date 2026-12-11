import {AudioRegionBoxAdapter,NoteRegionBoxAdapter,TrackType,MetaData,InstrumentFactories} from '@opendaw/studio-adapters'
import {AudioFileBox,SoundfontFileBox,SoundfontDeviceBox,SignatureEventBox,AudioTimeStretchBox,WarpMarkerBox} from '@opendaw/studio-boxes'
import {SoundfontStorage,SampleStorage,AudioContentFactory,ContextMenu,MenuItem} from '@opendaw/studio-core'
import {UUID, type Lifecycle} from '@opendaw/lib-std'
import {WavFile,Interpolation,TimeBase} from '@opendaw/lib-dsp'
import {deferNextFrame,Html} from '@opendaw/lib-dom'
import JSZip from 'jszip'
import {renderAsset} from './take-audition'
import {takeRegion} from './scoring-model'
import {displayTrack,playbackLanes} from './playback-lanes'
import {setMidiTrackName} from './track-name'
import {readMidi} from './media-import'
import {analysisMenuItems, configureAnalysis, type AnalysisTarget} from './analysis/entry.js'
import type {StudioService} from '../service/StudioService'

configureAnalysis({uuid:UUID,AudioRegion:AudioRegionBoxAdapter,NoteRegion:NoteRegionBoxAdapter,audioType:TrackType.Audio,
    contextMenu:ContextMenu,menu:MenuItem,parentLane:displayTrack,trackLanes:playbackLanes,render:renderAsset,wave:WavFile,
    bankStore:SoundfontStorage,SoundfontFile:SoundfontFileBox,SoundfontDevice:SoundfontDeviceBox,
    soundfont:InstrumentFactories.Soundfont,nameTrack:setMidiTrackName,Zip:JSZip,readMidi},
    {uuid:UUID,findRegion:takeRegion,render:renderAsset,wave:WavFile,createFile:AudioFileBox,
        createRegion:AudioContentFactory,noInterpolation:Interpolation.None,signatureEvent:SignatureEventBox,
        audioRegion:AudioRegionBoxAdapter,sampleStore:SampleStorage,stretchBox:AudioTimeStretchBox,
        warpMarks:{addWarpMarkers(graph:Parameters<typeof WarpMarkerBox.create>[0],mode:AudioTimeStretchBox,
            templates:ReadonlyArray<{position:number;seconds:number}>) {
            for(const marker of templates)WarpMarkerBox.create(graph,UUID.generate(),box=>{
                box.owner.refer(mode.warpMarkers);box.position.setValue(marker.position);box.seconds.setValue(marker.seconds)
            })
        }},musicalTime:TimeBase.Musical,secondsTime:TimeBase.Seconds},
    {metadata:MetaData,frame:deferNextFrame,resize:Html.watchResize})

export {analysisMenuItems,installAnalysisButton,openChordAnalysis,createChordRuler,analysisFingerprint} from './analysis/entry.js'

export function bindAnalysisContextMenu(lifecycle: Lifecycle, element: HTMLElement, service: StudioService, target: AnalysisTarget) {
    const project = service.project
    lifecycle.own(ContextMenu.subscribe(element, menu => {
        if (service.hasProfile && service.project === project && (target.region ?? target.track)?.box.isAttached()) {
            menu.addItems(...analysisMenuItems(service, target))
        }
    }))
}
