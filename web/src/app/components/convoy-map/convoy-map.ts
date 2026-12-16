import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, effect, inject, signal, viewChild } from '@angular/core';
import { PassService } from '../../services/pass.service';

type Point = [number, number]; // latitud, longitud
type Source = 'manual' | 'carretera' | 'gpx';
interface Plan { points: Point[]; anchors: Point[]; source: Source }
interface Live { convoy: string; lat: number; lng: number; accuracy: number; updated_at: string }

const STADIUM: Point = [36.8400442, -2.4354344];
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ORTHO_URL = 'https://tms-pnoa-ma.idee.es/1.0.0/pnoa-ma/{z}/{x}/{-y}.jpeg';
const LABEL_URL = 'https://tms-ign-base.idee.es/1.0.0/IGNBaseOrto/{z}/{x}/{-y}.png';
const IGN_LINK = '<a href="https://www.ign.es/web/politica-datos" target="_blank" rel="noopener">CC BY 4.0 ign.es</a>';
const CONVOY_COLORS = ['#ffb347','#59c4ff','#4ade80','#c39bff','#f87171','#facc15'];
const ROUTER = 'https://routing.openstreetmap.de/routed-car/route/v1/driving/';
const MAX_POINTS = 10000;
const MAX_ANCHORS = 50;
const LIVE_INTERVAL_MS = 1000;
const GPS_MIN_SEND_MS = 900;
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' });
const point = (p: unknown): p is Point => Array.isArray(p) && p.length === 2 &&
  typeof p[0] === 'number' && typeof p[1] === 'number' &&
  Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;
const valid = (p: unknown): p is Plan => {
  if (!p || typeof p !== 'object') return false;
  const x = p as Plan;
  return ['manual','carretera','gpx'].includes(x.source) &&
    Array.isArray(x.points) && x.points.length >= 2 && x.points.length <= MAX_POINTS && x.points.every(point) &&
    Array.isArray(x.anchors) && x.anchors.length <= MAX_ANCHORS && x.anchors.every(point);
};
function km(points: Point[]) {
  let total=0;
  const rad=Math.PI/180;
  for(let i=1;i<points.length;i++){
    const [a,b]=points[i-1], [c,d]=points[i];
    const h=Math.sin((c-a)*rad/2)**2 + Math.cos(a*rad)*Math.cos(c*rad)*Math.sin((d-b)*rad/2)**2;
    total+=12742*Math.asin(Math.sqrt(Math.min(1,h)));
  }
  return total;
}
// Carga diferida con versiones y hashes oficiales; no ejecuta nada al prerenderizar.
let leaflet: Promise<any> | null = null;
function loadLeaflet(): Promise<any> {
  if (leaflet) return leaflet;
  leaflet = new Promise((resolve,reject) => {
    const link=document.createElement('link'), script=document.createElement('script');
    link.rel='stylesheet';
    link.href='https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css';
    link.integrity='sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=';
    link.crossOrigin='anonymous';
    script.src='https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
    script.integrity='sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=';
    script.crossOrigin='anonymous';
    let css=false, js=false;
    const finish=()=>{ if(css && js) resolve((window as unknown as {L:unknown}).L); };
    const fail=()=>{link.remove();script.remove();reject(new Error('No se pudo cargar el mapa.'));};
    link.onload=()=>{css=true;finish();}; script.onload=()=>{js=true;finish();};
    link.onerror=fail;script.onerror=fail;document.head.append(link,script);
  }).catch(e=>{leaflet=null;throw e;});
  return leaflet;
}

