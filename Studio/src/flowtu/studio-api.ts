// Shared by the DAW and the standalone community page. Only compatible
// endpoints belong here. Music execution, rooms and projects have separate APIs.
const root = '/api/e/me/studio'
export const studioRoutes = {
    models: root + '/model-credentials',
    'models/verify': root + '/model-credentials/verify',
    'agent/status': root + '/assistant/status',
    agent: root + '/assistant',
    'agent/video-brief': root + '/video-briefs',
    'agent/song-transcription': root + '/song-transcriptions',
    'score-vision': root + '/video-scenes',
    'suno/status': root + '/model-credentials/suno/status',
    'music/status': root + '/music/status',
    templates: root + '/templates'
} as const

export const validTemplateId = (id:unknown):id is string => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)
export type TemplateFile = 'demo.wav' | 'remix.zip' | 'project.flowtu'
export function templatePath(id:string, file?:TemplateFile) {
    if (!validTemplateId(id)) throw Error('模板链接无效。')
    return studioRoutes.templates + '/' + id + (file ? '/' + file : '')
}

export const sessionMessage = '请先登录 FlowTU，或在登录过期后重新登录。'
export class StudioSessionError extends Error {
    constructor() { super(sessionMessage) }
}

// Do not follow login redirects with a key, a recording or a template body.
// Callers handle binary, HEAD and non-401 statuses according to each contract.
export async function studioFetch(path:string, init:RequestInit = {}):Promise<Response> {
    const response = await fetch(path, {
        ...init, mode:'same-origin', credentials:'same-origin', redirect:'error', cache:'no-store'
    })
    if (response.status === 401) throw new StudioSessionError()
    return response
}

export async function readStudioJson(response:Response) {
    const invalid = '平台接口响应异常（HTTP ' + response.status + '），请检查登录状态或网关配置。'
    if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) throw Error(invalid)
    const data = await response.json().catch(() => null)
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error(invalid)
    return data
}

export async function studioJson<T>(path:string, init?:RequestInit):Promise<T> {
    const response = await studioFetch(path, init)
    const data = await readStudioJson(response)
    if (!response.ok) throw Error(typeof data.error === 'string' && data.error || '平台请求失败（HTTP ' + response.status + '）。')
    return data as T
}
