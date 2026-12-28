import test from 'node:test'
import assert from 'node:assert/strict'
import {readDeckSongs} from '../src/flowtu/flowdeck-song-info.ts'
import {platformFetch} from '../src/flowtu/studio-transport.mjs'

const clip = (id, key, stem=false) => ({id, track:{audioUrl:'', sourceKey:JSON.stringify(
    stem?[key,'advanced',id,'https://storage.invalid/audio',0,0]:[key,0,0])}})

function fixture(t, get, library=()=>new Response(null,{status:404})) {
    const calls = []
    let session='fixture'
    for (const [k,value] of Object.entries({location:new URL('https://test0629.flowtu.cn'),
        localStorage:{getItem:()=>session}})) {
        const prev=Object.getOwnPropertyDescriptor(globalThis,k)
        Object.defineProperty(globalThis,k,{value,configurable:true})
        t.after(()=>{if(prev)Object.defineProperty(globalThis,k,prev);else delete globalThis[k]})
    }
    t.mock.method(globalThis,'fetch',async (path,options) => {
        const [key,query]=path.slice('/api/e/me/songs/'.length).split('?')
        calls.push([path,options.headers.get('Authorization'),options.redirect])
        if(query==='view=library')return library(key)
        const song=await get(key)
        return song instanceof Response ? song : Response.json({song:{songKey:key,song,shareToken:'private'}})
    })
    return {calls,switchUser(){session='other'}}
}

test('每首歌只查询一次，分轨继承原始提示词，扩写和其他字段不得带入',async t=>{
    const {calls}=fixture(t, key=>key==='first'?{originalPrompt:' 用户原话 ',lyrics:['第一行','','第二行'],generationPrompt:'扩写',metadata:{prompt:'其他'}}
        :{originalPrompt:'  ',generationPrompt:'不能带入',prompt:'也不能带入',lyrics:'仅歌词'})
    const info=await readDeckSongs([clip('a','first'),clip('b','first',true),clip('c','second')])
    assert.deepEqual(calls,['first','second','second?view=library'].map(key=>['/api/e/me/songs/'+key,'Bearer fixture','error']))
    assert.deepEqual(info.get('a'),{origin:'studio',prompt:'用户原话',lyrics:'第一行\n\n第二行'})
    assert.deepEqual(info.get('b'),info.get('a'))
    assert.deepEqual(info.get('c'),{origin:'studio',lyrics:'仅歌词'})
})

test('片段与分轨资产回查原曲，共用相同的详情；只识别同源音频地址',async t=>{
    const {calls}=fixture(t,key=>key==='parent'?{originalPrompt:'原话'}:{assetType:key,sourceSongKey:'parent'})
    const info=await readDeckSongs([clip('a','clip'),clip('b','stem'),clip('c','https://test0629.flowtu.cn/api/e/me/songs/parent/audio')])
    assert.equal(calls.length,3)
    assert.equal(info.size,3)
    for(const value of info.values())assert.deepEqual(value,{origin:'studio',prompt:'原话'})
})

test('未授权、请求失败、返回错误歌曲和无可靠来源均不附加资料',async t=>{
    const {calls}=fixture(t,key=>{
        if(key==='offline')throw Error()
        if(key==='mismatch')return Response.json({song:{songKey:'other',song:{originalPrompt:'其他歌曲'}}})
        if(key==='no-input')return {generationPrompt:'改写',style:'风格'}
        return new Response(null,{status:403})
    })
    const keys=['offline','denied','mismatch','no-input','../other','https://evil.invalid/api/e/me/songs/x/audio']
    assert.equal((await readDeckSongs(keys.map(key=>clip(key,key)))).size,0)
    assert.equal(calls.length,5)
    assert.throws(()=>platformFetch('/api/e/me/songs/a',{method:'DELETE'}))
    assert.throws(()=>platformFetch('/api/e/me/songs/a/audio'))
})

test('切换账号后丢弃返回的歌曲资料',async t=>{
    const {switchUser}=fixture(t,()=>{switchUser();return {originalPrompt:'原账号'}})
    assert.equal((await readDeckSongs([clip('one','first')])).size,0)
})

test('创作描述优先原话，识别画布输入字段并排除拷贝的生成描述',async t=>{
    fixture(t,key=>({originalPrompt:key==='first'?'原话':'',generationPrompt:'扩写',
        metadata:{flowtuInput:{prompt:key==='copy'?' 扩写 ':'输入'}}}))
    const data=await readDeckSongs(['first','copy','older'].map(key=>clip(key,key)))
    assert.equal(data.get('first').prompt,'原话')
    assert.equal(data.has('copy'),false)
    assert.equal(data.get('older').prompt,'输入')
})

const libraryItem=(key,fields={})=>Response.json({song:{songKey:key,state:'active',assetType:'song',
    creation:{styleText:'  创作方案  ',lyrics:'不要替换歌曲歌词',model:'private'},...fields}})

test('简单模式缺少原话时只取本曲创作描述，保留原歌词，声部共享查询',async t=>{
    const {calls}=fixture(t,()=>({lyrics:['第一行','第二行'],generationPrompt:'不能直接拿'}),libraryItem)
    const data=await readDeckSongs([clip('a','one'),clip('b','one',true)])
    assert.deepEqual(calls,[['/api/e/me/songs/one','Bearer fixture','error'],
        ['/api/e/me/songs/one?view=library','Bearer fixture','error']])
    assert.deepEqual(data.get('a'),{origin:'studio',lyrics:'第一行\n第二行',creationDescription:'创作方案'})
    assert.deepEqual(data.get('b'),data.get('a'))
})
test('多个衍生资产只回查同一原曲的创作方案',async t=>{
    const {calls}=fixture(t,k=>k==='parent'?{lyrics:'保留'}:{assetType:k,sourceSongKey:'parent'},libraryItem)
    const data=await readDeckSongs([clip('a','clip'),clip('b','stem')])
    assert.deepEqual(calls.filter(([path])=>path.includes('?')).map(([path])=>path),['/api/e/me/songs/parent?view=library'])
    assert.equal(data.get('a').creationDescription,'创作方案')
    assert.deepEqual(data.get('b'),data.get('a'))
})
test('资产库无权限、已回收、标识不符、类型错误或字段无效时不丢失歌词',async t=>{
    const keys=['denied','trash','other','type','missing','offline']
    fixture(t,()=>({lyrics:'歌词'}),key=>{
        if(key==='denied')return new Response(null,{status:403})
        if(key==='offline')throw Error()
        return libraryItem(key,({trash:{state:'trash'},other:{songKey:'other-key'},type:{assetType:'clip'},missing:{creation:{styleText:[]}}})[key])
    })
    const data=await readDeckSongs(keys.map(k=>clip(k,k)))
    for(const k of keys)assert.deepEqual(data.get(k),{origin:'studio',lyrics:'歌词'})
})
test('资产库查询限定为 GET 和固定参数，账号中途切换时丢弃资料',async t=>{
    const {switchUser}=fixture(t,()=>({lyrics:'歌词'}),key=>{switchUser();return libraryItem(key)})
    assert.equal((await readDeckSongs([clip('a','one')])).size,0)
    const base='/api/e/me/songs/one?view=library'
    assert.throws(()=>platformFetch(base,{method:'POST'}))
    for(const suffix of ['&state=trash','#fragment','&view=library','/audio'])assert.throws(()=>platformFetch(base+suffix))
})
