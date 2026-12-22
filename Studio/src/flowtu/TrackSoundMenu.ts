import {type AudioUnitBoxAdapter, InstrumentFactories, TrackType, type Soundfont} from "@opendaw/studio-adapters"
import {SoundfontStorage, type PresetEntry} from "@opendaw/studio-core"
import {SoundfontDeviceBox, TubularDeviceBox} from "@opendaw/studio-boxes"
import {Terminator, UUID} from "@opendaw/lib-std"
import type {StudioService} from "@/service/StudioService"
import {TubularCartridges, type TubularCartridge} from "@/ui/devices/instruments/TubularDeviceEditor/TubularCartridges"
import {loadUprightPiano, uprightPiano} from "./upright-piano"
import {tones, type Tone} from "./commands"
import {setUnitDx7Voice, setUnitSoundfont, setUnitTone} from "./track-sound"
import {midiTrackName, setMidiTrackName} from "./track-name"
import {studioLanguage, tr} from "./studio-language"
import {applySampledInstrument} from "./StudioInstruments"
import {fluidPresets, loadInstrument, studioSoundfont} from "./StudioSoundfonts"
import "./track-sound.css"

type Choice = {id: string, name: string, group: string, keywords?: string, apply: () => void | Promise<void>}

const aliases: Record<Tone, string> = {
    keys: "电钢琴 钢琴 electric piano epiano rhodes", bass: "贝斯 贝司 低音",
    pad: "氛围 垫底 铺底 音垫", pluck: "拨弦 弹拨", lead: "主音 领奏", bell: "钟声 铃 铃铛"
}

const instrumentNames = [
    "三角钢琴 明亮三角钢琴 电钢琴 酒吧钢琴 电钢琴 电钢琴2 羽管键琴 击弦古钢琴",
    "钢片琴 钟琴 八音盒 颤音琴 马林巴 木琴 管钟 扬琴",
    "拉杆风琴 打击风琴 摇滚风琴 管风琴 簧风琴 手风琴 口琴 班多纽手风琴",
    "尼龙弦吉他 钢弦木吉他 爵士吉他 清音电吉他 闷音吉他 过载电吉他 失真电吉他 吉他泛音",
    "原声贝斯 指弹贝斯 拨片贝斯 无品贝斯 拍弦贝斯 勾弦贝斯 合成贝斯1 合成贝斯2",
    "小提琴 中提琴 大提琴 低音提琴 弦乐颤弓 弦乐拨奏 竖琴 定音鼓",
    "弦乐合奏 慢弦乐 合成弦乐1 合成弦乐2 合唱人声 人声 合成人声 管弦乐重击",
    "小号 长号 大号 弱音小号 圆号 铜管合奏 合成铜管1 合成铜管2",
    "高音萨克斯 中音萨克斯 次中音萨克斯 上低音萨克斯 双簧管 英国管 巴松 单簧管",
    "短笛 长笛 竖笛 排箫 吹瓶 尺八 哨笛 陶笛",
    "方波主音 锯齿波主音 汽笛主音 风鸣主音 查朗琴主音 人声主音 五度主音 贝斯主音",
    "幻想铺底 温暖铺底 复音合成器 太空人声 玻璃铺底 金属铺底 光环铺底 扫频铺底",
    "冰雨 电影 水晶 氛围 明亮 精灵 回声 星光",
    "西塔琴 班卓琴 三味线 日本筝 拇指琴 风笛 民谣提琴 唢呐",
    "铃铛 阿戈戈 钢鼓 木鱼 太鼓 通鼓 合成鼓 反向镲",
    "吉他换把 呼吸 海浪 鸟鸣 电话 直升机 掌声 枪声"
].flatMap(row => row.split(" "))