@Component({
  selector:'app-convoy-map',
  changeDetection:ChangeDetectionStrategy.OnPush,
  template:`
    <section class="convoy-entry" aria-label="Mapa de rutas y convoyes">
      <div class="entry-icon" aria-hidden="true">峠</div>
      <div class="entry-info"><h3>Mapa Touge Spirit</h3><p>Recorridos y convoys en directo</p></div>
      <button type="button" class="launch" (click)="toggle()">Abrir mapa <span aria-hidden="true">↗</span></button>
    </section>
    @if (opened()) {
      <dialog #mapDialog class="map-dialog" aria-labelledby="map-title" (cancel)="dismiss($event)">
        <header class="hud-header">
          <button type="button" class="icon-btn back" aria-label="Cerrar mapa" (click)="toggle()">←</button>
          <div class="hud-brand"><h2 id="map-title">TOUGE <i>SPIRIT</i></h2><p>Mapa de rutas</p></div>
          @if (selected() && activeDay()) {<span class="live-state" [class.active]="live().length || sharing()"><i></i>{{ live().length }} en directo</span>}
        </header>
        @if (pass.status() === 'loading') {<div class="empty-state">Conectando con el club…</div>}
        @else if (pass.status() !== 'ready') {<div class="empty-state">No se ha podido conectar con las actividades.</div>}
        @else if (!pass.userId()) {<div class="empty-state"><a href="#perfil" (click)="toggle()">Inicia sesión</a> para acceder al mapa de tus actividades.</div>}
        @else {
          <div class="map-stage">
            <div #mapElement class="map-canvas" aria-label="Mapa interactivo con el trazado fijo y posiciones de los convoyes"></div>
            @if (!mapReady()) {<span class="map-loading">Cargando cartografía…</span>}
            <div class="route-pick">
              <label for="convoy-activity">Ruta oficial</label>
              <select id="convoy-activity" [value]="selected()" (change)="choose($any($event.target).value)">
                <option value="">{{ activities().length ? 'Selecciona una ruta' : 'No hay rutas disponibles' }}</option>
                @for (route of activities(); track route.id) {<option [value]="route.id">{{ route.title }} · {{ route.date }}</option>}
              </select>
            </div>
            <div class="map-tools" aria-label="Controles del mapa">
              <button type="button" class="tool" [disabled]="!mapReady()" (click)="zoom(1)" aria-label="Acercar">+</button>
              <button type="button" class="tool" [disabled]="!mapReady()" (click)="zoom(-1)" aria-label="Alejar">−</button>
              <button type="button" class="tool layers" [disabled]="!mapReady()" (click)="switchMap()" [attr.aria-label]="mapMode()==='hybrid'?'Cambiar a mapa de carreteras':'Cambiar a vista aérea'">{{ mapMode()==='hybrid'?'Mapa':'Aéreo' }}</button>
              <button type="button" class="tool" [disabled]="!mapReady()" [class.on]="localGps()" [attr.aria-pressed]="localGps()" (click)="toggleLocalGps()" aria-label="Seguir mi posición">⌖</button>
            </div>
            @if (mapNotice()) {<p class="map-alert" role="status">{{ mapNotice() }}</p>}
            @if (editing()) {<span class="edit-indicator">Edición · toca el mapa</span>}
          </div>
          @if (selected()) {
            <div class="map-sheet">
              <div class="sheet-summary">
                <div class="route-stat"><strong>{{ distance().toFixed(1) }} <small>km</small></strong><span>{{ points().length>1 ? (source()==='manual'?'Dibujo manual':source()==='gpx'?'Track GPX':'Recorrido por carretera') : 'Sin trazado publicado' }}</span></div>
                <button type="button" class="soft-btn" [disabled]="!mapReady() || points().length<2" (click)="fit()">Ver recorrido</button>
                <button type="button" class="soft-btn disclosure" [attr.aria-expanded]="panelOpen() || editing()" (click)="togglePanel()" [disabled]="editing()" aria-label="Mostrar u ocultar detalles">{{panelOpen() || editing() ? 'Ocultar ⌄' : 'Detalles ⌃'}}</button>
              </div>
              @if (message()) {<p class="notice" role="status">{{ message() }}</p>}
              @if (panelOpen() || editing()) {
                <div class="sheet-scroll">
                  @if (points().length>1) {<button type="button" class="soft-btn" (click)="exportGpx()">Descargar GPX</button>}
                  @if (pass.isOrganizer()) {
                    @if (!editing()) {<button type="button" class="action-btn" [disabled]="!loaded() || !mapReady()" (click)="edit()">Editar trazado</button>}
                    @else {
                      <div class="editor">
                        <div class="section-title">Puntos de paso <span>{{ anchors().length }}</span></div>
                        <div class="actions">
                          <button class="soft-btn" type="button" (click)="addStadium()" [disabled]="anchors().length>0">Salida del estadio</button>
                          <button class="soft-btn" type="button" (click)="undo()" [disabled]="!anchors().length">Deshacer</button>
                          <button class="soft-btn" type="button" (click)="clear()">Vaciar</button>
                          <label class="soft-btn file">Importar GPX<input type="file" accept=".gpx,application/gpx+xml" (change)="importGpx($event)"></label>
                        </div>
                        <p class="hint">Marca y arrastra los puntos en orden. El dibujo manual no comprueba la calzada.</p>
                        @if (anchors().length) {<details class="point-list"><summary>Ver {{ anchors().length }} puntos</summary>
                          @for (p of anchors(); track $index; let i = $index) {<div><span>{{ i+1 }} · {{ p[0].toFixed(5) }}, {{ p[1].toFixed(5) }}</span><button type="button" class="soft-btn compact" (click)="removePoint(i)" [attr.aria-label]="'Eliminar punto '+(i+1)">Quitar</button></div>}
                        </details>}
                        <button type="button" class="soft-btn" [disabled]="anchors().length<2 || busy()" (click)="calculate()">{{busy()?'Calculando…':'Calcular por carretera'}}</button>
                        <p class="hint">El cálculo excluye autopistas cuando el servicio lo admite. Envía los puntos de planificación a OSRM, nunca el GPS en directo. Comprueba los accesos antes de publicar.</p>
                        <label class="verify"><input type="checkbox" [checked]="reviewed()" (change)="reviewed.set($any($event.target).checked)"> He revisado el trazado y es apto para los convoyes.</label>
                        <div class="actions"><button class="action-btn" type="button" [disabled]="points().length<2 || !reviewed() || busy()" (click)="publish()">Publicar recorrido fijo</button><button class="soft-btn" type="button" (click)="cancelEdit()">Cancelar</button></div>
                      </div>
                    }
                  }
                  <div class="live-panel">
                    <div class="section-title">Convoys en directo <span>{{ live().length }}</span></div>
                    @if (live().length) {<div class="live-list">@for (c of live(); track c.convoy) {
                      <button class="convoy-chip" type="button" (click)="focusConvoy(c)"><span class="convoy-number" [style.background]="convoyColor(c.convoy)">{{c.convoy}}</span><span>Convoy {{c.convoy}} <small>hace {{age(c.updated_at)}} s</small></span><span aria-hidden="true">›</span></button>
                    }</div>} @else {<p class="hint">{{activeDay()?'Ningún convoy comparte su posición ahora.':'Disponible el día de la ruta.'}}</p>}
                    @if (canShare()) {
                      @if (sharing()) {<button class="action-btn danger" type="button" (click)="stopSharing()">Dejar de compartir GPS</button>}
                      @else {<button class="action-btn" type="button" [disabled]="stopping()" (click)="startSharing()">Compartir GPS de mi convoy</button>}
                    }
                    <details class="privacy"><summary>GPS y seguridad</summary><p>Las ubicaciones se comparten voluntariamente con inscritos y organizadores durante la actividad; se actualizan aproximadamente cada segundo y no se conserva historial. El navegador puede suspender el envío al bloquear el móvil. Consulta el mapa como copiloto o con el coche estacionado. Si hay un corte, respeta la señalización.</p></details>
                  </div>
                  <a class="issue" [href]="mapMode()==='hybrid'?'https://www.ign.es/':'https://www.openstreetmap.org/fixthemap'" target="_blank" rel="noopener">Fuente cartográfica</a>
                </div>
              }
            </div>
          } @else {<div class="no-route">Selecciona una actividad para ver su recorrido y convoys.</div>}
        }
      </dialog>
    }
  `,
  styles:[`
    :host{display:block;margin-top:1.6rem}
    .convoy-entry{display:flex;align-items:center;gap:12px;padding:16px;border:1px solid #39313c;border-radius:16px;background:linear-gradient(115deg,#231923,#111118);color:#fff}
    .entry-icon{flex:0 0 46px;display:grid;place-items:center;height:46px;color:#ff4d92;background:#ff44891a;border:1px solid #ff448943;border-radius:12px;font-size:26px;font-weight:800}
    .entry-info{flex:1;min-width:0}.entry-info h3{margin:0;font:italic 800 clamp(1.05rem,3vw,1.5rem)/1.15 var(--font-display,system-ui)}.entry-info p{margin:4px 0 0;color:#a8a0ad;font-size:.78rem}
    .launch,.action-btn{border:0;background:#ff398c;color:#180915;border-radius:9px;padding:12px 14px;min-height:44px;font-weight:800;cursor:pointer}.launch{white-space:nowrap}.launch span{margin-left:4px}
    .map-dialog{position:fixed;inset:0;margin:0;padding:0;width:100%;height:100%;height:100dvh;max-width:none;max-height:none;box-sizing:border-box;border:0;background:#101016;color:#f8f6fb;overflow:hidden;font-family:var(--font-body,system-ui);color-scheme:dark;overscroll-behavior:contain}
    .map-dialog[open]{display:flex;flex-direction:column}.map-dialog::backdrop{background:#0b0b0f}
    .hud-header{flex:none;display:flex;gap:11px;align-items:center;padding:11px max(14px,env(safe-area-inset-right)) 11px max(14px,env(safe-area-inset-left));padding-top:max(11px,env(safe-area-inset-top));border-bottom:1px solid #302632;background:#141219;z-index:2;min-height:64px;box-sizing:border-box}
    .hud-brand{flex:1;min-width:0}.hud-brand h2{margin:0;font:italic 900 clamp(1.1rem,3vw,1.55rem)/1 var(--font-display,system-ui);letter-spacing:-.04em;color:#fff;white-space:nowrap}.hud-brand h2 i{color:#ff398c}.hud-brand p{margin:5px 0 0;color:#a9a0af;font:600 10px/1.1 system-ui;letter-spacing:.08em;text-transform:uppercase}
    .icon-btn,.tool,.soft-btn,.convoy-chip{border:1px solid #403a44;background:#201c25;color:#f6f1f8;font:650 .83rem/1.2 system-ui;cursor:pointer;min-height:44px;border-radius:9px;padding:9px 12px}.icon-btn{width:44px;padding:0;display:grid;place-items:center;font-size:22px;flex-shrink:0}.map-dialog button:disabled{opacity:.42;cursor:default}
    .live-state{display:flex;align-items:center;gap:5px;color:#b5aebc;font:650 11px system-ui;white-space:nowrap}.live-state i{width:7px;height:7px;border-radius:50%;background:#7a7182}.live-state.active i{background:#4ade80;box-shadow:0 0 10px #4ade8088}
    .map-stage{position:relative;flex:1 1 0;min-height:130px;isolation:isolate;overflow:hidden;background:#222521}.map-canvas{position:absolute;inset:0;background:#1a2225;z-index:0;color:#19181e}.map-loading{position:absolute;inset:0;display:grid;place-items:center;color:#fff;pointer-events:none;background:#19191c99;font-size:.9rem}
    .route-pick{position:absolute;z-index:500;top:12px;left:12px;right:72px;width:auto;max-width:420px;display:grid;gap:5px;padding:9px 11px;border:1px solid #fff2;background:#18141aee;box-shadow:0 6px 20px #0005;border-radius:12px;color:#fff}.route-pick label{font-size:10px;font-weight:700;color:#c6a9ba;letter-spacing:.06em;text-transform:uppercase}.route-pick select{box-sizing:border-box;width:100%;min-width:0;height:36px;border:0;border-bottom:1px solid #4d3e4a;background:#18141a;color:#fff;font:700 14px system-ui;padding:0 3px}
    .map-tools{position:absolute;top:12px;right:12px;z-index:500;display:grid;gap:7px}.tool{width:46px;height:46px;padding:0;background:#18141aee;border-color:#fff3;box-shadow:0 4px 14px #0005;font-size:25px;display:grid;place-items:center}.tool.layers{font-size:11px}.tool.on{background:#ff398c;color:#180915}.edit-indicator,.map-alert{position:absolute;z-index:500;left:12px;right:70px;bottom:25px;max-width:420px;max-height:70px;overflow:auto;background:#18141aee;color:#fff;border:1px solid #ff398c88;padding:9px 12px;border-radius:8px;font-size:.77rem;pointer-events:none}.edit-indicator{bottom:25px;width:max-content;right:auto;max-width:calc(100% - 85px);font-weight:750}.map-alert{bottom:58px;margin:0}
    .map-sheet{position:relative;z-index:1;flex:0 0 auto;min-height:0;max-height:44dvh;display:flex;flex-direction:column;background:#141219;border-top:1px solid #403041;box-shadow:0 -8px 24px #0007;padding-bottom:env(safe-area-inset-bottom);box-sizing:border-box}.sheet-summary{display:flex;gap:9px;align-items:center;padding:10px 14px;flex:none}.route-stat{flex:1;min-width:0;display:grid;gap:3px}.route-stat strong{font:800 25px/1 system-ui;letter-spacing:-.05em;color:#fff}.route-stat strong small{font-size:13px;font-weight:600;letter-spacing:0;color:#ff69ab}.route-stat>span{font-size:11px;color:#a8a0ad;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.disclosure{font-size:11px;white-space:nowrap}.sheet-scroll{overflow:auto;min-height:0;padding:3px 14px 14px;display:grid;gap:10px;overscroll-behavior:contain;scrollbar-width:thin}.sheet-scroll>.action-btn,.sheet-scroll>.soft-btn{width:100%;box-sizing:border-box}.editor,.live-panel{display:grid;gap:9px;border-top:1px solid #403341;padding:12px 0 2px;min-width:0}.section-title{font:750 13px system-ui;display:flex;align-items:center;justify-content:space-between;color:#f2eaf2}.section-title span{color:#ff67a6;font-variant-numeric:tabular-nums}.actions{display:flex;flex-wrap:wrap;gap:7px}.hint,.issue,.privacy{font-size:11px;line-height:1.5;color:#afa7b5;margin:0}.privacy p{margin:6px 0}.privacy summary,.point-list summary{cursor:pointer;color:#d4cbd7}.verify{display:flex;gap:8px;font-size:12px;align-items:flex-start;color:#dfd7e1}.verify input{margin-top:3px;accent-color:#ff398c}.notice{margin:0 14px 7px;font-size:11px;line-height:1.4;color:#e4b7ce;border-left:2px solid #ff398c;padding-left:9px;max-height:42px;overflow:auto;flex:none}.file{position:relative;display:grid;place-items:center;box-sizing:border-box;overflow:hidden}.file input{position:absolute;inset:0;opacity:0;width:100%;cursor:pointer}.point-list{font-size:12px;max-height:160px;overflow:auto}.point-list>div{display:flex;align-items:center;justify-content:space-between;gap:5px;padding:4px 0}.compact{min-height:34px;padding:6px 8px;font-size:11px}.danger{background:#b91c45;color:#fff}.live-list{display:grid;gap:6px}.convoy-chip{display:flex;gap:9px;align-items:center;text-align:left;width:100%}.convoy-chip>span:nth-child(2){flex:1;display:grid;gap:3px}.convoy-chip small{color:#b4aab9;font-size:10px}.convoy-number{width:30px;height:30px;border-radius:8px;display:grid;place-items:center;color:#101016;font-weight:850;font-size:16px}.empty-state,.no-route{padding:18px;color:#c6becb;font-size:13px}.no-route{border-top:1px solid #403041}.empty-state a,.issue{color:#ff8bbc}
    :host ::ng-deep .map-canvas .leaflet-control-attribution{font:10px system-ui;background:#17141de8;color:#eee;max-width:calc(100vw - 5px);white-space:normal;text-align:right}:host ::ng-deep .map-canvas .leaflet-control-attribution a{color:#f1d8e6}:host ::ng-deep .map-canvas .leaflet-tooltip{background:#18141aed;color:#fff;border:1px solid #ffffff44;box-shadow:0 2px 6px #0007;font-weight:750}:host ::ng-deep .map-canvas .leaflet-tooltip-top:before{border-top-color:#18141a}
    @media(min-width:850px){.map-sheet{position:absolute;left:18px;bottom:26px;width:365px;max-height:calc(100% - 175px);border:1px solid #ffffff22;border-radius:15px;overflow:hidden;background:#17141bed}.map-stage{min-height:0}.sheet-scroll{max-height:52dvh}.map-alert{left:auto;right:74px}.edit-indicator{left:auto;right:72px}}
    @media(max-height:500px) and (max-width:849px){.hud-header{min-height:47px;padding-top:5px;padding-bottom:5px}.map-sheet{max-height:43dvh}.map-stage{min-height:90px}.tool{width:37px;height:37px;min-height:37px}.map-tools{gap:4px}.route-pick{right:60px}.hud-brand p{display:none}}
    @media(max-width:390px){.convoy-entry{gap:9px;padding:12px}.entry-icon{display:none}.launch{font-size:12px;padding:10px}.hud-header{gap:8px}.live-state{font-size:10px}.sheet-summary{padding:8px 10px}.sheet-scroll{padding:3px 10px 10px}.route-stat strong{font-size:22px}}
  `]
})
export class ConvoyMap implements OnDestroy {
  protected readonly pass=inject(PassService);
  protected readonly opened=signal(false);
  protected readonly panelOpen=signal(true);
  protected readonly mapMode=signal<'hybrid'|'street'>('hybrid');
  protected readonly mapNotice=signal('');
  private readonly dialog=viewChild<ElementRef<HTMLDialogElement>>('mapDialog');
  protected readonly selected=signal('');
  protected readonly loaded=signal(false);
  protected readonly editing=signal(false);
  protected readonly reviewed=signal(false);
  protected readonly busy=signal(false);
  protected readonly sharing=signal(false);
  protected readonly localGps=signal(false);
  protected readonly stopping=signal(false);
  protected readonly message=signal('');
  protected readonly mapReady=signal(false);
  protected readonly anchors=signal<Point[]>([]);
  protected readonly points=signal<Point[]>([]);
  protected readonly source=signal<Source>('manual');
  protected readonly live=signal<Live[]>([]);
  protected readonly distance=computed(()=>km(this.points()));
  protected readonly activities=computed(()=>{
    const ids=new Set(this.pass.signups().filter(s=>s.me).map(s=>s.id));
    return this.pass.routes().filter(r=>r.kind==='ruta' && r.date>=today() && (this.pass.isOrganizer() || ids.has(r.id))).sort((a,b)=>a.date.localeCompare(b.date));
  });
  protected readonly activeDay=computed(()=>this.activities().some(r=>r.id===this.selected() && r.date===today()));
  protected readonly canShare=computed(()=>this.activeDay() && this.pass.signups().some(s=>s.id===this.selected() && s.leader && !!s.convoy));
  private readonly element=viewChild<ElementRef<HTMLDivElement>>('mapElement');
  private map:any;
  private L:any;
  private traceLayer:any;
  private baseLayer:any;
  private baseGeneration=0;
  private liveLayer:any;
  private ownLayer:any;
  private localWatch?:number;
  private localToken=0;
  private timer?: ReturnType<typeof setInterval>;
  private gpsTimer?: ReturnType<typeof setInterval>;
  private shareGeneration=0;
  private planPollAt=0;
  private planPollBusy=false;
  private generation=0;
  private liveBusy=false;
  private pingBusy=false;
  private pingPromise:Promise<unknown>=Promise.resolve();
  private lastPing=0;
  private lastRouteRequest=0;
  private routeRequest?:AbortController;
  private saved:Plan|null=null;

