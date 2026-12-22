import {Lifecycle} from "@opendaw/lib-std"
import {createElement} from "@opendaw/lib-jsx"
import {Browser, Html} from "@opendaw/lib-dom"
import {AutomatableParameterFieldAdapter} from "@opendaw/studio-adapters"
import {Knob, TinyDesign} from "@/ui/components/Knob.tsx"
import {ParameterLabel} from "@/ui/components/ParameterLabel.tsx"
import css from "./InlineParameterKnob.sass?inline"

const className = Html.adoptStyleSheet(css, "InlineParameterKnob")

const reset = Browser.isMacOS() ? "⌘" : "Ctrl"
const hints: Record<string, string> = {
    zh: `上下拖动调节 · Shift 精调 · 双击输入 · ${reset} + 点击重置`,
    en: `Drag vertically · Shift for fine adjustment · Double-click to type · ${reset} + click to reset`,
    ja: `上下ドラッグで調整 · Shift で微調整 · ダブルクリックで入力 · ${reset} + クリックでリセット`,
    ko: `위아래 드래그 · Shift 미세 조정 · 더블 클릭하여 입력 · ${reset} + 클릭하여 초기화`,
    es: `Arrastra verticalmente · Shift para ajustar con precisión · Doble clic para escribir · ${reset} + clic para restablecer`,
    pt: `Arraste na vertical · Shift para ajuste fino · Clique duplo para digitar · ${reset} + clique para redefinir`
}

type Construct = {
    lifecycle: Lifecycle
    parameter: AutomatableParameterFieldAdapter<number>
    kind?: string
    anchor?: number
}

/** A single drag target for dense processors. Both views follow the same automation. */
export const InlineParameterKnob = ({lifecycle, parameter, kind, anchor}: Construct) => (
    <div className={className} data-ft-dial={kind ?? "value"}
         title={hints[document.documentElement.lang.split("-")[0]] ?? hints.en}>
        <Knob lifecycle={lifecycle} value={parameter} anchor={anchor ?? parameter.anchor} design={TinyDesign}/>
        <ParameterLabel lifecycle={lifecycle} parameter={parameter}/>
    </div>
)
