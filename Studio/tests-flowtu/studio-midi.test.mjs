import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdtempSync, realpathSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {buildOfflineWorker} from '../engine/build-offline-worker.mjs'
import {execFileSync} from 'node:child_process'

test('Studio MIDI converts text, model notes and humming, renders a dry sampled piano and undoes paired song imports', () => {
    const root = fileURLToPath(new URL('../', import.meta.url))
    const require = createRequire(realpathSync(join(root, 'node_modules/vite/package.json')))
    const dir = mkdtempSync(join(tmpdir(), 'studio-midi-'))
    try {
        const outfile = join(dir, 'render.mjs')
        const wasmDist = dirname(createRequire(join(root, 'package.json')).resolve('@opendaw/studio-core-wasm'))
        const worker = join(dir, 'offline-worker.mjs')
        buildOfflineWorker(wasmDist, root, worker)
        require('esbuild').buildSync({entryPoints: [join(root, 'tests-flowtu/studio-midi.fixture.ts')],
            outfile, bundle: true, platform: 'node', format: 'esm', loader: {'.css': 'empty'}, logLevel: 'silent'})
        require('esbuild').buildSync({entryPoints: [join(root, 'src/flowtu/StudioMidiPitch.worker.ts')],
            outfile:join(dir,'pitch.mjs'), bundle:true, platform:'browser', format:'esm'})
        require('esbuild').buildSync({entryPoints: [join(root, 'src/flowtu/StudioHarmony.worker.ts')],
            outfile:join(dir,'harmony.mjs'), bundle:true, platform:'browser', format:'esm'})
        const result = execFileSync(process.execPath, [outfile, root, worker, wasmDist], {encoding: 'utf8', timeout: 45000})
        assert.match(result, /STUDIO_MIDI_OK/)
    } finally {rmSync(dir, {recursive: true, force: true})}
})
