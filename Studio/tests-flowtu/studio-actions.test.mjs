import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'

test('Studio natural-language controls change only the requested mixer channels and support undo',()=>{
    const require=createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json',import.meta.url))))
    const {buildSync}=require('esbuild'),dir=mkdtempSync(join(tmpdir(),'studio-actions-'))
    try {
        const outfile=join(dir,'lanes.mjs')
        buildSync({entryPoints:[fileURLToPath(new URL('./studio-actions.fixture.ts',import.meta.url))],
            outfile,bundle:true,platform:'node',format:'esm',loader:{'.css':'empty'},logLevel:'silent'})
        assert.match(execFileSync(process.execPath,[outfile],{encoding:'utf8'}),/STUDIO_ACTIONS_OK/)
    } finally {rmSync(dir,{recursive:true,force:true})}
})
