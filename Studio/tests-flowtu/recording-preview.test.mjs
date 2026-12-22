import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'

test('Local capture previews the actual input, follows its clock and imports only completed takes',()=>{
    const require=createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json',import.meta.url))))
    const dir=mkdtempSync(join(tmpdir(),'flowtu-recording-'))
    try{
        const outfile=join(dir,'capture.mjs')
        require('esbuild').buildSync({entryPoints:[fileURLToPath(new URL('./recording-preview.fixture.ts',import.meta.url))],
            outfile,bundle:true,platform:'node',format:'esm',loader:{'.css':'empty'},logLevel:'silent'})
        assert.match(execFileSync(process.execPath,[outfile],{encoding:'utf8'}),/RECORDING_PREVIEW_OK/)
    }finally{rmSync(dir,{recursive:true,force:true})}
})
