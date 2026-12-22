import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {dirname,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const require=createRequire(import.meta.url)
const wasm=require.resolve('@opendaw/studio-core-wasm')
const packs=require('../src/flowtu/StudioInstrumentPresets.json')
const {simplifySoundfont}=await import(pathToFileURL(join(dirname(wasm),'soundfont-simplify.js')))
globalThis.window=globalThis
const {SoundFont2}=createRequire(wasm)('soundfont2/lib/SoundFont2.js')
delete globalThis.window

test('FluidR3 GM packs preserve mapped presets, embedded license, channel links and sample data',()=>{
    const license=readFileSync(join(root,'public/instruments/FluidR3-LICENSE.txt'))
    const patches=new Set()
    for(const pack of packs){
        const bytes=readFileSync(join(root,'public',pack.url))
        assert.equal(bytes.length,pack.size)
        assert.ok(bytes.includes(license))
        assert.equal(createHash('sha256').update(bytes).digest('hex').slice(0,32),pack.uuid.replaceAll('-',''))
        assert.ok(bytes.length<25*1024*1024)
        const sf=new SoundFont2(new Uint8Array(bytes))
        const blob=new DataView(simplifySoundfont(sf))
        assert.equal(sf.presets.length,pack.presets.length)
        assert.equal(blob.getUint32(16,true),sf.presets.length)
        for(const {index,program,bank,name} of pack.presets){
            const header=sf.presets[index].header
            assert.deepEqual([header.preset,header.bank,header.name.trim()],[program,bank,name])
            assert.ok(!patches.has(bank+'/'+program))
            patches.add(bank+'/'+program)
            assert.ok(blob.getUint32(blob.getUint32(28,true)+8*index+4,true)>0,'empty instrument '+name)
        }
        for(const [i,{header,data}] of sf.samples.entries()){
            assert.ok(data.length)
            if(header.type!==2 && header.type!==4)continue
            const pair=sf.samples[header.link].header
            assert.equal(pair.link,i)
            assert.equal(pair.type,6-header.type)
        }
    }
    for(let i=0;i<128;i++) assert.ok(patches.has('0/'+i))
    assert.equal(patches.size,128+31)
    assert.ok(patches.has('128/0'))
})

test('standalone catalogue reads only metadata until a local SF2 is requested, including the original GM UUID',async t=>{
    const {buildSync}=createRequire(require.resolve('vite/package.json'))('esbuild')
    const {mkdtempSync,rmSync}=await import('node:fs')
    const {tmpdir}=await import('node:os')
    const dir=mkdtempSync(join(tmpdir(),'flowtu-offline-gm-'))
    t.after(()=>rmSync(dir,{recursive:true,force:true}))
    const outfile=join(dir,'sounds.mjs')
    buildSync({stdin:{contents:`export {OpenSoundfontAPI} from './src/opendaw-api/OpenSoundfontAPI'
            export {UUID} from '@opendaw/lib-std'`,loader:'ts',resolveDir:root},
        outfile,format:'esm',bundle:true,platform:'node',logLevel:'silent',
        define:{'import.meta.env.FLOWTU_STANDALONE':'true','import.meta.env.BASE_URL':'"/local/"'}})
    const urls=[]
    t.mock.method(globalThis,'fetch',async(url,opts)=>{
        assert.match(url,/^\/local\/instruments\/[\w-]+\.sf2$/)
        assert.equal(opts.credentials,'same-origin')
        urls.push(url)
        return new Response(readFileSync(join(root,'public',url.slice('/local/'.length))))
    })
    const {OpenSoundfontAPI,UUID}=await import(pathToFileURL(outfile))
    const api=OpenSoundfontAPI.get()
    assert.equal((await api.all()).length,packs.length)
    assert.equal((await api.tree()).folders[0].name,'FluidR3 GM')
    assert.deepEqual(urls,[])
    const [file]=await api.load(UUID.parse(packs[0].uuid),()=>{})
    assert.equal(file.byteLength,packs[0].size)
    await api.load(UUID.parse('15ec10b0-6095-4ef3-9561-c13c6c72b9a2'),()=>{})
    assert.deepEqual(urls,['/local/'+packs[0].url,'/local/instruments/TimGM6mb.sf2'])
})
