import test from 'node:test'
import assert from 'node:assert/strict'
import {studioRoutes as routes, templatePath, studioFetch, studioJson, StudioSessionError} from '../src/flowtu/studio-api.ts'

const base='/api/e/me/studio/'
const id='0123456789abcdef0123456789abcdef'
test('the 20 compatible method/path pairs keep suffixes and send same-origin credentials',async t=>{
    const paths=[
        ['GET POST',routes.models,'model-credentials'],
        ['POST',routes['models/verify'],'model-credentials/verify'],
        ['POST',routes['agent/video-brief'],'video-briefs'],
        ['POST',routes['agent/song-transcription'],'song-transcriptions'],
        ['GET POST',routes['score-vision'],'video-scenes'],
        ['GET',routes['agent/status'],'assistant/status'],
        ['POST',routes.agent,'assistant'],
        ['GET',routes['suno/status'],'model-credentials/suno/status'],
        ['GET',routes['music/status'],'music/status'],
        ['GET HEAD POST',routes.templates,'templates'],
        ['GET HEAD PATCH DELETE',templatePath(id),'templates/'+id],
        ['GET HEAD',templatePath(id,'demo.wav'),'templates/'+id+'/demo.wav']
    ]
    const calls=[]
    t.mock.method(globalThis,'fetch',async(url,options)=>{
        assert.equal(options.credentials,'same-origin')
        assert.equal(options.mode,'same-origin')
        assert.equal(options.redirect,'error')
        assert.equal(options.cache,'no-store')
        calls.push([options.method,url])
        return new Response(null,{status:204})
    })
    for(const [methods,path,expected] of paths)for(const method of methods.split(' ')){
        await studioFetch(path,{method})
        assert.deepEqual(calls.at(-1),[method,base+expected])
    }
    assert.equal(calls.length,20)
    assert.throws(()=>templatePath('../other'))
    for(const file of ['remix.zip','project.flowtu'])assert.equal(templatePath(id,file),base+'templates/'+id+'/'+file)
})

test('expired sessions take precedence over HTML and invalid JSON, without replaying a request',async t=>{
    const replies=[new Response('expired',{status:401}),new Response('<!doctype html>'),
        Response.json({error:'not allowed'},{status:403}),Response.json({kind:'midi',notes:[]})]
    const mock=t.mock.method(globalThis,'fetch',async()=>replies.shift())
    const send=()=>studioJson(routes.agent,{method:'POST',body:'{}'})
    await assert.rejects(send,StudioSessionError)
    await assert.rejects(send,/网关/)
    await assert.rejects(send,/not allowed/)
    assert.deepEqual(await send(),{kind:'midi',notes:[]})
    assert.equal(mock.mock.callCount(),4)
})
