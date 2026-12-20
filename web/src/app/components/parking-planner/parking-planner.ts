import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, output, signal, untracked } from '@angular/core';
import type { MeetingLayout, PassRoute, Spot } from '../../services/pass-api';
import { PassService } from '../../services/pass.service';

const PALETTE = [
  { key: 'blanco', hex: '#e5eaf1' }, { key: 'negro', hex: '#252a35' }, { key: 'verde', hex: '#35b66c' },
  { key: 'azul', hex: '#4285e9' }, { key: 'rojo', hex: '#eb555a' }, { key: 'amarillo', hex: '#f5cb3b' }, { key: 'gris', hex: '#9aa5b5' },
] as const;
type Paint = typeof PALETTE[number]['key'];
interface Pilot { id: string; alias: string; car: string | null; car_id: string | null; spot: string | null; color: Paint | null; is_me: boolean; added?: boolean; guest?: boolean }
interface Reference { spot: string | null; color: Paint }
interface Plan { available: boolean; published?: boolean; editable?: boolean; revision?: number; layout?: MeetingLayout; people?: Pilot[]; reference?: Reference }
interface Member { id: string; alias: string; cars: { id: string; name: string }[] }
interface Row { convoy: string | null; spots: Spot[]; up: boolean }
interface Section { title: string; rows: Row[] }
const REF = 'fantasma-reference';
const emptyReference = (): Reference => ({ spot: null, color: 'blanco' });
const normalized = (s: string) => s.trim().toLocaleLowerCase('es');

