import {randomUUID} from 'node:crypto'

// Opt-in Vite-only bridge from the already signed-in local main site. Tokens stay
// in server memory; the Studio browser receives only an opaque HttpOnly session.
export function studioDevSession({target, loginOrigin, fetcher = fetch, now = Date.now}) {
    const origin = new URL(loginOrigin)
    if (!['http:', 'https:'].includes(origin.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
        || origin.origin !== loginOrigin) throw new Error('Studio dev login origin must be a loopback origin.')
    const sessions = new Map(), cookieName = 'flowtu_studio_dev_session', lifetime = 3600000
    const middleware = async (req, res, next) => {
        const path = req.url?.split('?')[0]
        if (path === '/__flowtu_studio_dev_session') {
            res.setHeader('Cache-Control', 'no-store')
            if (req.headers.origin !== loginOrigin) {res.writeHead(403).end(); return}
            res.setHeader('Access-Control-Allow-Origin', loginOrigin)
            res.setHeader('Access-Control-Allow-Credentials', 'true')
            res.setHeader('Access-Control-Allow-Headers', 'Authorization')
            res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
            res.setHeader('Vary', 'Origin')
            if (req.method === 'OPTIONS') {res.writeHead(204).end(); return}
            if (req.method !== 'POST') {res.writeHead(405).end(); return}
            const authorization = req.headers.authorization
            if (!authorization?.startsWith('Bearer ')) {res.writeHead(401).end(); return}
            try {
                const response = await fetcher(new URL('/api/e/studio/projects', target), {
                    headers: {Authorization: authorization}, redirect: 'error', signal: AbortSignal.timeout(12000)
                })
                if (!response.ok) {res.writeHead(response.status === 401 ? 401 : 502).end(); return}
                const library = await response.json()
                if (typeof library.accountId !== 'string' || !library.accountId) throw new Error('Invalid account')
                for (const [id, session] of sessions) if (session.expires <= now()) sessions.delete(id)
                const id = randomUUID()
                sessions.set(id, {authorization, expires: now() + lifetime})
                res.setHeader('Set-Cookie', `${cookieName}=${id}; HttpOnly; SameSite=Strict; Path=/api/e; Max-Age=3600`)
                res.setHeader('Content-Type', 'application/json')
                res.end(JSON.stringify({accountId: library.accountId, target}))
            } catch {res.writeHead(502).end()}
            return
        }
        if (path?.startsWith('/api/e/')) {
            const cookies = (req.headers.cookie ?? '').split(';').map(value => value.trim())
            const id = cookies.find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
            const session = sessions.get(id)
            if (session && session.expires > now() && !req.headers.authorization) req.headers.authorization = session.authorization
            if (session && session.expires <= now()) sessions.delete(id)
            // The opaque development session has no meaning to the real backend.
            const remaining = cookies.filter(value => value && !value.startsWith(cookieName + '='))
            if (remaining.length) req.headers.cookie = remaining.join('; ')
            else delete req.headers.cookie
        }
        next()
    }
    return {middleware, clear: () => sessions.clear()}
}