/** Opens against a specific project and audio unit, even if focus changes while a library loads. */
export function chooseTrackSound(service: StudioService, unit: AudioUnitBoxAdapter) {
    const project = service.project
    const alive = () => service.hasProfile && service.project === project && unit.box.isAttached()
        && !project.audioUnitFreeze.isFrozen(unit) && unit.input.adapter().unwrapOrNull()?.accepts === "midi"
    if (!alive()) return
    const dialog = document.createElement("dialog")
    dialog.className = "ft-track-sound"
    dialog.setAttribute("aria-label", tr("Choose instrument sound"))
    dialog.innerHTML = '<form><header><h3></h3><button type="button" data-close>×</button></header><input type="search"><select size="12"></select><output role="status"></output><footer><button type="button" data-import></button><button type="submit"></button></footer></form>'
    const form = dialog.querySelector("form")!, search = form.querySelector("input")!, list = form.querySelector("select")!
    const apply = form.querySelector<HTMLButtonElement>('[type=submit]')!, close = form.querySelector<HTMLButtonElement>('[data-close]')!
    const browse = form.querySelector<HTMLButtonElement>('[data-import]')!, status = form.querySelector("output")!
    form.querySelector("h3")!.textContent = tr("Choose instrument sound") + " · " + (midiTrackName(unit.box) ?? unit.label)
    close.title = tr("Close"); close.setAttribute("aria-label", close.title)
    search.placeholder = tr("Search sounds or banks"); search.setAttribute("aria-label", search.placeholder)
    list.setAttribute("aria-label", tr("Instrument sounds"))
    browse.textContent = tr("Import SoundFont…")
    apply.textContent = tr("Apply sound")
    let banks: ReadonlyArray<TubularCartridge> = [], soundfonts: ReadonlyArray<Soundfont> = [], bankError = "", busy = false
    const subscriptions = new Terminator()
    let choices = new Map<string, Choice>()
    // In older projects a renamed track shared its device label. Carry an unrecognized
    // label forward as the track name when the musician changes its sound for the first time.
    const legacyName = () => {
        if (midiTrackName(unit.box)) return
        const name = unit.label.trim(), input = unit.input.adapter().unwrapOrNull()
        if (!input || !name || /^\d+\s*[·•]\s*MIDI\s*\/\s*SYNTH$/i.test(name)) return
        const device = InstrumentFactories.keyOfBox(input.box)
        if (device && name.replace(/\s+\d+$/, "") === InstrumentFactories.Named[device].defaultName) return
        if (fluidPresets.some(p => p.name === name) || Object.values(tones).some(tone => tone.label === name) || name === uprightPiano.name
            || service.presets.presets().some(preset => preset.name === name) || soundfonts.some(font => font.name === name)
            || banks.some(bank => bank.voices.some(voice => voice.name === name))) return
        if (input.box instanceof TubularDeviceBox && input.box.voiceLoad.getValue() > 0 && !banks.length) return
        return name
    }
    const edit = (change: () => void) => {
        const previous = legacyName()
        project.editing.modify(() => {
            change()
            if (previous) setMidiTrackName(unit.box, previous)
        }, true)
    }
    const choosePreset = async (preset: PresetEntry) => {
        const input = unit.input.adapter().unwrapOrNull()
        if (input?.type !== "instrument") return
        const previous = legacyName()
        dialog.close()
        await service.presets.applyPresetTo(input, preset, () => {
            if (previous && !midiTrackName(unit.box)) setMidiTrackName(unit.box, previous)
        })
    }
    const render = () => {
        if (!dialog.open) return
        const query = search.value.trim().toLocaleLowerCase()
        const previous = list.value, groups = new Map<string, HTMLOptGroupElement>()
        const fragment = document.createDocumentFragment()
        choices = new Map()
        const add = (choice: Choice) => {
            if (!(choice.name + " " + choice.group + " " + (choice.keywords ?? "")).toLocaleLowerCase().includes(query)) return
            let group = groups.get(choice.group)
            if (!group) {
                group = document.createElement("optgroup"); group.label = choice.group
                groups.set(choice.group, group); fragment.append(group)
            }
            group.append(new Option(choice.name, choice.id))
            choices.set(choice.id, choice)
        }
        const input = unit.input.adapter().unwrapOrNull()?.box
        const current = input instanceof SoundfontDeviceBox && input.file.targetAddress.nonEmpty()
            ? UUID.toString(input.file.targetAddress.unwrap().uuid) + "#" + input.presetIndex.getValue() : ""
        for (const preset of fluidPresets) {
            const {font, name, bank, program, index} = preset
            const zh = bank === 128 ? "鼓组" : instrumentNames[program]
            const label = studioLanguage() === "zh-CN" ? zh + " · " + name : name
            add({id: font.uuid + "#" + index, name: label, group: font.name,
                keywords: zh + " GM " + (bank === 128 ? "架子鼓 鼓组 drums kit " : program < 8 ? "piano keys 钢琴 键盘 " :
                    program >= 24 && program < 32 ? (program < 26 ? "木吉他 古典 acoustic guitar " : "电吉他 electric guitar ") : program >= 32 && program < 40 ? "贝司 bass " : ""),
                apply: async () => {
                    status.textContent = label + "…"
                    await loadInstrument(project, font)
                    if (alive() && dialog.open) edit(() => applySampledInstrument(project, unit.box, preset))
                }})
        }
        add({id: uprightPiano.uuid, name: tr("Upright Piano"), group: tr("Sampled instruments"),
            keywords: "钢琴 原声钢琴 立式钢琴 acoustic upright piano KW", apply: async () => {
                status.textContent = tr("Loading piano…")
                const font = await loadUprightPiano(service)
                if (alive() && dialog.open) edit(() => setUnitSoundfont(project, unit.box, font))
            }})
        for (const [id, tone] of Object.entries(tones)) {
            add({id, name: tr(tone.label), keywords: tone.label + " " + aliases[id as Tone], group: tr("Studio sounds"), apply: () => edit(() => setUnitTone(project, unit.box, id as Tone))})
        }
        for (const bank of banks) bank.voices.forEach((voice, index) =>
            add({id: bank.file + "#" + index, name: voice.name, group: "DX7 · " + bank.name,
                apply: () => edit(() => setUnitDx7Voice(project, unit.box, voice))}))
        for (const preset of service.presets.presets()) {
            if (preset.category !== "instrument" || InstrumentFactories.Named[preset.device]?.trackType !== TrackType.Notes) continue
            add({id: preset.source + "-" + preset.uuid, name: preset.name, group: tr("Preset") + " · " + preset.device,
                apply: () => choosePreset(preset)})
        }
        for (const font of soundfonts) {
            if (font.uuid === uprightPiano.uuid || studioSoundfont(font.uuid)) continue
            add({id: "sf2-" + font.uuid, name: font.name, group: "SoundFont", apply: () => edit(() => setUnitSoundfont(project, unit.box, font))})
        }
        list.replaceChildren(fragment)
        list.value = choices.has(previous) ? previous : choices.has(current) ? current : [...choices.values()].find(item => item.name === tr(unit.label) || (item.id === uprightPiano.uuid && unit.label === uprightPiano.name))?.id ?? list.options[0]?.value ?? ""
        apply.disabled = busy || !list.value
        status.textContent = bankError || (choices.size === 1 ? tr("1 sound") : tr("{0} sounds", choices.size))
    }
    const run = async (action: () => Promise<void> | void) => {
        if (busy || !dialog.open) return
        if (!alive()) {dialog.close(); return}
        busy = true; apply.disabled = true; browse.disabled = true
        try {
            await action()
            if (dialog.open) dialog.close()
        } catch (error) {
            status.textContent = String(error instanceof Error ? error.message : error)
        } finally {
            busy = false; apply.disabled = !list.value; browse.disabled = false
        }
    }
    close.onclick = () => dialog.close()
    dialog.onclose = () => {subscriptions.terminate(); dialog.remove()}
    search.oninput = render
    form.onsubmit = event => {
        event.preventDefault()
        const selected = choices.get(list.value)
        if (selected) void run(selected.apply)
    }
    list.ondblclick = () => form.requestSubmit()
    search.onkeydown = event => {if (event.key === "ArrowDown") {event.preventDefault(); list.focus()}}
    list.onkeydown = event => {if (event.key === "Enter") {event.preventDefault(); form.requestSubmit()}}
    browse.onclick = () => {
        // The native importer can open its own confirmation / progress dialogs.
        // Release this modal first so its top layer cannot cover those controls.
        dialog.close()
        void service.soundfontService.browse(false).then(([font]) => {
            if (font && alive()) edit(() => setUnitSoundfont(project, unit.box, font))
        }).catch(error => console.warn("SoundFont import failed", error))
    }
    document.body.append(dialog); dialog.showModal(); search.focus()
    render()
    subscriptions.ownAll(service.presets.userIndex.subscribe(render), service.presets.cloudIndex.subscribe(render))
    void TubularCartridges.get().load().then(value => {banks = value; render()}, () => {
        bankError = tr("Could not load the DX7 banks."); render()
    })
    void SoundfontStorage.get().list().then(value => {soundfonts = value; render()}, error => console.warn("SoundFont storage unavailable", error))
}
