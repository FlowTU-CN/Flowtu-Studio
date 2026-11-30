import type {Project} from '@opendaw/studio-core'
import {projectExtent, subscribeWorkAreaPicture} from './work-area'

/** Stop ordinary timeline playback at the last arranged region or reference-video frame. */
export function installPlaybackEnd(project:Project) {
    const {engine}=project
    let end=projectExtent(project).end, stopping=false
    const refresh=()=>{end=projectExtent(project).end}
    const check=()=>{
        // Engine position is reported after playing/recording/count-in flags, so
        // starting a recording beyond the old song end cannot stop the recording.
        if(stopping||!engine.isPlaying.getValue()||engine.isRecording.getValue()||engine.isCountingIn.getValue()||
            project.timelineBox.loopArea.enabled.getValue()||end<=0||engine.position.getValue()<end)return
        stopping=true
        engine.stop(false)
        // A transport report can overshoot by a small amount. Leave the playhead
        // at the exact content end instead of resetting to the playback start.
        engine.setPosition(end)
    }
    const subscriptions=[project.editing.subscribe(refresh),project.tempoMap.subscribe(refresh),subscribeWorkAreaPicture(project,refresh),
        engine.position.subscribe(check),engine.isPlaying.subscribe(()=>{if(!engine.isPlaying.getValue())stopping=false})]
    return {terminate(){subscriptions.forEach(s=>s.terminate())}}
}
