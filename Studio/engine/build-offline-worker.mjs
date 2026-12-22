// Rebundle the published worker sources against the same region schema as the main thread.
// The prebuilt npm worker embeds its own upstream box classes when decoding project snapshots.
import {mkdirSync, readFileSync, writeFileSync} from "node:fs"
import {dirname, resolve} from "node:path"
import {createRequire} from "node:module"

export function buildOfflineWorker(wasmDist, appRoot, outfile = resolve(appRoot, "public/wasm-engine/offline-worker.js")) {
    return bundle(wasmDist, appRoot, "offline-worker", outfile)
}

export function realtimeProcessorAlias(wasmDist, appRoot, outfile = resolve(appRoot, "node_modules/.cache/flowtu-engine/processor.js")) {
    return {
        find: /^@opendaw\/studio-core-wasm\/wasm-processor\.js(?=\?|$)/,
        replacement: bundle(wasmDist, appRoot, "processor", outfile)
    }
}

function bundle(wasmDist, appRoot, entry, outfile) {
    const {sources, sourcesContent} = JSON.parse(readFileSync(resolve(wasmDist, "wasm-" + entry + ".js.map"), "utf8"))
    const packageRoot = resolve(appRoot, "node_modules/.cache/flowtu-engine", entry, "packages/core-wasm/dist")
    sources.forEach((source, index) => {
        if (!source.startsWith("../src/") && !source.startsWith("../../core-processors/src/")) return
        const file = resolve(packageRoot, source)
        mkdirSync(dirname(file), {recursive: true})
        const code = sourcesContent[index]
        writeFileSync(file, source === "../src/processor.ts" ? withRealtimeMaster(code, appRoot) :
            source === "../src/script-bridge.ts" ? withBuiltins(code, appRoot) : code)
    })
    const require = createRequire(resolve(appRoot, "package.json"))
    const esbuild = createRequire(require.resolve("vite/package.json"))("esbuild")
    esbuild.buildSync({
        entryPoints: [resolve(packageRoot, "../src/" + entry + ".ts")],
        outfile,
        bundle: true, minify: true, format: "esm", platform: "browser", target: "esnext"
    })
    return outfile
}

function withBuiltins(code, root) {
    const anchor = '#ensureProc(bridge: Bridge): any | null {'
    if (code.split(anchor).length !== 2) throw Error("Review script bridge API for built-in FX")
    const field = 'currentUpdate = -1'
    if (code.split(field).length !== 2) throw Error("Review built-in state on Bridge")
    code = code.replace(field, field + '\n    builtin = false')
    const load = `import {builtinProcessor} from ${JSON.stringify(resolve(root,"engine/airwindows-bridge.mjs"))}\n`
    return load + code.replace(anchor, anchor + `
        if (bridge.builtin) return bridge.silenced ? null : bridge.proc
        if (bridge.kind === KIND_AUDIO_EFFECT && !bridge.proc && !bridge.rawParams.has(0)) {
            const builtin = builtinProcessor(bridge.rawParams, this.#sampleRate)
            if (builtin) {
                bridge.builtin = true
                bridge.proc = builtin
                return builtin
            }
        }`)
}

// Patch only published TypeScript source. Fail closed on upstream API drift
// instead of silently moving the safety stage onto a meter or monitor tap.
function withRealtimeMaster(code, root) {
    const after = (anchor, addition) => {
        if (code.split(anchor).length !== 2) throw new Error("Review WASM processor hook: " + anchor)
        code = code.replace(anchor, () => anchor + "\n" + addition)
    }
    after('import {createEngineMemory} from "./engine-modules"',
        'import {RealtimeMaster} from ' + JSON.stringify(resolve(root, "engine/realtime-master.mjs")))
    after('class WasmEngineProcessor extends AudioWorkletProcessor {', 'readonly #master = new RealtimeMaster(sampleRate)')
    after('engine.set_position(position)', 'this.#master.splice()')
    after('this.#engine.stop()', 'this.#master.splice()')
    after('const rejected = this.#engine.apply_updates(array.length)',
        'if (rejected === 0 && this.#engine.live_source_edit?.()) this.#master.splice()')
    after('const isRecording = view.getUint8(18) === 1', 'this.#master.transport(view.getUint8(16) === 1, view.getFloat32(0))')
    after('if (Atomics.load(this.#controlFlags, 0) === 1) {', 'this.#master.sleep(outputs[0])')
    after('if (mainOutput.length > 1) {mainOutput[1].set(right)}', 'this.#master.process(mainOutput)')
    return code
}
