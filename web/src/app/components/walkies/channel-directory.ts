export interface RadioMember {id:string;alias:string;num:number|null}
export interface RadioDirectory {channels:{num:number;count:number}[];members:RadioMember[]}
export const fixedChannelNumbers=[1,2,3,4,5,6,7] as const;
export const channelName=(num:number|null)=>num===null?'Sin canal':'Canal '+String(num).padStart(2,'0');
const normalize=(value:string)=>value.normalize('NFD').replace(/\p{Diacritic}/gu,'').trim().toLowerCase();

export function channelCounts(members:RadioMember[]){
 const counts:Record<number,number>={0:0,1:0,2:0,3:0,4:0,5:0,6:0,7:0};
 for(const m of members)counts[m.num??0]=(counts[m.num??0]??0)+1;
 return counts;
}
export function availableFor(members:RadioMember[],channel:number,query:string,unassignedOnly:boolean){
 const search=normalize(query);
 return members.filter(m=>m.num!==channel&&(!unassignedOnly||m.num===null)&&normalize(m.alias).includes(search))
  .sort((a,b)=>Number(a.num!==null)-Number(b.num!==null)||a.alias.localeCompare(b.alias,'es',{sensitivity:'base'}));
}
