// Static files live under Vite's base. Platform APIs are always origin-relative.
export function studioPath(path, base = import.meta.env?.BASE_URL ?? '/') {
    return base + path.replace(/^\/+/, '')
}

export const projectEndpoint = '/api/e/studio/projects'
export const musicEndpoint = '/api/e/me/studio/music/'
export const analysisEndpoint = '/api/e/me/studio/analysis/'

const portalOrigins = new Set(['https://test0629.flowtu.cn', 'https://www.flowtu.cn'])

export function isPortalOrigin() {
    return portalOrigins.has(globalThis.location?.origin)
}

export function hasAnalysisHost() {
    const location = globalThis.location
    return isPortalOrigin() || ['127.0.0.1', 'localhost', '[::1]'].includes(location?.hostname) ||
        (import.meta.env?.VITE_STUDIO_PRIVATE_ANALYSIS === '1' && location?.protocol === 'https:')
}

// The portal already owns login and logout. Read the current login per
// request, never persist a copy or put it in URLs, project data or redirects.
export function portalSession() {
    if (!isPortalOrigin()) return null
    try { return globalThis.localStorage?.getItem('flowtu_go_jwt') || null }
    catch { return null }
}

// 仅允许个人歌曲详情，不能把来源键拼成其他操作路径。
const songPrefix = '/api/e/me/songs/'
export function songDetailPath(key) {
    return typeof key === 'string' && /^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]{0,191}$/.test(key)
        ? songPrefix + key : undefined
}

export function platformFetch(path, init = {}) {
    if (typeof path !== 'string' || !path.startsWith('/api/')) throw Error('Invalid Studio API path')
    const url = new URL(path, 'https://studio.invalid')
    const route = url.pathname
    const member = route.startsWith('/api/flowtu/rooms/')
    const songDetail = path.startsWith(songPrefix) && (init.method ?? 'GET') === 'GET' &&
        route === songDetailPath(route.slice(songPrefix.length)) &&
        (path === route || path === route + '?view=library')
    const login = member ? ['/api/flowtu/rooms/create', '/api/flowtu/rooms/join'].includes(route)
        : songDetail || route==='/api/agent/chat'||route==='/api/agent/tool-results'||route.startsWith('/api/e/me/studio/') || route === projectEndpoint || route.startsWith(projectEndpoint + '/')
    if (url.origin !== 'https://studio.invalid' || (!login && !member)) throw Error('Invalid Studio API path')
    let headers = init.headers
    if (login && !new Headers(headers).has('Authorization')) {
        const token = portalSession()
        if (token) {
            headers = new Headers(headers)
            headers.set('Authorization', 'Bearer ' + token)
        }
    }
    return fetch(path, {...init, headers, credentials:'same-origin', mode:'same-origin', redirect:'error', cache:'no-store'})
}
