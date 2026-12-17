/** A local status, not a ping measurement. A voice subscription alone does not
 * prove that the server still recognises our seat in the room. */
export const ROOM_LEASE_MS=22_000;
export const PULSE_MS=6_000;
export const STALE_PULSE_MS=11_000;
export const RETRY_MS=2_500;

export type LinkHealth='offline'|'connecting'|'recovering'|'partial'|'connected';
type HealthInputs={
 online:boolean; fresh:boolean; ownLink:boolean; connectedOnce:boolean;
 linked:number; total:number;
};

export function roomHealth(state:HealthInputs):LinkHealth{
 if(!state.online)return 'offline';
 if(!state.fresh||!state.ownLink)return state.connectedOnce?'recovering':'connecting';
 if(state.linked<state.total)return 'partial';
 return 'connected';
}
export const canTransmit=(state:LinkHealth)=>state==='connected'||state==='partial';
export const leaseStale=(expires:number,now:number)=>expires>0&&now>=expires-ROOM_LEASE_MS+STALE_PULSE_MS;

export const healthLabels:Record<LinkHealth,string>={
 offline:'SIN RED',connecting:'CONECTANDO…',recovering:'RECONECTANDO…',
 partial:'ENLACE PARCIAL',connected:'CONECTADO'
};
