import {DefaultObservableValue, type Lifecycle} from '@opendaw/lib-std'

// Both editors share one timeline range. Only the foreground editor should size and paint it.
const open = new DefaultObservableValue(false)
export const workbenchVisible = () => open.getValue()

export function setWorkbenchVisible(value:boolean) {
    document.documentElement.classList.toggle('ft-simple-open', value)
    open.setValue(value)
}

/** Defer invalidations while covered, then resync once on return to the native timeline. */
export function nativeTimelineUpdate(lifecycle:Lifecycle, refresh:()=>void) {
    const request = () => { if (!workbenchVisible()) refresh() }
    lifecycle.own(open.subscribe(request))
    return request
}
