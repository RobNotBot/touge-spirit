/** Hardware keys are only available if the browser forwards DOM events.
 * Never infer a press from a change of system volume. */
export function isVolumeUp(e:Pick<KeyboardEvent,'key'|'code'>):boolean{
 return e.key==='AudioVolumeUp'||e.key==='VolumeUp'||e.code==='AudioVolumeUp'||e.code==='VolumeUp';
}
