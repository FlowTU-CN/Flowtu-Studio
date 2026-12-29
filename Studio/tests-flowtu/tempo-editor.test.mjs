import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

const require=createRequire(import.meta.url)
const chromium=(()=>{try{return require('playwright').chromium}catch{return null}})()
const executablePath=[process.env.CHROME_BIN,chromium?.executablePath(),'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p=>p&&existsSync(p))

const browserTest={skip:!chromium||!executablePath?'Requires Playwright and Chromium':false,timeout:20000}
async function editorPage(t){
    const browser=await chromium.launch({executablePath,args:['--disable-background-networking','--mute-audio']})
    t.after(()=>browser.close())
    const page=await browser.newPage({viewport:{width:1320,height:950},serviceWorkers:'block'})
    const errors=[]
    page.on('pageerror',err=>errors.push(err.message))
    const origin='https://tempo.invalid/'
    await page.route('**/*',route=>{
        const file=route.request().url().slice(origin.length).split('?')[0].replace(/^tempo-editor\//,'')
        if(!['index.html','grid.js','lab.js','studio-clip.js','lab.css','dock.css'].includes(file))return route.abort()
        return route.fulfill({path:fileURLToPath(new URL('../public/tempo-editor/'+file,import.meta.url))})
    })
    return {page,errors,origin}
}

test('Clip grid starts on the current project, edits waveform boundaries offline and switches only on successful detection',browserTest,async t=>{
    const {page,errors,origin}=await editorPage(t)
    await page.addInitScript(()=>{
        // Reopen a workspace that used to hide the actual bar lines.
        if(!localStorage.getItem('tempo-lab:wave-layout'))
            localStorage.setItem('tempo-lab:wave-layout',JSON.stringify({bars:false,gridStyle:'dashed'}))
    })
    const open=async()=>{
        await page.goto(origin+'index.html')
        await page.evaluate(()=>{
            // Starts mid-bar, then changes from 4/4 to 3/4 at 60 BPM.
            const projectGrid={bpm:120,beats:[.25,.75,1.25,2.25,3.25,4.25,5.25,6.25],
                downbeats:[1.25,4.25],firstBeat:3,firstBar:7,leadTicks:480,nextBeatTime:7.25,
                tempos:[{time:0,bpm:120},{time:1.25,bpm:60}],
                meters:[{time:0,numerator:4,denominator:4,beatQuarters:1,groups:[1,1,1,1]},
                    {time:1.25,numerator:3,denominator:4,beatQuarters:1,groups:[1,1,1]}]}
            window.calls=0
            window.editor=window.connectTempoClip({
                track:{id:'test',name:'test',duration:7.25,peaks:[0,0],peakStep:7.25},url:'',offset:0,projectGrid,
                ready:ok=>window.ready=ok,
                detect:async()=>{
                    if(++window.calls===1)throw Error('offline')
                    return {key:'detected',result:{detector:'fixture',bpm:90,beats:[0,2/3,4/3,2,8/3,10/3],
                        downbeats:[0,2],meters:[{time:0,numerator:3,denominator:4}],tempos:[{time:0,bpm:90}]}}
                }
            })
        })
    }
    const read=()=>page.evaluate(()=>({snapshot:window.editor.snapshot(),ready:window.ready,calls:window.calls}))
    const wave=page.locator('#c-audio')
    const checkBarLines=async(visible=true)=>{
        const lines=await wave.evaluate(async canvas=>{
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
            const ctx=canvas.getContext('2d')
            return [1.25,4.25].map(t=>{
                const x=Math.floor(canvas.width*t/7.25)
                const pixels=ctx.getImageData(x,Math.floor(canvas.height*.35),1,Math.floor(canvas.height*.45)).data
                for(let i=0;i<pixels.length;i+=4){
                    if(pixels[i]>100 || pixels[i+1]<220 || pixels[i+2]<150)return false
                }
                return true
            })
        })
        assert.deepEqual(lines,[visible,visible],'the waveform downbeat switch controls both solid green lines')
    }
    const click=async time=>{
        const b=await wave.boundingBox()
        await wave.click({position:{x:b.width*time/7.25,y:b.height*.6}})
    }
    await open()
    assert.equal(await page.locator('#gridStyle').inputValue(),'dashed')
    await checkBarLines()
    assert.deepEqual(await read(),{snapshot:null,ready:true,calls:0})
    const forWarp=()=>page.evaluate(()=>window.editor.snapshot({warp:true}))
    const initialWarp=await forWarp()
    assert.equal(initialWarp.keepProjectLength,true)
    assert.equal(initialWarp.projectLead,480)
    assert.deepEqual(initialWarp.beats,[.25,.75,1.25,2.25,3.25,4.25,5.25,6.25])
    assert.deepEqual(initialWarp.beatLengths,Array(8).fill(1))
    assert.equal((await read()).calls,0)
    assert.equal(await page.locator('#count-beats').innerText(),'8 拍')
    assert.equal(await page.locator('#detectLabel').innerText(),'检测节奏')
    const grid=page.locator('#c-grid')
    const gridGesture=async(from,to,canvas=grid,cursor='ew-resize')=>{
        await canvas.scrollIntoViewIfNeeded()
        const b=await canvas.boundingBox()
        const x=time=>b.x+time*b.width/7.25,y=b.y+b.height*.55
        if(to===undefined)return page.mouse.dblclick(x(from),y)
        await page.mouse.move(x(from),y)
        assert.equal(await canvas.evaluate(e=>e.style.cursor),cursor)
        await page.mouse.down()
        await page.mouse.move(x(to),y,{steps:6})
        await page.mouse.up()
    }
    const inputs=()=>page.evaluate(()=>({beats:edited.beats.map(p=>p.time),bars:barMarkers.map(p=>p.time)}))
    const undo=()=>page.keyboard.press('Control+z')
    const before=await inputs()
    await gridGesture(4.25,4.55)
    const dragged=(await read()).snapshot
    assert.equal(dragged.keepProjectLength,false)
    assert.deepEqual(await forWarp(),dragged)
    assert.equal(dragged.downbeats.length,2)
    assert.ok(Math.abs(dragged.downbeats[1]-4.55)<.012)
    assert.equal(dragged.downbeats[0],1.25)
    assert.equal((await inputs()).beats[5],dragged.downbeats[1])
    assert.deepEqual((await inputs()).bars,dragged.downbeats)
    await undo()
    assert.deepEqual(await inputs(),before)
    const selection=page.locator('#selectionTools')
    // At ten pixels per bar a fixed six-pixel hit radius would swallow every drag.
    assert.deepEqual(await page.evaluate(()=>[1.25,2.75,4.25].map(t=>waveBarAt(t,24)?.time??null)),[1.25,null,4.25])
    await gridGesture(2.6,3.45,wave,'text')
    assert.equal(await selection.isVisible(),true)
    assert.equal((await read()).snapshot,null)
    await gridGesture(4.25,4.55,wave)
    assert.equal(await selection.isVisible(),false)
    assert.deepEqual((await read()).snapshot,dragged,'waveform and grid drags must produce the same calibration')
    assert.equal((await inputs()).beats[5],dragged.downbeats[1])
    await undo()
    assert.deepEqual(await inputs(),before)
    await gridGesture(4.25,.5)
    assert.deepEqual(await inputs(),before,'cannot cross the previous bar')
    await gridGesture(3)
    const added=(await read()).snapshot
    assert.equal(added.downbeats.length,3)
    assert.ok(Math.abs(added.downbeats[1]-3)<.012)
    assert.deepEqual((await inputs()).beats,before.beats,'double-click creates a bar, never a beat')
    await gridGesture(3,2.75)
    assert.ok(Math.abs((await read()).snapshot.downbeats[1]-2.75)<.012)
    assert.deepEqual((await inputs()).beats,before.beats,'a free boundary must not take an unrelated beat')
    await page.keyboard.press('Delete')
    assert.equal((await read()).snapshot,null)
    await page.locator('#gridPlacement').selectOption('below')
    await checkBarLines()
    const barToggle=page.getByRole('button',{name:'小节头标线'})
    assert.equal(await barToggle.getAttribute('aria-pressed'),'true')
    await barToggle.click()
    await checkBarLines(false)
    await gridGesture(4.25,4.55,wave,'text')
    assert.equal(await selection.isVisible(),true,'hidden lines must not intercept waveform selections')
    assert.deepEqual(await inputs(),before)
    await page.keyboard.press('Escape')
    await barToggle.click()
    await checkBarLines()
    await gridGesture(4.25,4.55,wave)
    assert.deepEqual((await read()).snapshot,dragged)
    await undo()
    await gridGesture(4.25,4.05)
    assert.ok(Math.abs((await read()).snapshot.downbeats[1]-4.05)<.012)
    await undo()
    await page.locator('#gridStyle').selectOption('solid')
    await page.locator('#gridPlacement').selectOption('overlay')
    await page.locator('#rawTab').click()
    await gridGesture(3)
    assert.deepEqual(await inputs(),before)
    await page.locator('#editedTab').click()
    await page.locator('#audioOnly').click()
    await checkBarLines()
    await click(4.25)
    assert.match(await page.locator('#markerPanel').innerText(),/删除小节线 · 合并第 8、9 小节/)
    await page.keyboard.press('Delete')
    const merged=await read()
    assert.deepEqual(merged.snapshot.downbeats,[1.25])
    assert.deepEqual(merged.snapshot.beats,[.25,.75,1.25,3.25,5.25])
    assert.equal(merged.snapshot.projectLead,480)
    await page.keyboard.press('Control+z')
    assert.equal((await read()).snapshot,null)
    await click(4.25)
    await page.keyboard.press('Backspace')
    assert.deepEqual(await read(),merged)
    await open()
    assert.deepEqual(await read(),{snapshot:null,ready:true,calls:0})
    await click(4.25)
    await page.getByRole('button',{name:/删除小节线/}).click()
    await page.locator('#detect').click()
    assert.deepEqual(await read(),{...merged,calls:1})
    await page.locator('#detect').click()
    assert.equal(await page.locator('#rawTab').innerText(),'模型原始')
    assert.equal((await read()).snapshot.bpm,90)
    // Project edits must replace the viewed grid without uploading audio or
    // erasing the unapplied detection. The original draft remains recoverable.
    await page.evaluate(()=>window.editor.syncProject({
        bpm:96,beats:Array.from({length:12},(_,i)=>i*.625),downbeats:[0,1.875,3.75,5.625],
        firstBeat:1,firstBar:1,leadTicks:0,nextBeatTime:7.5,tempos:[{time:0,bpm:96}],
        meters:[{time:0,numerator:3,denominator:4,beatQuarters:1,groups:[1,1,1]}]
    }))
    assert.deepEqual(await read(),{snapshot:null,ready:true,calls:2})
    assert.deepEqual((await forWarp()).downbeats,[0,1.875,3.75,5.625])
    await page.getByRole('button',{name:'恢复草稿'}).click()
    assert.equal((await read()).snapshot.bpm,90)
    await page.evaluate(()=>window.editor.syncProject({
        bpm:98,beats:Array.from({length:12},(_,i)=>i*.625),downbeats:[0,2.5,5],
        firstBeat:1,firstBar:1,leadTicks:0,nextBeatTime:7.5,
        tempos:[98,96.77,100,93.75,150,98].map((bpm,time)=>({time,bpm})),
        meters:[{time:0,numerator:4,denominator:4,beatQuarters:1,groups:[1,1,1,1]}]
    }))
    if(await page.locator('#showAllTracks').isEnabled())await page.locator('#showAllTracks').click()
    await page.locator('#tempoView').selectOption('input')
    const ranges=page.locator('#tempoActions select')
    const speeds=()=>page.evaluate(()=>edited.tempos.map(t=>t.bpm))
    await ranges.locator('option').nth(2).waitFor({state:'attached'})
    assert.equal(await ranges.locator('option').count(),3)
    await ranges.selectOption({index:0})
    await page.locator('#tempoActions [data-factor="2"]').click()
    assert.deepEqual(await speeds(),[196,193.54,200,187.5,150,98])
    await page.locator('#tempoActions [data-factor=".5"]').click()
    assert.deepEqual(await speeds(),[98,96.77,100,93.75,150,98])
    await ranges.selectOption({index:1})
    await page.locator('#tempoActions input').fill('2/3')
    await page.locator('#tempoActions form button').click()
    assert.deepEqual(await speeds(),[98,96.77,100,93.75,100,98])
    await undo()
    assert.deepEqual(await speeds(),[98,96.77,100,93.75,150,98])
    assert.deepEqual(errors,[])
})

test('Warp commits the current grid on one click and the follow button ignores the Warp target',browserTest,async t=>{
    const {page,errors,origin}=await editorPage(t)
    const {outputFiles}=await require('esbuild').build({
        entryPoints:[fileURLToPath(new URL('../src/flowtu/analysis/tempo-grid-editor.js',import.meta.url))],
        define:{'import.meta.env.BASE_URL':'"/"'},write:false,format:'esm'
    })
    await page.route(origin+'dock',route=>route.fulfill({contentType:'text/html',body:'<main></main>'}))
    await page.route(origin+'dock.js',route=>route.fulfill({contentType:'text/javascript',body:outputFiles[0].text}))
    const warp=page.getByRole('button',{name:'Warp',exact:true})
    const target=page.getByLabel('Warp 目标 BPM')
    const follow=page.getByRole('button',{name:'轨道设置应用到工程'})
    const calls=()=>page.evaluate(()=>window.commits)
    for(const action of [warp,follow]){
        await page.goto(origin+'dock')
        await page.evaluate(async()=>{
            const {openTempoGrid}=await import('/dock.js')
            const grid={bpm:120,beats:[0,.5,1,1.5,2,2.5,3,3.5],downbeats:[0,2],firstBeat:1,firstBar:1,
                leadTicks:0,nextBeatTime:4,tempos:[{time:0,bpm:120}],
                meters:[{time:0,numerator:4,denominator:4,beatQuarters:1,groups:[1,1,1,1]}]}
            window.commits=[]
            await openTempoGrid({
                panel:document.querySelector('main'),projectGrid:grid,lastBpm:120,regionId:'clip',name:'clip',offset:0,
                audio:{sampleRate:8000,numberOfFrames:32000,frames:[new Float32Array(32000)]},wav:new ArrayBuffer(32),
                signal:new AbortController().signal,check(){},lock(){},
                detect:async()=>({...grid,beats:[0,.5,1,1.5,2.1,2.5,3,3.5],downbeats:[0,2.1]}),
                commit:async(snapshot,bpm)=>{window.commits.push([bpm,snapshot.downbeats]);return bpm?5:4}
            })
        })
        await warp.click()
        assert.match(await page.locator('output').innerText(),/工程已是目标速度/)
        await target.fill('96')
        assert.equal(await follow.isDisabled(),true)
        assert.deepEqual(await calls(),[])
        await page.frameLocator('iframe').locator('#detect').click()
        await target.fill('301')
        assert.equal(await warp.isDisabled(),true)
        assert.equal(await follow.isEnabled(),true)
        if(action===warp)await target.fill('96')
        await action.click()
        assert.deepEqual(await calls(),[[action===warp?96:null,[0,2.1]]])
        assert.equal(await warp.isDisabled(),true)
        assert.equal(await follow.isDisabled(),true)
    }
    assert.deepEqual(errors,[])
})
