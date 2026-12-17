/** Discars-local audio mix. No mixer setting is broadcast or sent to the server. */
export type PilotMix = Readonly<{level:number; muted:boolean}>;
export type LocalMixer = Readonly<Record<string,PilotMix>>;
const defaultMix: PilotMix={level:100,muted:false};
export const pilotMix=(mix:LocalMixer,token:string):PilotMix=>mix[token]??defaultMix;
export const heardVolume=(mix:LocalMixer,token:string)=>pilotMix(mix,token).muted?0:pilotMix(mix,token).level;
export function clampVolume(value:number,max:number,fallback:number):number{
 return Number.isFinite(value)?Math.min(max,Math.max(0,Math.round(value))):fallback;
}
export function adjustPilot(mix:LocalMixer,token:string,value:number):LocalMixer{
 const current=pilotMix(mix,token);
 if(!Number.isFinite(value))return mix;
 const level=clampVolume(value,150,current.level);
 return {...mix,[token]:level===0?{level:current.level,muted:true}:{level,muted:false}};
}
export function togglePilot(mix:LocalMixer,token:string):LocalMixer{
 const current=pilotMix(mix,token);
 return {...mix,[token]:{...current,muted:!current.muted}};
}
export function retainPilots(mix:LocalMixer,tokens:readonly string[]):LocalMixer{
 const active=new Set(tokens);
 const entries=Object.entries(mix);
 if(entries.every(([token])=>active.has(token)))return mix;
 return Object.fromEntries(entries.filter(([token])=>active.has(token)));
}
export function localGain(mix:LocalMixer,token:string,master:number,deaf:boolean):number{
 return deaf?0:heardVolume(mix,token)*clampVolume(master,100,100)/10000;
}
/** Zero must be immediate; other gain changes use a short ramp to avoid pops. */
export function applyLocalGain(gain:AudioParam,target:number,now:number):void{
 gain.cancelScheduledValues(now);
 if(target===0)gain.setValueAtTime(0,now);
 else gain.setTargetAtTime(target,now,.018);
}
