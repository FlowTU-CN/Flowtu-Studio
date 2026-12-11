import type {Project, MenuItem, TimelineRange} from '@opendaw/studio-core'
import type {AudioRegionBoxAdapter,TrackBoxAdapter} from '@opendaw/studio-adapters'
import type {Lifecycle,Terminable} from '@opendaw/lib-std'
import type {StudioService} from '../../service/StudioService'
import type {RulerPreferences} from '../../ui/timeline/RulerPreferences'
export type AnalysisTarget={region?:AudioRegionBoxAdapter;track?:TrackBoxAdapter;regions?:AudioRegionBoxAdapter[]}
export function configureAnalysis(native:Record<string,unknown>,graph:Record<string,unknown>,ruler:Record<string,unknown>):void
export function analysisMenuItems(service:StudioService,target:AnalysisTarget):MenuItem[]
export function installAnalysisButton(host:HTMLElement,service:StudioService):Terminable
export function openChordAnalysis(service:StudioService,target?:AnalysisTarget):void
export function createChordRuler(service:StudioService,range:TimelineRange,lifecycle:Lifecycle,rulers:RulerPreferences):HTMLElement
export function audioRegions(target:AnalysisTarget):AudioRegionBoxAdapter[]
export function analysisFingerprint(target:AnalysisTarget):string
