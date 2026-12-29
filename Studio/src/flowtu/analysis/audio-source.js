import {UUID} from '@opendaw/lib-std'
import {AudioRegionBoxAdapter} from '@opendaw/studio-adapters'
const native={uuid:UUID}
export function audioRegions(target) {
  return (target.region ? [target.region] : target.regions).filter(r => r instanceof AudioRegionBoxAdapter && r.box.isAttached())
}
export function fingerprint(regions, contentOnly=false) {
  return JSON.stringify(regions.map(region => {
    const file = region.optFile.unwrapOrNull()
    const warp = region.optWarpMarkers.unwrapOrNull()
    const mode = region.observableOptPlayMode.unwrapOrNull()
    return [
      native.uuid.toString(region.uuid), contentOnly?null:region.position, contentOnly?null:region.complete, region.loopDuration, region.loopOffset,
      region.waveformOffset.getValue(), region.gain.getValue(), region.mute,
      region.fading.in, region.fading.out, region.fading.inSlope, region.fading.outSlope,
      file && native.uuid.toString(file.box.address.uuid), file?.startInSeconds, file?.endInSeconds,
      mode && native.uuid.toString(mode.box.address.uuid), mode?.playbackRate, mode?.cents, mode?.transientPlayMode,
      warp && Array.from(warp.iterateFrom(0), marker => [marker.position, marker.seconds])
    ]
  }))
}

