import {AudioRegionBoxAdapter, MetaData, NoteRegionBoxAdapter, type AnyRegionBoxAdapter} from '@opendaw/studio-adapters'
import type {Project} from '@opendaw/studio-core'

const origin = 'flowtu:lite-clip-color:v1'
type Clip = AudioRegionBoxAdapter | NoteRegionBoxAdapter

export function liteClipColor(region: Clip): string | undefined {
    const value = MetaData.read(region.box, origin)
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : undefined
}

export function setLiteClipColor(project: Project, region: Clip, color: string | undefined) {
    if (!region.box.isAttached() || liteClipColor(region) === color) return
    project.editing.modify(() => {
        if (color) MetaData.store(region.box, color, origin)
        else MetaData.clear(region.box, origin)
    }, true)
}

export function copyLiteClipColor(source: AnyRegionBoxAdapter, copy: AnyRegionBoxAdapter) {
    if (!(source instanceof AudioRegionBoxAdapter || source instanceof NoteRegionBoxAdapter) ||
        !(copy instanceof AudioRegionBoxAdapter || copy instanceof NoteRegionBoxAdapter)) return
    const color = liteClipColor(source)
    if (color) MetaData.store(copy.box, color, origin)
}
