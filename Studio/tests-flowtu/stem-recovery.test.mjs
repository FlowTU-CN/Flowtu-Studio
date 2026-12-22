import test from 'node:test'
import assert from 'node:assert/strict'
import {rejectedStem,recoveryParts,recoverStems,recovering} from '../src/flowtu/StemRecovery.ts'
import {requestForMusic} from '../server/music-provider.mjs'

const service={provider:'Mureka',configured:true,instruments:['Drums','Keys','Bass','Guitar'],instrumentalOnly:false}
const wav=Buffer.from('UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==','base64')
const reference={mimeType:'audio/wav',data:wav.toString('base64')}
function stems(...parts){
    const form=new FormData()
    for(const part of parts)form.append(part,new Blob([wav],{type:'audio/wav'}),part+'.wav')
    return new Response(form)
}

test('Only confirmed Lyria similarity or content refusals authorize fallback',()=>{
    const failure=(status,message)=>Object.assign(Error(message),{status})
    const content='Lyria 拒绝了该内容。请检查参考是否包含人声、说话或哼唱。'
    for(const text of [content,'Lyria 未通过相似性检查，请更换素材或改写描述。','Lyria 未通过内容检查，请核对指令与素材。未自动重试。'])
        assert.equal(rejectedStem(failure(422,text)),true)
    for(const error of [null,new DOMException('Timed out','TimeoutError'),failure(504,'Lyria 请求超时'),
        failure(422,'Lyria 返回的时长与参考音频不符，未继续生成或落轨。'),failure(422,'Mureka 未通过内容检查'),
        Error(content),failure(401,content),failure(429,content),failure(503,content)])
        assert.equal(rejectedStem(error),false)
})
test('Recovery excludes completed and unsupported parts, respecting vocal availability',()=>{
    const rejected=['Drums','Guitar','Drums','Woodwinds','Vocals','Keys','Bass','Vocals']
    assert.deepEqual(recoveryParts(service,rejected,['Bass','Guitar']),['Drums','Vocals','Keys'])
    assert.deepEqual(recoveryParts({...service,instrumentalOnly:true},rejected,['Bass','Guitar']),['Drums','Keys'])
})
test('Unavailable services and empty recovery plans skip audio rendering and billing',async()=>{
    for(const [provider,rejected] of [[undefined,['Drums']],[{...service,configured:false},['Drums']],
        [{...service,provider:'External'},['Drums']],[service,[]],[service,['Bass','Woodwinds']]]){
        const files=await recoverStems(provider,rejected,['Bass'],assert.fail,assert.fail,
            new AbortController().signal,assert.fail,assert.fail)
        assert.equal(files.size,0)
    }
})
test('One request for only missing Drums and Keys sends selected audio without signed source metadata',async()=>{
    let renders=0,calls=0
    const progress=[]
    const render=async()=>{
        renders++
        return {...reference,parent:'private-parent',thoughtSignature:'private-signature',version:'private-version',
            prompt:'private-prompt',lyrics:'private-lyrics',midi:[60,63]}
    }
    const send=async(url,init)=>{
        calls++
        assert.equal(url,'/api/e/me/studio/music/separate')
        assert.equal(init.method,'POST')
        assert.equal(init.headers['X-FlowTU-Local-Stems'],'1')
        assert.equal(init.signal.aborted,false)
        assert.deepEqual(JSON.parse(init.body),{provider:'Mureka',reference,instruments:['Drums','Keys']})
        return stems('Drums','Keys')
    }
    const files=await recoverStems(service,['Drums','Guitar','Keys','Bass','Drums','Keys','Woodwinds'],
        ['Guitar','Bass'],render,()=>{},new AbortController().signal,text=>progress.push(text),send)
    assert.equal(renders,1)
    assert.equal(calls,1)
    assert.deepEqual(progress,[recovering])
    assert.deepEqual([...files.keys()],['Drums','Keys'])
    for(const file of files.values()){
        assert.equal(file.type,'audio/wav')
        assert.deepEqual(Buffer.from(await file.arrayBuffer()),wav)
    }
})
for(const reason of ['cancelled','stale']){
    test(reason+' recovery stops before rendering, before sending, or before accepting late files',async()=>{
        for(const phase of ['before','render','send']){
            const controller=new AbortController()
            let stale=false,renders=0,calls=0
            const stop=()=>{if(reason==='cancelled')controller.abort();else stale=true}
            if(phase==='before')stop()
            const render=async()=>{
                renders++
                if(phase==='render')stop()
                return reference
            }
            const send=async(url,init)=>{
                calls++
                stop()
                assert.equal(init.signal.aborted,reason==='cancelled')
                return stems('Drums')
            }
            const guard=()=>{if(stale)throw Error('Selection changed')}
            await assert.rejects(recoverStems(service,['Drums'],[],render,guard,controller.signal,()=>{},send),
                reason==='cancelled'?{name:'AbortError'}:/Selection changed/)
            assert.equal(renders,phase==='before'?0:1)
            assert.equal(calls,phase==='send'?1:0)
        }
    })
}
test('Direct Lyria song-gen accepts lyrics alone and includes lyrics exactly once with a prompt',()=>{
    const lyrics='[Verse]\n末班渡轮已启航\n[Chorus]\n夜色落在水面上'
    for(const prompt of [undefined,'轻快流行','轻快流行\nLyrics:\n'+lyrics]){
        const request=requestForMusic({kind:'song-gen',lyrics,prompt})
        assert.equal(request.input.split(lyrics).length,2)
        if(prompt)assert.match(request.input,/轻快流行/)
    }
})
test('A finished fallback keeps its frozen audio when only the live selection moves',async()=>{
    let changed=false,checkedProject=false
    const result=await recoverStems(service,['Drums'],['Guitar'],async()=>reference,
        ()=>assert.equal(changed,false),new AbortController().signal,()=>{},
        async()=>{changed=true;return stems('Drums')},()=>{checkedProject=true})
    assert.equal(checkedProject,true)
    assert.deepEqual([...result.keys()],['Drums'])
})
