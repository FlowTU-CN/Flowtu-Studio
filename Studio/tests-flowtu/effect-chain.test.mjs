import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdtempSync, realpathSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'

test('Studio insert order, bypass recall, A/B parameters and clearing stay local and undoable', () => {
    const require = createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json', import.meta.url))))
    const directory = mkdtempSync(join(tmpdir(), 'flowtu-effect-chain-'))
    try {
        const outfile = join(directory, 'graph.mjs')
        require('esbuild').buildSync({
            entryPoints: [fileURLToPath(new URL('./effect-chain.fixture.ts', import.meta.url))],
            outfile, bundle: true, platform: 'node', format: 'esm', loader: {'.css': 'empty'}, logLevel: 'silent'
        })
        assert.match(execFileSync(process.execPath, [outfile], {encoding: 'utf8'}), /EFFECT_CHAIN_OK/)
    } finally {
        rmSync(directory, {recursive: true, force: true})
    }
})
