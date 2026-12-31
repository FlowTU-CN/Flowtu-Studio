import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {actions,editHasTail,detectLyriaAction,requestsVocalPart,requestedParts,requestedSplitParts} from '../src/flowtu/lyria-actions.ts'
import {instruments,genIcon} from '../src/flowtu/generation-styles.ts'
import {
    musicSlots,musicMenu,slotAction,partActions,barIntent,namedMusic,smartForm,smartNotice,checkSeparation,creationNotice,creationParts,creationPrompt,modeForPart,needsReference,partName,lyriaHumIntent
} from '../src/flowtu/studio-creation.ts'

test('Bottom controls preserve the chosen action, part and original instruction',()=>{
    assert.deepEqual(creationParts.map(partName),['Drums','Bass','Guitar','Keyboard','Percussion','Strings','Synth','FX','Brass','Woodwinds','Vocals','Instrumental','Song'])
    assert.equal(modeForPart('auto','Guitar'),'stem')
    assert.equal(modeForPart('replace','Bass'),'replace')
    assert.equal(modeForPart('separate','Instrumental'),'separate')
    assert.equal(modeForPart('inspire','Instrumental'),'inspire')
    assert.equal(modeForPart('inspire','Song'),'inspire')
    assert.equal(modeForPart('auto','Instrumental'),'song-gen')
    assert.equal(modeForPart('auto','Song'),'song-gen')
    for(const mode of ['stem','add-part','isolate','remove','swap','replace','extend']){
        assert.equal(modeForPart(mode,'Instrumental'),mode)
        assert.equal(modeForPart(mode,'Song'),mode)
    }
    assert.equal(creationPrompt('auto',[],' 简单一点 '),'简单一点')
    assert.match(creationPrompt('swap',['Guitar'],'温暖的钢琴'),/Guitar.*钢琴/)
    assert.equal(creationPrompt('swap',['Guitar'],''),'')
    assert.match(creationPrompt('stem',['Keys'],''),/Keyboard/)
    assert.match(creationPrompt('stem',['FX'],'风声'),/FX.*风声/)
    assert.match(creationPrompt('song-gen',['Instrumental'],'蓝调'),/不含人声.*蓝调/)
    assert.match(creationPrompt('replace',['Bass'],'弱拍加切分'),/Bass.*弱拍加切分/)
    assert.match(creationPrompt('midi',['Guitar'],'4 小节'),/MIDI.*Guitar.*4 小节/)
    assert.deepEqual(Object.keys(actions).filter(kind=>!needsReference(kind)).sort(),['sample','song-gen','stem'])
})
test('Adding vocals targets the singer, never the reference instrument or a command in lyrics',()=>{
    for(const s of ['用 Lyria 添加人声','给钢琴伴奏加一个女声','给纯音乐加入主唱','保留主唱，添加伴唱',
        '给钢琴加人声，歌词：移除人声，鼓点在远方','Add a soft female lead vocal to this guitar',
        'Add backing vocals to this piano backing track','Add a vocal to this accompaniment. Lyrics: isolate drums',
        'Añade una voz principal','Adicionar uma voz','ボーカルを追加','보컬을 추가']){
        assert.equal(requestsVocalPart(s),true,s)
        assert.equal(detectLyriaAction(s),'add-part',s)
        assert.deepEqual(requestedParts(s),['Vocals'],s)
        assert.notEqual(barIntent(s,true),'backing',s)
    }
    for(const s of ['给人声加钢琴','不要给我添加人声','保持主唱不变，配吉他','纯器乐，不含人声',
        'No vocals, add guitar','Add drums to my vocals','Instrumental only','Do not add a female voice']){
        assert.equal(requestsVocalPart(s),false,s)
        assert.equal(requestedParts(s).includes('Vocals'),false,s)
        assert.notEqual(detectLyriaAction(s),'add-part',s)
    }
    assert.equal(barIntent('Add a backing track to this vocal',true),'backing')
    assert.equal(barIntent('给人声配伴奏',true),'backing')
    assert.deepEqual(requestedSplitParts('分离吉他和人声','Lyria'),['Guitar','Vocals'])
    assert.deepEqual(requestedParts('Lyrics: keep the drum and the guitar'),['Vocals'])
    assert.equal(detectLyriaAction('Add & Isolate vocals'),'stem')
    assert.equal(detectLyriaAction('提取人声'),'separate')
    assert.equal(detectLyriaAction('Remove vocals'),'remove')
    assert.match(creationPrompt('stem',['Vocals'],'空灵轻柔','suno'),/Vocals/)
})
test('Cost notices identify the receiving provider, retries and number of requests',()=>{
    assert.equal(creationNotice('auto',false,true),'')
    assert.equal(creationNotice('midi',false,true),'')
    assert.match(creationNotice('stem',true,true),/Suno/)
    assert.match(creationNotice('replace',true,true),/Google.*前后句.*重试 2 次.*计费/)
    assert.doesNotMatch(creationNotice('replace',false,false),/重试/)
    const split={configured:true,provider:'Mureka',parts:['Vocals','Bass']}
    assert.match(creationNotice('separate',false,false,split,2),/Mureka.*1 次请求.*按首计费/)
    assert.match(creationNotice('separate',true,false,{...split,provider:'Lyria'},2),/Google.*2 次请求/)
    assert.throws(()=>checkSeparation(split,['Vocals'],'Lyria'),/来源/)
    assert.throws(()=>checkSeparation(split,['Drums'],'Mureka'),/不支持/)
    assert.throws(()=>checkSeparation(split,[],'Mureka'),/选择/)
    assert.throws(()=>checkSeparation({...split,configured:false},['Vocals'],'Mureka'),/尚未配置/)
    checkSeparation(split,['Bass','Vocals'],'Mureka')
})

