import type {Project} from '@opendaw/studio-core'
import type {SimpleSelection} from './simple-types'
import {collabRevision} from './CollabProject'
import {sameArea} from './StudioRedraw'

/** Freeze a job's musical context. Transport motion and viewport changes are harmless.
 * Read the live selection, including while the associated panel is hidden or awaiting paint. */
export function watchStudioTarget(project: Project, area: SimpleSelection, read: () => SimpleSelection,
                                  allowed: () => boolean) {
    const expected={...area},revision=collabRevision(project)
    let changed=false
    const observer=project.editing.subscribe(()=>{changed=true})
    const unchanged=()=>!changed && collabRevision(project)===revision
    const valid=()=>unchanged() && allowed() && sameArea(read(),expected)
    return {valid, unchanged, check(){
        if(!valid())throw Error('工程或选区已变化，请核对后再创建。')
    }, terminate(){changed=true;observer.terminate()}}
}
