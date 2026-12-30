import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {buildSync} from 'esbuild'

const require=createRequire(import.meta.url)
const chromium=(()=>{try{return require('playwright').chromium}catch{try{return createRequire(process.execPath)('playwright').chromium}catch{return null}}})()
const executablePath=[process.env.CHROME_BIN,chromium?.executablePath(),'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p=>p&&existsSync(p))

test('Timeline clicks clear work areas while drags, clip tools and explicit presets remain usable',{
    skip:!chromium||!executablePath?'Requires Playwright and Chromium':false,timeout:30000
},async t=>{
    const outputs=buildSync({
        entryPoints:[fileURLToPath(new URL('./timeline-selection.fixture.ts',import.meta.url))],
        bundle:true,write:false,outfile:'timeline.js',target:'esnext',define:{'import.meta.env':'{}'},
        loader:{'.sass':'empty','.scss':'empty','.svg':'text'},logLevel:'silent'
    }).outputFiles
    const browser=await chromium.launch({executablePath,args:['--disable-background-networking','--mute-audio']})
    t.after(()=>browser.close())
    const page=await browser.newPage({locale:'zh-CN',viewport:{width:1280,height:720},serviceWorkers:'block'})
    page.setDefaultTimeout(4000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    // The isolated page supplies a local storage origin. Nothing leaves the test.
    const url='https://timeline.invalid/'
    await page.route('**/*',route=>{
        const path=route.request().url().slice(url.length).split('?')[0]
        if(!path)return route.fulfill({body:'<!doctype html><div class="ft-simple"></div>',contentType:'text/html'})
        if(!['index.html','lab.css','dock.css','grid.js','lab.js','studio-clip.js'].includes(path))return route.abort()
        return route.fulfill({path:fileURLToPath(new URL('../public/tempo-editor/'+path,import.meta.url))})
    })
    await page.goto(url)
    await page.addScriptTag({url:url+'grid.js'})
    await page.context().setOffline(true)
    await page.addStyleTag({content:outputs.find(o=>o.path.endsWith('.css')).text+
        ' .ft-simple{display:block!important;width:1280px;height:720px}'})
    await page.addScriptTag({content:outputs.find(o=>o.path.endsWith('.js')).text})
    assert.deepEqual(errors,[],'timeline fixture startup')
    const state=()=>page.evaluate(()=>window.state())
    await page.waitForSelector('.ft-st-empty')
    const assertClear=async label=>{
        const s=await state()
        assert.equal(s.explicit,false,label);assert.equal(s.any,false,label)
        assert.equal(s.selected,0,label)
        assert.equal(s.selection.end,s.selection.start,label)
        assert.equal(s.selection.clipId,undefined,label)
        assert.equal(s.selection.placement,undefined,label)
        assert.equal(s.band,undefined,label)
        assert.equal(s.cap,false,label)
        return s.pos
    }
    const gesture=async (target,from,to,button='left')=>{
        const bounds=await page.locator('.ft-st-'+target).boundingBox()
        const x=pos=>Math.round(bounds.x+bounds.width*pos)
        const y=Math.round(bounds.y+bounds.height*.55)
        await page.mouse.move(x(from),y)
        await page.mouse.down({button})
        if(to!==undefined)await page.mouse.move(x(to),y,{steps:5})
        await page.mouse.up({button})
    }
    const drag=async (target,from,to,kind)=>{
        await gesture(target,from,to)
        const s=await state()
        assert.ok(s.explicit && s.any && s.cap && s.selection.end>s.selection.start)
        assert.equal(s.band,kind)
    }
    assert.equal(await assertClear('empty project'),0)
    const menu=page.locator('.ft-st-popover')
    const globals=page.getByRole('button',{name:'轨道自动化',exact:true})
    const toggle=async name=>{
        await globals.click()
        await menu.getByText(name).click()
    }
    assert.equal(await page.locator('.ft-st-rhythm').count(),0)
    assert.equal(await page.locator('.ft-st-tempo').count(),1)
    assert.equal(await globals.isEnabled(),true)
    await toggle('显示拍号轨')
    await page.locator('.ft-st-meter .ft-st-guide-label').click()
    await menu.locator('input').fill('3/4')
    await menu.getByText('隐藏拍号轨').click()
    assert.equal(await page.locator('.ft-st-meter').count(),0)
    await page.locator('.ft-st-globals').click()
    await menu.getByText('显示拍号轨').click()
    assert.equal(await page.locator('.ft-st-meter-reading').innerText(),'4/4')
    const gridTimes=()=>page.evaluate(()=>window.gridTimes())
    const originalTimes=await gridTimes()
    for(const [key,name] of [['bar','小节记号'],['beat','节拍记号']]){
        await toggle('显示'+name)
        const lane=page.locator('.ft-st-'+key)
        assert.equal(await lane.locator('.ft-st-guide-name').innerText(),name)
        const b=await lane.locator('.ft-st-guide-body').boundingBox()
        const y=b.y+b.height/2,x=Math.round(b.x+b.width*.244)
        await page.mouse.dblclick(x,y)
        const mark=lane.locator('.ft-st-grid-point.manual')
        assert.equal(await mark.count(),1)
        await page.mouse.move(x+3,y)
        await page.mouse.down()
        await page.mouse.move(x+29,y,{steps:4})
        await page.mouse.up()
        assert.ok(Math.abs((await mark.boundingBox()).x-x-26)<2)
        await toggle('隐藏'+name)
        assert.equal(await lane.count(),0)
        await toggle('显示'+name)
        await mark.click()
        await page.keyboard.press('Delete')
        assert.equal(await mark.count(),0)
        await page.evaluate(()=>window.undoMark())
        assert.equal(await mark.count(),1)
        await page.evaluate(()=>window.redoMark())
        assert.equal(await mark.count(),0)
        await toggle('隐藏'+name)
    }
    // Real dock, offset by two seconds: the upper lanes change the project,
    // whereas commands originating in the dock only change its preview.
    await toggle('显示小节记号')
    await toggle('显示节拍记号')
    const body=page.locator('.ft-st-bar .ft-st-guide-body')
    const bounds=await body.boundingBox()
    let extent=originalTimes[1]*40
    const xAt=time=>bounds.x+time*bounds.width/extent
    const yAt=async key=>(await page.locator('.ft-st-'+key+' .ft-st-guide-body').boundingBox()).y+12
    const barY=await yAt('bar'),beatY=await yAt('beat')
    await page.mouse.dblclick(xAt(5.37),barY)
    const frame=await page.evaluateHandle(async()=>{
        const frame=document.createElement('iframe')
        frame.style.cssText='position:absolute;top:800px;left:0;width:1100px;height:740px'
        frame.src='/index.html?edit=model'
        await new Promise(resolve=>{frame.onload=resolve;document.body.append(frame)})
        const beats=Array.from({length:16},(_,i)=>i/2)
        window.editor=frame.contentWindow.connectTempoClip({
            track:{id:'offset',name:'offset',duration:8,peaks:[0,0],peakStep:8},url:'',offset:0,
            rhythm:window.clipRhythm(),ready:()=>{},
            detect:async()=>({key:'test',meter:[4,4],result:{beats,downbeats:[0,2,4,6],bpm:120,
                tempos:[{time:0,bpm:120}],meters:[{time:0,numerator:4,denominator:4,beatQuarters:1}]}}),
            projectGrid:window.clipGrid()})
        let pending=false
        window.follow=window.followGrid(()=>{
            if(pending)return
            pending=true
            queueMicrotask(()=>{pending=false;window.editor.syncProject(window.clipGrid())})
        })
        return frame
    })
    const snapshot=()=>page.evaluate(()=>window.editor.snapshot())
    assert.equal(await snapshot(),null)
    assert.ok(Math.abs((await gridTimes())[12]-5.37)<.025)
    const activeBar=page.locator('.ft-st-bar .manual')
    await activeBar.click({button:'right'})
    await menu.getByText('删除小节记号').click()
    assert.equal(await activeBar.count(),0)
    assert.ok((await gridTimes()).every((s,i)=>Math.abs(s-originalTimes[i])<.001))
    await page.mouse.dblclick(xAt(6.33),barY)
    assert.ok(Math.abs((await gridTimes())[16]-6.33)<.025)
    extent-=2
    await page.mouse.dblclick(xAt(6.33),beatY)
    const activeBeat=page.locator('.ft-st-beat .manual')
    assert.equal(await activeBeat.count(),1)
    await page.mouse.move(xAt(6.33)+3,barY)
    await page.mouse.down()
    await page.mouse.move(xAt(6.83)+3,barY,{steps:4})
    await page.mouse.up()
    assert.ok(Math.abs((await activeBeat.boundingBox()).x-xAt(6.83))<2)
    const afterMove=await gridTimes()
    assert.ok(Math.abs(afterMove[16]-6.83)<.025)
    assert.ok(Math.abs(afterMove[20]-8)<.001)
    await frame.evaluate(f=>f.contentWindow.addAt('beats',5.25))
    assert.equal(await activeBeat.count(),2)
    await frame.evaluate(f=>f.contentWindow.applyHistory(true))
    assert.equal(await activeBeat.count(),1)
    await page.evaluate(()=>window.undoMark())
    assert.equal(await activeBeat.count(),2)
    await page.evaluate(()=>window.redoMark())
    assert.equal(await activeBeat.count(),1)
    await frame.evaluate(f=>f.contentDocument.getElementById('detect').onclick())
    assert.match(await frame.evaluate(f=>f.contentDocument.getElementById('state').textContent),/检测完成/)
    assert.deepEqual((await snapshot()).downbeats,[0,2,4,6])
    await frame.evaluate(f=>f.contentWindow.applyHistory(true))
    assert.ok(await page.evaluate(()=>window.clipGrid().downbeats.some(s=>Math.abs(s-4.83)<.025)))
    assert.equal(await activeBar.count(),1)
    assert.deepEqual(await gridTimes(),afterMove)
    await frame.evaluate(f=>{window.follow.terminate();window.editor.dispose();f.remove()})
    assert.equal(await activeBar.count(),1)
    assert.equal(await activeBeat.count(),1)
    assert.ok(Math.abs((await activeBar.boundingBox()).x-xAt(6.83))<2)
    assert.ok(Math.abs((await activeBeat.boundingBox()).x-xAt(6.83))<2)
    await activeBeat.click({button:'right'})
    await menu.getByText('删除节拍记号').click()
    await activeBar.click({button:'right'})
    await menu.getByText('删除小节记号').click()
    assert.ok((await gridTimes()).every((s,i)=>Math.abs(s-originalTimes[i])<.001))
    extent+=2
    // An incomplete bar stays put until the fourth point is supplied.
    await page.mouse.click(xAt(4.5)+1,beatY,{button:'right'})
    await menu.getByText('删除节拍记号').click()
    const incomplete=await gridTimes()
    assert.ok(incomplete.every((s,i)=>Math.abs(s-originalTimes[i])<.001))
    await page.mouse.dblclick(xAt(4.63),beatY)
    const fitted=await gridTimes()
    assert.ok(Math.abs(fitted[9]-4.63)<.025)
    assert.ok(fitted.every((s,i)=>i===9||Math.abs(s-originalTimes[i])<.001))
    await page.evaluate(()=>window.undoMark())
    assert.deepEqual(await gridTimes(),incomplete)
    await page.evaluate(()=>window.undoMark())
    // Dragging a generated beat retimes its neighbours without an open dock.
    const beatPoint=page.locator('.ft-st-beat .ft-st-grid-point').nth(9)
    const beatBox=await beatPoint.boundingBox()
    await page.mouse.move(beatBox.x+2,beatY)
    await page.mouse.down()
    await page.mouse.move(beatBox.x+9,beatY,{steps:3})
    await page.mouse.up()
    const shifted=await gridTimes()
    assert.ok(shifted[9]>4.6&&shifted[9]<4.7)
    assert.ok(shifted.every((s,i)=>i===9||Math.abs(s-originalTimes[i])<.001))
    await page.evaluate(()=>window.undoMark())
    // Adding a bar before a 3/4 change must keep that change at 8 seconds.
    const meterBounds=await page.locator('.ft-st-meter .ft-st-guide-body').boundingBox()
    await page.mouse.dblclick(xAt(8.1),meterBounds.y+10)
    await menu.locator('input').fill('3/4')
    await menu.locator('input').press('Enter')
    const meterPoint=page.locator('.ft-st-meter .ft-st-grid-point').last()
    assert.equal(await meterPoint.innerText(),'3/4')
    await page.mouse.dblclick(xAt(5.23),barY)
    const mixed=await page.evaluate(()=>window.clipGrid())
    assert.equal(mixed.meters.at(-1).numerator,3)
    assert.ok(Math.abs(mixed.meters.at(-1).time-6)<.001)
    assert.ok(mixed.downbeats.some(s=>Math.abs(s-3.23)<.025))
    assert.ok(mixed.downbeats.some(s=>Math.abs(s-7.5)<.001))
    await page.evaluate(()=>window.undoMark())
    await page.evaluate(()=>window.undoMark())
    await toggle('隐藏小节记号')
    await toggle('隐藏节拍记号')
    await gesture('empty',.3)
    const first=await assertClear('first click')
    assert.ok(first>0)
    await drag('empty',.35,.65,'footer')
    await gesture('axis',.2)
    assert.ok(await assertClear('ruler clears footer')<first)
    await page.evaluate(()=>window.insert())
    await page.waitForSelector('.ft-st-lane')
    await toggle('显示自动化')
    assert.equal(await page.locator('.ft-st-auto-label').count(),1)
    await toggle('隐藏自动化')
    assert.equal(await page.locator('.ft-st-auto-label').count(),0)
    await gesture('clip',.3)
    const focus=await state()
    assert.equal(focus.selected,1)
    assert.ok(focus.selection.clipId && !focus.explicit && !focus.cap && !focus.band)
    assert.equal(focus.selection.end-focus.selection.start,6)
    await gesture('lane',.6)
    assert.ok(await assertClear('lane clears clip')>first)
    await drag('clip',.25,.65,'edit')
    await gesture('empty',.8)
    await assertClear('footer clears clip range')
    await drag('axis',.35,.12,'global')
    // A control on the track header must not consume the selection.
    await page.locator('.ft-st-switch[aria-label$=" · Mute"]').click()
    assert.equal((await state()).band,'global')
    await gesture('lane',.7)
    await assertClear('lane clears global range')
    await drag('lane',.6,.82,'insert')
    await page.evaluate(()=>window.record(true))
    await gesture('axis',.65)
    assert.equal((await state()).band,'insert','punch recording keeps its locators')
    await page.evaluate(()=>window.record(false))
    await gesture('axis',.65)
    await assertClear('ruler clears lane range')
    await gesture('lane',.65,undefined,'right')
    await assertClear('opening the blank menu')
    await page.locator('.ft-st-popover button').first().click()
    assert.equal((await state()).band,'insert')
    await page.evaluate(()=>window.snap())
    await gesture('lane',.61,.63)
    await assertClear('zero width snapped drag')
    await gesture('clip',.4)
    await gesture('clip',.4)
    assert.equal((await state()).action,'edit-notes')
    assert.equal((await state()).explicit,false)
    await gesture('axis',.7)
    await assertClear('ruler clears clip focus')
    assert.deepEqual(errors,[])
})
