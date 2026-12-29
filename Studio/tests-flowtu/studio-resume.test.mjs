import test from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {FilmMemory,filmScope,readFilmState,editorView} from '../src/flowtu/film-memory.ts'
import {videoFingerprint,describeFiles,restoreSnapshot} from '../src/flowtu/project-blocks.ts'

const {outputFiles}=buildSync({stdin:{contents:"export * from './project-archive.ts'",resolveDir:fileURLToPath(new URL('../src/flowtu/',import.meta.url))},write:false,bundle:true,format:'cjs',platform:'node',external:['jszip']})
const {createRequire}=await import('node:module')
const mod={exports:{}}
new Function('module','exports','require',outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url))
const {projectAttachments,encodeProjectArchive,decodeProjectArchive}=mod.exports
const view={visible:true,fx:true,height:240,position:105,left:20,right:180,selection:{start:1.5,end:3}}
const event={name:'Steps',offset:0.25,length:1.2,enabled:false,prompt:'two steps'}
const result={drafts:['edited score','edited effects'],generated:['score','effects'],
    parts:[{arc:'quiet',soundscape:'rain',speech:{status:'speech',lines:[{start:0,end:1,text:'hello'}]},cues:[],events:[{start:0,end:1,prompt:'knock',name:'door'}]}],
    effects:{mode:'layers',single:[event],layers:[event],prompt:'edited effects'}}
const file=new File(['test-video'],'film.webm',{type:'video/webm'})
const hash=await videoFingerprint(file)
const scope=filmScope(hash,0,1.5,3,25,'zh-CN')
test('fingerprint follows bytes, source time, frame rate and language',async()=>{
    assert.equal(hash,await videoFingerprint(new File(['test-video'],'another.webm')))
    assert.notEqual(hash,await videoFingerprint(new File(['test-audio'],'film.webm')))
    assert.equal(scope,filmScope(hash,2,3.5,5,25,'zh-CN'))
    assert.notEqual(scope,filmScope(hash,0,1.501,3,25,'zh-CN'))
    assert.notEqual(scope,filmScope(hash,0,1.5,3,30,'zh-CN'))
    assert.notEqual(scope,filmScope(hash,0,1.5,3,25,'en'))
})
test('malformed optional state, unrelated and deleted films cannot leak into a save',()=>{
    const notes=new FilmMemory()
    notes.bind('v',hash);notes.set(scope,result)
    assert.deepEqual(notes.snapshot(['other']).entries,[])
    assert.equal(readFilmState({version:2}),undefined)
    assert.equal(editorView({...view,position:Infinity}),undefined)
    assert.deepEqual(readFilmState({version:1,entries:[[scope,{...result,parts:[{}]}],[scope,{...result,effects:{}}]]}).entries,[])
})
test('archive and incremental restore the same analysis, edits and view, legacy still opens',async()=>{
    const notes=new FilmMemory()
    notes.bind('v',hash);notes.set(scope,result)
    const odb=new Uint8Array([1,2,3]).buffer
    const args=[0,{fps:'25'},[{id:'v',file}],'v',file,undefined]
    const archive=await encodeProjectArchive(odb,...args,undefined,{notes,view})
    const files=projectAttachments(...args,{notes,view})
    files.set('odb/version',new Blob(['1']))
    const snap=await describeFiles(files)
    for(const blob of [archive,await restoreSnapshot(snap)]){
        const data=await decodeProjectArchive(blob)
        assert.equal(data.nextVideo.name,'film.webm')
        assert.deepEqual(data.workspace.entries,[[scope,result]])
        assert.equal(data.workspace.view.fx,true)
        assert.equal(data.workspace.view.selection.start,1.5)
        assert.deepEqual(data.bindings,[['v',hash]])
    }
    assert.equal((await decodeProjectArchive(await encodeProjectArchive(odb,...args))).workspace,undefined)
})
test('same owner can renew a session, and only the correct version sees unfinished notes',async t=>{
    const {outputFiles}=buildSync({stdin:{contents:"export * from './studio-resume.ts'",resolveDir:fileURLToPath(new URL('../src/flowtu/',import.meta.url))},write:false,bundle:true,format:'cjs',platform:'node',external:['jszip']})
    const bundle={exports:{}}
    const storage=()=>{
        const values=new Map()
        return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)}
    }
    const localStorage=storage(),sessionStorage=storage()
    const globals={location:{origin:'https://test0629.flowtu.cn'},localStorage,sessionStorage}
    new Function('module','exports','require','globalThis','localStorage','sessionStorage','document',outputFiles[0].text)(
        bundle,bundle.exports,createRequire(import.meta.url),globals,localStorage,sessionStorage,{hidden:false})
    let id='1'
    t.mock.method(globalThis,'fetch',async()=>Response.json({accountId:id,projects:[]}))
    localStorage.setItem('flowtu_go_jwt','mock-1')
    const resume=await bundle.exports.studioResume()
    const item={owner:'account:1',id:'p',version:'v1'}
    resume.remember(item,view)
    resume.pending(item,{version:1,entries:[[scope,result]]})
    assert.equal(resume.previous().id,'p')
    assert.deepEqual(resume.recover(item).entries,[[scope,result]])
    assert.equal(resume.recover({...item,version:'v2'}),undefined)
    localStorage.setItem('flowtu_go_jwt','renewed')
    assert.equal(resume.current(),false)
    await resume.revalidate()
    assert.equal(resume.current(),true)
    localStorage.setItem('flowtu_go_jwt','mock-2');id='2'
    const other=await bundle.exports.studioResume()
    assert.equal(other.previous(),undefined)
    assert.equal(other.recover(item),undefined)
    assert.equal(resume.previous(),undefined)
})
