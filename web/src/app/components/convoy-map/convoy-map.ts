import { googleLayer, watchAuth } from './google-layer';
import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, effect, inject, signal, viewChild } from '@angular/core';
import { PassService } from '../../services/pass.service';

type Point = [number, number]; // latitud, longitud
type Source = 'manual' | 'carretera' | 'gpx';
interface Plan { points: Point[]; anchors: Point[]; source: Source }
interface Live { convoy: string; lat: number; lng: number; accuracy: number; updated_at: string }

const STADIUM: Point = [36.8400442, -2.4354344];
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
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
    <section class="convoy-shell" aria-label="Mapa de rutas y convoyes">
      <div class="convoy-head">
        <div><p class="eyebrow"><span class="dot"></span> NAVEGACIÓN · 峠</p><h3>Mapa Touge Spirit</h3></div>
        <button type="button" class="map-btn primary" (click)="toggle()">{{ opened() ? 'Cerrar mapa' : 'Abrir mapa' }}</button>
      </div>
      @if (opened()) {
        @if (pass.status() === 'loading') { <p class="notice">Conectando con el club…</p> }
        @else if (pass.status() !== 'ready') { <p class="notice">No se ha podido conectar con las actividades.</p> }
        @else if (!pass.userId()) { <p class="notice"><a href="#perfil">Inicia sesión</a> para ver tus rutas y convoyes.</p>
          @if(previewEnabled){<div class="map-toolbar" aria-live="polite">
            @if(googleActive()){
              <b>Google Maps</b>
              <button type="button" class="map-btn" [attr.aria-pressed]="satellite()" (click)="changeType(true)">Satélite</button>
              <button type="button" class="map-btn" [attr.aria-pressed]="!satellite()" (click)="changeType(false)">Calles</button>
            } @else if(problem()){
              <span>{{ problem() }}</span>
              <button type="button" class="map-btn" (click)="retryGoogle()">Reintentar Google Maps</button>
            }
          </div><div #preview class="map-canvas" aria-label="Vista previa de Almería"></div>} }
        @else {
          <label class="route-label">Actividad
            <select [value]="selected()" (change)="choose($any($event.target).value)">
              <option value="">Selecciona una ruta</option>
              @for (route of activities(); track route.id) {
                <option [value]="route.id">{{ route.title }} · {{ route.date }}</option>
              }
            </select>
          </label>
          <div class="map-toolbar" aria-live="polite">
            @if(googleActive()){
              <b>Google Maps</b>
              <button type="button" class="map-btn" [attr.aria-pressed]="satellite()" (click)="changeType(true)">Satélite</button>
              <button type="button" class="map-btn" [attr.aria-pressed]="!satellite()" (click)="changeType(false)">Calles</button>
            } @else if(problem()){
              <span>{{ problem() }}</span>
              <button type="button" class="map-btn" (click)="retryGoogle()">Reintentar Google Maps</button>
            }
          </div>
          <div class="map-frame">
              <div #mapElement class="map-canvas" aria-label="Mapa interactivo con el trazado fijo y posiciones de los convoyes"></div>
              @if(!mapReady()) {<span class="map-loading">{{problem() ? 'Cargando mapa alternativo…' : 'Cargando Google Maps…'}}</span>}
            </div>
          @if (selected()) {
            @if (loaded() && points().length < 2 && !editing()) {<p class="hint">Aún no hay un trazado publicado para esta actividad.</p>}
            <div class="map-toolbar">
              <span><b>{{ distance().toFixed(1) }}</b> km de trazado</span>
              <span>{{ source() === 'manual' ? 'Dibujo manual' : source() === 'gpx' ? 'Track GPX' : 'Trazado calculado' }}</span>
              <button type="button" class="map-btn" [disabled]="!mapReady()" (click)="fit()">Ver recorrido</button>
              <button type="button" class="map-btn" [disabled]="!mapReady()" [attr.aria-pressed]="localGps()" (click)="toggleLocalGps()">{{ localGps() ? 'Dejar de seguirme' : 'Seguir mi posición' }}</button>
              @if(points().length > 1) {<button type="button" class="map-btn" (click)="exportGpx()">Descargar GPX</button>}
            </div>
            @if (pass.isOrganizer()) {
              @if (!editing()) {
                <button type="button" class="map-btn primary" [disabled]="!loaded() || !mapReady()" (click)="edit()">Editar trazado</button>
              } @else {
                <div class="editor">
                  <div class="map-toolbar">
                    <button class="map-btn" type="button" (click)="addStadium()" [disabled]="anchors().length > 0">Salida del estadio</button>
                    <button class="map-btn" type="button" (click)="undo()" [disabled]="!anchors().length">Deshacer punto</button>
                    <button class="map-btn" type="button" (click)="clear()">Vaciar borrador</button>
                    <label class="map-btn file">Importar GPX<input type="file" accept=".gpx,application/gpx+xml" (change)="importGpx($event)"></label>
                  </div>
                  <p class="hint">Toca la carretera en orden para colocar puntos. Arrastra o quita los puntos de paso si es necesario. El dibujo manual une puntos sin comprobar calzada; añade suficientes puntos o calcula por carretera.</p>
                  <div class="point-list">
                    @for (p of anchors(); track $index; let i = $index) {
                      <div><span>{{ i+1 }} · {{ p[0].toFixed(5) }}, {{ p[1].toFixed(5) }}</span>
                      <button type="button" class="map-btn compact" (click)="removePoint(i)" [attr.aria-label]="'Eliminar punto '+(i+1)">Quitar</button></div>
                    }
                  </div>
                  <button type="button" class="map-btn" [disabled]="anchors().length < 2 || busy()" (click)="calculate()">{{ busy() ? 'Calculando…' : 'Calcular por carretera' }}</button>
                  <p class="hint">El cálculo excluye autopistas cuando el servicio lo admite. Envía únicamente los puntos de planificación al proveedor OSRM; nunca las posiciones en directo. Comprueba señalización, firme y accesos antes de publicar.</p>
                  <label class="verify"><input type="checkbox" [checked]="reviewed()" (change)="reviewed.set($any($event.target).checked)"> He revisado el trazado en el mapa y es apto para los convoyes.</label>
                  <div class="map-toolbar"><button class="map-btn primary" type="button" [disabled]="points().length<2 || !reviewed() || busy()" (click)="publish()">Publicar recorrido fijo</button>
                    <button class="map-btn" type="button" (click)="cancelEdit()">Cancelar edición</button>
                  </div>
                </div>
              }
            }
            <div class="live-panel">
              <div><h4>Convoys en directo</h4><p class="hint">Solo los inscritos y organizadores pueden ver las posiciones durante el día de la actividad. Se actualizan aproximadamente cada segundo mientras el navegador y la conexión lo permitan.</p></div>
              @if (canShare()) {
                @if (sharing()) {<button class="map-btn danger" type="button" (click)="stopSharing()">Dejar de compartir GPS</button>}
                @else {<button class="map-btn primary" type="button" [disabled]="stopping()" (click)="startSharing()">Compartir GPS de mi convoy</button>}
                <p class="hint">Voluntario: activa el GPS antes de salir. No se guarda un historial de desplazamientos. El navegador puede suspender el envío al bloquear el móvil.</p>
              }
              @if (live().length) {
                <div class="live-list">@for (c of live(); track c.convoy) {
                  <button class="map-btn convoy-chip" type="button" (click)="focusConvoy(c)"><span class="live-dot"></span> Convoy {{ c.convoy }} <small>· hace {{ age(c.updated_at) }} s</small></button>
                }</div>
              } @else {<p class="hint">{{ activeDay() ? 'No hay convoyes compartiendo una ubicación reciente.' : 'La ubicación se habilita el día de la ruta.' }}</p>}
              <p class="hint">Consulta el mapa únicamente como copiloto o con el coche estacionado. Si hay un corte, no sigas el trazado a ciegas.</p>
            </div>
            @if (message()) {<p class="notice" role="status">{{ message() }}</p>}
            @if(googleActive()){<span class="hint">Google Maps · Trazado de Touge Spirit</span>}
            @else if(mapReady()){<a class="issue" href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">OpenStreetMap · Informar de un error</a>}
          }
        }
      }
    </section>
  `,
  styles:[`
    :host{display:block;margin-top:1.6rem}
    .convoy-shell{border:1px solid var(--line-2);background:var(--panel);border-radius:16px;padding:clamp(.85rem,2.5vw,1.5rem);display:grid;gap:1rem}
    .convoy-head{display:flex;align-items:center;justify-content:space-between;gap:.8rem;flex-wrap:wrap}
    .convoy-head .eyebrow{margin:0 0 .4rem}.convoy-head h3{font:italic 800 clamp(1.35rem,3vw,2.1rem)/1.1 var(--font-display)}
    .map-btn{border:1px solid var(--line-2);background:var(--panel-2);border-radius:8px;color:var(--text);padding:.55rem .8rem;font-weight:650;min-height:44px;cursor:pointer;text-align:center}
    .map-toolbar .map-btn[aria-pressed="true"]{background:#2759d9;color:white;border-color:#759aff}
    .map-toolbar b:first-child{margin-right:auto}
    .map-btn:disabled{opacity:.42;cursor:default}.primary{background:var(--accent);border-color:var(--accent-hi);color:white}.danger{background:#a52230;border-color:#e54851;color:white}.compact{min-height:36px;font-size:.8rem;padding:.3rem .6rem}
    .route-label{display:grid;gap:.35rem;color:var(--muted);font-size:.85rem}.route-label select{min-width:0;width:100%;border:1px solid var(--line-2);background:var(--bg-2);border-radius:8px;padding:.7rem;color:var(--text)}
    .map-frame{position:relative;isolation:isolate;border-radius:12px;overflow:hidden;border:1px solid var(--line-2);background:#d6d9db}
    .map-canvas{height:clamp(340px,56vh,590px);width:100%;color:#161920;z-index:0}
    .map-loading{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none;color:#242832}
    .map-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:.55rem;font-size:.85rem;color:var(--muted)}.map-toolbar b{font-size:1.1rem;color:var(--text)}
    .editor,.live-panel{display:grid;gap:.75rem;padding:1rem;background:var(--bg-2);border-radius:12px;border:1px solid var(--line);min-width:0}
    .notice{background:#7398ff12;border-left:3px solid var(--accent-hi);padding:.7rem .85rem;margin:0;overflow-wrap:anywhere}.notice a,.issue{color:var(--accent-hi);text-decoration:underline}
    .hint,.issue{font-size:.82rem;color:var(--muted);margin:0}.verify{display:flex;gap:.55rem;align-items:flex-start;font-size:.9rem}.verify input{margin-top:.25rem;accent-color:var(--accent)}
    .file{position:relative;overflow:hidden;cursor:pointer}.file input{position:absolute;inset:0;opacity:0;cursor:pointer;width:100%}
    .point-list{display:grid;gap:.3rem;max-height:180px;overflow:auto}.point-list:empty{display:none}.point-list div{display:flex;align-items:center;justify-content:space-between;gap:.4rem;font:600 .8rem var(--font-tech)}
    .live-list{display:flex;gap:.5rem;flex-wrap:wrap}.convoy-chip{display:flex;gap:.45rem;align-items:center}.live-dot{height:9px;width:9px;background:var(--green);border-radius:50%}
    @media(max-width:600px){.convoy-shell{padding:.75rem}.map-canvas{height:420px}.editor,.live-panel{padding:.7rem}.map-toolbar{gap:.4rem}}
  `]
})
export class ConvoyMap implements OnDestroy {
  protected readonly pass=inject(PassService);
  protected readonly opened=signal(false);
  protected readonly selected=signal('');
  protected readonly loaded=signal(false);
  protected readonly editing=signal(false);
  protected readonly reviewed=signal(false);
  protected readonly busy=signal(false);
  protected readonly sharing=signal(false);
  protected readonly localGps=signal(false);
  protected readonly stopping=signal(false);
  protected readonly message=signal('');
  protected readonly googleActive=signal(false);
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
  protected readonly previewEnabled=typeof location!=='undefined' && new URLSearchParams(location.search).get('vista')==='mapa';
  private readonly preview=viewChild<ElementRef<HTMLDivElement>>('preview');
  protected readonly satellite=signal(true);
  protected readonly problem=signal('');
  protected retryGoogle(){window.location.reload();}
  protected changeType(satellite:boolean){
    this.map?.map?.setMapTypeId(satellite?'hybrid':'roadmap');
    this.satellite.set(satellite);
  }
  private map:any;
  private L:any;
  private traceLayer:any;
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
      const preview=this.preview()?.nativeElement;
      const el=this.element()?.nativeElement??preview;
      if(!el)return;
      let active=true, backup=false;
      this.problem.set('');this.satellite.set(true);
      const fallback=(error?:unknown)=>{
        if(!active||backup)return;
        backup=true;
        this.googleActive.set(false);
        const reason=error instanceof Error && error.message!=='Maps authentication'?'No se pudo cargar Google Maps.':'Google Maps rechazó la conexión.';
        this.problem.set(reason+(preview?'':' Mapa alternativo · OpenStreetMap'));
        this.map?.remove();this.map=undefined;this.mapReady.set(false);
        el.replaceChildren();
        if(preview)return;
        void loadLeaflet().then(L=>mount(L,false)).catch(()=>{if(active)this.message.set('No se pudo cargar el mapa. Vuelve a abrirlo.');});
      };
      const unsubscribe=watchAuth(fallback);
      onCleanup(()=>{active=false;unsubscribe();this.googleActive.set(false);this.map?.remove();this.map=undefined;this.traceLayer=undefined;this.liveLayer=undefined;this.ownLayer=undefined;this.mapReady.set(false);});
      const mount=(L:any,google:boolean)=>{
        if(!active||(google&&backup))return;
        this.googleActive.set(google);
        this.L=L;this.map=L.map(el,{scrollWheelZoom:false,zoomControl:true}).setView(STADIUM,14);
        if(preview)return;
        if(!google)L.tileLayer(TILE_URL,{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(this.map);
        this.traceLayer=L.layerGroup().addTo(this.map);
        this.liveLayer=L.layerGroup().addTo(this.map);
        this.ownLayer=L.layerGroup().addTo(this.map);
        this.map.on('click',(e:{latlng:{lat:number;lng:number}})=>{
          if(this.editing() && this.anchors().length<MAX_ANCHORS)this.changeAnchors([...this.anchors(),[+e.latlng.lat.toFixed(6),+e.latlng.lng.toFixed(6)]]);
        });
        this.mapReady.set(true);this.renderTrace();this.renderLive();this.fit();
      };
      void googleLayer().then(L=>mount(L,true)).catch(fallback);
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
    else {this.opened.set(true);this.message.set('');void this.pass.start();void this.pass.refreshSignups();}
  }
  private resetPlan(){this.saved=null;this.points.set([]);this.anchors.set([]);this.source.set('manual');this.editing.set(false);this.reviewed.set(false);this.loaded.set(false);this.busy.set(false);}
  protected async choose(id:string){
    const g=++this.generation;this.stopLocalGps();
    await this.stopSharing(false);if(g!==this.generation)return;
    this.stopPolling();this.routeRequest?.abort();
    this.selected.set(id); this.planPollAt=0; this.resetPlan();this.live.set([]);this.message.set('');
    if(!id)return;
    const r=await this.pass.call<{plan:Plan|null}>('ts_map_get',{p_route:id});
    if(g!==this.generation)return;
    if(!r.ok){this.message.set('Mapa aún no disponible: '+r.error);return;}
    this.saved=valid(r.plan)?r.plan:null;this.restore();this.loaded.set(true);
    this.fit();this.timer=setInterval(()=>{void this.poll();void this.refreshPlan();},LIVE_INTERVAL_MS);void this.poll();
  }
  private restore(){
    this.points.set(this.saved?.points??[]);this.anchors.set(this.saved?.anchors??[]);this.source.set(this.saved?.source??'manual');this.reviewed.set(false);
  }
  protected edit(){if(this.pass.isOrganizer()&&this.loaded()){this.editing.set(true);this.reviewed.set(false);}}
  protected cancelEdit(){this.routeRequest?.abort();this.busy.set(false);this.editing.set(false);this.restore();this.fit();}
  private changeAnchors(a:Point[]){
    this.routeRequest?.abort();this.busy.set(false);this.anchors.set(a);this.points.set(a);this.source.set('manual');this.reviewed.set(false);
  }
  protected addStadium(){this.changeAnchors([STADIUM]);this.map?.setView(STADIUM,15);}
  protected undo(){this.changeAnchors(this.anchors().slice(0,-1));}
  protected clear(){this.changeAnchors([]);}
  protected removePoint(i:number){this.changeAnchors(this.anchors().filter((_,j)=>i!==j));}
  protected fit(){this.stopLocalGps();if(this.map&&this.points().length>1)this.map.fitBounds(this.points(),{padding:[25,25],maxZoom:15});}
  private renderTrace(){
    if(!this.map||!this.traceLayer)return;
    this.traceLayer.clearLayers();
    if(this.points().length>1){this.L.polyline(this.points(),{weight:8,color:'#101820',opacity:.8,interactive:false}).addTo(this.traceLayer);
      this.L.polyline(this.points(),{weight:5,color:'#315df5',opacity:.95,interactive:false,dashArray:this.source()==='manual'?'9 5':undefined}).addTo(this.traceLayer);}
    const editable=this.editing(), anchors=this.anchors();
    const markers=editable?anchors:this.points().length?[this.points()[0],this.points()[this.points().length-1]]:[];
    markers.forEach((p,i)=>{
      if(editable){
        const icon=this.L.divIcon({className:'ts-anchor',iconSize:[30,30],iconAnchor:[15,15],
          html:'<span style="display:grid;place-items:center;width:30px;height:30px;border-radius:50%;border:2px solid white;color:white;background:#2a5ce6;font-weight:800;box-shadow:0 2px 6px #0005">'+(i+1)+'</span>'});
        const m=this.L.marker(p,{icon,draggable:true,bubblingMouseEvents:false,keyboard:true,title:'Punto '+(i+1)}).addTo(this.traceLayer);
        m.on('dragend',()=>{
          const x=m.getLatLng();const next=[...this.anchors()];next[i]=[+x.lat.toFixed(6),+x.lng.toFixed(6)];this.changeAnchors(next);
        });
      }else{
        this.L.circleMarker(p,{radius:8,color:'#fff',weight:2,fillColor:i===0?'#23964c':'#2a5ce6',fillOpacity:1,bubblingMouseEvents:false})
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
      const color=['#ef4444','#0ea5e9','#16a34a','#a855f7','#f59e0b','#ec4899'][Number(c.convoy)%6];
      this.L.circleMarker([c.lat,c.lng],{radius:11,color:'#fff',weight:3,fillColor:color,fillOpacity:1})
        .bindTooltip('Convoy '+c.convoy,{permanent:true,direction:'top',offset:[0,-8]}).addTo(this.liveLayer);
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
