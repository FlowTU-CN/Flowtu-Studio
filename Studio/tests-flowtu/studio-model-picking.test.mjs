import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {buildSync} from 'esbuild'

const src=fileURLToPath(new URL('../src/flowtu',import.meta.url))
const {outputFiles}=buildSync({
    stdin:{resolveDir:src,contents:"export * from './StudioModels'; export {workspace} from './WorkbenchShell'"},
    loader:{'.css':'empty'},bundle:true,write:false,format:'esm',platform:'node'
})
const {createStudioModels,preferredMusic,modelRequest,workspace}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))
class Element extends EventTarget {
    dataset={}
    children=[]
    slots=new Map()
    hidden=true
    setAttribute(key,value){this[key]=value}
    append(child){this.children.push(child)}
    replaceChildren(){this.children=[]}
    querySelector(key){
        if(!this.slots.has(key))this.slots.set(key,new Element())
        return this.slots.get(key)
    }
    querySelectorAll(key){return Array.from({length:key==='section'?2:3},(_,i)=>this.querySelector(key+i))}
    focus(){this.focused=true}
    close(){}
    remove(){}
}

test('The music workbench has a dedicated right-rail action',()=>{
    const rail=workspace.match(/<nav class="wb-rail"[^>]*>([\s\S]+?)<\/nav>/)?.[1]
    assert.match(rail,/data-do="music-workbench" aria-label="音乐工作台"/)
    assert.match(rail,/data-do="agent" aria-label="OLA" aria-controls="ft-ola"/)
    assert.match(rail,/data-do="agent"[^>]*><img src="\/ola-avatar\.svg" alt="" draggable="false">/)
    for(const id of ['music-workbench','separate','stem','sample','agent']){
        assert.equal(rail.split('data-do="'+id+'"').length,2)
    }
})
test('Mureka and Lyria sync in both directions without storing secrets or generating audio on selection',async t=>{
    const prefs=new Map(), calls=[],changes=[],life=new AbortController(),host=new Element()
    const replace=(key,value)=>{
        const previous=Object.getOwnPropertyDescriptor(globalThis,key)
        Object.defineProperty(globalThis,key,{value,configurable:true})
        t.after(()=>previous?Object.defineProperty(globalThis,key,previous):delete globalThis[key])
    }
    replace('document',{createElement:()=>new Element()})
    replace('localStorage',{getItem:k=>prefs.get(k),setItem:(k,v)=>prefs.set(k,v)})
    let offline=''
    replace('fetch',async (url,opts)=>{
        if(offline&&url.endsWith(offline))throw Error('offline')
        calls.push([url,opts])
        const data={
            'model-credentials':{personal:{gpt:true,lyria:false,mureka:false,suno:false}},
            'assistant/status':{auto:true},'model-credentials/suno/status':{configured:true},
            'music/status':{configured:true,mureka:{configured:true}}
        }[url.replace('/api/e/me/studio/','')]
        return Response.json(data)
    })
    const chat=new Element()
    const models=createStudioModels(host,life.signal,id=>changes.push(id),chat)
    await models.check()
    for(offline of ['suno/status','assistant/status']){
        await models.check()
        assert.equal(models.ready('lyria'),true)
        assert.equal(models.ready('mureka'),true)
    }
    offline=''
    await models.check()
    const sound=host.querySelector('.fa-models').children[0]
    const choices=host.querySelector('.fa-choices')
    assert.equal(models.ready('suno'),false)
    assert.equal(preferredMusic(),'flowtu')
    assert.equal(sound.querySelector('span').textContent,'FlowTU')
    assert.equal(models.ready('mureka'),true)
    sound.onclick()
    assert.equal(choices.children.some(el=>el.dataset.provider==='suno'),false)
    const button=choices.children.find(el=>el.dataset.provider==='mureka')
    assert.match(button.innerHTML,/哼唱成歌/)
    button.onclick()
    assert.equal(models.music,'mureka')
    assert.equal(preferredMusic(),'mureka')
    assert.equal(sound.querySelector('span').textContent,'Mureka')
    models.chooseMusic('mureka')
    assert.deepEqual(changes,['mureka'])
    models.chooseMusic('lyria')
    assert.equal(sound.querySelector('span').textContent,'Lyria')
    assert.equal(preferredMusic(),'lyria')
    models.preferForDraft('mureka')
    assert.equal(models.music,'mureka')
    assert.equal(preferredMusic(),'lyria')
    models.clearDraft()
    assert.deepEqual(changes,['mureka','lyria','mureka','lyria'])
    assert.deepEqual([...prefs.entries()],[['studio.model.music','lyria']])
    sound.onclick()
    const smart=choices.children.find(el=>el.dataset.provider==='flowtu')
    assert.match(smart.innerHTML,/FlowTU 智能.*Lyria.*Mureka/)
    smart.onclick()
    assert.equal(models.music,'flowtu')
    assert.equal(preferredMusic(),'flowtu')
    assert.equal(models.thinking,'auto')
    assert.equal(models.ready('flowtu'),false) // unrelated chat endpoint
    const brain=chat.querySelector('.fa-chat-model')
    brain.children[0].onclick()
    assert.equal(brain.children.at(-1),choices)
    assert.deepEqual(choices.children.filter(el=>el['aria-checked']==='true').map(el=>el.dataset.provider),['auto'])
    assert.match(choices.children.find(el=>el.dataset.provider==='flowtu').innerHTML,/服务端未配置/)
    choices.children.find(el=>el.dataset.provider==='auto').onclick()
    assert.equal(chat.querySelector('textarea').focused,true)
    sound.onclick()
    assert.equal(host.children.at(-1),choices)
    assert.equal(calls.every(([url,opts])=>!opts.method&&/\/(model-credentials|status)$/.test(url)),true)
    life.abort()
})

