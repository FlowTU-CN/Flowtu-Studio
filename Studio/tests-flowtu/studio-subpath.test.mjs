import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {hasAnalysisHost, platformFetch, studioPath, projectEndpoint, analysisEndpoint, musicEndpoint} from '../src/flowtu/studio-transport.mjs'
import {projectMusicFetch} from '../src/flowtu/lyria-portable.ts'

test('web routes use the build base, API addresses stay at origin root',()=>{
    assert.equal(studioPath('/create#join=abc','/studio-next/'),'/studio-next/create#join=abc')
    assert.equal(studioPath('community.html?template=abc','/studio-next/'),'/studio-next/community.html?template=abc')
    assert.equal(studioPath('create','/'),'/create')
    assert.equal(projectEndpoint,'/api/e/studio/projects')
    assert.equal(analysisEndpoint,'/api/e/me/studio/analysis/')
    assert.equal(musicEndpoint,'/api/e/me/studio/music/')
    for(const file of ['generation-audio.ts','producer-cloud.mjs','music-separation.ts','mureka-workbench.ts','project-library.ts','StudioAnalysis.ts','analysis/tempo-calibration.js']){
        assert.doesNotMatch(readFileSync(new URL('../src/flowtu/'+file,import.meta.url),'utf8'),/\/api\/(?:flowtu\/(?:music|analysis)|projects|dettato|chord-analysis|beat-calibration)/)
    }
})

test('portal login, room member credentials and signed music requests stay isolated',async t=>{
    const calls=[]
    const saved=['localStorage','location'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])
    t.after(()=>{for(const [k,v] of saved)if(v)Object.defineProperty(globalThis,k,v);else delete globalThis[k]})
    Object.defineProperty(globalThis,'location',{configurable:true,value:new URL('https://test0629.flowtu.cn')})
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>key==='flowtu_go_jwt'?'fake-platform':null}})
    t.mock.method(globalThis,'fetch',async(path,options)=>{
        assert.equal(options.mode,'same-origin')
        assert.equal(options.redirect,'error')
        assert.equal(options.credentials,'same-origin')
        calls.push([path,new Headers(options.headers).get('Authorization')])
        return new Response(null,{status:401})
    })
    for(const origin of ['https://test0629.flowtu.cn','https://www.flowtu.cn']){
        location.href=origin+'/studio-next/'
        assert.equal(hasAnalysisHost(),true,origin)
        for(const url of [projectEndpoint,analysisEndpoint+'status','/api/flowtu/rooms/create','/api/flowtu/rooms/join']){
            await platformFetch(url)
            assert.deepEqual(calls.at(-1),[url,'Bearer fake-platform'])
        }
    }
    const send=projectMusicFetch({})
    await send(musicEndpoint+'song-gen',{method:'POST',body:'{}'})
    assert.deepEqual(calls.at(-1),[musicEndpoint+'song-gen','Bearer fake-platform'])
    await assert.rejects(send('/api/flowtu/music/song-gen',{body:'{}'}))
    await platformFetch('/api/flowtu/rooms/poll/1',{headers:{Authorization:'Bearer member'}})
    assert.equal(calls.at(-1)[1],'Bearer member')
    await platformFetch('/api/flowtu/rooms/stream')
    assert.equal(calls.at(-1)[1],null)
    for(const url of ['https://outside.invalid/', '//outside.invalid/', '/api/e/me/studio/../../../other'])assert.throws(()=>platformFetch(url))
    const otherOrigins=['https://daw-dev.flowtu.cn','https://flowtu.cn','http://www.flowtu.cn','https://www.flowtu.cn:8443','https://www.flowtu.cn.example']
    for(const origin of otherOrigins){
        location.href=origin
        assert.equal(hasAnalysisHost(),false,origin)
        await platformFetch(projectEndpoint)
        assert.equal(calls.at(-1)[1],null,origin)
    }
    assert.equal(calls.length,11+otherOrigins.length)
})
