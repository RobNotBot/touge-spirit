import {encode} from "uqr";
import {afterNextRender, effect, untracked, ChangeDetectionStrategy, Component, computed, inject, signal, viewChild, ElementRef, OnDestroy} from '@angular/core';
import {PassService} from '../../services/pass.service';

type Person={pos:number;name:string;me:boolean;owner:boolean};
type Order={ticket:string;pos:number;items:Record<string,number>;sent:boolean;at:string};
type Room={code:string;label:string;closed:string|null;host:boolean;people:Person[];orders:Order[];menu:string[]};
type Listing=Pick<Room,'code'|'label'|'closed'> & {joined:boolean;opened:string;manager:string;total:number};
type ResponseData=Room & {tables:Listing[];allowed:boolean};

export function product(raw:string){
  const name=raw.trim().replace(/\s+/g,' ');
  if (/^(coca)?cola(zero|cero|0)$/i.test(name.replace(/[ -]/g,''))) return 'Coca-Cola Zero';
  return name;
}
@Component({selector:'app-mesas',templateUrl:'./mesas.html',styleUrl:'./mesas.css',changeDetection:ChangeDetectionStrategy.OnPush})
export class Mesas implements OnDestroy {
  protected productInput=product;
  protected pass=inject(PassService);
  private box=viewChild.required<ElementRef<HTMLDialogElement>>('box');
  protected room=signal<Room|null>(null);
  protected past=signal(false);
  protected tables=signal<Listing[]>([]);
  protected list=computed(()=>this.tables().filter(t=>!!t.closed===this.past()));
  protected allowed=signal(false);
  protected busy=signal(false);
  protected error=signal('');
  protected ready=signal(false);
  protected notice=signal('');
  protected choice=signal(0);
  protected basket=signal<Record<string,number>>({});
  protected lines=computed(()=>Object.entries(this.basket()));
  protected pending=computed(()=>this.room()?.orders.filter(o=>!o.sent)??[]);
  protected totals=computed(()=>{
    const counts=new Map<string,number>();
    for(const o of this.pending()) for(const [k,v] of Object.entries(o.items)) counts.set(k,(counts.get(k)??0)+v);
    return [...counts];
  });
  protected demo=signal(false);
  protected preview(){
    this.back(false);
    this.demo.set(true);
    this.room.set({label:'Mesa de prueba',code:'demo',host:true,closed:null,menu:['Coca-Cola Zero','Agua','Café con leche'],
      people:[this.pass.profile()?.alias??'Tú','Dani','Cami','Aitana'].map((name,i)=>({name,me:i===0,owner:i===0,pos:i+1})),
      orders:[{ticket:'example',pos:2,items:{'Coca-Cola Zero':1},sent:false,at:new Date().toISOString()}]});
  }
  private simulate(op:string,payload:Record<string,unknown>){
    const r=this.room();if(!r)return;
    const people=r.people.map(p=>({...p}));
    const orders=r.orders.map(o=>({...o}));
    const menu=[...r.menu];
    if(op==='menu' && payload['name'] && !menu.includes(String(payload['name'])))menu.push(String(payload['name']));
    if(op==='order'){
      orders.push({ticket:this.ticket,pos:people.find(p=>p.me)!.pos,items:this.basket(),sent:false,at:new Date().toISOString()});
      this.basket.set({});this.ticket='';this.notice.set('Pedido de prueba añadido.');
    }
    if(op==='sent')orders.forEach(o=>o.sent=true);
    if(op==='swap'){
      const a=Number(payload['a']),b=Number(payload['b']);
      for(const row of [...people,...orders])row.pos=row.pos===a?b:row.pos===b?a:row.pos;
      people.sort((x,y)=>x.pos-y.pos);
    }
    this.room.set({...r,people,orders,menu});
  }
  private timer?:ReturnType<typeof setInterval>;
  private revision=0;
  private polling=false;
  private ticket='';
  protected invite=signal('');
  protected copied=signal(false);
  protected url=computed(()=>{
    const r=this.room();
    return r && !r.closed && !this.demo() ? location.origin+'/?mesa='+r.code+'#perfil' : '';
  });
  protected qr=computed(()=>{
    const link=this.url();
    if(!link)return null;
    const {data}=encode(link,{ecc:'M',border:4});
    const path=data.map((row,y)=>row.map((on,x)=>on?'M'+x+' '+y+'h1v1h-1z':'').join('')).join('');
    return {path,view:'0 0 '+data.length+' '+data.length};
  });
  private pendingInvite=signal('');
  constructor(){
    afterNextRender(()=>{
      const url=new URL(location.href);
      const code=url.searchParams.get('mesa') ?? sessionStorage.getItem('ts_invite');
      if(!code || !/^[A-F0-9]{10}$/.test(code))return;
      sessionStorage.setItem('ts_invite',code);
      url.searchParams.delete('mesa');
      history.replaceState(history.state,'',url);
      this.pendingInvite.set(code);
    });
    effect(()=>{
      const code=this.pendingInvite();
      if(code && this.pass.profile())untracked(()=>{
        sessionStorage.removeItem('ts_invite');
        this.pendingInvite.set('');
        this.invite.set(code);
        this.open();
      });
    });
  }
  protected async copy(){
    try{await navigator.clipboard.writeText(this.url());this.copied.set(true)}
    catch{this.notice.set('Selecciona el enlace debajo del QR para copiarlo.')}
  }
  open(){
    if(this.box().nativeElement.open)return;
    this.back(false);
    this.past.set(false);
    this.box().nativeElement.showModal();
    if(this.pass.profile()) void this.run('list');
    this.timer=setInterval(()=>{
      if(!document.hidden && !this.busy() && !this.polling && this.ready() && !this.room()?.closed)
        void this.run(this.room()?'read':'list',{},this.room()?.code,true);
    },4500);
  }
  ngOnDestroy(){clearInterval(this.timer)}
  protected stop(){this.ngOnDestroy();this.invite.set("");this.back(false)}
  protected back(refresh=true){
    this.copied.set(false);this.demo.set(false);this.revision++;this.room.set(null);this.tables.set([]);this.allowed.set(false);this.ready.set(false);
    this.basket.set({});this.choice.set(0);this.notice.set('');this.error.set('');this.busy.set(false);this.ticket='';
    if(refresh) void this.run('list');
  }
  protected when(s:string){return new Date(s).toLocaleString('es-ES',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Madrid'})}
  protected summary(o:Order){return Object.entries(o.items).map(([k,v])=>v+' × '+k).join(' · ')}
  protected who(o:Order){return this.room()?.people.find(p=>p.pos===o.pos)?.name}
  protected last(pos:number){return this.room()?.orders.filter(o=>o.pos===pos).at(-1)}
  protected move(pos:number){
    const a=this.choice(); if(!a){this.choice.set(pos);return}
    this.choice.set(0);if(a!==pos) void this.run('swap',{a,b:pos});
  }
  protected add(raw:string,delta=1){
    if(this.busy()) return;
    let key=product(raw); if(!key)return;
    const map=new Map(this.lines());
    key=[...(this.room()?.menu??[]),...map.keys()].find(k=>k.toLowerCase()===key.toLowerCase())??key;
    const qty=(map.get(key)??0)+delta;
    if(qty>0)map.set(key,Math.min(qty,30));else map.delete(key);
    this.basket.set(Object.fromEntries(map));this.ticket='';
  }
  protected order(){
    this.ticket ||= crypto.randomUUID();
    void this.run('order',{items:this.basket(),ticket:this.ticket});
  }
  protected sent(){void this.run('sent',{tickets:this.pending().map(o=>o.ticket)})}
  protected closeRoom(){if(confirm('¿Cerrar la mesa y conservarla en el historial?'))void this.run('close')}
  protected async run(op:string,payload:Record<string,unknown>={},code=this.room()?.code??'',poll=false){
    if(this.busy())return;
    if(this.demo()){this.simulate(op,payload);return}
    if(poll)this.polling=true;else this.busy.set(true);
    const rev=++this.revision;
    const user=this.pass.userId();
    const res=await this.pass.call<ResponseData>('ts_mesa',{op,code_in:code,payload});
    if(poll)this.polling=false;
    if(rev!==this.revision)return;
    this.busy.set(false);
    if(user!==this.pass.userId()){this.box().nativeElement.close();return}
    if(!res.ok){this.error.set(op==='list'?'No se ha podido cargar el servicio de mesas.':res.error);return}
    this.error.set('');this.ready.set(true);
    if(op==='list'){this.allowed.set(res.allowed);const code=this.invite();
      this.tables.set(res.tables.filter(t=>!code || (t.code===code&&!t.closed)));return}
    if(op==='close'){this.past.set(true);this.back();return}
    const previous=this.room();
    this.invite.set("");this.room.set(res);
    if(op==='order'){this.basket.set({});this.ticket='';this.notice.set('Pedido enviado al responsable.')}
    if(op==='sent')this.notice.set('Ronda pedida al camarero.');
    if(previous && res.host){
      const ids=new Set(previous.orders.map(o=>o.ticket));
      const added=res.orders.filter(o=>!ids.has(o.ticket)&&!o.sent&&this.who(o)&&!res.people.find(p=>p.pos===o.pos)?.me);
      if(added.length)this.notice.set(added.map(o=>this.who(o)+' pide '+this.summary(o)).join(' / '));
    }
  }
}