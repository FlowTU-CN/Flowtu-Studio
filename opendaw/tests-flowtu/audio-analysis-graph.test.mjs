import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
test('Beta chord, MIDI, conductor preview and atomic four-stem import use the real native graph',()=>{
 const require=createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json',import.meta.url))))
 const dir=mkdtempSync(join(tmpdir(),'flowtu-analysis-graph-'))
 try{const outfile=join(dir,'graph.mjs');require('esbuild').buildSync({entryPoints:[fileURLToPath(new URL('./audio-analysis-graph.fixture.ts',import.meta.url))],outfile,bundle:true,format:'esm',platform:'node',loader:{'.css':'empty'},logLevel:'silent'});assert.match(execFileSync(process.execPath,[outfile],{encoding:'utf8'}),/AUDIO_ANALYSIS_GRAPH_OK/)}finally{rmSync(dir,{recursive:true,force:true})}
})
