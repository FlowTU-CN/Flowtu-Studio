import {MetaData, type AudioUnitBoxAdapter} from '@opendaw/studio-adapters'
import {MaximizerDeviceBox, ReverbDeviceBox} from '@opendaw/studio-boxes'
import {EffectFactories, type Project} from '@opendaw/studio-core'

/** Mixer choices live in the project graph, so presets participate in save / undo. */
const origin = 'flowtu:mix:v1'
const spaceName = 'FlowTU Room'
const limitName = 'FlowTU Master'
const roles = ['Drums', 'Bass', 'Guitar', 'Keys', 'Vocals', 'Dialogue', 'Strings', 'Synth', 'Other']
const rolePatterns = [/drum|beat|kick|snare|鼓|打击/i, /bass|贝斯|低音/i, /guitar|吉他/i, /keys|piano|钢琴|键盘/i,
    /vocal|voice|人声|演唱/i, /dialog|speech|对白|旁白|介绍/i, /string|violin|弦乐|提琴/i, /synth|pad|合成器/i]
export const choices = {
    preset: ['Default', 'Focus', 'Backing', 'Ambient', 'Custom'],
    role: roles,
    presence: ['Soft', 'Normal', 'Forward'],
    pan: ['Auto', 'Center', 'Left', 'Right', 'Custom'],
    room: ['None', 'Small', 'Medium', 'Large']
}
export type MixSetting = keyof typeof choices
type Preferences = Record<MixSetting, string>

function roomDevice(unit: AudioUnitBoxAdapter) {
    return unit.box.audioEffects.pointerHub.incoming().map(p => p.box)
        .find((b): b is ReverbDeviceBox => b instanceof ReverbDeviceBox && b.label.getValue() === spaceName)
}

export function mixSettings(unit: AudioUnitBoxAdapter): Preferences {
    const data = MetaData.read(unit.box, origin)
    const stored = data && typeof data === 'object' && !Array.isArray(data) ? data : {}
    const read = (field: MixSetting, fallback: string) => {
        const v = stored[field]
        return typeof v === 'string' && choices[field].includes(v) ? v : fallback
    }
    const role = read('role', roles[rolePatterns.findIndex(pattern => pattern.test(unit.label))] ?? 'Other')
    const room = roomDevice(unit)
    const roomPreset = !room?.enabled.getValue() ? 'None' : room.wet.getValue() < -18 ? 'Small' : room.wet.getValue() < -12 ? 'Medium' : 'Large'
    const panned = typeof stored.panning === 'number' && Math.abs(stored.panning - unit.box.panning.getValue()) > .001
    const moved = typeof stored.volume === 'number' && Math.abs(stored.volume - unit.box.volume.getValue()) > .01
    return {preset: panned || moved ? 'Custom' : read('preset','Default'), role,
        presence:read('presence','Normal'), pan:panned ? 'Custom' : read('pan','Auto'), room:roomPreset}
}

function setRoom(project: Project, unit: AudioUnitBoxAdapter, value: string) {
    const existing = roomDevice(unit)
    if (value === 'None') {
        existing?.enabled.setValue(false)
        return
    }
    const room = existing ?? project.api.insertEffect(unit.box.audioEffects, EffectFactories.Reverb)
    if (!(room instanceof ReverbDeviceBox)) return
    const large = value === 'Large', small = value === 'Small'
    room.label.setValue(spaceName)
    room.enabled.setValue(true)
    room.dry.setValue(0)
    room.wet.setValue(small ? -21 : large ? -10 : -15)
    room.decay.setValue(small ? .35 : large ? .79 : .56)
    room.preDelay.setValue(small ? .009 : large ? .03 : .018)
}

