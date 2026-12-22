import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'

test('Localized names and inline audio, MIDI and hum track renaming preserve selection, instruments and undo',()=>{
    const require=createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json',import.meta.url))))
    const {buildSync}=require('esbuild'),dir=mkdtempSync(join(tmpdir(),'flowtu-night-labels-'))
    try {
        const outfile=join(dir,'labels.mjs')
        buildSync({entryPoints:[fileURLToPath(new URL('./night-ferry-labels.fixture.ts',import.meta.url))],
            outfile,define:{'import.meta.env.BASE_URL':'"/"'},bundle:true,platform:'node',format:'esm',loader:{'.css':'empty'},logLevel:'silent'})
        assert.match(execFileSync(process.execPath,[outfile],{encoding:'utf8'}),/NIGHT_LABELS_OK/)
    } finally {rmSync(dir,{recursive:true,force:true})}
})
