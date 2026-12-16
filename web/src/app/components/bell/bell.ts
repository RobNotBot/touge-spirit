import {seasonPin} from '../founder-badge/season-pins';
import { computed } from '@angular/core';
import { ScrollService } from '../../services/scroll.service';
import { ChangeDetectionStrategy, Component, ElementRef, inject, signal } from '@angular/core';
import { PassService } from '../../services/pass.service';


const timeFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Campana de avisos (solo con sesión): coche aprobado, misión completada, respuesta a tu reseña… */
@Component({
  selector: 'app-bell',
  styles: [`
    .push-options{padding:10px;border:1px solid #394d74;background:#101d35;border-radius:12px;margin-bottom:12px;color:#fff;font-size:13px}
    .push-options button{background:#2753ca;border:0;border-radius:8px;color:white;font:600 13px system-ui;padding:9px 12px;cursor:pointer;margin:6px 6px 2px 0}
    .push-options button:disabled{opacity:.55}
    .push-options p{font-size:12px;line-height:1.45;margin:4px 0;color:#ccdaef}
    .bell__btn.has-prizes{border-color:#ffcf72;color:#ffd583;background:#ffb63214}
    .has-prizes svg{animation:bell-ring 4.5s ease-in-out infinite;transform-origin:50% 15%}
    @keyframes bell-ring{0%,16%,100%{transform:rotate(0)}4%,12%{transform:rotate(14deg)}8%{transform:rotate(-14deg)}}
    @media(prefers-reduced-motion:reduce){.has-prizes svg{animation:none}}
    .bell__panel .prizes{margin:0 0 14px;padding:0}
    .bell__panel .prizes li{border-radius:10px;background:linear-gradient(110deg,#223252,#101826);border:1px solid #435780;padding:0}
    .bell__panel .prizes a{display:grid;gap:4px;padding:12px;overflow-wrap:anywhere}
    .bell__panel .prizes small{color:#ffda8b;font-weight:700}
    .prizes strong{font-size:15px;line-height:1.3}
    .prizes span{font-size:12px;color:#b8d5ff}
  `],
  template: `
    @if (pass.userId()) {
      <button class="bell__btn" [class.has-prizes]="count()>0" type="button" [attr.aria-expanded]="open()" aria-controls="bell-list"
              [attr.aria-label]="count() ? count() + ' recompensas de nivel pendientes' : 'Avisos'" (click)="toggle()">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v2m-6.5 6.5a6.5 6.5 0 0 1 13 0c0 3.7 1.1 5 2 6.4a.8.8 0 0 1-.7 1.2H4.2a.8.8 0 0 1-.7-1.2c.9-1.4 2-2.7 2-6.4zM10 21q2 2 4 0"/></svg>@if (count()) { <span class="bell__count">{{ count() }}</span> }
      </button>
      @if (open()) {
        <div class="bell__panel" id="bell-list" role="region" aria-label="Avisos">
          <div class="push-options">
            <strong>Avisos con la web cerrada</strong>
            @if(supported()){
              @if(enabled()){
                <p>Activos en este dispositivo</p>
                <button type="button" [disabled]="busy()" (click)="change('test')">Probar</button>
                <button type="button" [disabled]="busy()" (click)="change('remove')">Desactivar</button>
              }@else{
                <p>Solo al subir de nivel si hay un premio por reclamar.</p>
                <button type="button" [disabled]="busy()||!key()" (click)="change('add')">Activar avisos</button>
              }
            }@else{
              <p>En iPhone o iPad, abre la web en Safari, pulsa Compartir → Añadir a pantalla de inicio y entra desde el icono. En otros dispositivos usa un navegador compatible.</p>
            }
            <p role="status">{{feedback()}}</p>
          </div>
          @if(prizes().length){
            <p class="bell__title">Por reclamar · {{ prizes().length }}</p>
            <ul class="prizes">
            @for(item of prizes(); track item.key){
              <li><a [href]="item.link" (click)="visit($event,item.link)">
                <small>{{item.source}}</small><strong>Ya puedes reclamar · {{item.name}}</strong>
                <span>{{item.link==='#misiones'?'Ir a Misiones':'Ir al pase'}} para reclamar →</span>
              </a></li>
            }
            </ul>
          }
          @if(messages().length){<p class="bell__title">Avisos</p>}
          @if (messages().length) {
            <ul>
              @for (n of messages(); track n.id) {
                <li [class.is-new]="!n.read">
                  @if (n.link) { <a [href]="n.link" (click)="open.set(false)">{{ n.text }}</a> } @else { <span>{{ n.text }}</span> }
                  <small>{{ when(n.at) }}</small>
                </li>
              }
            </ul>
          } @else if (!prizes().length) {
            <p class="bell__empty">No tienes avisos.</p>
          }
        </div>
      }
    }
  `,
  host: { class: 'bell', '(document:keydown.escape)': 'open.set(false)', '(document:click)': 'outside($event)', '(window:scroll)': 'onScroll()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Bell {
  protected readonly pass = inject(PassService);
  private readonly host = inject(ElementRef<HTMLElement>);
  protected readonly open = signal(false);
  private readonly scroll=inject(ScrollService);
  protected readonly prizes=computed(()=>{
    const p=this.pass.profile();
    const items:{key:string;source:string;name:string;link:string}[]=[];
    if(!p||!this.pass.userId())return items;
    for(const m of p.missions){
      if(m.state==='available'&&m.reward)items.push({key:'m:'+m.code,source:'Misión · '+m.title,name:m.reward,link:'#misiones'});
    }
    for(const l of p.track){
      for(const track of ['free','premium'] as const){
        const r=l[track];
        if(r?.state==='available'&&r.name&&(track==='free'||p.premium)){
          items.push({key:track+l.level,source:'Nivel '+l.level+(track==='premium'?' · Premium':' · Gratis'),name:this.rewardName(l.level,r.name,r.type),link:'#pase'});
        }
      }
    }
    return items;
  });
  private rewardName(level:number,name:string,type:string){
    const season=this.pass.info()?.season;
    if(season?.id===1&&level===6&&type==='marco')return 'Banner Puerto de Luna';
    const medal=seasonPin(name,season?.name);
    return medal?'Insignia '+medal.name:name;
  }
  protected readonly messages=computed(()=>this.pass.notices().filter(n=>
    !this.prizes().some(i=>i.link==='#misiones'&&(n.text==='¡Misión completada: '+i.source.substring('Misión · '.length)+'!'||
      (i.key==='m:lider'&&n.text==='Ya puedes reclamar la insignia Líder de convoy en Misiones.')))));
  protected readonly count=computed(()=>this.prizes().filter(i=>i.link==='#pase').length);
  protected visit(event:MouseEvent,link:string){
    event.preventDefault();this.open.set(false);this.scroll.goTo(link);
  }
  protected readonly enabled=signal(false);
  protected readonly busy=signal(false);
  protected readonly feedback=signal('');
  protected readonly key=signal('');
  protected supported(){
    return typeof navigator!=='undefined'&&'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
  }
  private async checkDevice(){
    if(!this.supported()||this.busy())return;
    this.enabled.set(false);this.key.set('');this.feedback.set('');
    const id=this.pass.userId();
    try{
      await navigator.serviceWorker.register('/ts-push.js',{scope:'/'});
      const reg=await navigator.serviceWorker.ready;
      const sub=await reg?.pushManager?.getSubscription();
      const state=await this.pass.call<{key:string;active:boolean}>('ts_push_device',{p_action:'status',p_endpoint:sub?.endpoint??''});
      if(id!==this.pass.userId())return;
      if(!state.ok||!state.key)throw Error();
      this.enabled.set(!!sub&&state.active);this.key.set(state.key);
      if(Notification.permission==='denied')this.feedback.set('Permite las notificaciones en los ajustes del navegador.');
    }catch{this.feedback.set('Servicio de avisos no disponible en este momento.')}
  }
  protected async change(action:'add'|'remove'|'test'){
    if(this.busy())return;
    this.busy.set(true);this.feedback.set('');
    const id=this.pass.userId();
    let created:PushSubscription|undefined;
    try{
      if(action==='add'&&await Notification.requestPermission()!=='granted'){
        this.feedback.set('Permite las notificaciones en los ajustes de este sitio para activarlas.');return;
      }
      const reg=await navigator.serviceWorker.ready;
      let sub=await reg.pushManager.getSubscription();
      if(action==='add'){
        if(sub)await sub.unsubscribe();
        const raw=this.key().replace(/-/g,'+').replace(/_/g,'/');
        const key=Uint8Array.from(atob(raw),c=>c.charCodeAt(0));
        sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
        created=sub;
      }
      if(!sub||id!==this.pass.userId())throw Error();
      const result=await this.pass.call('ts_push_device',{p_action:action,p_endpoint:sub.endpoint,p_keys:sub.toJSON().keys});
      if(!result.ok)throw Error();
      if(action==='remove')await sub.unsubscribe();
      this.enabled.set(action!=='remove');
      this.feedback.set(action==='remove'?'Avisos desactivados.':action==='add'?'Recibirás solo avisos de subida de nivel con premio.':'Prueba solicitada. Comprueba las notificaciones de tu dispositivo.');
    }catch{
      if(created)await created.unsubscribe().catch(()=>false);
      this.feedback.set(action==='test'?'Espera 20 segundos y vuelve a probar.':'No se pudo completar el cambio. Revisa los permisos y la conexión.');
    }finally{this.busy.set(false)}
  }
  private openedAt = 0;

  protected async toggle() {
    const next = !this.open();
    this.open.set(next);
    this.openedAt = scrollY;
    if (next) {
      void this.checkDevice();
      await this.pass.refreshAlerts();
      void this.pass.readNotices();
    }
  }

  protected outside(e: MouseEvent) {
    if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.open.set(false);
  }

  /** Si se desplaza la página, la barra se esconde: el panel se cierra con ella. */
  protected onScroll() {
    if (this.open() && Math.abs(scrollY - this.openedAt) > 60) this.open.set(false);
  }

  protected when(iso: string) {
    return timeFmt.format(new Date(iso));
  }
}
