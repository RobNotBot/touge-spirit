import {encode} from "uqr";
import {afterNextRender, effect, untracked, ChangeDetectionStrategy, Component, computed, inject, signal, viewChild, ElementRef, OnDestroy} from '@angular/core';
import {PassService} from '../../services/pass.service';

type Person={pos:number;name:string;me:boolean;owner:boolean};
type Order={ticket:string;pos:number;items:Record<string,number>;sent:boolean;at:string};
type Due={pos:number;ref:string;cents:number;version:number;status:string;method:string|null;flags:string|null};
type Room={prices?:Record<string,number>;phone?:string;suggested?:Record<string,number>;dues?:Due[];code:string;label:string;closed:string|null;host:boolean;people:Person[];orders:Order[];menu:string[]};
/** El código solo llega si es tu mesa, ya estás sentado o eres admin. */
type Listing=Pick<Room,'label'|'closed'> & {code:string|null;billing?:boolean;joined:boolean;opened:string;manager:string;total:number};
type ResponseData=Room & {image?:string;tables:Listing[];allowed:boolean};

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
  protected bars=computed(()=>[...new Map(this.tables().map(t=>[t.label.trim().toLowerCase(),t.label])).values()]);
  protected products=computed(()=>{
    const counts=new Map<string,number>();
    for(const o of this.room()?.orders??[])for(const [k,v] of Object.entries(o.items))counts.set(k,(counts.get(k)??0)+v);
    return [...counts];
  });
  protected myDue=computed(()=>this.room()?.dues?.find(d=>this.room()?.people[d.pos-1]?.me));
  protected total=computed(()=>this.room()?.dues?.reduce((a,d)=>a+d.cents,0)??0);
  protected left=computed(()=>this.room()?.dues?.reduce((a,d)=>a+(['paid','own'].includes(d.status)?0:d.cents),0)??0);
  protected proof=signal('');
  protected paying=signal(false);
  protected scanning=signal(false);
  protected selectedBar=signal('');
  protected cents(v:string){return Math.round(Number(v)*100)}
  protected money(n:number){return (n/100).toLocaleString('es-ES',{style:'currency',currency:'EUR'})}
  protected price(r:Room,k:string){const prices=r.prices??r.suggested;return prices && Object.hasOwn(prices,k)?prices[k]:undefined}
  protected dishes=computed(()=>{
    const r=this.room();
    return [...new Set([...(r?.menu??[]),...(r?.host?this.products().map(([k])=>k):[])])];
  });
  protected editing=signal('');
  protected missing=computed(()=>this.products().filter(([k])=>this.price(this.room()!,k)==null).map(([k])=>k));
  protected startPrice(k:string,dialog:HTMLDialogElement,input:HTMLInputElement){
    this.editing.set(k);
    const v=this.price(this.room()!,k);
    input.value=v==null?'':(v/100).toFixed(2);
    dialog.showModal();input.focus();input.select();
  }
  protected savePrice(dialog:HTMLDialogElement,value:string){
    const name=this.editing();
    dialog.close();
    if(this.demo()){
      this.room.update(r=>r?{...r,suggested:{...r.suggested,[name]:this.cents(value)}}:null);
      return;
    }
    void this.run('price',{name,price:this.cents(value)});
  }
  protected bill(form:HTMLFormElement){
    const data=new FormData(form);
    if(this.missing().length)return;
    const prices=Object.fromEntries(this.products().map(([k])=>[k,this.price(this.room()!,k)]));
    if(confirm('¿Pasar a cobro? Se pausarán los pedidos y guardaremos estos precios para el bar.'))
      void this.run('bill',{phone:data.get('phone'),prices,count:this.room()?.orders.length});
  }
  protected review(d:Due,op:string){
    if(op==='confirm'&&!confirm('¿Has recibido '+this.money(d.cents)+' de '+this.room()?.people[d.pos-1]?.name+' '+(d.method==='bizum'?'en tu banco':'en efectivo')+'?'))return;
    if(op==='reject'&&!confirm('¿Pedir que repita el pago o corrija el justificante?'))return;
    void this.run(op,{ref:d.ref,version:d.version,...(op==='submit'?{method:'cash'}:{})});
  }
  protected async upload(input:HTMLInputElement,d:Due){
    const file=input.files?.[0];input.value='';if(!file||this.scanning())return;
    const code=this.room()?.code;
    this.scanning.set(true);this.error.set('');
    try{
      if(file.size>12582912)throw Error();
      const img=await createImageBitmap(file);
      const canvas=document.createElement('canvas'), scale=Math.min(1,1600/Math.max(img.width,img.height));
      canvas.width=img.width*scale;canvas.height=img.height*scale;
      const ctx=canvas.getContext('2d')!;ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);img.close();
      let image=canvas.toDataURL('image/jpeg',.84).split(',')[1];
      if(image.length>1100000)image=canvas.toDataURL('image/jpeg',.58).split(',')[1];
      if(image.length>1100000)throw Error();
      let flags='Lectura automática no disponible';
      try{flags=await checkReceipt(canvas,d)}catch{}
      if(this.room()?.code===code && this.myDue()?.ref===d.ref)
        await this.run('submit',{method:'bizum',ref:d.ref,version:d.version,image,flags});
    }catch{this.error.set('No se pudo leer la captura. Elige un JPG o PNG de hasta 12 MB.')}
    finally{this.scanning.set(false)}
  }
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
    this.paying.set(false);this.proof.set("");this.selectedBar.set("");this.codeError.set('');this.copied.set(false);this.demo.set(false);this.revision++;this.room.set(null);this.tables.set([]);this.allowed.set(false);this.ready.set(false);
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
  protected codeError=signal('');
  /** Entra con el código escrito (o el enlace de invitación pegado). */
  protected async joinCode(raw:string){
    const text=raw.trim().toUpperCase(), code=/[?&]MESA=([A-F0-9]{10})/.exec(text)?.[1]??text.replace(/[\s-]/g,'');
    this.codeError.set('');
    if(!/^[A-F0-9]{10}$/.test(code)){this.codeError.set('El código tiene 10 caracteres: números y letras de la A a la F.');return}
    await this.run('join',{},code);
    if(!this.room()&&this.error()){this.codeError.set(this.error());this.error.set('')}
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
    if(op==='proof'){this.proof.set(res.image?'data:image/jpeg;base64,'+res.image:'');return}
    if(op==='submit')this.paying.set(false);
    if(op==='confirm'||op==='reject')this.proof.set('');
    if(op==='price')this.notice.set('Precio actualizado · '+payload['name']+' · '+this.money(Number(payload['price'])));
    const previous=this.room();
    if(res.host && res.dues?.some(d=>d.status==='review' && !previous?.dues?.some(p=>p.ref===d.ref&&p.status==='review')))this.notice.set('Nuevo pago pendiente de revisión');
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
type ReaderWorker={recognize(c:HTMLCanvasElement):Promise<{data:{text:string}}>;terminate():Promise<unknown>};
async function checkReceipt(canvas:HTMLCanvasElement,d:Due){
  const w=window as Window & {Tesseract?:{createWorker(lang:string,mode:number,opts:object):Promise<ReaderWorker>}};
  if(!w.Tesseract)await new Promise<void>((ok,fail)=>{
    const script=document.createElement('script');script.src='/ocr/tesseract.min.js';script.onload=()=>ok();script.onerror=fail;document.head.append(script);
  });
  const base=location.origin+'/ocr/';
  let worker:ReaderWorker|undefined;
  const task=async()=>{
    worker=await w.Tesseract!.createWorker('spa',1,{workerPath:base+'worker.min.js',corePath:base+'tesseract-core-lstm.wasm.js',langPath:base,gzip:false});
    const {data:{text}}=await worker.recognize(canvas);
    const amounts=text.match(/\b\d+[.,]\d{2}\b/g)??[];
    const date=new Intl.DateTimeFormat('es-ES',{timeZone:'Europe/Madrid',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date());
    const ref=text.toUpperCase().replace(/[^A-Z0-9]/g,'').includes(d.ref.replace('-',''));
    return [amounts.some(x=>Math.round(Number(x.replace(',','.'))*100)===d.cents)?'Importe detectado':'Revisar importe',ref?'Concepto detectado':'Revisar concepto',text.replace(/[.-]/g,'/').includes(date)?'Fecha de hoy':'Revisar fecha'].join(' · ');
  };
  let timer=0;
  try{return await Promise.race([task(),new Promise<string>((_,fail)=>{timer=window.setTimeout(fail,25000)})])}
  finally{clearTimeout(timer);void worker?.terminate()}
}
