import assert from 'node:assert/strict'
import {DefaultObservableValue, Terminator} from '@opendaw/lib-std'
import {ResourceBrowser} from '../src/ui/browse/ResourceBrowser'
import {AssetLocation, defaultLibraryLocation} from '../src/ui/browse/AssetLocation'
import {OpenPresetAPI} from '../src/opendaw-api/OpenPresetAPI'
import {setStudioLanguage, tr} from '../src/flowtu/studio-language'

class El {
    children: El[] = []
    style = {}
    classList = {add(){}}
    parent?: El
    handler?: () => void
    set onclick(fn: () => void) {this.handler = fn}
    constructor(readonly tag: string, readonly value = '') {}
    setAttribute() {}
    append(child: El) {
        if (child.parent) child.parent.children = child.parent.children.filter(el => el !== child)
        this.children.push(child)
        child.parent = this
    }
    replaceChildren() {this.children = []}
    get text(): string {return this.value + this.children.map(child => child.text).join('')}
    get all(): El[] {return [this, ...this.children.flatMap(el => el.all)]}
}

Object.assign(globalThis, {HTMLElement: El, SVGElement: El, Node: El, window: {}, requestAnimationFrame() {},
    document: {createElement: (tag: string) => new El(tag), createTextNode: (s: string) => new El('text', s)}})
const warnings: string[] = []
console.warn = (...args) => {warnings.push(args.join(' '))}
const settle = () => new Promise<void>(resolve => setImmediate(resolve))
const lifecycle = new Terminator()
assert.equal(defaultLibraryLocation, AssetLocation.Local)
const location = new DefaultObservableValue(defaultLibraryLocation)
let imported = false, failLocal = false
const cloud = {name: '', items: ['cloud.wav'], folders: []}
let online = async (): Promise<typeof cloud> => {throw new TypeError('Failed to fetch')}
const browser = ResourceBrowser({
    lifecycle, location, className: 'samples',
    service: {subscribeSignal: () => ({terminate(){}})},
    config: {
        name: 'samples', dragType: 'sample', headers: [], createSelection: () => ({}),
        fetchOnline: () => online(),
        fetchLocal: async () => {
            if (failLocal) throw new Error('Local storage inaccessible')
            return imported ? ['clip.wav'] : []
        },
        browse: async () => {imported = true; return ['clip.wav']},
        renderEntry: ({item}) => new El('span', item)
    }
} as never) as unknown as El
const click = (label: string) => browser.all.find(el => el.tag === 'button' && el.text === label)!.handler!()

await settle()
assert.match(browser.text, /Drop audio/)
click('Import')
location.setValue(AssetLocation.OpenDAW)
await settle()
assert.equal(location.getValue(), AssetLocation.Local)
assert.match(browser.text, /Online library unavailable.*clip.wav/)
assert.doesNotMatch(browser.text, /TypeError|Failed to fetch/)
setStudioLanguage('zh-CN')
assert.equal(tr('Retry'), '重试')
assert.match(tr('Online library unavailable. Showing local files.'), /本地/)
online = async () => cloud
click('Retry')
await settle()
assert.equal(browser.text, 'cloud.wav')

failLocal = true
location.setValue(AssetLocation.Local)
await settle()
assert.match(browser.text, /Could not read the local library/)
failLocal = false
click('Retry')
await settle()
assert.equal(browser.text, 'clip.wav')
const delayed = Promise.withResolvers<typeof cloud>()
online = () => delayed.promise
location.setValue(AssetLocation.OpenDAW)
location.setValue(AssetLocation.Local)
await settle()
delayed.resolve(cloud)
await settle()
assert.equal(browser.text, 'clip.wav', 'Late online data must not steal the shared entries element')
const abandoned = Promise.withResolvers<typeof cloud>()
online = () => abandoned.promise
location.setValue(AssetLocation.OpenDAW)
lifecycle.terminate()
abandoned.reject(new Error('Previous tab failed'))
await settle()
assert.equal(location.getValue(), AssetLocation.OpenDAW, 'Closing a tab cancels its pending fallback')
assert.equal(warnings.length, 2)
assert.match(warnings[0], /online samples.*Failed to fetch/)
assert.match(warnings[1], /local samples.*Local storage inaccessible/)

let fetchCount = 0
globalThis.fetch = async () => {
    if (++fetchCount === 1) throw new TypeError('Failed to fetch')
    return Response.json([{name: 'Recovered'}])
}
const api = OpenPresetAPI.get()
await Promise.all([assert.rejects(api.readIndex()), api.list().then(items => assert.deepEqual(items, []))])
assert.equal(fetchCount, 1)
assert.equal((await api.readIndex())[0].name, 'Recovered')
assert.equal((await api.list())[0].name, 'Recovered')
assert.equal(fetchCount, 2)
console.log('RESOURCE_BROWSER_OK')
