import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {buildSync} from 'esbuild'

const src=fileURLToPath(new URL('../src/flowtu',import.meta.url))
const {outputFiles}=buildSync({
    stdin:{resolveDir:src,contents:"export * from './StudioModels'; export {workspace} from './WorkbenchShell'"},
    loader:{'.css':'empty'},bundle:true,write:false,format:'esm',platform:'node'
})
const {createStudioModels,preferredMusic,workspace}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))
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
            models:{personal:{mureka:true}},
            'agent/status':{auto:true},'suno/status':{configured:false},
            'music/status':{configured:true,mureka:{configured:true}}
        }[url.replace('/api/flowtu/','')]
        return Response.json(data)
    })
    const chat=new Element()
    const models=createStudioModels(host,life.signal,()=>{},id=>changes.push(id),chat)
    await models.check()
    for(offline of ['suno/status','agent/status']){
        await models.check()
        assert.equal(models.ready('lyria'),true)
        assert.equal(models.ready('mureka'),true)
    }
    offline=''
    await models.check()
    const sound=host.querySelector('.fa-models').children[0]
    const choices=host.querySelector('.fa-choices')
    assert.equal(preferredMusic(),'flowtu')
    assert.equal(sound.querySelector('span').textContent,'FlowTU')
    assert.equal(models.ready('mureka'),true)
    sound.onclick()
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
    assert.equal(calls.every(([url,opts])=>!opts.method&&/\/(models|status)$/.test(url)),true)
    life.abort()
})
