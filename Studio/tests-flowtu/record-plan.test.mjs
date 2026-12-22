import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'

test('record pre-roll uses project meters, tempo ramps and the calibrated first downbeat',()=>{
    const require=createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json',import.meta.url))))
    const directory=mkdtempSync(join(tmpdir(),'flowtu-record-plan-'))
    try{
        const outfile=join(directory,'plan.mjs')
        require('esbuild').buildSync({
            entryPoints:[fileURLToPath(new URL('./record-plan.fixture.ts',import.meta.url))],
            outfile,bundle:true,platform:'node',format:'esm',loader:{'.css':'empty'},logLevel:'silent'
        })
        assert.match(execFileSync(process.execPath,[outfile],{encoding:'utf8'}),/RECORD_PLAN_OK/)
    }finally{rmSync(directory,{recursive:true,force:true})}
})
