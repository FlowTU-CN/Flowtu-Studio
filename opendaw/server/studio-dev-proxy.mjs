export function studioApiProxy(target) {
    return {
        // Only media GETs need server-side redirects. Enabling this for uploads
        // buffers request bodies and imposes follow-redirects' default 10MB cap.
        '^/api/e/me/songs/[^/]+/audio(?:\\?|$)': {target, changeOrigin:true, followRedirects:true},
        '^/api/e(?:/|$)': {target, changeOrigin:true}
    }
}
