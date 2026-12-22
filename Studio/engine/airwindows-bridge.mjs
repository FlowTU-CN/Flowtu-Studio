import {createAirwindowsDSP} from './airwindows-dsp.mjs'
import {airSpecs} from '../src/flowtu/airwindows-spec.mjs'

const specs = Object.values(airSpecs)
// Normal ScriptCompiler programs always number their parameters from zero.
// Only a complete bank of reserved, nonzero parameter slots selects a built-in.
// A copy/re-import can safely re-key all box UUIDs without breaking the DSP.
export function builtinProcessor(raw, sampleRate) {
    if (!raw.size || raw.has(0)) return null
    const spec = specs.find(s=>raw.size===s.keys.length && s.keys.every((_,i)=>raw.has(s.base+i)))
    if (!spec) return null
    const dsp = createAirwindowsDSP(spec.id, sampleRate)
    const values = spec.initial.slice()
    return {
        latency:spec.id==='cliponly2' ? 1 : 0,
        reset:dsp.reset,
        process({src,out},{s0,s1}) {
            for (let i=0;i<values.length;i++){
                const param = raw.get(spec.base+i)
                if (!param || !Number.isFinite(param.value)) continue
                values[i]=Math.max(0,Math.min(1,param.value+(Number.isFinite(param.modulation)?param.modulation:0)))
            }
            for (let i=s0;i<s1;i++) {
                out[0][i]=src[0][i]
                out[1][i]=src[1][i]
            }
            dsp.process(out[0],out[1],s0,s1-s0,values)
        }
    }
}
