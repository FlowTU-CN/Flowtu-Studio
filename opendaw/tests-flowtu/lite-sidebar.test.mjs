import assert from 'node:assert/strict'
import {mkdtempSync, realpathSync, rmSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {fileURLToPath, pathToFileURL} from 'node:url'

test('Lite sidebar resizes, cancels and remembers the preferred width across layout changes', async t => {
    const require = createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json', import.meta.url))))
    const directory = mkdtempSync(join(tmpdir(), 'flowtu-sidebar-'))
    t.after(() => rmSync(directory, {recursive:true, force:true}))
    const outfile = join(directory, 'sidebar.mjs')
    require('esbuild').buildSync({
        entryPoints: [fileURLToPath(new URL('../src/flowtu/LiteSidebarSplit.ts', import.meta.url))],
        outfile, bundle:true, platform:'node', format:'esm'
    })
    const {installLiteSidebarSplit} = await import(pathToFileURL(outfile))
    let grip, resized
    class Grip extends EventTarget {
        attributes = new Map()
        offsetWidth = 9
        setAttribute(k,v) {this.attributes.set(k,v)}
        hasAttribute(k) {return this.attributes.has(k)}
        focus() {}
        setPointerCapture(id) {this.capture = id}
        releasePointerCapture() {this.capture = undefined}
        remove() {this.removed = true}
        pointer(type, clientX) {
            this.dispatchEvent(Object.assign(new Event(type), {clientX, pointerId:1, buttons:1, isPrimary:true}))
        }
    }
    const storage = new Map(), vars = new Map()
    Object.assign(globalThis, {
        HTMLElement:Grip, Element:Grip, self:new EventTarget(), document:{createElement:() => new Grip()},
        localStorage:{getItem:k => storage.get(k), setItem:(k,v) => storage.set(k,v), removeItem:k => storage.delete(k)},
        ResizeObserver:class {constructor(fn){this.callback = fn} observe(){resized = this.callback} disconnect(){resized = undefined}}
    })
    const rail = {offsetWidth:48, after:el => grip = el}
    const layout = {clientWidth:1500, style:{setProperty:(k,v) => vars.set(k,v), removeProperty:k => vars.delete(k)}}
    const direction = {id:'direction', get offsetWidth(){return parseFloat(vars.get('--ft-lite-sidebar-width')) || 300}}
    const key = key => grip.onkeydown({key, preventDefault(){}, stopPropagation(){}})
    const split = installLiteSidebarSplit(layout, rail)
    split.sync(direction)
    assert.equal(grip.ariaValueNow, '300')
    grip.pointer('pointerdown', 350)
    grip.pointer('pointermove', 490)
    assert.equal(direction.offsetWidth, 440)
    grip.pointer('pointerup', 490)
    layout.clientWidth = 940
    resized()
    assert.equal(direction.offsetWidth, 940 - 48 - 9 - 560)
    layout.clientWidth = 1500
    resized()
    assert.equal(direction.offsetWidth, 440)
    grip.pointer('pointerdown', 490)
    grip.pointer('pointermove', 0)
    assert.equal(grip.ariaValueNow, grip.ariaValueMin)
    split.sync(undefined)
    assert.equal(grip.hidden, true)
    assert.equal(resized, undefined)
    assert.equal(grip.capture, undefined)
    split.sync({...direction, id:'analysis'})
    assert.equal(grip.attributes.get('aria-controls'), 'analysis')
    assert.equal(direction.offsetWidth, 440)
    key('ArrowLeft')
    assert.equal(direction.offsetWidth, 432)
    split.dispose()
    assert.ok(grip.removed && !resized && !vars.size)
    const restored = installLiteSidebarSplit(layout, rail)
    restored.sync(direction)
    assert.equal(direction.offsetWidth, 432)
    key('Home')
    assert.equal(direction.offsetWidth, 300)
    assert.equal(storage.size, 0)
    grip.pointer('pointerdown', 350)
    grip.pointer('pointermove', 1200)
    grip.pointer('pointerup', 1200)
    assert.equal(grip.ariaValueNow, grip.ariaValueMax)
    grip.ondblclick()
    assert.equal(direction.offsetWidth, 300)
    restored.dispose()
})
