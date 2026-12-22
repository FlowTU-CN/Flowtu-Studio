import { execFile } from 'node:child_process'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'

const exec = promisify(execFile)

// A trace belongs to one response. JSON-only callers keep the original API.
export function analysisProgress(req, res) {
  const streams = (req.headers.accept || '').split(',').some(type => type.trim() === 'application/x-ndjson')
  function write(event) {
    if (res.destroyed || res.writableEnded) return
    if (!res.headersSent) {
      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        'X-Accel-Buffering': 'no',
      })
    }
    res.write(JSON.stringify(event) + '\n')
  }
  return {
    stage(stage) { if (streams) write({ type: 'stage', stage }) },
    reply(code, body) {
      if (res.destroyed || res.writableEnded) return
      if (streams && res.headersSent) {
        write(code < 400 ? { type: 'result', result: body } : { type: 'error', error: body.error })
        res.end()
      } else {
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify(body))
      }
    },
    async run(python, args, options) {
      if (!streams) return exec(python, args, options)
      const result = exec(python, args, {
        ...options, env: { ...options.env, FLOWTU_STREAM_STAGES: '1' },
      })
      const lines = createInterface({ input: result.child.stderr, crlfDelay: Infinity })
      lines.on('line', line => {
        // Ignore dependency diagnostics. Only the worker's phase markers reach the client.
        const match = /^FLOWTU_STAGE ([a-z]+)(?: (\d+) (\d+))?$/.exec(line)
        if (!match) return
        const event = { type: 'stage', stage: match[1] }
        if (match[2]) {
          event.completed = Number(match[2])
          event.total = Number(match[3])
        }
        write(event)
      })
      try { return await result } finally { lines.close() }
    },
  }
}
