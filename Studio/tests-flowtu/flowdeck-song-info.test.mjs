import test from 'node:test'
import assert from 'node:assert/strict'
import {readDeckSongs} from '../src/flowtu/flowdeck-song-info.ts'
import {platformFetch} from '../src/flowtu/studio-transport.mjs'

const clip = (id, key, stem=false) => ({id, track:{audioUrl:'', sourceKey:JSON.stringify(
    stem?[key,'advanced',id,'https://storage.invalid/audio',0,0]:[key,0,0])}})

function fixture(t, get) {
    const calls = []
    let session='fixture'
    for (const [k,value] of Object.entries({location:new URL('https://test0629.flowtu.cn'),
        localStorage:{getItem:()=>session}})) {
        const prev=Object.getOwnPropertyDescriptor(globalThis,k)
        Object.defineProperty(globalThis,k,{value,configurable:true})
        t.after(()=>{if(prev)Object.defineProperty(globalThis,k,prev);else delete globalThis[k]})
    }
    t.mock.method(globalThis,'fetch',async (path,options) => {
        const key=path.slice('/api/e/me/songs/'.length)
        calls.push([path,options.headers.get('Authorization'),options.redirect])
        const song=await get(key)
        return song instanceof Response ? song : Response.json({song:{songKey:key,song,shareToken:'private'}})
    })
    return {calls,switchUser(){session='other'}}
}

test('每首歌只查询一次，分轨继承原始提示词，扩写和其他字段不得带入',async t=>{
    const {calls}=fixture(t, key=>key==='first'?{originalPrompt:' 用户原话 ',lyrics:['第一行','','第二行'],generationPrompt:'扩写',metadata:{prompt:'其他'}}
        :{originalPrompt:'  ',generationPrompt:'不能带入',prompt:'也不能带入',lyrics:'仅歌词'})
    const info=await readDeckSongs([clip('a','first'),clip('b','first',true),clip('c','second')])
    assert.deepEqual(calls,['first','second'].map(key=>['/api/e/me/songs/'+key,'Bearer fixture','error']))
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
    assert.equal(calls.length,4)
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
