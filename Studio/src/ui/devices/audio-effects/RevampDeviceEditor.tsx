import css from "./RevampDeviceEditor.sass?inline"
import {AutomatableParameterFieldAdapter, DeviceHost, Parameters, RevampDeviceBoxAdapter} from "@opendaw/studio-adapters"
import {asDefined, int, Lifecycle} from "@opendaw/lib-std"
import {createElement} from "@opendaw/lib-jsx"
import {DeviceEditor} from "@/ui/devices/DeviceEditor.tsx"
import {Column} from "@/ui/devices/Column.tsx"
import {InlineParameterKnob} from "@/ui/composite/InlineParameterKnob.tsx"
import {createCurveRenderer, plotSpectrum} from "@/ui/devices/audio-effects/Revamp/Renderer.ts"
import {bandHandles} from "./Revamp/BandHandles"
import {createDisplay} from "@/ui/devices/audio-effects/Revamp/Display.tsx"
import {Checkbox} from "@/ui/components/Checkbox.tsx"
import {Icon} from "@/ui/components/Icon.tsx"
import {
    ColorSets,
    decibelValueGuide,
    ems,
    orderValueGuide,
    symbols,
    xAxis,
    yAxis
} from "@/ui/devices/audio-effects/Revamp/constants.ts"
import {RelativeUnitValueDragging} from "@/ui/wrapper/RelativeUnitValueDragging.tsx"
import {MenuItems} from "@/ui/devices/menu-items.ts"
import {EditWrapper} from "@/ui/wrapper/EditWrapper.ts"
import {EffectFactories, LinearScale} from "@opendaw/studio-core"
import {DevicePeakMeter} from "@/ui/devices/panel/DevicePeakMeter.tsx"
import {AutomationControl} from "@/ui/components/AutomationControl"
import {Html} from "@opendaw/lib-dom"
import {StudioService} from "@/service/StudioService"
import {Colors} from "@opendaw/studio-enums"

const className = Html.adoptStyleSheet(css, "RevampDeviceEditor")

type Construct = {
    lifecycle: Lifecycle
    service: StudioService
    adapter: RevampDeviceBoxAdapter
    deviceHost: DeviceHost
}

export const RevampDeviceEditor = ({adapter, service, lifecycle, deviceHost}: Construct) => {
    const {project} = service
    const curves: HTMLCanvasElement = <canvas/>
    const spectrum: HTMLCanvasElement = <canvas/>
    const spectrumContext = asDefined(spectrum.getContext("2d"))
    const spectrumScale = new LinearScale(-60.0, -3.0)
    lifecycle.ownAll(
        createCurveRenderer(curves, xAxis, yAxis, adapter),
        project.liveStreamReceiver.subscribeFloats(adapter.spectrum,
            values => plotSpectrum(spectrumContext, xAxis, spectrumScale, values, project.engine.sampleRate)))
    const grid: SVGSVGElement = <svg/>
    lifecycle.own(createDisplay(xAxis, yAxis, grid))
    const {editing, midiLearning} = project
    const {highPass, lowShelf, lowBell, midBell, highBell, highShelf, lowPass} = adapter.namedParameter
    const bands = [highPass, lowShelf, lowBell, midBell, highBell, highShelf, lowPass]
    const tracks = deviceHost.audioUnitBoxAdapter().tracks
    const dial = (band: Parameters, parameter: AutomatableParameterFieldAdapter<number>,
                  kind: "frequency" | "order" | "gain" | "q") => (
        <AutomationControl lifecycle={lifecycle} editing={editing} midiLearning={midiLearning}
                           tracks={tracks} parameter={parameter}>
            <RelativeUnitValueDragging lifecycle={lifecycle} editing={editing} parameter={parameter}
                                       activate={band.enabled} supressValueFlyout
                                       options={kind === "gain" ? decibelValueGuide : kind === "order" ? orderValueGuide : undefined}>
                <InlineParameterKnob lifecycle={lifecycle} parameter={parameter} kind={kind}
                                     anchor={kind === "gain" ? 0.5 : 0}/>
            </RelativeUnitValueDragging>
        </AutomationControl>
    )
    return (
        <DeviceEditor lifecycle={lifecycle}
                      service={service}
                      adapter={adapter}
                      populateMenu={parent => MenuItems.forEffectDevice(parent, service, deviceHost, adapter)}
                      populateControls={() => (
                          <div className={className}>
                              <div className="default-screen" style={{gridArea: [1, 1, 3, -1].join("/")}}>
                                  {grid}
                                  {spectrum}
                                  {curves}
                                  {bandHandles(lifecycle, editing, adapter)}
                                  <div className="switches">
                                      {bands.map((parameter: Parameters, index: int) => (
                                              <AutomationControl lifecycle={lifecycle}
                                                                 editing={editing}
                                                                 midiLearning={midiLearning}
                                                                 tracks={deviceHost.audioUnitBoxAdapter().tracks}
                                                                 parameter={parameter.enabled}>
                                                  <Checkbox lifecycle={lifecycle}
                                                            model={EditWrapper.forAutomatableParameter(editing, parameter.enabled)}
                                                            appearance={{activeColor: ColorSets[index].full}}>
                                                      <Icon symbol={symbols[index]}/>
                                                  </Checkbox>
                                              </AutomationControl>
                                          ))}
                                  </div>
                              </div>
                              {bands.map(band => (
                                  <Column ems={ems} space={0} color={Colors.cream}>
                                      {dial(band, band.frequency, "frequency")}
                                      {"order" in band ? dial(band, band.order, "order") : dial(band, band.gain, "gain")}
                                      {"q" in band && dial(band, band.q, "q")}
                                  </Column>
                              ))}
                          </div>
                      )}
                      populateMeter={() => (
                          <DevicePeakMeter lifecycle={lifecycle}
                                           receiver={project.liveStreamReceiver}
                                           address={adapter.address}/>
                      )}
                      icon={EffectFactories.AudioNamed.Revamp.defaultIcon}/>
    )
}
