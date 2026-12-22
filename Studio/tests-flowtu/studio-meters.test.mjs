import {realtimeProcessorAlias} from '../engine/build-offline-worker.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {execFileSync} from 'node:child_process'

function run(fixture){
    const root=fileURLToPath(new URL('../',import.meta.url))
    const require=createRequire(realpathSync(join(root,'node_modules/vite/package.json')))
    const wasm=dirname(createRequire(join(root,'package.json')).resolve('@opendaw/studio-core-wasm'))
    const dir=mkdtempSync(join(tmpdir(),'flowtu-meters-'))
    try {
        const outfile=join(dir,'meters.mjs')
        require('esbuild').buildSync({entryPoints:[join(root,'tests-flowtu',fixture)],
            outfile,bundle:true,platform:'node',format:'esm',loader:{'.css':'empty'},logLevel:'silent'})
        const args=[outfile,root,wasm]
        if (fixture.includes('-live.')) {
            const alias=realtimeProcessorAlias(wasm,root,join(dir,'processor.mjs'))
            const url='@opendaw/studio-core-wasm/wasm-processor.js?url'
            assert.equal(url.replace(alias.find,alias.replacement),alias.replacement+'?url')
            args.push(alias.replacement)
        }
        const result=execFileSync(process.execPath,args,{encoding:'utf8',timeout:30000})
        assert.match(result,/METERS_OK/)
    } finally {rmSync(dir,{recursive:true,force:true})}
}
test('Stereo meters share packets and handle mono, invalid peaks, clipping, silence and disposal',
    ()=>run('studio-meters.fixture.ts'))
test('Live WASM preserves track and bus meters, smooths transport cuts and protects four-track output',
    ()=>run('studio-meters-live.fixture.mjs'))