  constructor(){
    effect(onCleanup=>{
      const dialog=this.dialog()?.nativeElement;
      if(!dialog)return;
      if(!dialog.open)dialog.showModal();
      onCleanup(()=>{if(dialog.open)dialog.close();});
    });
    effect(onCleanup=>{
      const el=this.element()?.nativeElement;
      if(!el)return;
      let active=true;
      let observer:ResizeObserver|undefined;
      onCleanup(()=>{active=false;this.baseGeneration++;observer?.disconnect();this.map?.remove();this.map=undefined;this.baseLayer=undefined;this.traceLayer=undefined;this.liveLayer=undefined;this.ownLayer=undefined;this.mapReady.set(false);});
      void loadLeaflet().then(L=>{
        if(!active)return;
        this.L=L;this.map=L.map(el,{scrollWheelZoom:true,zoomControl:false,attributionControl:true,maxZoom:19}).setView(STADIUM,12);
        this.setBasemap(this.mapMode());
        if(typeof ResizeObserver!=='undefined'){observer=new ResizeObserver(()=>this.map?.invalidateSize({pan:false}));observer.observe(el);}
        this.traceLayer=L.layerGroup().addTo(this.map);
        this.liveLayer=L.layerGroup().addTo(this.map);
        this.ownLayer=L.layerGroup().addTo(this.map);
        this.map.on('click',(e:{latlng:{lat:number;lng:number}})=>{
          if(this.editing() && this.anchors().length<MAX_ANCHORS)this.changeAnchors([...this.anchors(),[+e.latlng.lat.toFixed(6),+e.latlng.lng.toFixed(6)]]);
        });
        this.mapReady.set(true);this.renderTrace();this.renderLive();this.fit();
      }).catch(()=>{if(active)this.message.set('No se pudo cargar la cartografía. Cierra y vuelve a abrir el mapa.');});
    });
    effect(()=>{this.points();this.anchors();this.editing();this.mapReady();this.renderTrace();});
    effect(()=>{this.live();this.mapReady();this.renderLive();});
    effect(()=>{
      const signed=this.pass.userId(), can=this.canShare(), org=this.pass.isOrganizer();
      if(!org&&this.editing())this.cancelEdit();
      if((!signed||!can)&&this.sharing())void this.stopSharing(false);
      if(!signed&&this.selected()){this.stopLocalGps();this.selected.set('');this.stopPolling();this.live.set([]);this.resetPlan();}
    });
  }

