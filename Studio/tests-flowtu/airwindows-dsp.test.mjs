import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createAirwindowsDSP} from '../engine/airwindows-dsp.mjs'

const controls = {
    debess: [0.72, 0.23, 0.12, 0.61, 0, 0.5, 0.5, 1],
    totape6: [0.72, 0.15, 0.8, 0.42, 0.4, 1],
    cliponly2: [0.5, 0.5, 1]
}
const frames = 65536
const source = new Float32Array(frames * 2)
let word = 1
for (let i = 0; i < source.length; i++) {
    word = (Math.imul(1664525, word) + 1013904223) >>> 0
    source[i] = i % 127 === 0 ? 0 : i % 500 === 0 ? 6 : (word / 0x80000000 - 1) * (i % 870 > 600 ? 1.5 : 0.5)
}
function rendered(id, params, rate = 48000) {
    const pcm = source.slice()
    const left = pcm.subarray(0, frames), right = pcm.subarray(frames)
    const dsp = createAirwindowsDSP(id, rate)
    for (let i = 0; i < frames; i += 128) dsp.process(left, right, i, 128, params)
    return pcm
}

// Reference probes from the WinVST C++ build, including both channels,
// overloads, early transient response and later cycles of the flutter LFO.
const probes = [0, 1, 2, 100, 501, 502, 1200, 3000, 12222, 52021, 65535, 65536, 65538, 66666, 120100, 131071]
const cases = [
    ['debess', [], [3.60395469e-9, -0.130729347, 0.0042420323, 0.340616435, 0.103413045, -0.146312073, 0.39567864, 6, -0.013972915, -1.49925745, -0.279647827, 0.436971307, -0.0617217124, 0.16664432, -0.330381244, -0.0592956506]],
    ['debess', [0.72, 0.23, 0.12, 0.61, 0], [3.60395469e-9, -0.130729347, 0.0042420323, 0.222153932, 0.125330597, 1.12902296, 0.304880202, 3.936939, -0.0733226389, -1.16396368, -0.133009687, 0.436971307, -0.0617217124, 0.147708535, -0.196543217, -0.00499157468]],
    ['debess', [0.88, 0.62, 0.23, 0.15, 1], [-3.60395469e-9, -4.53814764e-8, -2.37755629e-8, 0.163842693, -0.0635128021, -0.66794467, 0.28706345, 3.92043614, 0.0679654106, -0.89809972, -0.206197068, 3.36973933e-8, 2.40243985e-8, 0.124694422, -0.282810867, -0.0138505539]],
    ['totape6', [], [3.2320473e-9, -4.53814764e-8, -2.37755629e-8, 0.102406271, 0.0724285543, 0.385596156, 0.270667881, 0.0891887918, -0.139443696, -0.536818087, -0.24219805, 3.36973933e-8, 2.40243985e-8, -0.457793921, -0.522299647, -0.474967659]],
    ['totape6', [0.23, 0.78, 0.46, 0.93, 0.56, 0.77], [8.28909663e-10, -0.0300677512, 0.0009756675, 0.0746450275, 0.153087378, 0.0486901887, 0.272776902, 1.24875736, -0.398074985, -0.351561159, -0.0189078934, 0.100503407, -0.0141959945, 0.0273384657, 0.496477365, -0.115877248]],
    ['totape6', [0.72, 0.15, 0.8, 0, 0.4, 1], [7.92329669e-9, -0.283827156, 0.00663044862, 0.662188113, 0.505049825, 0.358561695, 0.718172252, 0.661016881, -0.0549970977, -0.968618751, -0.448233664, 0.747428358, -0.117832273, 0.312123388, -0.689099431, -0.12089856]],
    ['cliponly2', [], [0, 0, -0.130729333, -0.000309935538, 0.732802808, 0.103413053, -0.147109136, -0.00822144933, -0.477479309, -0.646378517, 0.146536395, 0, -0.156837121, -0.105118319, -0.140304625, -0.350335568]]
]
test('48 kHz static controls match the WinVST processReplacing probes', () => {
    for (const [id, params, golden] of cases) {
        const pcm = rendered(id, params)
        probes.forEach((index, i) => assert.ok(Math.abs(pcm[index] - golden[i]) < 2e-7, id + ' at ' + index))
    }
})

for (const [id, params] of Object.entries(controls)) {
    test(id + ' preserves bounds, resets deterministically and ignores arbitrary block splits', () => {
        const dsp = createAirwindowsDSP(id, 44100)
        const left = source.slice(0, 2059), right = source.slice(frames, frames + 2059)
        const a = left.slice(), b = right.slice()
        dsp.process(a, b, 5, 2048, params)
        assert.deepEqual(a.slice(0, 5), left.slice(0, 5))
        assert.deepEqual(b.slice(2053), right.slice(2053))
        dsp.reset()
        for (let i = 5; i < 2053; i += 37) dsp.process(left, right, i, Math.min(37, 2053 - i), params)
        assert.deepEqual(left, a)
        assert.deepEqual(right, b)
    })
    test(id + ' each control changes the stereo signal', () => {
        function run(values) {
            const left = source.slice(0, 1024)
            createAirwindowsDSP(id, 48000).process(left, left.slice(), 0, left.length, values)
            return left
        }
        const baseline = run(params)
        for (let i = 0; i < params.length; i++) {
            const next = params.slice()
            next[i] = params[i] > 0.5 ? 0 : 1
            const actual = run(next)
            assert.ok(actual.some((v, j) => Math.abs(v - baseline[j]) > 1e-4), 'Control ' + i)
        }
    })
    test(id + ' stays finite across extremes, rate changes and nonfinite input', () => {
        for (const rate of [8000, 44100, 48000, 96000, 192000, 384000]) {
            const dsp = createAirwindowsDSP(id, rate)
            const a = source.slice(0, 8192), b = new Float32Array(8192)
            a.set([NaN, Infinity, -Infinity])
            dsp.process(a, b, 0, 4096, params.map(() => 1))
            dsp.process(a, b, 4096, 4096, params.map(() => 0))
            assert.ok(a.every(Number.isFinite))
            assert.ok(b.every(value => Math.abs(value) < 1e-4), 'silent right channel at ' + rate)
        }
    })
}

