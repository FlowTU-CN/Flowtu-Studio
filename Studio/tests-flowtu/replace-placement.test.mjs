import {after,before,test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'

const dir=mkdtempSync(join(tmpdir(),'flowtu-replace-'))
const outfile=join(dir,'placement.mjs')
before(()=>{
    const require=createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json',import.meta.url))))
    require('esbuild').buildSync({entryPoints:[fileURLToPath(new URL('./replace-placement.fixture.ts',import.meta.url))],
        outfile,bundle:true,platform:'node',format:'esm',loader:{'.css':'empty'},logLevel:'silent'})
})
after(()=>rmSync(dir,{recursive:true,force:true}))
for(const [scenario,description] of Object.entries({
    partial:'Partial redraw mutes only the selected span and places a matched take in one undo step',
    whole:'Full redraw mutes the intact original clip without splitting it',
    cancelled:'A cancelled redraw leaves the project and its undo history untouched',
    expired:'A redraw invalidated during sample decoding cannot modify the project',
    ordinary:'Importing below a track without a redraw preserves its original audio'
})){
    test(description,()=>{
        const output=execFileSync(process.execPath,[outfile,scenario],{encoding:'utf8'})
        assert.ok(output.includes('REPLACE_PLACEMENT_OK '+scenario))
    })
}
