import type {Exchange} from './daw-exchange'

export function cubaseProject(exchange: Exchange, signal: AbortSignal,
                              onMedia?: (path: string, audio: Blob) => void): Promise<Blob>
export function storeProjectFiles(files: Iterable<[string, string | Blob | Uint8Array<ArrayBuffer>]>,
                                  signal: AbortSignal): Promise<Blob>