test('ClipOnly2 aligns dry and wet by one sample, including at high sample rates', () => {
    for (const rate of [44100, 96000, 192000]) {
        for (const mix of [0, 0.5, 1]) {
            const left = Float32Array.of(0.25, 0, 0, 0)
            createAirwindowsDSP('cliponly2', rate).process(left, left.slice(), 0, left.length, [0.5, 0.5, mix])
            assert.deepEqual(left, Float32Array.of(0, 0.25, 0, 0))
        }
    }
})

test('Output automation ramps for 5 ms, even across short blocks', () => {
    const dsp = createAirwindowsDSP('cliponly2', 48000)
    const pcm = new Float32Array(260).fill(0.125)
    const right = pcm.slice()
    dsp.process(pcm, right, 0, 4, [0.5, 0.5, 1])
    for (let i = 4; i < 260; i += 16) dsp.process(pcm, right, i, 16, [0.5, 1, 1])
    const target = Math.fround(0.125 * 10 ** (12 / 20))
    assert.ok(pcm[4] > pcm[3] && pcm[4] - pcm[3] < 0.002)
    assert.ok(pcm[242] < target)
    assert.equal(pcm[243], target)
    assert.equal(pcm[259], target)
})

// Optional full comparison. The normal test suite needs neither C++ nor Git.
// AIRWINDOWS_WINVST points at plugins/WinVST in the pinned upstream checkout.
if (process.env.AIRWINDOWS_WINVST) test('Each sample matches the upstream WinVST C++ implementation', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'flowtu-airwindows-'))
    try {
        const cpp = join(tmp, 'reference.cpp'), binary = join(tmp, 'reference')
        let code = `#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstdint>
#include <cstring>
using VstInt32 = int32_t;
static double rate;
`
        let main = `int main(int argc, char* argv[]) {
rate = atof(argv[2]);
int frames = atoi(argv[3]);
float *in[2] = {new float[frames],new float[frames]};
float *out[2] = {new float[frames],new float[frames]};
for (int i=0;i<2;i++) if(fread(in[i],sizeof(float),frames,stdin)!=frames) return 1;
`
        for (const type of ['DeBess', 'ToTape6', 'ClipOnly2']) {
            const file = suffix => readFileSync(join(process.env.AIRWINDOWS_WINVST, type, type + suffix), 'utf8')
            const members = file('.h').split('_canDo;')[1].split('};')[0]
            const constructor = file('.cpp').split('kNumParameters)')[1].split('_canDo.insert')[0]
            const proc = file('Proc.cpp').split('void ' + type + '::processDoubleReplacing')[0]
            const params = [...'ABCDEF'].filter(c => members.includes('float ' + c + ';'))
            code += `struct ${type} {
${members}
double getSampleRate() const { return rate; }
${type}() ${constructor}
${type === 'ClipOnly2' ? '' : 'fpdL=0x12345678;fpdR=0x87654321;'}
}
void processReplacing(float**,float**,VstInt32);
};
${proc.slice(proc.indexOf('void ' + type + '::processReplacing'))}
`
            main += `if (strcmp(argv[1],"${type.toLowerCase()}")==0) {
${type} effect;
${params.map((c,i) => `if(argc>${i+4}) effect.${c}=atof(argv[${i+4}]);`).join('\n')}
effect.processReplacing(in,out,frames);
}
`
        }
        writeFileSync(cpp, code + main + 'for(int i=0;i<2;i++) fwrite(out[i],sizeof(float),frames,stdout); return 0;}')
        execFileSync(process.env.CXX || 'c++', ['-std=c++17', '-O2', '-ffp-contract=off', '-Wno-unused-value', cpp, '-o', binary])
        let samples = 0, maxError = 0
        for (const rate of [44100, 48000, 96000]) {
            for (const [id, params] of cases) {
                const data = execFileSync(binary, [id, rate, frames, ...params], {input: source})
                const native = new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4)
                const js = rendered(id, params, rate)
                assert.equal(native.length, js.length)
                for (let i = 0; i < js.length; i++) maxError = Math.max(maxError, Math.abs(native[i] - js[i]))
                samples += js.length
            }
        }
        assert.ok(maxError < 1e-6, 'Peak absolute error ' + maxError)
        console.log('Airwindows reference samples', samples, 'peak error', maxError)
    } finally {
        rmSync(tmp, {recursive: true, force: true})
    }
})