@Component({
  selector: 'app-parking-planner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './parking-planner.html',
  styleUrl: './parking-planner.css',
})
export class ParkingPlanner {
  readonly route = input.required<PassRoute>();
  readonly admin = input(false);
  readonly published = output<void>();
  private readonly pass = inject(PassService);
  protected readonly palette = PALETTE;
  protected readonly refId = REF;
  protected readonly plan = signal<Plan | null>(null);
  protected readonly pilots = signal<Pilot[]>([]);
  protected readonly reference = signal<Reference>(emptyReference());
  protected readonly busy = signal(false);
  protected readonly loading = signal(false);
  protected readonly dirty = signal(false);
  protected readonly status = signal('');
  protected readonly error = signal('');
  protected readonly query = signal('');
  protected readonly members = signal<Member[]>([]);
  protected readonly searching = signal(false);
  protected readonly selectedMember = signal<Member | null>(null);
  protected readonly memberCar = signal('');
  protected readonly guestName = signal('');
  protected readonly guestCar = signal('');
  protected readonly selected = signal<string | null>(null);
  protected readonly activeArea = signal<number | 'all'>(0);
  protected readonly addMode = signal<'member' | 'guest' | null>(null);
  protected readonly hoverSpot = signal<string | null>(null);
  protected readonly ghost = signal<{ x: number; y: number; name: string; color: Paint | null } | null>(null);
  protected readonly editable = computed(() => this.admin() && this.plan()?.editable === true);
  protected readonly pool = computed(() => this.pilots().filter(p => !p.spot));
  protected readonly filled = computed(() => this.pilots().filter(p => p.spot && p.color).length);
  protected readonly membersAvailable = computed(() => this.members().filter(m => !this.pilots().some(p => p.id === m.id)));
  protected readonly myPilot = computed(() => this.pilots().find(p => p.is_me) ?? null);
  protected readonly mySpot = computed(() => this.spot(this.myPilot()?.spot ?? null));
  protected readonly refSpot = computed(() => this.spot(this.reference().spot));
  protected readonly selectedPilot = computed(() => this.pilots().find(p => p.id === this.selected()) ?? null);
  protected readonly selectionName = computed(() => this.selected() === REF ? 'Fantasma · Ghosty' : this.selectedPilot()?.alias ?? '');
  protected readonly selectionColor = computed(() => this.selected() === REF ? this.reference().color : this.selectedPilot()?.color ?? null);
  protected readonly canPublish = computed(() => this.editable() && !this.busy() && !!this.reference().spot && this.pilots().length > 0 && this.filled() === this.pilots().length);
  protected readonly sections = computed<Section[]>(() => {
    const spots = this.plan()?.layout?.spots ?? [];
    const by = new Map<string, Spot[]>();
    for (const s of spots) by.set(s.convoy, [...(by.get(s.convoy) ?? []), s]);
    for (const group of by.values()) group.sort((a, b) => b.lat - a.lat);
    const row = (n: string | null, i: number): Row => ({ convoy: n, spots: n ? by.get(n) ?? [] : [], up: i % 2 === 0 });
    if ([1, 2, 3, 4, 5, 6, 7].every(i => by.has(String(i))) && by.size === 7) {
      return [
        { title: 'Tramo norte', rows: ['1','3','5','7'].map(row) },
        { title: 'Tramo sur', rows: ['2','4','6',null].map(row) },
      ];
    }
    const ids = [...by.keys()].sort((a,b) => Number(a)-Number(b));
    return Array.from({ length: Math.ceil(ids.length/4) }, (_, i) => ({ title: 'Tramo ' + (i+1), rows: ids.slice(i*4,i*4+4).map(row) }));
  });
  private token = 0;
  private searchToken = 0;
  private alive = true;
  private dragState: { id: string; pointer: number; x: number; y: number; moved: boolean; button: HTMLElement } | null = null;
  private suppressUntil = 0;
  private searchTimer?: ReturnType<typeof setTimeout>;
  private draftKey = '';

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.alive = false; clearTimeout(this.searchTimer); this.token++; this.searchToken++; });
    effect(() => {
      const route = this.route(), account = this.pass.userId();
      untracked(() => {
        this.draftKey = account ? 'ts:parking:' + account + ':' + route.id : '';
        this.plan.set(null); this.selected.set(null); this.activeArea.set(0); this.addMode.set(null); this.query.set(''); this.members.set([]);
        this.selectedMember.set(null);this.pilots.set([]);this.reference.set(emptyReference());
        this.busy.set(false); this.dirty.set(false); this.error.set('');this.status.set('');
        if(account) void this.load(true);else this.loading.set(false);
      });
    });
  }

  private readDraft(revision: number, current: Pilot[]) {
    if (!this.admin() || !this.draftKey) return null;
    try {
      const d = JSON.parse(localStorage.getItem(this.draftKey) ?? 'null') as {revision:number;pilots:Pilot[];reference:Reference}|null;
      if (!d || d.revision!==revision || !Array.isArray(d.pilots)) return null;
      const valid = new Set(this.plan()?.layout?.spots.map(s=>s.id));
      const ids = new Set(current.map(p=>p.id));
      const seen = new Set<string>();
      const ref = d.reference?.spot && valid.has(d.reference.spot) ? d.reference : emptyReference();
      if(ref.spot)seen.add(ref.spot);
      const restore=(p:Pilot):Pilot=>{
        const old=d.pilots.find(x=>x.id===p.id);
        const pos=old?.spot&&valid.has(old.spot)&&!seen.has(old.spot)?old.spot:null;
        if(pos)seen.add(pos);
        return {...p,spot:pos,color:PALETTE.some(c=>c.key===old?.color)?old!.color:p.color};
      };
      return {people:[...current.map(restore),...d.pilots.filter(p=>(p.added||p.guest)&&!ids.has(p.id)).map(restore)],ref};
    } catch {return null;}
  }

  protected async load(restore = false) {
    const id=this.route().id, account=this.pass.userId(), stamp=++this.token;
    if(!account)return;
    this.loading.set(true);this.error.set('');
    const response=await this.pass.call<Plan>('route_parking',{p_route:id});
    if(!this.alive || stamp!==this.token || id!==this.route().id || account!==this.pass.userId())return;
    this.loading.set(false);
    if(!response.ok){this.error.set(response.error);return;}
    const previous=this.plan();
    this.plan.set(response);
    if(!response.available)return;
    const people=response.people??[],ref=response.reference??emptyReference();
    if(restore||!previous||previous.revision!==response.revision){
      const draft=restore?this.readDraft(response.revision??0,people):null;
      this.pilots.set(draft?.people??people);this.reference.set(draft?.ref??ref);
      this.dirty.set(!!draft);
      if(draft)this.status.set('Borrador recuperado. Aún no se han enviado avisos.');
    }else{
      const current=this.pilots(),ids=new Set(people.map(p=>p.id));
      this.pilots.set([...people.map(p=>{const old=current.find(x=>x.id===p.id);return old?{...p,spot:old.spot,color:old.color}:p}),...current.filter(p=>(p.added||p.guest)&&!ids.has(p.id))]);
    }
    if(this.editable())void this.searchMembers();
  }

  protected searchInput(e: Event) {
    this.query.set((e.target as HTMLInputElement).value);
    clearTimeout(this.searchTimer);this.searchTimer=setTimeout(()=>void this.searchMembers(),220);
  }
  protected async searchMembers() {
    if(!this.editable())return;
    const stamp=++this.searchToken,id=this.route().id,account=this.pass.userId();
    this.searching.set(true);
    const res=await this.pass.call<{items:Member[]}>('admin_parking_members',{p_route:id,p_query:this.query()});
    if(!this.alive||stamp!==this.searchToken||id!==this.route().id||account!==this.pass.userId())return;
    this.searching.set(false);
    if(res.ok)this.members.set(res.items);
    else this.error.set(res.error);
  }

  protected pickMember(m: Member) {
    this.selectedMember.set(m);
    this.memberCar.set(m.cars.length===1?m.cars[0].id:'');
  }
  protected addMember() {
    const m=this.selectedMember();
    if(!this.editable()||!m||this.pilots().some(p=>p.id===m.id))return;
    const car=m.cars.find(c=>c.id===this.memberCar());
    if(m.cars.length>1&&!car){this.error.set('Elige el coche con el que viene.');return;}
    this.pilots.update(p=>[...p,{id:m.id,alias:m.alias,car:car?.name??null,car_id:car?.id??null,spot:null,color:null,is_me:false,added:true}]);
    this.selectedMember.set(null);this.selected.set(m.id);this.addMode.set(null);this.error.set('');
    this.status.set(m.alias+' añadido al borrador. Elige color y plaza.');this.saveDraft();
  }
  protected addGuest(e: Event) {
    e.preventDefault();
    const alias=this.guestName().trim(),car=this.guestCar().trim();
    if(!this.editable()||!alias||this.pilots().some(p=>normalized(p.alias)===normalized(alias))||normalized(alias)==='ghosty'){this.error.set('Escribe un nombre nuevo.');return;}
    const id='guest-'+crypto.randomUUID();
    this.pilots.update(p=>[...p,{id,alias,car:car||null,car_id:null,spot:null,color:null,is_me:false,guest:true}]);
    this.guestName.set('');this.guestCar.set('');this.selected.set(id);this.addMode.set(null);this.error.set('');
    this.status.set(alias+' añadido sin cuenta. Cuando publiques podrás compartirle su plaza.');this.saveDraft();
  }
  protected value(e: Event){return (e.target as HTMLInputElement).value;}
  protected removeAdded() {
    const p=this.selectedPilot();
    if(!p||(!p.added&&!p.guest)||!this.editable())return;
    this.pilots.update(rows=>rows.filter(r=>r.id!==p.id));this.selected.set(null);this.saveDraft();
  }

  protected paint(c: Paint | null | undefined) {return PALETTE.find(v=>v.key===c)?.hex??'#738296';}
  protected spot(id:string|null) {return this.plan()?.layout?.spots.find(s=>s.id===id)??null;}
  protected at(id:string) {return this.pilots().find(p=>p.spot===id)??null;}
  protected select(id:string) {
    if(!this.editable()||this.busy()||Date.now()<this.suppressUntil)return;
    this.selected.set(this.selected()===id?null:id);this.error.set('');
  }
  protected clickSpot(s: Spot) {
    if(!this.editable()||this.busy()||Date.now()<this.suppressUntil)return;
    const occupying=this.reference().spot===s.id?REF:this.at(s.id)?.id;
    const current=this.selected();
    if(current&&current!==occupying)this.move(current,s.id);
    else if(occupying)this.select(occupying);
    else this.status.set('Selecciona antes un coche y después toca una plaza.');
  }
  protected changePaint(c: Paint) {
    const id=this.selected();
    if(!id||!this.editable()||this.busy())return;
    if(id===REF)this.reference.update(r=>({...r,color:c}));
    else this.pilots.update(rows=>rows.map(p=>p.id===id?{...p,color:c}:p));
    this.saveDraft();
  }

  private move(id:string,dst:string|null) {
    if(!this.editable()||this.busy()||(dst&&!this.spot(dst)))return;
    const src=id===REF?this.reference().spot:this.pilots().find(p=>p.id===id)?.spot??null;
    const other=dst?(this.reference().spot===dst?REF:this.at(dst)?.id):null;
    if(src===dst||id===other)return;
    this.pilots.update(rows=>rows.map(p=>p.id===id?{...p,spot:dst}:p.id===other?{...p,spot:src}:p));
    if(id===REF)this.reference.update(r=>({...r,spot:dst}));
    else if(other===REF)this.reference.update(r=>({...r,spot:src}));
    this.selected.set(null);this.error.set('');
    this.status.set(dst?'Plaza asignada en el borrador.':'Coche devuelto a la lista.');
    this.saveDraft();
  }
  protected returnToPool() {const id=this.selected();if(id)this.move(id,null);}
  protected pointerDown(e: PointerEvent) {
    if(!this.editable()||this.busy()||(e.pointerType==='mouse'&&e.button!==0))return;
    const b=(e.target as HTMLElement).closest<HTMLElement>('[data-parking-driver]');
    const id=b?.dataset['parkingDriver'];if(!b||!id)return;
    this.dragState={id,pointer:e.pointerId,x:e.clientX,y:e.clientY,moved:false,button:b};
    try{b.setPointerCapture(e.pointerId)}catch{}
  }
  protected pointerMove(e:PointerEvent) {
    const d=this.dragState;
    if(!d||d.pointer!==e.pointerId)return;
    if(!d.moved&&Math.hypot(e.clientX-d.x,e.clientY-d.y)<7)return;
    d.moved=true;if(e.cancelable)e.preventDefault();
    const p=this.pilots().find(p=>p.id===d.id);
    this.ghost.set({x:e.clientX,y:e.clientY,name:d.id===REF?'Fantasma':p?.alias??'',color:d.id===REF?this.reference().color:p?.color??null});
    const hit=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-parking-spot]');
    this.hoverSpot.set(hit?.dataset['parkingSpot']??null);
  }
  protected pointerEnd(e:PointerEvent,cancel=false) {
    const d=this.dragState;
    if(!d||d.pointer!==e.pointerId)return;
    this.dragState=null;this.ghost.set(null);this.hoverSpot.set(null);
    try{d.button.releasePointerCapture(e.pointerId)}catch{}
    if(!d.moved||cancel)return;
    this.suppressUntil=Date.now()+320;
    const hit=document.elementFromPoint(e.clientX,e.clientY);
    const spot=hit?.closest<HTMLElement>('[data-parking-spot]')?.dataset['parkingSpot'];
    if(spot)this.move(d.id,spot);
    else if(hit?.closest('[data-parking-pool]'))this.move(d.id,null);
  }
  private saveDraft() {
    if(!this.admin())return;
    this.dirty.set(true);
    if(!this.draftKey)return;
    try{localStorage.setItem(this.draftKey,JSON.stringify({revision:this.plan()?.revision??0,pilots:this.pilots(),reference:this.reference()}));}catch{}
  }

  protected async publish() {
    const plan=this.plan(),r=this.route(),account=this.pass.userId();
    if(!plan?.layout||!this.canPublish()||!confirm('¿Publicar los convoyes y avisar a los pilotos? Solo se avisará a quienes tengan cambios.'))return;
    this.busy.set(true);this.error.set('');this.status.set('');
    const result=await this.pass.call<{revision:number;notices:number}>('admin_publish_route_parking',{
      p_route:r.id,p_layout:plan.layout.id,p_reference_spot:this.reference().spot,p_reference_color:this.reference().color,
      p_assignments:this.pilots().filter(p=>!p.guest).map(p=>({id:p.id,spot:p.spot,color:p.color,car_id:p.car_id})),
      p_guests:this.pilots().filter(p=>p.guest).map(p=>({id:p.id,alias:p.alias,car:p.car,spot:p.spot,color:p.color})),p_revision:plan.revision??0
    });
    if(!this.alive||account!==this.pass.userId()||r.id!==this.route().id)return;
    this.busy.set(false);
    if(!result.ok){this.error.set(result.error);return;}
    try{localStorage.removeItem(this.draftKey)}catch{}
    this.plan.set(null);
    await this.load(true);
    this.status.set('Convoyes publicados. '+result.notices+' avisos en la campana; los dispositivos con notificaciones activadas recibirán el aviso. Puedes compartir la plaza de los invitados.');
    this.published.emit();
  }

  protected shareMessage(p:Pilot) {
    const s=this.spot(p.spot),r=this.refSpot();
    if(!s||!r)return '';
    return '🏁 TOUGE SPIRIT · '+this.route().title+'\n¡'+p.alias+'! Vas en el convoy '+s.convoy+', plaza '+s.plaza+' ('+p.color+').'+(s.leader?' Eres líder del convoy.':'')+
      '\nToma como referencia a Fantasma, el Toyota Celica de Ghosty, en el convoy '+r.convoy+', plaza '+r.plaza+' ('+this.reference().color+'). Sigue el plano para colocarte.\n📍 '+this.navigateUrl(s);
  }

  private imageFor(p:Pilot):Promise<Blob|null> {
    const me=this.spot(p.spot),ref=this.refSpot();if(!me||!ref)return Promise.resolve(null);
    const canvas=document.createElement('canvas'),sections=this.sections();
    canvas.width=1000;canvas.height=sections.length*520+220;
    const c=canvas.getContext('2d');if(!c)return Promise.resolve(null);
    c.fillStyle='#0a1325';c.fillRect(0,0,canvas.width,canvas.height);
    c.fillStyle='#f0f5ff';c.font='italic bold 40px system-ui';c.fillText('TOUGE SPIRIT',48,66);
    c.font='bold 30px system-ui';c.fillText(p.alias+' · Convoy '+me.convoy+' · Plaza '+me.plaza,48,118,904);
    c.fillStyle='#9ecfff';c.font='22px system-ui';c.fillText('Tu coche: '+p.color+'  |  Fantasma: convoy '+ref.convoy+' · plaza '+ref.plaza,48,158,904);
    sections.forEach((section,si)=>{
      const x0=50,y0=200+si*520,cols=Math.max(5,...section.rows.map(r=>r.spots.length)),w=900/cols;
      c.fillStyle='#c9d7e8';c.font='bold 20px system-ui';c.fillText(section.title,50,y0);
      section.rows.forEach((row,ri)=>{
        const y=y0+18+ri*110+(ri>=2?28:0);
        if(ri===2){c.fillStyle='#283649';c.fillRect(50,y-30,900,26);c.fillStyle='#c5d5e8';c.font='14px system-ui';c.fillText('CALLE DE CIRCULACIÓN',65,y-11);}
        row.spots.forEach((s,i)=>{
          const x=x0+i*w,isRef=s.id===ref.id,isMine=s.id===me.id,driver=this.at(s.id);
          c.fillStyle=isRef?'#143d31':isMine?'#143c61':'#283646';c.fillRect(x+2,y, w-4,106);
          c.strokeStyle=isRef?'#83f0a8':isMine?'#87c9ff':'#63768c';c.lineWidth=isRef||isMine?4:1;c.strokeRect(x+2,y,w-4,106);
          c.fillStyle='#e7edf5';c.font='bold 15px system-ui';c.fillText('C'+s.convoy+' · '+s.plaza,x+8,y+18,w-16);
          if(isRef||driver){
            const color=isRef?this.reference().color:driver!.color;
            const cx=x+w/2-13,cy=y+24;
            c.fillStyle='#090d14';c.fillRect(cx-3,cy+4,32,31);
            c.fillStyle=this.paint(color);c.fillRect(cx,cy,26,43);
            c.fillStyle='#29384d';c.fillRect(cx+4,cy+(row.up?7:29),18,8);c.fillRect(cx+4,cy+(row.up?29:7),18,6);
            c.fillStyle='#fff5c9';c.fillRect(cx+2,cy+(row.up?2:39),5,3);c.fillRect(cx+19,cy+(row.up?2:39),5,3);
            c.fillStyle='#f4f7ff';c.font='bold 15px system-ui';c.textAlign='center';c.fillText(isRef?'Fantasma':driver!.alias,x+w/2,y+84,w-10);
            c.fillStyle='#cedbed';c.font='14px system-ui';c.fillText(color??'Sin color',x+w/2,y+101,w-10);c.textAlign='left';
          }
        });
      });
    });
    c.font='bold 21px system-ui';c.fillStyle='#83f0a8';c.fillText('■ Fantasma · Ghosty',48,canvas.height-36);
    c.fillStyle='#87c9ff';c.fillText('■ Tu plaza',370,canvas.height-36);
    return new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  }
  protected async sharePilot(p:Pilot) {
    if(!this.admin()||!p.spot||!this.refSpot())return;
    if(!this.plan()?.published||this.dirty()){this.status.set('Publica el plano antes de compartir plazas.');return;}
    const blob=await this.imageFor(p);if(!blob){this.error.set('No se pudo preparar la imagen.');return;}
    const file=new File([blob],'touge-spirit-convoy-'+this.spot(p.spot)?.convoy+'.png',{type:'image/png'});
    const message=this.shareMessage(p);
    if(navigator.canShare?.({files:[file]})&&navigator.share){
      try{await navigator.share({title:'Touge Spirit · tu plaza',text:message,files:[file]});return;}catch(e){if(e instanceof DOMException&&e.name==='AbortError')return;}
    }
    const a=document.createElement('a');const url=URL.createObjectURL(file);a.href=url;a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    try{await navigator.clipboard.writeText(message);this.status.set('Imagen guardada y mensaje copiado. Pégalos en WhatsApp.');}
    catch{this.status.set('Imagen guardada. Usa «Copiar mensaje» para compartir el texto.');}
  }
  protected async copyPilot(p:Pilot) {
    if(!this.plan()?.published||this.dirty())return;
    try{await navigator.clipboard.writeText(this.shareMessage(p));this.status.set('Mensaje copiado para '+p.alias+'.');}
    catch{this.error.set('No se pudo copiar.');}
  }

  protected navigateUrl(s: Spot) {return 'https://www.google.com/maps/search/?api=1&query='+s.lat+','+s.lng;}
  protected relativeHint() {
    const me=this.mySpot(),ref=this.refSpot();
    if(!me||!ref)return '';
    if(me.id===ref.id)return 'Esta es la plaza de Fantasma.';
    if(me.convoy===ref.convoy)return 'Estás en el mismo convoy que Fantasma. Busca tu plaza en esa fila.';
    const same=this.sections().some(x=>x.rows.some(r=>r.convoy===me.convoy)&&x.rows.some(r=>r.convoy===ref.convoy));
    return same?'Estás en el mismo tramo del aparcamiento. Sigue el plano desde Fantasma.':'Estás en el otro tramo del aparcamiento. Busca el convoy de tu plaza en el plano.';
  }
}
