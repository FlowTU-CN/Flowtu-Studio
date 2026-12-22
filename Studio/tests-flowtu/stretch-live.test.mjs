import {realtimeProcessorAlias} from '../engine/build-offline-worker.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdirSync,mkdtempSync,realpathSync,rmSync,symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {execFileSync} from 'node:child_process'

test('Live WASM renders a stretched split only once when it moves to a crossfade lane',()=>{
    const root=fileURLToPath(new URL('../',import.meta.url))
    const require=createRequire(realpathSync(join(root,'node_modules/vite/package.json')))
    const wasm=dirname(createRequire(join(root,'package.json')).resolve('@opendaw/studio-core-wasm'))
    const dir=mkdtempSync(join(tmpdir(),'flowtu-stretch-'))
    try{
        // The source-map rebundler writes a processor tree under its app root.
        // Isolate that tree from the other live tests and from parallel builds.
        mkdirSync(join(dir,'node_modules'))
        for(const name of ['engine','node_modules/@opendaw','node_modules/vite']){
            symlinkSync(join(root,name),join(dir,name),'junction')
        }
        const alias=realtimeProcessorAlias(wasm,dir,join(dir,'processor.mjs'))
        const outfile=join(dir,'stretch.mjs')
        require('esbuild').buildSync({entryPoints:[join(root,'tests-flowtu/stretch-live.fixture.ts')],
            outfile,bundle:true,platform:'node',format:'esm',loader:{'.css':'empty'},logLevel:'silent'})
        const result=execFileSync(process.execPath,[outfile,root,wasm,alias.replacement],{encoding:'utf8',timeout:30000})
        assert.match(result,/LIVE_STRETCH_OK/)
    }finally{rmSync(dir,{recursive:true,force:true})}
})
