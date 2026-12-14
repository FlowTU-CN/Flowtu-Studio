import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {mkdtempSync, realpathSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {execFileSync} from 'node:child_process'

test('resource browser handles unavailable catalogues, retries and out-of-order responses', async () => {
    const entry = fileURLToPath(new URL('./resource-browser.fixture.ts', import.meta.url))
    const require = createRequire(realpathSync(fileURLToPath(new URL('../node_modules/vite/package.json', import.meta.url))))
    const {build} = require('esbuild'), directory = mkdtempSync(join(tmpdir(), 'flowtu-library-'))
    // Run the real ResourceBrowser, Await/Hotspot, signal subscriptions, and index fetcher.
    // Substitute platform controls and drag targets, which need an audio engine and window.
    const adapters = {
        '@opendaw/lib-dom': `export const Events = {subscribe: () => ({terminate(){}})}, Keyboard = {}, TerminatorUtils = {},
            Html = {empty: el => el.replaceChildren(), buildClassList: () => 'browser'}`,
        '@opendaw/studio-enums': 'export const IconSymbol = {}',
        '@opendaw/studio-core': 'export const ContextMenu = {}, ProjectSignals = {}',
        '@/ui/HTMLSelection': 'export class HTMLSelection {clear(){} terminate(){}}',
        '@/ui/DragAndDrop': 'export const DragAndDrop = {installTarget: () => ({terminate(){}})}',
        '@/ui/components/Scrollbars': 'export const installScrollbars = () => ({terminate(){}})',
        '@/ui/browse/LocalTree': 'export const LocalTree = {}',
        '@/ui/browse/ResourceMenus': 'export const ResourceMenus = {}',
        '@/ui/surface/Surface': 'export const Surface = {}'
    }
    for (const name of ['spinner/ThreeDots.tsx', 'components/SearchInput', 'components/RadioGroup',
        'components/Icon', 'browse/ResourceFolderItem']) {
        adapters['@/ui/' + name] = 'export const ' + name.split('/')[1].split('.')[0] + ' = () => null'
    }
    try {
        const outfile = join(directory, 'fixture.mjs')
        await build({entryPoints: [entry], outfile, bundle: true, platform: 'node', format: 'esm', logLevel: 'silent',
            plugins: [{
                name: 'browser-adapters',
                setup(build) {
                    build.onResolve({filter: /^@/}, ({path}) => {
                        if (Object.hasOwn(adapters, path)) return {path, namespace: 'adapter'}
                    })
                    build.onLoad({filter: /.*/, namespace: 'adapter'}, ({path}) => ({
                        contents: adapters[path], resolveDir: dirname(entry)
                    }))
                }
            }]})
        assert.match(execFileSync(process.execPath, [outfile], {encoding: 'utf8'}), /RESOURCE_BROWSER_OK/)
    } finally {rmSync(directory, {recursive:true, force:true})}
})
