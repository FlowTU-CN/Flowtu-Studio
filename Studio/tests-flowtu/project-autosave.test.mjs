import assert from 'node:assert/strict'
import test from 'node:test'
import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'

const {outputFiles} = buildSync({
    entryPoints:[fileURLToPath(new URL('../src/flowtu/ProjectAutosave.ts', import.meta.url))],
    write:false, format:'esm', platform:'node', logLevel:'silent'
})
const {createProjectAutosave} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

function fixture() {
    const writes = [], failures = [], status = []
    const data = {available:true, revision:undefined}
    const autosave = createProjectAutosave({
        revision: () => data.revision, available: () => data.available,
        status: value => status.push(value), failed: error => failures.push(error),
        write: current => {
            const {promise, resolve, reject} = Promise.withResolvers()
            writes.push({resolve, reject, current, revision:data.revision})
            return promise
        }
    })
    return {autosave, writes, failures, status, data}
}
test('untouched projects stay out of recent drafts and bursts are debounced', async () => {
    const {autosave,writes,data,status} = fixture()
    autosave.poll(true)
    assert.equal(writes.length, 0)
    data.revision = 'first'
    autosave.poll(false, 1000)
    data.revision = 'second'
    autosave.poll(false, 2000)
    autosave.poll(false, 3499)
    assert.equal(writes.length, 0)
    autosave.poll(false, 3500)
    assert.equal(writes.length, 1)
    assert.equal(writes[0].revision, 'second')
    writes[0].resolve(true)
    await autosave.active
    assert.ok(autosave.covered())
    autosave.poll(true)
    assert.equal(writes.length, 1)
    assert.deepEqual(status, ['pending','saving','saved'])
})
test('long drags flush and edits during encoding schedule a second snapshot without overlap', async () => {
    const {autosave,writes,data,status} = fixture()
    for (let i = 0; i <= 15; ++i) {
        data.revision = String(i)
        autosave.poll(false, 1000 * i)
    }
    assert.equal(writes.length, 1)
    data.revision = 'still editing'
    autosave.poll(true)
    assert.equal(writes.length, 1)
    writes[0].resolve(true)
    await autosave.active
    assert.equal(autosave.covered(), false)
    assert.equal(status.at(-1), 'pending')
    autosave.poll(true)
    writes[1].resolve(true)
    await autosave.active
    assert.ok(autosave.covered())
})
test('read-only or busy editors cannot save, stale completions cannot acknowledge another project', async () => {
    const {autosave,writes,data,status} = fixture()
    data.available = false
    data.revision = 'a'
    autosave.poll(true)
    assert.equal(writes.length, 0)
    data.available = true
    autosave.poll(true)
    autosave.reset()
    assert.equal(writes[0].current(), false)
    writes[0].resolve(true)
    await autosave.active
    assert.equal(autosave.covered(), false)
    assert.equal(status.at(-1), 'idle')
    autosave.poll(true)
    writes[1].resolve(false)
    await autosave.active
    assert.equal(autosave.covered(), false)
})
test('storage errors leave changes dirty, back off and allow a later successful save', async () => {
    const {autosave,writes,data,failures,status} = fixture()
    data.revision = 'a'
    autosave.poll(true)
    const error = Error('QuotaExceededError')
    writes[0].reject(error)
    await autosave.active
    autosave.poll(false, Date.now() + 2000)
    assert.deepEqual(failures, [error])
    assert.equal(writes.length, 1)
    assert.equal(autosave.covered(), false)
    assert.equal(status.at(-1), 'error')
    autosave.poll(false, Date.now() + 31000)
    writes[1].resolve(true)
    await autosave.active
    assert.ok(autosave.covered())
    autosave.reset()
    assert.equal(autosave.covered(), false)
})
