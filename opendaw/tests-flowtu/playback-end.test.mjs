import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
test('playback stops at the last arranged audio, MIDI or video end and respects loops, recording, edits and project disposal',()=>{
 const require=createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json',import.meta.url))))
 const directory=mkdtempSync(join(tmpdir(),'flowtu-playback-end-'))
 try{const outfile=join(directory,'check.mjs');require('esbuild').buildSync({entryPoints:[fileURLToPath(new URL('./playback-end.fixture.ts',import.meta.url))],outfile,bundle:true,platform:'node',format:'esm',loader:{'.css':'empty'},logLevel:'silent'});assert.match(execFileSync(process.execPath,[outfile],{encoding:'utf8'}),/PLAYBACK_END_OK/)}finally{rmSync(directory,{recursive:true,force:true})}
})
