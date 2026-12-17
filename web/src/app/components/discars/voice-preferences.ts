export type VoiceMode='auto'|'ptt';
export interface VoicePreferences {mode:VoiceMode;noise:boolean;threshold:number}
export const DEFAULT_VOICE:VoicePreferences={mode:'auto',noise:true,threshold:2};
export const VOICE_PREFERENCES_KEY='ts:discars-voice-settings';
export function clampThreshold(value:number,fallback=DEFAULT_VOICE.threshold){
 return Number.isFinite(value)?Math.round(Math.max(0,Math.min(12,value))*2)/2:fallback;
}
export function readVoicePreferences(raw:string|null):VoicePreferences{
 try{
  const saved=JSON.parse(raw??'null');
  return {
   mode:saved?.mode==='ptt'?'ptt':'auto',
   noise:typeof saved?.noise==='boolean'?saved.noise:DEFAULT_VOICE.noise,
   threshold:typeof saved?.threshold==='number'?clampThreshold(saved.threshold):DEFAULT_VOICE.threshold
  };
 }catch{return {...DEFAULT_VOICE}}
}
// The displayed input meter scales RMS by 850; the threshold is RMS × 100.
export const thresholdMark=(threshold:number)=>Math.min(100,clampThreshold(threshold)*8.5);