/** Inputs are post-fader dBFS, not loudness estimates. Keep unmeasured tracks conservative. */
function level(unit: AudioUnitBoxAdapter, profile: Preferences, peak = -Infinity, trim = 0) {
    const strength = profile.presence === 'Forward' ? 2.5 : profile.presence === 'Soft' ? -3 : 0
    const foreground = ['Vocals','Dialogue'].includes(profile.role)
    const backing = ['Keys','Strings','Guitar','Synth'].includes(profile.role)
    const db = unit.box.volume.getValue()
    const target = (foreground ? -8 : backing ? -15 : -11) + strength + trim
    const fallback = (foreground ? -4 : backing ? -10 : -7) + strength + trim
    const value = Number.isFinite(peak) && peak > -60
        ? db + Math.min(5, target - peak)
        : db < -18 ? db + Math.min(0, strength + trim) : fallback
    return Math.max(-96, Math.min(0, Math.round(value * 10) / 10))
}

function panning(unit: AudioUnitBoxAdapter, profile: Preferences, index: number, width = .24) {
    if (profile.pan === 'Custom') return unit.box.panning.getValue()
    if (profile.pan === 'Left') return -.42
    if (profile.pan === 'Right') return .42
    if (profile.pan === 'Center' || ['Drums','Bass','Vocals','Dialogue'].includes(profile.role)) return 0
    return index % 2 ? width : -width
}

function store(unit: AudioUnitBoxAdapter, profile: Preferences) {
    MetaData.store(unit.box, {...profile, volume:unit.box.volume.getValue(), panning:unit.box.panning.getValue()}, origin)
}

/** Call inside the caller's single edit transaction. Never reconfigure an unrelated insert. */
export function setMixSetting(project: Project, unit: AudioUnitBoxAdapter, index: number, field: MixSetting, value: string) {
    const profile = mixSettings(unit)
    profile[field] = value
    if (field === 'preset') {
        profile.presence = value === 'Focus' ? 'Forward' : value === 'Default' ? 'Normal' : 'Soft'
        profile.pan = value === 'Focus' ? 'Center' : 'Auto'
        profile.room = value === 'Ambient' ? 'Large' : value === 'Backing' ? 'Medium' : value === 'Focus' ? 'Small' : 'None'
    } else profile.preset = 'Custom'
    if (field === 'preset' || field === 'role' || field === 'presence') unit.box.volume.setValue(level(unit, profile))
    if (field === 'preset' || field === 'role' || field === 'pan') unit.box.panning.setValue(panning(unit, profile, index))
    if (field === 'preset' || field === 'room') setRoom(project, unit, profile.room)
    store(unit, profile)
}

export type AutoStyle = 'Balanced' | 'Vocal focus' | 'Wide'
export function balanceChannels(channels: {unit: AudioUnitBoxAdapter, peak: number}[], style: AutoStyle) {
    const trim = -Math.max(0, 10 * Math.log10(channels.length / 4))
    channels.forEach(({unit, peak}, index) => {
        const profile = mixSettings(unit)
        const offset = style !== 'Vocal focus' ? 0 : ['Vocals','Dialogue'].includes(profile.role) ? 1 : -2
        profile.preset = 'Custom'
        unit.box.volume.setValue(level(unit, profile, peak, trim + offset))
        unit.box.panning.setValue(panning(unit, profile, index, style === 'Wide' ? .48 : .22))
        store(unit, profile)
    })
}

export function masterLimiter(unit: AudioUnitBoxAdapter) {
    return unit.box.audioEffects.pointerHub.incoming().map(p => p.box)
        .find((b): b is MaximizerDeviceBox => b instanceof MaximizerDeviceBox && b.label.getValue() === limitName)
}

export function setMasterLimit(project: Project, unit: AudioUnitBoxAdapter, threshold: number | undefined) {
    const existing = masterLimiter(unit)
    if (threshold === undefined) {
        existing?.enabled.setValue(false)
        return
    }
    const limiter = existing ?? project.api.insertEffect(unit.box.audioEffects, EffectFactories.Maximizer)
    if (!(limiter instanceof MaximizerDeviceBox)) return
    limiter.label.setValue(limitName)
    limiter.enabled.setValue(true)
    limiter.threshold.setValue(threshold)
}