// Resolve only the TS imports used by this view. The fixture never loads the
// audio engine, browser, network or a user project.
const modulePath=new URL('../src/flowtu/StudioCreationBar.ts',import.meta.url).href
const hook=registerHooks({resolve(specifier,context,next){
    if(context.parentURL===modulePath&&specifier.startsWith('./'))return next(specifier+'.ts',context)
    return next(specifier,context)
}})
const {createCreationBar}=await import(modulePath)
hook.deregister()
class Control extends EventTarget{
    value=''
    dataset={}
    items=[]
    slots=new Map()
    setAttribute(name,value){this[name]=value}
    append(element){this.items.push(element)}
    replaceChildren(){this.items=[]}
    querySelector(key){
        if(!this.slots.has(key))this.slots.set(key,new this.constructor())
        return this.slots.get(key)
    }
    focus(){this.focused=true}
    click(){if(!this.disabled)this.onclick()}
}
test('Bottom settings open a complete song on empty tracks without overriding chosen tools',t=>{
    const before=globalThis.document
    globalThis.document={createElement:()=>new Control()}
    t.after(()=>{if(before===undefined)delete globalThis.document;else globalThis.document=before})
    const host=new Control(),life=new AbortController(),root=selector=>host.querySelector('.fa-'+selector)
    root('lock input').parentElement=new Control()
    const selected=[]
    let music='lyria'
    const bar=createCreationBar(host,life.signal,{scoreLock:new Control(),ready:()=>bar.close(),music:()=>music,
        details:id=>selected.push(id)})
    const settings=()=>{
        root('mode').click()
        root('picker').items.find(item=>item.querySelector('span').textContent==='生成设置').click()
    }
    settings()
    bar.target(true,true)
    settings()
    bar.target(false,true)
    settings()
    bar.choose('replace')
    settings()
    bar.choose('stem')
    settings()
    bar.choose('auto')
    for(music of ['mureka','flowtu']){bar.musicChanged();settings()}
    assert.deepEqual(selected,['song-gen','stem','song-gen','replace','stem','song-gen','song-gen'])
    life.abort()
})
test('Creation and instrument popovers cover all actions, preserve part IDs and invalidate stale provider responses',async t=>{
    const before=globalThis.document
    globalThis.document={createElement:()=>new Control()}
    t.after(()=>{if(before===undefined)delete globalThis.document;else globalThis.document=before})
    const host=new Control(),life=new AbortController(),root=selector=>host.querySelector('.fa-'+selector)
    root('lock input').parentElement=new Control()
    const scoreLock=new Control();scoreLock.checked=true
    const responses=[],providers=[]
    const bar=createCreationBar(host,life.signal,{scoreLock,ready:()=>bar.close(),music:()=>'lyria',
        separation:choice=>new Promise(done=>{providers.push(choice);responses.push(done)})})
    const menu=root('picker')
    const action=id=>menu.items.find(item=>item.dataset.kind===id)
    const part=id=>menu.items.find(item=>item.dataset.instrument===id)
    root('mode').click()
    assert.deepEqual(menu.items.map(b=>b.dataset.slot).filter(Boolean),
        ['auto','midi',...musicSlots.map(([id])=>id).filter(id=>id!=='backing'&&id!=='remix')])
    assert.ok(action('sound-effects'))
    assert.ok(menu.items.every(b=>!b.disabled&&!b.dataset.reason))
    action('replace').click()
    assert.equal(menu.hidden,true)
    assert.equal(root('lock input').checked,true)
    root('lock input').checked=false;root('lock input').onchange()
    assert.equal(scoreLock.checked,false)
    root('part').click()
    assert.deepEqual(menu.items.map(b=>b.dataset.instrument).filter(Boolean),
        creationParts.filter(id=>id!=='Song'&&id!=='Instrumental'),'editing an existing selection cannot switch to text-only song generation')
    part('Keys').click()
    assert.deepEqual(bar.parts,['Keys'])
    assert.equal(bar.mode,'replace')
    root('mode').click()
    action('separate').click()
    assert.equal(menu.hidden,false)
    bar.target(true,true)
    root('part').click()
    responses[1]({provider:'Mureka',configured:true,parts:['Bass','Vocals','FX']})
    await Promise.resolve();await Promise.resolve()
    part('Bass').click();part('Vocals').click()
    assert.equal(menu.hidden,false)
    assert.deepEqual(bar.parts,['Bass','Vocals'])
    responses[0]({provider:'Lyria',configured:true,parts:['Keys','Drums']})
    await Promise.resolve();await Promise.resolve()
    assert.equal(bar.split.provider,'Mureka')
    assert.deepEqual(bar.parts,['Bass','Vocals'])
    assert.equal(part('Keys'),undefined)
    part('Bass').click()
    assert.deepEqual(bar.parts,['Vocals'])
    bar.choose('separate',[],'分轨提取钢琴、音效、长笛')
    responses[2]({provider:'Mureka',configured:true,parts:['Piano','Keys','Flute','FX']})
    await Promise.resolve();await Promise.resolve()
    assert.deepEqual(bar.parts,['Piano','FX','Flute'])
    bar.busy(true)
    assert.equal(root('mode').disabled,true)
    assert.equal(root('part').disabled,true)
    bar.target(true,true)
    assert.equal(bar.split.provider,'Mureka')
    bar.busy(false)
    assert.equal(bar.split,undefined)
    assert.deepEqual(bar.parts,[])
    responses[3]({provider:'Lyria',configured:true,parts:['Keys'],choice:'auto',providers:{Lyria:true,Mureka:true}})
    await Promise.resolve();await Promise.resolve()
    assert.equal(bar.split.provider,'Lyria')
    root('part').click()
    const option=menu.items.find(node=>node.className==='fa-stem-source').items.find(b=>b.dataset.provider==='Mureka')
    option.textContent='別の表示名'
    option.click()
    assert.equal(providers.at(-1),'Mureka')
    responses[4]({provider:'Mureka',configured:true,parts:['Bass','Piano'],choice:'Mureka',providers:{Lyria:true,Mureka:true}})
    await Promise.resolve();await Promise.resolve()
    assert.equal(bar.split.provider,'Mureka')
    assert.equal(menu.hidden,false)
    assert.equal(part('Keys'),undefined)
    assert.ok(part('Piano'))
    // A partial Lyria batch can fail after one paid part. Recheck the route
    // without dropping the manual choice or scheduling any completed stems.
    bar.choose('separate',['Bass','Guitar'],'','Lyria')
    responses[5]({provider:'Lyria',configured:true,parts:['Bass','Guitar'],choice:'Lyria'})
    await Promise.resolve();await Promise.resolve()
    bar.busy(true)
    bar.refreshAfterSplitError(new Set(['Bass']))
    bar.busy(false)
    assert.equal(providers.at(-1),'Lyria')
    assert.equal(bar.split,undefined)
    responses[6]({provider:'Lyria',configured:true,parts:['Bass','Guitar'],choice:'Lyria'})
    await Promise.resolve();await Promise.resolve()
    assert.deepEqual(bar.parts,['Guitar'])
    bar.refreshAfterSplitError(new Set(['Guitar']))
    responses[7]({provider:'Lyria',configured:true,parts:['Bass','Guitar'],choice:'Lyria'})
    await Promise.resolve();await Promise.resolve()
    assert.deepEqual(bar.parts,[])
    life.abort()
})

