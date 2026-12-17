import { Component, ChangeDetectionStrategy, effect, inject, input, signal, computed, untracked } from '@angular/core';
import { PassService } from '../../services/pass.service';
import { catalog, matchGame } from '../discars/games';

@Component({
  selector: 'app-profile-games',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="heading"><div><h3>Juegos</h3><small>{{ shown().length }} juegos</small></div>
      @if(editable()){<button type="button" class="action" (click)="toggle()" [disabled]="loading()||saving()">{{ editing()?'Cancelar':'Editar juegos' }}</button>}
    </header>
    @if (editing()) {
      <input type="search" aria-label="Buscar juego" placeholder="Busca un juego…" [value]="query()" (input)="query.set($any($event.target).value)">
      <div class="select-games">
      @for(g of filtered();track g.name){
        <button type="button" [attr.aria-pressed]="draft().includes(g.name)" (click)="choose(g.name)">
          <span>{{g.name}}</span><b>{{draft().includes(g.name)?'✓':'+'}}</b>
        </button>
      } @empty { <p>No hay juegos que coincidan.</p> }
      </div>
      <button class="btn btn--primary btn--sm" type="button" (click)="save()" [disabled]="saving()">{{saving()?'Guardando…':'Guardar '+draft().length+' juegos'}}</button>
    } @else {
      <div class="games">
        @for(g of cards();track g.name){
          <article><div class="art"><span>{{g.name}}</span>
            @if(g.cover){<img [src]="g.cover" alt="" loading="lazy" (error)="fallback($event,g.fallback)"/>}
          </div><strong>{{g.name}}</strong></article>
        } @empty {<p>{{loading()?'Cargando juegos…':editable()?'Añade los juegos que sueles jugar para encontrar compañeros.':'Todavía no ha añadido juegos.'}}</p>}
      </div>
    }
    @if(error()){<p role="status">{{error()}}</p>}
  `,
  styles:[`
    :host{display:block;min-width:0}.heading{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px}.heading h3{margin:0!important}.heading small,p{color:#9baac0;font-size:.8rem} .action{border:1px solid #53688c;border-radius:8px;padding:8px 10px;background:#172440;color:#e3edff;font-size:.78rem;cursor:pointer}
    .games{display:grid;grid-template-columns:repeat(auto-fill,minmax(85px,1fr));gap:10px}.games p{grid-column:1/-1}.games article{min-width:0}.art{aspect-ratio:2/2.65;position:relative;overflow:hidden;border-radius:8px;background:linear-gradient(140deg,#233b72,#0a1020);border:1px solid #ffffff20;display:grid;place-items:center}.art span{font-size:.75rem;text-align:center;padding:5px}.art img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.games strong{display:block;font-size:.77rem;line-height:1.25;margin-top:6px;overflow-wrap:anywhere}
    input{width:100%;background:#090f1c;border:1px solid #455b82;border-radius:7px;padding:10px;color:inherit;margin:4px 0 10px;font:inherit}.select-games{display:grid;grid-template-columns:repeat(auto-fill,minmax(132px,1fr));gap:6px;max-height:300px;overflow:auto;margin-bottom:12px}.select-games button{display:flex;gap:8px;align-items:center;justify-content:space-between;text-align:left;background:#0d1423;color:#b9c9e0;border:1px solid #30415b;border-radius:8px;padding:10px;font-size:.78rem;cursor:pointer}.select-games button[aria-pressed=true]{color:#fff;border-color:#80abff;background:#263f77}.select-games b{color:#9ec4ff}
  `]
})
export class ProfileGames {
  private pass=inject(PassService);
  readonly games=input<readonly string[]>([]);
  readonly editable=input(false);
  readonly own=signal<string[]>([]);
  readonly editing=signal(false);
  readonly loading=signal(false);
  readonly saving=signal(false);
  readonly error=signal('');
  readonly draft=signal<string[]>([]);
  readonly query=signal('');
  private generation=0;
  readonly shown=computed(()=>this.editable()?this.own():this.games());
  readonly cards=computed(()=>[...new Set(this.shown())].map(name=>catalog.find(g=>g.name===name)??{name,cover:'',fallback:''}));
  readonly filtered=computed(()=>catalog.filter(g=>matchGame(g.name,this.query())));
  constructor(){
    effect(()=>{
      const id=this.pass.userId(), editable=this.editable();
      untracked(()=>{const n=++this.generation;this.own.set([]);this.editing.set(false);this.loading.set(false);if(id&&editable)void this.load(n);});
    });
  }
  private async load(n:number){
    this.loading.set(true);
    const r=await this.pass.call<{games:string[]|null}>('ts_discars',{p_action:'rooms'});
    if(n!==this.generation)return;
    if(r.ok)this.own.set(r.games??[]);
    else this.error.set('No se pudieron cargar los juegos.');
    this.loading.set(false);
  }
  toggle(){this.error.set('');this.query.set('');this.draft.set([...this.own()]);this.editing.update(x=>!x);}
  choose(name:string){this.draft.update(list=>list.includes(name)?list.filter(g=>g!==name):[...list,name]);}
  async save(){
    if(this.saving())return;
    const n=this.generation;
    this.saving.set(true);this.error.set('');
    const r=await this.pass.call<{games:string[]|null}>('ts_discars',{p_action:'save',p_games:this.draft()});
    if(n===this.generation){if(r.ok){this.own.set(r.games??[]);this.editing.set(false);}else this.error.set(r.error);}
    this.saving.set(false);
  }
  fallback(e:Event,src:string){const img=e.target as HTMLImageElement;if(src&&img.src!==src)img.src=src;else img.hidden=true;}
}
