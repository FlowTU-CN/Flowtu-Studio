// Static files live under Vite's base. Platform APIs are always origin-relative.
export function studioPath(path, base = import.meta.env?.BASE_URL ?? '/') {
    return base + path.replace(/^\/+/, '')
}

export const projectEndpoint = '/api/e/studio/projects'
export const musicEndpoint = '/api/e/me/studio/music/'
export const analysisEndpoint = '/api/e/me/studio/analysis/'

// The test portal already owns login and logout. Read the current login per
// request, never persist a copy or put it in URLs, project data or redirects.
export function portalSession() {
    if (globalThis.location?.origin !== 'https://test0629.flowtu.cn') return null
    try { return globalThis.localStorage?.getItem('flowtu_go_jwt') || null }
    catch { return null }
}

export function platformFetch(path, init = {}) {
    if (typeof path !== 'string' || !path.startsWith('/api/')) throw Error('Invalid Studio API path')
    const url = new URL(path, 'https://studio.invalid')
    const route = url.pathname
    const member = route.startsWith('/api/flowtu/rooms/')
    const login = member ? ['/api/flowtu/rooms/create', '/api/flowtu/rooms/join'].includes(route)
        : route.startsWith('/api/e/me/studio/') || route === projectEndpoint || route.startsWith(projectEndpoint + '/')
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
