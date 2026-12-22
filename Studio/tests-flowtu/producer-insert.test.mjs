import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'

test('Producer commits guarded multitrack prints, editable MIDI and native effects with undo',()=>{
    const dir=mkdtempSync(join(tmpdir(),'flowtu-producer-'))
    try {
        const outfile=join(dir,'producer.mjs')
        const require=createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json',import.meta.url))))
        require('esbuild').buildSync({entryPoints:[fileURLToPath(new URL('./producer-insert.fixture.ts',import.meta.url))],
            outfile,bundle:true,platform:'node',format:'esm',loader:{'.css':'empty'},logLevel:'silent'})
        const output=execFileSync(process.execPath,[outfile],{encoding:'utf8',timeout:30000})
        assert.match(output,/PRODUCER_INSERT_OK/)
    } finally {rmSync(dir,{recursive:true,force:true})}
})
