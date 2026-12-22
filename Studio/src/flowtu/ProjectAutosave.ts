export type AutosaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error'

/**
 * One writer per studio. The caller polls for metadata changes as well as edits.
 * An editor switch invalidates outstanding callbacks, including a stale failed write.
 * A manual save can pause ticks and await the active promise before taking ownership.
 */
export function createProjectAutosave(options: {
    revision: () => string | undefined
    available: () => boolean
    write: (current: () => boolean) => Promise<boolean>
    status: (state: AutosaveState) => void
    failed: (error: unknown) => void
}) {
    let epoch = 0, firstChange = 0, lastChange = 0, retryAfter = 0
    let observed: string | undefined, written: string | undefined
    let active: Promise<void> | undefined
    let state: AutosaveState = 'idle'
    const report = (next: AutosaveState) => {
        if (state !== next) {state = next; options.status(state)}
    }
    function reset() {
        epoch++
        observed = written = undefined
        retryAfter = 0
        report('idle')
    }
    function poll(flush = false, now = Date.now()) {
        if (active || !options.available()) return
        const revision = options.revision()
        if (revision === undefined || revision === written) {
            observed = undefined
            retryAfter = 0
            report(written ? 'saved' : 'idle')
            return
        }
        if (observed === undefined) firstChange = now
        if (observed !== revision) {observed = revision; lastChange = now}
        if (!flush && now < retryAfter) return
        // Coalesce fast drags but keep taking snapshots during long editing sessions.
        if (!flush && now - lastChange < 1500 && now - firstChange < 15000) {
            report('pending')
            return
        }
        const start = epoch
        const current = () => start === epoch
        report('saving')
        active = options.write(current).then(committed => {
            if (!current()) return
            observed = undefined
            if (committed) written = revision
            report(committed && written === options.revision() ? 'saved' : 'pending')
        }).catch(error => {
            if (!current()) return
            retryAfter = Date.now() + 30000
            report('error')
            options.failed(error)
        }).finally(() => {active = undefined})
    }
    return {poll, reset, get active() {return active},
        covered: () => written !== undefined && written === options.revision()}
}
