/** One selection across the compact timeline, inspector and composer. Time is in seconds. */
// A range drawn in empty space is an insertion destination, never a destructive edit.
export type Placement = 'insert' | 'footer'
export type SimpleSelection = {placement?: Placement, trackId?: string, clipId?: string, start: number, end: number}
