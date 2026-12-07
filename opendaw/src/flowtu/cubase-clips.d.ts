import type {Project} from '@opendaw/studio-core'
import type {ExportTrack} from './work-area-render'

export type CubaseClips = {
    audioTracks: unknown[]
    noteTracks: unknown[]
    sources: {id: string; name: string; wav: Blob; sampleRate: number; channels: number; duration: number}[]
}

export function collectCubaseClips(project: Project, rows: ExportTrack[], signal: AbortSignal,
                                   renderedBytes?: number): Promise<CubaseClips>