  protected toggle(){
    if(this.opened()){this.stopLocalGps();void this.stopSharing();this.stopPolling();this.routeRequest?.abort();this.generation++;this.selected.set('');this.resetPlan();this.opened.set(false);}
    else {this.opened.set(true);this.panelOpen.set(true);this.message.set('');this.mapNotice.set('');void this.pass.start();void this.pass.refreshSignups();}
  }
  protected dismiss(event:Event){event.preventDefault();this.toggle();}
  protected togglePanel(){if(!this.editing())this.panelOpen.update(v=>!v);}
  protected zoom(delta:number){if(this.map)this.map.setZoom(this.map.getZoom()+delta);}
  protected switchMap(){this.mapNotice.set('');this.setBasemap(this.mapMode()==='hybrid'?'street':'hybrid');}
  protected convoyColor(c:string){return CONVOY_COLORS[(Math.max(1,Number(c))-1)%CONVOY_COLORS.length];}
  private setBasemap(mode:'hybrid'|'street'){
    this.mapMode.set(mode);
    if(!this.map||!this.L)return;
    const generation=++this.baseGeneration;
    if(this.baseLayer)this.map.removeLayer(this.baseLayer);
    if(mode==='street'){
      this.baseLayer=this.L.tileLayer(TILE_URL,{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(this.map);
      return;
    }
    const aerial=this.L.tileLayer(ORTHO_URL,{maxZoom:19,maxNativeZoom:19,attribution:'PNOA MA · '+IGN_LINK});
    const labels=this.L.tileLayer(LABEL_URL,{maxZoom:19,maxNativeZoom:19,attribution:'IGNBaseOrto · '+IGN_LINK});
    let loaded=false, errors=0;
    aerial.on('tileload',()=>{loaded=true;});
    aerial.on('tileerror',()=>{
      if(generation!==this.baseGeneration||!this.map||loaded||++errors<3)return;
      this.mapNotice.set('Fotografía aérea no disponible. Se muestra el mapa de carreteras.');this.setBasemap('street');
    });
    this.baseLayer=this.L.layerGroup([aerial,labels]);this.baseLayer.addTo(this.map);
  }
  private resetPlan(){this.saved=null;this.points.set([]);this.anchors.set([]);this.source.set('manual');this.editing.set(false);this.reviewed.set(false);this.loaded.set(false);this.busy.set(false);}
  protected async choose(id:string){
    const g=++this.generation;this.stopLocalGps();
    await this.stopSharing(false);if(g!==this.generation)return;
    this.stopPolling();this.routeRequest?.abort();
    this.selected.set(id); this.panelOpen.set(true); this.planPollAt=0; this.resetPlan();this.live.set([]);this.message.set('');
    if(!id)return;
    const r=await this.pass.call<{plan:Plan|null}>('ts_map_get',{p_route:id});
    if(g!==this.generation)return;
    if(!r.ok){this.message.set('Mapa aún no disponible: '+r.error);return;}
    this.saved=valid(r.plan)?r.plan:null;this.restore();this.loaded.set(true);this.panelOpen.set(!this.saved&&this.pass.isOrganizer());
    this.fit();this.timer=setInterval(()=>{void this.poll();void this.refreshPlan();},LIVE_INTERVAL_MS);void this.poll();
  }
  private restore(){
    this.points.set(this.saved?.points??[]);this.anchors.set(this.saved?.anchors??[]);this.source.set(this.saved?.source??'manual');this.reviewed.set(false);
  }
  protected edit(){if(this.pass.isOrganizer()&&this.loaded()){this.panelOpen.set(true);this.editing.set(true);this.reviewed.set(false);}}
  protected cancelEdit(){this.routeRequest?.abort();this.busy.set(false);this.editing.set(false);this.restore();this.fit();}
  private changeAnchors(a:Point[]){
    this.routeRequest?.abort();this.busy.set(false);this.anchors.set(a);this.points.set(a);this.source.set('manual');this.reviewed.set(false);
  }
  protected addStadium(){this.changeAnchors([STADIUM]);this.map?.setView(STADIUM,15);}
  protected undo(){this.changeAnchors(this.anchors().slice(0,-1));}
  protected clear(){this.changeAnchors([]);}
  protected removePoint(i:number){this.changeAnchors(this.anchors().filter((_,j)=>i!==j));}
  protected fit(){this.stopLocalGps();if(this.map&&this.points().length>1){const desktop=this.map.getSize().x>=850;const tall=this.map.getSize().y>260;this.map.fitBounds(this.points(),{paddingTopLeft:[desktop?400:20,tall?100:24],paddingBottomRight:[65,28],maxZoom:16});}}
  private renderTrace(){
    if(!this.map||!this.traceLayer)return;
    this.traceLayer.clearLayers();
    if(this.points().length>1){this.L.polyline(this.points(),{weight:11,color:'#24101e',opacity:.88,interactive:false}).addTo(this.traceLayer);
      this.L.polyline(this.points(),{weight:6,color:'#ff398c',opacity:1,interactive:false,dashArray:this.source()==='manual'?'9 5':undefined}).addTo(this.traceLayer);}
    const editable=this.editing(), anchors=this.anchors();
    const markers=editable?anchors:this.points().length?[this.points()[0],this.points()[this.points().length-1]]:[];
    markers.forEach((p,i)=>{
      if(editable){
        const icon=this.L.divIcon({className:'ts-anchor',iconSize:[30,30],iconAnchor:[15,15],
          html:'<span style="display:grid;place-items:center;width:30px;height:30px;border-radius:50%;border:2px solid white;color:white;background:#ff398c;font-weight:800;box-shadow:0 2px 6px #0005">'+(i+1)+'</span>'});
        const m=this.L.marker(p,{icon,draggable:true,bubblingMouseEvents:false,keyboard:true,title:'Punto '+(i+1)}).addTo(this.traceLayer);
        m.on('dragend',()=>{
          const x=m.getLatLng();const next=[...this.anchors()];next[i]=[+x.lat.toFixed(6),+x.lng.toFixed(6)];this.changeAnchors(next);
        });
      }else{
        this.L.circleMarker(p,{radius:8,color:'#fff',weight:2,fillColor:i===0?'#4ade80':'#ff398c',fillOpacity:1,bubblingMouseEvents:false})
          .addTo(this.traceLayer).bindTooltip(i===0?'Salida':'Final',{direction:'top'});
      }
    });
  }
  protected async calculate(){
    const a=this.anchors();
    if(!this.editing()||a.length<2||this.busy()||Date.now()-this.lastRouteRequest<1500)return;
    this.lastRouteRequest=Date.now();const ctl=new AbortController();this.routeRequest=ctl;this.busy.set(true);this.message.set('');
    const coords=a.map(p=>p[1]+','+p[0]).join(';');
    try{
      const response=await fetch(ROUTER+coords+'?overview=full&geometries=geojson&steps=false&exclude=motorway',{signal:ctl.signal,credentials:'omit'});
      const result=await response.json();const raw=result?.routes?.[0]?.geometry?.coordinates;
      if(!response.ok||result.code!=='Ok'||!Array.isArray(raw))throw new Error('No se encontró un itinerario que excluya autopistas.');
      const positions=raw.map((p:unknown)=>Array.isArray(p)?[p[1],p[0]]:p);
      const plan={points:positions,anchors:a,source:'carretera'};
      if(!valid(plan))throw new Error('Trazado demasiado largo o inválido.');
      if(ctl.signal.aborted)return;
      this.points.set(plan.points);this.source.set('carretera');this.reviewed.set(false);this.fit();
      this.message.set('Trazado calculado. Comprueba que cada tramo coincida con el que deseas antes de publicarlo.');
    }catch(e){if(!ctl.signal.aborted)this.message.set(e instanceof Error?e.message:'No se pudo calcular. Puedes dibujar o importar un GPX.');}
    finally{if(this.routeRequest===ctl){this.busy.set(false);this.routeRequest=undefined;}}
  }
  protected async importGpx(e:Event){
    const input=e.target as HTMLInputElement, file=input.files?.[0];input.value='';if(!file||!this.editing())return;
    if(file.size>3000000){this.message.set('El GPX supera 3 MB.');return;}
    const g=this.generation;
    try{
      const xml=new DOMParser().parseFromString(await file.text(),'application/xml');
      if(xml.querySelector('parsererror'))throw new Error('GPX inválido.');
      const tracks=Array.from(xml.getElementsByTagNameNS('*','trkseg'));
      const routes=Array.from(xml.getElementsByTagNameNS('*','rte'));
      if(tracks.length+routes.length!==1)throw new Error('Importa un GPX con un solo track continuo.');
      const nodes=tracks.length?tracks[0].getElementsByTagNameNS('*','trkpt'):routes[0].getElementsByTagNameNS('*','rtept');
      const coords=Array.from(nodes).map(n=>n.hasAttribute('lat')&&n.hasAttribute('lon')?[Number(n.getAttribute('lat')),Number(n.getAttribute('lon'))]:[]);
      const plan={points:coords,anchors:[],source:'gpx'};
      if(!valid(plan))throw new Error('El GPX debe incluir entre 2 y 10.000 coordenadas válidas.');
      if(g!==this.generation||!this.editing())return;
      this.routeRequest?.abort();this.busy.set(false);this.points.set(plan.points);this.anchors.set([]);this.source.set('gpx');this.reviewed.set(false);this.fit();
      this.message.set('Track importado. Se conservará su geometría, sin recalcular.');
    }catch(err){this.message.set(err instanceof Error?err.message:'No se pudo importar el GPX.');}
  }
  protected exportGpx(){
    const name='Touge Spirit';
    const xml='<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Touge Spirit" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>'+name+'</name><trkseg>'+this.points().map(p=>'<trkpt lat="'+p[0]+'" lon="'+p[1]+'"/>').join('')+'</trkseg></trk></gpx>';
    const url=URL.createObjectURL(new Blob([xml],{type:'application/gpx+xml'}));
    const a=document.createElement('a');a.href=url;a.download='touge-spirit-ruta.gpx';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  protected async publish(){
    if(!this.editing()||!this.reviewed()||this.busy())return;
    const plan:Plan={points:this.points(),anchors:this.anchors(),source:this.source()};if(!valid(plan))return;
    const g=this.generation;this.busy.set(true);
    const r=await this.pass.call('ts_map_save',{p_route:this.selected(),p_plan:plan});
    if(g!==this.generation)return;
    this.busy.set(false);
    if(!r.ok){this.message.set(r.error);return;}
    this.saved=plan;this.editing.set(false);this.reviewed.set(false);this.message.set('Recorrido publicado. Los miembros inscritos recibirán exactamente este trazado.');
  }
  private async refreshPlan(){
    if(!this.loaded()||this.editing()||this.planPollBusy||!this.selected()||Date.now()-this.planPollAt<30000)return;
    const g=this.generation;this.planPollAt=Date.now();this.planPollBusy=true;
    const r=await this.pass.call<{plan:Plan|null}>('ts_map_get',{p_route:this.selected()});
    this.planPollBusy=false;
    if(g!==this.generation||this.editing()||!r.ok)return;
    const plan=valid(r.plan)?r.plan:null;
    if(JSON.stringify(plan)!==JSON.stringify(this.saved)){
      this.saved=plan;this.restore();this.fit();this.message.set('El organizador ha actualizado el recorrido publicado.');
    }
  }
  private stopPolling(){if(this.timer)clearInterval(this.timer);this.timer=undefined;}
  private async poll(){
    this.live.update(rows=>rows.filter(p=>Date.now()-Date.parse(p.updated_at)<45000));
    if(!this.activeDay()){this.live.set([]);return;}
    if(this.liveBusy||!this.selected()||document.hidden)return;
    const g=this.generation;this.liveBusy=true;
    const r=await this.pass.call<{ positions:Live[] }>('ts_map_live',{p_route:this.selected()});
    this.liveBusy=false;
    if(g!==this.generation)return;
    if(r.ok&&Array.isArray(r.positions))this.live.set(r.positions.filter(p=>/^\d{1,2}$/.test(p.convoy)&&point([p.lat,p.lng])&&Date.now()-Date.parse(p.updated_at)<45000));
    else this.live.set([]);
  }
  protected age(t:string){return Math.max(0,Math.floor((Date.now()-Date.parse(t))/1000));}
  private renderLive(){
    if(!this.liveLayer)return;
    this.liveLayer.clearLayers();
    for(const c of this.live()){
      const color=this.convoyColor(c.convoy);
      const icon=this.L.divIcon({className:'ts-convoy-marker',iconSize:[38,38],iconAnchor:[19,19],html:'<span style="display:grid;place-items:center;width:34px;height:34px;box-sizing:border-box;border:3px solid #fff;border-radius:11px;background:'+color+';color:#141019;font:900 16px system-ui;box-shadow:0 0 0 4px #18121bcc,0 2px 10px #0009">'+c.convoy+'</span>'});
      this.L.marker([c.lat,c.lng],{icon,title:'Convoy '+c.convoy}).bindTooltip('Convoy '+c.convoy,{permanent:true,direction:'top',offset:[0,-18]}).addTo(this.liveLayer);
    }
  }
  protected toggleLocalGps(){
    if(this.localGps()){this.stopLocalGps();return;}
    if(!navigator.geolocation||!this.mapReady()){this.message.set('GPS no disponible.');return;}
    if(!window.confirm('¿Centrar el mapa en tu ubicación? Tu posición no se enviará al club salvo que actives por separado el GPS del convoy.'))return;
    this.localGps.set(true);
    const token=++this.localToken;
    this.localWatch=navigator.geolocation.watchPosition(pos=>{
      if(!this.localGps()||token!==this.localToken||!this.map||!this.ownLayer)return;
      const p:Point=[pos.coords.latitude,pos.coords.longitude];if(!point(p))return;
      this.ownLayer.clearLayers();
      this.L.circleMarker(p,{radius:9,color:'#fff',weight:3,fillColor:'#111827',fillOpacity:1}).bindTooltip('Mi posición',{direction:'bottom'}).addTo(this.ownLayer);
      this.map.panTo(p,{animate:false});
    },err=>{
      if(token!==this.localToken)return;
      this.message.set('No se pudo seguir tu posición: '+(err.code===1?'permiso denegado':'GPS no disponible'));
      this.stopLocalGps();
    },{enableHighAccuracy:true,maximumAge:LIVE_INTERVAL_MS,timeout:15000});
  }
  private stopLocalGps(){
    this.localToken++;
    if(this.localWatch!==undefined)navigator.geolocation.clearWatch(this.localWatch);
    this.localWatch=undefined;this.localGps.set(false);this.ownLayer?.clearLayers();
  }
  protected focusConvoy(c:Live){this.stopLocalGps();this.map?.setView([c.lat,c.lng],Math.max(this.map.getZoom(),14));}
  protected startSharing(){
    if(!this.canShare()||this.sharing()||this.stopping()||!navigator.geolocation){this.message.set('GPS no disponible o no eres líder de esta actividad.');return;}
    if(!window.confirm('¿Compartir la ubicación de este dispositivo con los inscritos y organizadores durante esta actividad? Puedes detenerla cuando quieras. Actívala solo con el coche parado.'))return;
    const route=this.selected(), user=this.pass.userId();this.sharing.set(true);this.lastPing=0;this.message.set('Esperando señal GPS…');
    const sg=++this.shareGeneration;
    let requesting=false;
    const sample=()=>{
      if(requesting||!this.sharing()||sg!==this.shareGeneration||route!==this.selected()||user!==this.pass.userId()||!this.canShare()||this.pingBusy||Date.now()-this.lastPing<GPS_MIN_SEND_MS)return;
      requesting=true;
      navigator.geolocation.getCurrentPosition(pos=>{
        requesting=false;
        if(!this.sharing()||sg!==this.shareGeneration||route!==this.selected()||user!==this.pass.userId()||!this.canShare())return;
        const {latitude:lat,longitude:lng,accuracy}=pos.coords;
        if(!point([lat,lng])||!Number.isFinite(accuracy)||accuracy>250){this.message.set('Señal GPS imprecisa; esperando una posición mejor.');return;}
        this.lastPing=Date.now();this.pingBusy=true;
        this.pingPromise=this.pass.call('ts_map_ping',{p_route:route,p_lat:lat,p_lng:lng,p_accuracy:accuracy}).then(r=>{
          if(!this.sharing()||sg!==this.shareGeneration||route!==this.selected())return;
          if(!r.ok){this.message.set('No se pudo enviar el GPS: '+r.error);void this.stopSharing(false);}
          else this.message.set('GPS compartido con los inscritos.');
        }).finally(()=>{this.pingBusy=false;});
      },err=>{
        requesting=false;
        if(!this.sharing()||sg!==this.shareGeneration)return;
        this.message.set(err.code===1?'Permiso de ubicación denegado.':'No se puede obtener la ubicación.');
        if(err.code===1)void this.stopSharing(false);
      },{enableHighAccuracy:true,maximumAge:LIVE_INTERVAL_MS,timeout:15000});
    };
    sample();this.gpsTimer=setInterval(sample,LIVE_INTERVAL_MS);
  }
  protected async stopSharing(notice=true){
    const was=this.sharing(), route=this.selected();
    if(this.gpsTimer)clearInterval(this.gpsTimer);
    this.gpsTimer=undefined;this.shareGeneration++;this.sharing.set(false);
    if(was&&route){
      this.stopping.set(true);
      await this.pingPromise;const r=await this.pass.call('ts_map_stop',{p_route:route});
      this.stopping.set(false);void this.poll();
      if(notice)this.message.set(r.ok?'Ubicación compartida desactivada.':'GPS desactivado; la última posición caducará en 45 segundos.');
    }
  }
  ngOnDestroy(){this.stopLocalGps();void this.stopSharing(false);this.stopPolling();this.routeRequest?.abort();this.generation++;}
}
