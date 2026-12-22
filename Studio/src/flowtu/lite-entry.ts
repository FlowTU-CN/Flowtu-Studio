import {Browser} from '@opendaw/lib-dom'
import {nightVersion} from './NightFerryDemo'

// Capture the launch intent before Studio's project router normalizes /create.
const search = new URLSearchParams(location.search)
const requested = search.get('mode') ?? 'simple'
export const startInSimple = requested === 'simple'
export const startSimpleDemo = startInSimple && !!nightVersion(search)
export const startInLite = requested === 'lite' || (!startInSimple && requested !== 'pro' && Browser.isMobile())
export const startWithLiteDemo = requested === 'lite' && search.get('example') === 'last-train'
export const showExampleEdit = startWithLiteDemo && search.get('focus') === 'edit'