test('only personal chat credentials may be saved, removed and verified',async t=>{
    const signal=new AbortController().signal,calls=[]
    t.mock.method(globalThis,'fetch',async(path,init)=>{
        calls.push([path,init.method,JSON.parse(init.body),init.headers])
        return Response.json({ok:true})
    })
    for(const provider of ['gpt','deepseek']){
        for(const key of ['fake',''])await modelRequest('models',signal,{provider,key})
        await modelRequest('models/verify',signal,{provider})
    }
    for(const provider of ['suno','mureka','lyria']){
        for(const path of ['models','models/verify'])assert.throws(()=>modelRequest(path,signal,{provider,key:'fake'}),/仅可配置/)
    }
    assert.equal(calls.length,6)
    for(const [i,[path,method,body,headers]] of calls.entries()){
        assert.equal(path,'/api/e/me/studio/model-credentials'+(i%3===2?'/verify':''))
        assert.equal(method,'POST')
        assert.equal(body.provider,i<3?'gpt':'deepseek')
        assert.equal(body.key,['fake','',undefined][i%3])
        if(i%3===2)assert.equal(headers['X-FlowTU-Local-Stems'],'1')
    }
})

test('legacy Suno preferences require a new choice and a parallel 401 invalidates all badges',async t=>{
    const prefs=new Map([['studio.model.music','suno']]),host=new Element(),life=new AbortController()
    const elements=[]
    for(const [key,value] of Object.entries({
        document:{createElement:tag=>{const el=new Element();elements.push([tag,el]);return el}},
        localStorage:{getItem:k=>prefs.get(k),setItem:(k,v)=>prefs.set(k,v)}
    })){
        const old=Object.getOwnPropertyDescriptor(globalThis,key)
        Object.defineProperty(globalThis,key,{value,configurable:true})
        t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key])
    }
    let expired=false
    t.mock.method(globalThis,'fetch',async path=>{
        if(path.endsWith('/assistant/status')&&expired)return new Response('sign in',{status:401})
        if(path.endsWith('/model-credentials'))return Response.json({personal:{gpt:true,lyria:false}})
        return Response.json({gpt:true,configured:true})
    })
    const models=createStudioModels(host,life.signal,()=>{})
    await models.check()
    const forms=elements.filter(([tag])=>tag==='form').map(([,el])=>el.innerHTML)
    assert.equal(forms.length,2)
    assert.match(forms[0],/fm-gpt/)
    assert.match(forms[1],/fm-deepseek/)
    assert.equal(models.needsChoice,true)
    models.preferForDraft('lyria')
    assert.equal(models.needsChoice,true)
    assert.equal(models.ready('lyria'),true)
    models.chooseMusic('lyria')
    assert.equal(models.needsChoice,false)
    assert.equal(prefs.get('studio.model.music'),'lyria')
    expired=true
    await models.check()
    assert.equal(models.ready('gpt'),false)
    assert.equal(models.ready('lyria'),false)
    const dialog=elements.find(([tag])=>tag==='dialog')[1]
    assert.match(dialog.querySelector('output').textContent,/登录/)
    life.abort()
})

test('OLA defaults to the platform independently of personal keys and music, respecting explicit choices',async t=>{
    const saved=new Map(),calls=[]
    for(const [key,value] of Object.entries({
        document:{createElement:()=>new Element()},
        localStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)}
    })){
        const old=Object.getOwnPropertyDescriptor(globalThis,key)
        Object.defineProperty(globalThis,key,{value,configurable:true})
        t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key])
    }
    let flowtu=true,expired=false
    t.mock.method(globalThis,'fetch',async(path,init)=>{
        calls.push(init.method??'GET')
        if(path.endsWith('/model-credentials'))return new Response('',{status:502})
        if(path.endsWith('/assistant/status'))return expired?new Response('',{status:401}):
            Response.json({flowtu,gpt:true,deepseek:true,preferred:'gpt'})
        return Response.json({configured:true})
    })
    const life=new AbortController(),host=new Element(),chat=new Element()
    const m=createStudioModels(host,life.signal,()=>{},chat)
    assert.ok(m.pending)
    await m.pending
    assert.equal(m.pending,undefined)
    assert.equal(m.thinking,'flowtu')
    assert.equal(chat.dataset.planner,'flowtu')
    assert.equal(m.ready('flowtu'),true)
    assert.equal(saved.size,0)
    m.chooseMusic('lyria')
    flowtu=false
    await m.check()
    assert.equal(m.thinking,'auto')
    assert.match(m.platformIssue,/平台/)
    assert.equal(saved.has('studio.model.thinking'),false)
    flowtu=true
    await m.check()
    assert.equal(m.thinking,'flowtu')
    assert.equal(m.music,'lyria')
    for(const id of ['auto','gpt','deepseek','flowtu']){
        chat.querySelector('.fa-chat-model').children[0].onclick()
        host.querySelector('.fa-choices').children.find(c=>c.dataset.provider===id).onclick()
        assert.equal(saved.get('studio.model.thinking'),id)
        const next=createStudioModels(new Element(),life.signal,()=>{},new Element())
        await next.check()
        assert.equal(next.thinking,id)
        assert.equal(next.music,'lyria')
    }
    expired=true
    await m.check()
    assert.equal(m.thinking,'auto')
    assert.equal(m.ready('flowtu'),false)
    assert.match(m.platformIssue,/登录/)
    assert.ok(calls.every(v=>v==='GET'))
    life.abort()
})