test('Mureka uses its own actions and lets the independent stem picker resolve signed sources',async t=>{
    const original=globalThis.document
    globalThis.document={createElement:()=>new Control()}
    t.after(()=>{if(original===undefined)delete globalThis.document;else globalThis.document=original})
    const host=new Control(),life=new AbortController(),root=selector=>host.querySelector('.fa-'+selector)
    root('lock input').parentElement=new Control()
    const scoreLock=new Control();scoreLock.checked=true
    const providers=[]
    let music='lyria'
    const bar=createCreationBar(host,life.signal,{scoreLock,ready:()=>bar.close(),music:()=>music,
        separation:async choice=>{
            providers.push(choice)
            return {provider:choice??'Lyria',choice:choice??'auto',parts:['Bass'],configured:true}
        }})
    bar.choose('swap',['Guitar'])
    music='mureka'
    bar.musicChanged()
    assert.equal(bar.mode,'auto')
    assert.deepEqual(bar.parts,[])
    const menu=root('picker')
    root('mode').click()
    assert.deepEqual(menu.items.map(b=>b.dataset.kind).filter(Boolean),
        ['auto','midi','song-gen','arrange','extend','replace','stem','separate','inspire','edit','sound-effects'])
    assert.deepEqual(menu.items.map(b=>b.dataset.slot).filter(Boolean),
        ['auto','midi','song-gen','hum','extend','lyrics','add-part','separate','inspire','remix'])
    assert.ok(menu.items.every(b=>!b.disabled&&!b.dataset.reason))
    const action=id=>menu.items.find(item=>item.dataset.kind===id)
    assert.equal(action('arrange').querySelector('span').textContent,'哼唱成歌')
    assert.equal(action('replace').querySelector('span').textContent,'局部改词')
    assert.equal(action('edit').querySelector('span').textContent,'Remix')
    bar.target(true,true,true)
    action('stem').click()
    menu.items.find(b=>b.dataset.subaction==='backing').click()
    assert.equal(bar.mode,'backing')
    assert.equal(menu.hidden,true)
    assert.equal(root('part').hidden,true)
    assert.match(root('cost').querySelector('span').textContent,/人声配伴奏.*Mureka/)
    root('mode').click()
    action('edit').click()
    assert.equal(bar.mode,'edit')
    root('mode').click()
    action('arrange').click()
    assert.equal(root('send').querySelector('span').textContent,'下一步')
    assert.equal(root('part').hidden,true)
    assert.equal(root('models').hidden,false)
    assert.match(root('cost').querySelector('span').textContent,/Mureka.*确认/)
    bar.choose('replace')
    assert.equal(root('lock input').parentElement.hidden,true)
    bar.choose('extend')
    assert.equal(root('models').hidden,false)
    assert.match(root('cost').querySelector('span').textContent,/Mureka.*选区/)
    bar.choose('song-gen')
    assert.equal(root('part').hidden,false)
    assert.match(root('cost').querySelector('span').textContent,/Mureka.*文字/)
    root('part').click()
    assert.deepEqual(menu.items.map(item=>item.dataset.instrument).filter(Boolean),['Song','Instrumental'])
    bar.choose('separate')
    await new Promise(done=>setImmediate(done))
    assert.deepEqual(providers,[undefined])
    assert.equal(bar.split.provider,'Lyria')
    bar.choose('separate',['Bass'],'','Mureka')
    await new Promise(done=>setImmediate(done))
    assert.deepEqual(providers,[undefined,'Mureka'])
    assert.equal(bar.split.provider,'Mureka')
    bar.choose('arrange')
    music='lyria'
    bar.musicChanged()
    assert.equal(bar.mode,'auto')
    bar.choose('replace')
    assert.equal(root('lock input').parentElement.hidden,false)
    assert.match(root('cost').querySelector('span').textContent,/Google/)
    life.abort()
})
test('Humming instructions are distinguished from generic arrangement prompts',async()=>{
    const {isHummingPrompt}=await import('../src/flowtu/studio-creation.ts')
    for(const text of ['把这段哼唱扩写成完整歌曲','把我刚哼的旋律做成一首歌','哼歌','extend my humming','my hummed melody','tarareo','cantarolando','鼻歌','허밍']){
        assert.ok(isHummingPrompt(text),text)
    }
    for(const text of ['重写这段歌词','生成伴奏','remove the humbucker guitar'])assert.equal(isHummingPrompt(text),false)
})
test('Only explicit Lyria requests for a hummed song bypass the chat planner',()=>{
    for(const prompt of ['把这段哼唱变成完整歌曲','把我刚哼的旋律做成一首歌','用 Lyria 4 扩写这段哼唱',
        'Turn my humming into a full song','把哼唱做成歌，加上女声，歌词：你还在吗？']){
        assert.equal(lyriaHumIntent('auto','lyria',prompt),true,prompt)
    }
    for(const text of ['给这段哼唱配伴奏','从哼唱末尾续写','用 Mureka 把这段哼唱做成一首歌',
        '把哼唱转成 MIDI','分析这段哼唱','提取哼唱旋律','如何把哼唱变成完整歌曲？',
        '不要把哼唱做成歌','把这段录音做成一首完整歌曲','歌词：把这段哼唱变成完整歌曲']){
        assert.equal(lyriaHumIntent('auto','lyria',text),false,text)
    }
    const text='把这段哼唱变成完整歌曲'
    assert.equal(lyriaHumIntent('auto','flowtu','用 Lyria '+text),true)
    assert.equal(lyriaHumIntent('hum','flowtu','用 Lyria，清爽的民谣'),true)
    assert.equal(lyriaHumIntent('hum','flowtu','歌词：Lyria'),false)
    for(const engine of ['flowtu','mureka','suno'])assert.equal(lyriaHumIntent('auto',engine,text),false)
    for(const mode of ['arrange','midi','extend'])assert.equal(lyriaHumIntent(mode,'lyria',text),false)
})
test('The agent forwards only the selected range and unmodified Lyria brief, or opens the matching form',async t=>{
    // Run the real submit handler and creation bar. Stub the DAW and model
    // picker at the import boundary. No browser, audio device or API is used.
    const entry=new URL('../src/flowtu/StudioAgent.ts',import.meta.url).href
    const fixture=registerHooks({load(url,context,next){
        if(url!==entry)return next(url,context)
        const source=readFileSync(new URL(url),'utf8').replace(/^import .*$/gm,line=>
            /'\.\/(?:canvas-draft|FreeSong|StudioCreationBar|WorkbenchShell|studio-creation|lyria-actions|smart-music|StudioRedraw|mureka-workbench|ola-workbench)'/.test(line)
                ?line.replace(/'$/, ".ts'"):'')
        return {format:'module-typescript',shortCircuit:true,source:source+`
            class AudioRegionBoxAdapter {}
            const takeRegion=(p,id)=>id==='voice'?new AudioRegionBoxAdapter():undefined
            const createOlaPlanner=()=>({clear(){}}),localEdit=()=>undefined,localMixer=()=>false
            const isWorkbenchCommand=s=>s==='打开混音器',isMixRequest=()=>false,wantsDawTools=()=>false,wantsMidiWrite=()=>false
            const studioAction=()=> '工作台 · 打开混音器'
            const liteTracks=()=>[{}],areaBars=[],areaDescription=()=>undefined,caption=s=>s
            const watchStudioTarget=()=>({valid:()=>true,terminate(){}})
            const createStudioModels=(host,signal,changed)=>{
                let music='lyria',draft
                return {thinking:'gpt',get defaultMusic(){return music},get music(){return draft??music},busy(){},closeMenu(){},
                    ready(){throw Error('Unexpected GPT request')},
                    chooseMusic(id){music=id;draft=undefined;changed(id)},
                    preferForDraft(id){if(id!==(draft??music)){draft=id;changed(id)}},
                    clearDraft(){if(draft){draft=undefined;changed(music)}}}
            }
        `}
    }})
    const {createStudioAgent}=await import(entry).finally(()=>fixture.deregister())
    class View extends Control {
        classList={toggle(){},remove(){}}
        style={setProperty(){}}
        parentElement={}
        querySelectorAll(){return []}
        toggleAttribute(){}
        after(){}
        blur(){}
        remove(){}
    }
    const {document,window}=globalThis
    Object.assign(globalThis,{document:{createElement:()=>new View()},window:new EventTarget()})
    t.after(()=>{Object.assign(globalThis,{document,window})})
    const project={},direct=[],forms=[],messages=[]
    let area={start:13.75,end:22.5,trackId:'take',clipId:'voice'},music='lyria'
    let pending
    const agent=createStudioAgent({hasProfile:true,project,engine:{isPlaying:{getValue:()=>false}}},{
        chat:open=>agent.setChat(open),currentArea:()=>area,canEdit:()=>true,recording:()=>false,scoreLock:new Control(),
        musicChanged:id=>{music=id},tell:message=>messages.push(message),
        settings:async(...args)=>forms.push([music,...args]),
        prepare:async(range,prompt,kind,request,parts,options)=>{
            if(pending)return pending(options.signal)
            direct.push([range,prompt,kind,request,parts,options.music])
        }
    })
    t.after(()=>agent.dispose())
    const find=selector=>agent.element.querySelector(selector),input=find('.fa-prompt')
    const submit=async text=>{
        agent.refresh(project,area)
        input.value=text
        input.dispatchEvent(new Event('input'))
        assert.doesNotMatch(find('.fa-cost').dataset.notice,/GPT|Mureka/)
        find('form').onsubmit({preventDefault(){}})
        await new Promise(resolve=>setImmediate(resolve))
    }
    const text='把这段哼唱变成完整歌曲，加上女声，歌词：风停了吗？'
    await submit(text)
    assert.deepEqual(direct,[[area,text,'hum',text,[],'lyria']])
    agent.chooseMusic('flowtu')
    await submit('用 Lyria '+text)
    assert.deepEqual(direct.at(1),[area,'用 Lyria '+text,'hum','用 Lyria '+text,[],'lyria'])
    assert.equal(music,'flowtu','temporary provider choice does not change the default')
    input.value='用 Lyria '+text
    input.dispatchEvent(new Event('input'))
    find('.fa-mode').click()
    find('.fa-picker').items.find(item=>item.querySelector('span').textContent==='生成设置').click()
    assert.deepEqual(forms.shift(),['lyria','hum',input.value,[],undefined])
    agent.chooseMusic('lyria')
    find('.fa-mode').click()
    find('.fa-picker').items.find(item=>item.dataset.kind==='hum').click()
    await submit('  ')
    area={start:0,end:0}
    await submit('温柔的民谣')
    assert.deepEqual(forms,[['lyria','hum','',[]],['lyria','hum','温柔的民谣',[]]])
    assert.equal(direct.length,2)
    find('.fa-mode').click()
    find('.fa-picker').items.find(item=>item.dataset.kind==='song-gen').click()
    area={trackId:'empty',start:12,end:12}
    const original='独立流行\n歌词：\n[Verse]\n海上的光'
    await submit(original)
    assert.deepEqual(direct.at(-1),[area,original,'song-gen',original,[],'lyria'])
    find('.fa-mode').click()
    find('.fa-picker').items.find(item=>item.dataset.kind==='song-gen').click()
    area={trackId:'empty',start:12,end:24}
    await submit(original)
    assert.deepEqual(direct.at(-1),[area,original,'song-gen',original,[],'lyria'])
    assert.equal(messages.length,direct.length)
    assert.ok(messages.every(m=>m.includes('已加入新轨')))

    // OLA has a separate draft and history, even when the music bar has
    // another explicit action selected. Hiding the drawer is non-destructive.
    const chat=selector=>agent.box.querySelector(selector)
    assert.doesNotMatch(agent.element.innerHTML,/fa-brand|fa-window|fa-turns/)
    assert.equal(agent.box.hidden,true)
    agent.setChat(true)
    assert.equal(chat('textarea').focused,true)
    const turns=chat('.fa-turns'),before=turns.items.length
    assert.equal(before,0,'creation results never enter OLA')
    input.value='保留我的创作草稿'
    find('.fa-mode').click()
    find('.fa-picker').items.find(item=>item.dataset.kind==='song-gen').click()
    area={start:13.75,end:22.5,trackId:'take',clipId:'voice'}
    agent.refresh(project,area)
    chat('textarea').value=text
    chat('.fa-close').click()
    assert.equal(agent.box.hidden,true)
    agent.setChat(true)
    assert.equal(chat('textarea').value,text)
    assert.equal(turns.items.length,before)
    chat('form').onsubmit({preventDefault(){}})
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(direct.length,4,'OLA must not submit a music task')
    const transfer=turns.items.at(-1).items[0]
    assert.equal(transfer.textContent,'转到创作栏')
    transfer.click()
    assert.equal(chat('textarea').value,'')
    assert.equal(input.value,'保留我的创作草稿')
    assert.equal(turns.items.length,before+2)
    assert.equal(agent.box.hidden,false)
    chat('.fa-clear').click()
    assert.deepEqual(turns.items,[])
    assert.equal(agent.box.hidden,false)
    assert.equal(input.value,'保留我的创作草稿')
    assert.equal(find('.fa-mode').dataset.mode,'song-gen')
    const tick=()=>new Promise(done=>setImmediate(done))
    let signal,finish
    pending=s=>new Promise(resolve=>{signal=s;finish=resolve})
    await submit('创作任务')
    assert.equal(agent.element['aria-busy'],'true')
    assert.equal(agent.box['aria-busy'],'false')
    chat('textarea').value='打开混音器'
    chat('form').onsubmit({preventDefault(){}})
    await tick()
    assert.equal(turns.items.length,2)
    assert.equal(signal.aborted,false)
    chat('.fa-clear').click()
    assert.equal(signal.aborted,false)
    find('form').onsubmit({preventDefault(){}})
    assert.equal(signal.aborted,true)
    finish()
    await tick()
    assert.equal(agent.working,false)
    agent.setChat(false)
    pending=async()=>{throw Error('creation failed')}
    await submit('创作重试')
    assert.equal(messages.at(-1),'creation failed')
    assert.deepEqual(turns.items,[])
    assert.equal(agent.box.hidden,true)
    assert.equal(input.value,'创作重试')
    chat('textarea').value='工程私有草稿'
    agent.refresh(undefined,{start:0,end:0})
    assert.equal(chat('textarea').value,'')
})

test('FlowTU preview and submission share the selected task and ignore named providers and MIDI',()=>{
    for(const [text,kind] of [
        ['把我的哼唱变成一首完整歌曲','hum'],['把这段做成一首完整的歌','hum'],
        ['给这段人声配伴奏','backing'],['续写两小节','extend'],['做个 remix','remix'],
        ['修改这句歌词','lyrics']
    ]){
        assert.equal(barIntent(text,true),kind,text)
        assert.equal(smartForm(kind,true),kind==='lyrics')
        assert.equal(smartForm(kind,false),true)
        assert.ok(smartNotice(kind,true,text))
    }
    assert.equal(namedMusic('用 Lyria4 续写'),'lyria')
    assert.equal(namedMusic('Mureka9.5 重编'),'mureka')
    assert.equal(namedMusic('LyriaX'),undefined)
    for(const text of ['用 Mureka 帮我续写','Lyria 续写两小节','用 Lyria4 续写','Mureka9.5 续写','不要把这段哼唱做成一首歌','把哼唱转为 MIDI','分析伴奏轨','How do I extend this?']){
        assert.equal(barIntent(text,true),undefined,text)
    }
    for(const kind of ['hum','backing','lyrics','remix']){
        assert.equal(creationPrompt(kind,['Bass'],'  请用这些歌词  '),'请用这些歌词')
    }
})
test('FlowTU bar previews billing on input and respects switching models and audio availability',async t=>{
    const original=globalThis.document
    globalThis.document={createElement:()=>new Control()}
    t.after(()=>{if(original===undefined)delete globalThis.document;else globalThis.document=original})
    const host=new Control(),life=new AbortController(),root=selector=>host.querySelector('.fa-'+selector)
    root('lock input').parentElement=new Control()
    let music='flowtu'
    const bar=createCreationBar(host,life.signal,{scoreLock:new Control(),ready:()=>bar.close(),music:()=>music})
    const caption=key=>root(key).querySelector('span').textContent
    const prompt=value=>{root('prompt').value=value;root('prompt').dispatchEvent(new Event('input'))}
    const menu=root('picker')
    root('mode').click()
    for(const id of ['hum','backing','lyrics','remix','replace','separate','extend','midi','auto']){
        assert.ok(menu.items.some(item=>item.dataset.kind===id),id)
    }
    bar.target(true,true,false) // MIDI selection
    prompt('从选区末尾续写四小节')
    assert.equal(caption('send'),'创建')
    assert.match(caption('cost'),/处理选区/)
    prompt('把哼唱做成一首完整歌曲')
    assert.equal(caption('send'),'下一步')
    assert.match(caption('cost'),/上传/)
    bar.target(true,true,true)
    assert.equal(caption('send'),'创建')
    assert.match(caption('cost'),/哼唱成歌.*Mureka.*另计费/)
    prompt('把哼唱做成一首完整歌曲 歌词：雨停了')
    assert.match(caption('cost'),/上传选区和歌词/)
    prompt('把哼唱转成 MIDI')
    assert.equal(root('cost').hidden,true)
    bar.choose('backing',['Bass'])
    assert.equal(root('part').hidden,true)
    assert.deepEqual(bar.parts,[])
    assert.match(caption('cost'),/配伴奏/)
    bar.choose('lyrics')
    assert.equal(caption('send'),'下一步')
    prompt('清爽的民谣')
    bar.choose('hum')
    assert.equal(caption('send'),'创建')
    music='lyria';bar.musicChanged()
    assert.equal(bar.mode,'hum')
    assert.match(caption('cost'),/Lyria/)
    root('mode').click()
    const hum=menu.items.find(item=>item.dataset.kind==='hum')
    assert.match(hum.title,/3–60 秒.*单旋律.*本机.*MIDI 钢琴/)
    hum.click()
    prompt(' ')
    assert.equal(root('part').hidden,true)
    assert.equal(caption('send'),'下一步')
    prompt('清爽的民谣')
    assert.equal(caption('send'),'创建')
    assert.match(caption('cost'),/本机.*MIDI 钢琴.*Lyria.*最多 6 次.*编曲与演唱.*提取音轨复核.*局部重绘/)
    bar.target(true,true,false)
    assert.equal(caption('send'),'下一步')
    assert.match(caption('cost'),/3–60 秒/)
    music='suno';bar.musicChanged()
    root('mode').click()
    assert.equal(menu.items.some(item=>item.dataset.kind==='hum'),false)
    life.abort()
})

test('Vocal choices in the workbench and bar share the actual part ID without modifying lyrics',t=>{
    const before=globalThis.document
    globalThis.document={createElement:()=>new Control()}
    t.after(()=>{if(before===undefined)delete globalThis.document;else globalThis.document=before})
    const host=new Control(),life=new AbortController(),root=selector=>host.querySelector('.fa-'+selector)
    root('lock input').parentElement=new Control()
    const bar=createCreationBar(host,life.signal,{scoreLock:new Control(),ready:()=>bar.close(),music:()=>'lyria'})
    assert.ok(instruments.includes('Vocals'))
    assert.doesNotMatch(genIcon('Vocals'),/undefined/)
    bar.target(true,true,true)
    const lyrics='柔和的女声\n歌词：窗外吹着风'
    for(const mode of ['add-part','stem']){
        bar.choose(mode)
        root('part').click()
        const vocal=root('picker').items.find(item=>item.dataset.instrument==='Vocals')
        assert.equal(vocal.dataset.studioTipTitle,actions[mode][0])
        vocal.click()
        assert.equal(bar.mode,mode)
        assert.deepEqual(bar.parts,['Vocals'])
        assert.equal(creationPrompt(mode,bar.parts,lyrics),lyrics)
        assert.equal(root('prompt').placeholder,'描述唱法，或粘贴歌词…')
        assert.equal(root('cost').hidden,true)
    }
    life.abort()
})
test('Lyria distinguishes text from reference audio and keeps part help in hover tips',t=>{
    const before=globalThis.document
    globalThis.document={createElement:()=>new Control()}
    t.after(()=>{if(before===undefined)delete globalThis.document;else globalThis.document=before})
    const host=new Control(),life=new AbortController(),root=selector=>host.querySelector('.fa-'+selector)
    root('lock input').parentElement=new Control()
    let music='lyria'
    const bar=createCreationBar(host,life.signal,{scoreLock:new Control(),ready:()=>bar.close(),music:()=>music})
    const action=id=>root('picker').items.find(item=>item.dataset.kind===id)
    bar.choose('stem')
    assert.match(root('mode').innerHTML,/生成单声部/)
    assert.match(root('mode').dataset.studioTip,/不上传音频/)
    bar.target(true,true,false) // MIDI selection
    assert.equal(root('mode').dataset.studioTipTitle,'添加并提取声部')
    root('mode').click()
    assert.equal(action('add-part').querySelector('span').textContent,'添加声部')
    bar.target(true,true,true)
    assert.equal(action('stem'),undefined)
    assert.equal(action('isolate'),undefined)
    assert.ok(action('separate'))
    for(const b of [root('mode'),root('send')]){
        assert.equal(b.dataset.studioTipTitle,'添加并提取声部')
        assert.match(b.dataset.studioTip,/2 次.*按次计费.*添加声部/)
        assert.equal(b.title,'')
    }
    assert.equal(root('cost').hidden,true)
    action('add-part').click()
    assert.deepEqual(root('picker').items.filter(b=>b.dataset.subaction).map(b=>b.dataset.subaction),['add-part','stem'])
    assert.match(root('send').dataset.studioTip,/完整混音.*默认静音/)
    bar.busy(true)
    bar.progress('正在处理')
    assert.equal(root('cost').hidden,false)
    assert.equal(root('send').dataset.studioTip,undefined)
    bar.busy(false)
    assert.equal(root('cost').hidden,true)
    music='mureka'
    bar.target(false,true,false)
    bar.choose('stem')
    assert.match(root('mode').innerHTML,/新增声部/)
    assert.equal(root('send').dataset.studioTip,undefined)
    assert.equal(root('mode').dataset.studioTip,undefined)
    life.abort()
})

test('The shared slots and their subactions keep the Lyria tools, with distinct Mureka aliases',()=>{
    const actionsInMenu=new Set()
    for(const [slot] of musicSlots){
        const action=slotAction(slot,'lyria')
        if(!action)continue
        actionsInMenu.add(action)
        for(const [id] of partActions(action,'lyria'))actionsInMenu.add(id)
    }
    for(const id of Object.keys(actions))assert.ok(actionsInMenu.has(id),id)
    assert.equal(slotAction('remix','mureka'),'edit')
    assert.equal(slotAction('edit','mureka'),undefined)
    assert.equal(slotAction('lyrics','mureka'),'replace')
    assert.equal(slotAction('replace','mureka'),undefined)
    assert.equal(slotAction('add-part','mureka'),'stem')
    assert.deepEqual(partActions('stem','mureka').map(([id])=>id),['stem','backing'])
})
test('Lengthening a song routes to extend and only whole-source free edits grow automatically',()=>{
    for(const prompt of ['延长歌曲','把这首歌延长一点'])assert.equal(detectLyriaAction(prompt),'extend',prompt)
    assert.equal(editHasTail('edit',117.48,40.248,0,40.248),true)
    assert.equal(editHasTail('edit',117.48,40.248,0,117.48),false)
    assert.equal(editHasTail('edit',117.48,40.248,10,40.248),false)
    assert.equal(editHasTail('replace',117.48,40.248,0,40.248),false)
    assert.equal(editHasTail('edit',40.25,40.248,0,40.248),false)
})

test('Both menus omit other models and keep each original task reachable once',()=>{
    const byModel={
        flowtu:['song-gen','hum','backing','extend','lyrics','replace','add-part','separate','inspire','arrange','remix','edit','sample','swap'],
        lyria:['song-gen','hum','extend','lyrics','replace','add-part','separate','inspire','arrange','edit','sample','swap'],
        mureka:['song-gen','arrange','extend','replace','stem','separate','inspire','edit']
    }
    for(const [provider,expected] of Object.entries(byModel)){
        const items=musicMenu(provider)
        assert.deepEqual(items.map(item=>item.action),expected)
        assert.ok(items.every(item=>!item.title.includes('切换')))
        assert.equal(new Set(items.map(item=>item.action)).size,items.length)
    }
    assert.deepEqual(musicMenu('mureka').filter(item=>item.action==='edit').map(item=>item.slot),['remix'])
    assert.deepEqual(musicMenu('mureka').filter(item=>item.action==='replace').map(item=>item.slot),['lyrics'])
})
