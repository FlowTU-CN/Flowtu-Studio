import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdtempSync, realpathSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'

const require = createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json', import.meta.url))))
const {buildSync} = require('esbuild')
const uuid = '00000000-0000-0000-0000-000000000001'

async function catalogues(t, define) {
    const dir = mkdtempSync(join(tmpdir(), 'flowtu-catalogues-'))
    t.after(() => rmSync(dir, {recursive: true, force: true}))
    const outfile = join(dir, 'catalogues.mjs')
    buildSync({
        stdin: {
            contents: `export {OpenPresetAPI} from './src/opendaw-api/OpenPresetAPI'
                       export {OpenWclapAPI} from './src/opendaw-api/OpenWclapAPI'`,
            resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts'
        },
        outfile, define, bundle: true, platform: 'node', format: 'esm', logLevel: 'silent'
    })
    const requests = []
    t.mock.method(globalThis, 'fetch', async url => {
        requests.push(String(url).split('?')[0])
        if (url.includes('/presets/')) return Response.json([{name: 'Strings'}])
        return Response.json({version: 1, folders: [{name: 'Synths', wclaps: [
            {uuid, name: 'Bass', size: 32, url: 'bass.wclap', license: 'MIT', plugins: []}
        ]}]})
    })
    const {OpenPresetAPI, OpenWclapAPI} = await import(pathToFileURL(outfile))
    return {requests, presets: OpenPresetAPI.get(), plugins: OpenWclapAPI.get()}
}

test('standalone startup and repeated WebCLAP lookups issue no external index requests', async t => {
    const {presets, plugins, requests} = await catalogues(t, {'import.meta.env.FLOWTU_STANDALONE': 'true'})
    assert.deepEqual(await presets.list(), [])
    assert.deepEqual((await plugins.tree()).folders, [])
    assert.deepEqual(await plugins.all(), [])
    assert.equal((await plugins.find(uuid)).nonEmpty(), false)
    assert.equal((await plugins.successorOf(uuid)).nonEmpty(), false)
    assert.deepEqual(requests, [])
})

for (const [root, define] of [
    ['/library', {'import.meta.env.FLOWTU_STANDALONE': 'true', 'import.meta.env.VITE_FLOWTU_LIBRARY_ROOT': '"/library/"'}],
    ['https://assets.opendaw.studio', {}]
]) {
    test(`presets and WebCLAP keep working with catalogue root ${root}`, async t => {
        const {presets, plugins, requests} = await catalogues(t, define)
        assert.equal((await presets.list())[0]?.name, 'Strings')
        assert.equal((await plugins.all())[0]?.name, 'Bass')
        assert.equal((await plugins.find(uuid)).nonEmpty(), true)
        assert.deepEqual(requests, [root + '/presets/index.json', root + '/wclaps/index.json'])
    })
}
