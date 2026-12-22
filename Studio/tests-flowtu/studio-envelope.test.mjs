import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdtempSync, realpathSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'

test('Studio edits inline automation in native tracks, across gaps and loop boundaries', () => {
    const require = createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json', import.meta.url))))
    const {buildSync} = require('esbuild')
    const directory = mkdtempSync(join(tmpdir(), 'studio-envelope-'))
    try {
        const outfile = join(directory, 'graph.mjs')
        buildSync({entryPoints: [fileURLToPath(new URL('./studio-envelope.fixture.ts', import.meta.url))], outfile,
            bundle: true, platform: 'node', format: 'esm', loader: {'.css': 'empty'}, logLevel: 'silent'})
        const output = execFileSync(process.execPath, [outfile], {encoding: 'utf8'})
        assert.match(output, /STUDIO_ENVELOPE_OK/)
    } finally {rmSync(directory, {recursive: true, force: true})}
})
