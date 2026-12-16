import {matchGame} from '../discars/games';
import { GarageDoor } from '../garage-door/garage-door';
import {Component,ElementRef,computed,inject,signal,viewChild} from '@angular/core';
import {PassService} from '../../services/pass.service';
import type {RankRow} from '../../services/pass-api';
import {Avatar} from '../avatar/avatar';

type Person=Pick<RankRow,'alias'|'avatar'>&{games?:string[]};
const fold=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();

@Component({
 selector:'app-members',imports:[Avatar,GarageDoor],
 template:`<dialog #panel aria-label="Miembros de Touge Spirit" (close)="reset()">
 <header><strong>MIEMBROS</strong><button type="button" aria-label="Cerrar" (click)="panel.close()">×</button></header>
 @if(selected();as p){
 <button class="back" (click)="selected.set(null)">← Volver a resultados</button>
 <section>
 <app-avatar [alias]="p.alias" [photo]="p.avatar" [frame]="rank()?.frame" size="lg"/>
 <h2>{{p.alias}}</h2>@if(p.games?.length){<p>{{p.games?.join(' · ')}}</p>}
 @if(rank();as r){
 @if(r.title){<p>{{r.title}}</p>}
 <div class="stats"><b>Nivel {{r.level}}</b><span>{{r.xp}} XP</span><span>{{r.activities}} actividades</span></div>
 }
 @if(cars().length){<app-garage-door [cars]="cars()" [owner]="p.alias" />}
 </section>
 }@else{
 <input autofocus type="search" aria-label="Buscar por alias o juego" placeholder="Buscar por alias o juego…" [value]="query()" (input)="query.set($any($event.target).value)">
 <div class="list">
 @for(p of results();track p.alias){
 <button class="row" (click)="selected.set(p)"><app-avatar [alias]="p.alias" [photo]="p.avatar" [frame]="ranks().get(p.alias)?.frame" size="sm"/>
 <b>{{p.alias}}@if(p.games?.length){<small style="display:block;font-weight:400">{{summary(p)}}</small>}</b>@if(ranks().get(p.alias);as r){<small>Nv. {{r.level}}</small>}<span>›</span></button>
 }@empty{<p>{{loading()?'Buscando miembros…':query()?'Sin coincidencias para ese alias o juego.':'No hay perfiles públicos disponibles.'}}</p>}
 </div>}
 </dialog>`,
 styles:[`
 dialog{margin:auto;padding:20px;width:min(92vw,480px);max-height:85dvh;border:1px solid #344365;border-radius:20px;background:linear-gradient(145deg,#142443,#090e19 60%);color:white;overflow:auto}
 dialog::backdrop{background:#030817cd;backdrop-filter:blur(6px)}
 header,.row,.stats{display:flex;align-items:center;justify-content:space-between;gap:12px}
 strong{font:bold italic 22px system-ui;letter-spacing:1px}
 button,input{color:inherit;background:transparent;border:0;font:inherit}
 button{cursor:pointer;padding:9px}
 header button{font-size:25px}
 input{width:100%;border:1px solid #435981;background:#070e1c;padding:14px;border-radius:12px;margin:12px 0}
 .list{max-height:54dvh;overflow:auto}
 .row{width:100%;border-bottom:1px solid #ffffff18;text-align:left;padding:13px 6px}
 .row:hover,.row:focus-visible{background:#28489555}
 .row b{flex:1;overflow-wrap:anywhere}
 small,.back,p{color:#b4c9ef}
 section{text-align:center;overflow-wrap:anywhere}
 h2{margin:12px 0;font-style:italic}
 .stats,article{background:#ffffff0b;border-radius:12px;margin-top:16px;padding:14px;font-size:14px}
 .stats b{color:#8cb5ff}
 img{width:100%;border-radius:8px;margin-bottom:12px}
 article p{white-space:pre-line}
 `]
})
export class Members {
 readonly pass=inject(PassService);
 panel=viewChild.required<ElementRef<HTMLDialogElement>>('panel');
 query=signal('');
 selected=signal<Person|null>(null);
 people=signal<Person[]|null>(null);
 loading=signal(false);
 private seq=0;
 ranks=computed(()=>new Map(this.pass.ranking().filter(r=>!r.is_me).map(r=>[r.alias,r] as const)));
 cars=computed(()=>this.pass.publicCars().filter(c=>c.owner===this.selected()?.alias));
 rank=computed(()=>this.ranks().get(this.selected()?.alias??''));
 summary(p:Person){const games=p.games??[],q=this.query();return [...games].sort((a,b)=>Number(matchGame(b,q))-Number(matchGame(a,q))).slice(0,3).join(' · ')}
 results=computed(()=>{
   const q=fold(this.query());
   const people:Person[]=this.people()??Array.from(this.ranks().values());return people.filter(p=>fold(p.alias).includes(q)||p.games?.some(g=>matchGame(g,q))).sort((a,b)=>a.alias.localeCompare(b.alias,'es'));
 });
 reset(){this.seq++;this.people.set(null);this.selected.set(null);this.query.set('');this.loading.set(false)}
 async open(){
   this.reset();
   this.panel().nativeElement.showModal();
   if(!this.pass.userId())return;
   const seq=this.seq;
   this.loading.set(true);
   try{
     const res=await this.pass.call<{people:Person[]}>('ts_discars',{p_action:'people'});
     if(seq===this.seq&&res.ok&&Array.isArray(res.people))this.people.set(res.people);
   }catch{/* Se mantiene el ranking público. */}
   finally{if(seq===this.seq)this.loading.set(false)}
 }
}
