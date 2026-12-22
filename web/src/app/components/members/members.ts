import {matchGame} from '../discars/games';
import { ScrollService } from '../../services/scroll.service';
import {Component,ElementRef,computed,inject,signal,viewChild} from '@angular/core';
import {PassService} from '../../services/pass.service';
import type {RankRow,CarPhoto,MyProfile} from '../../services/pass-api';
import {rankLook} from '../../pass.config';
import {Avatar} from '../avatar/avatar';
import { ProfileBanner,publicBannerTheme } from '../profile-banner/profile-banner';
import { FounderBadge } from '../founder-badge/founder-badge';
import { seasonPin } from '../founder-badge/season-pins';
import { Icon } from '../icon/icon';

type Person=Pick<RankRow,'alias'|'avatar'>&Partial<Pick<RankRow,'frame'|'level'|'title'>>&{
 games?:string[];banner?:string|null;banner_photo?:CarPhoto|null;
 inventory?:Pick<MyProfile['inventory'],'frames'|'banners'>;
 badge?:{name:string;season:string;dragon:boolean;earned_on?:string}|null;
};
const fold=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();

@Component({
 selector:'app-members',imports:[Avatar,ProfileBanner,FounderBadge,Icon],
 template:`<dialog #panel aria-label="Miembros de Touge Spirit" (close)="reset()">
 <header><strong>MIEMBROS</strong><button class="close" type="button" aria-label="Cerrar" (click)="panel.close()">×</button></header>
 <label class="member-search"><i appIcon="magnifying-glass"></i><input autofocus type="search" aria-label="Buscar por alias o juego" placeholder="Buscar por alias o juego…" [value]="query()" (input)="query.set($any($event.target).value)"></label>
 <div class="summary"><span>{{loading()?'Cargando miembros…':results().length+' miembros'}}</span>
 @if(!pass.userId()){<small>Inicia sesión para ver los perfiles completos</small>}</div>
 <div class="list">
 @for(p of results();track p.alias){
 <button type="button" class="member-preview" (click)="panel.close(); scroll.visitProfile(p.alias)" [attr.aria-label]="'Ver perfil de '+p.alias">
   <app-profile-banner [preview]="true" [theme]="theme(p)" [photo]="p.banner_photo" />
   <div class="identity">
     <app-avatar [alias]="p.alias" [photo]="p.avatar" [frame]="p.frame!==undefined?p.frame:ranks().get(p.alias)?.frame" size="lg"/>
     <div class="names"><b [class]="look(p)?'rank-name rank-'+look(p):''">{{p.alias}}</b>
       @if(p.title || ranks().get(p.alias)?.title;as title){<small class="title">{{title}}</small>}
       @if(p.games?.length){<small class="games">{{summary(p)}}</small>}
     </div>
     @if(look(p);as tier){<span [class]="'badge-supporter rank-'+tier" [attr.aria-label]="tier"></span>}
     @else if(p.badge;as badge){
       <span class="badge-preview" [attr.title]="badgeName(badge)">
         @if(badge.dragon){<app-founder-badge [preview]="true" />}
         @else if(seasonPin(badge.name,badge.season);as pin){<app-founder-badge [preview]="true" [pin]="pin" [owned]="true" />}
         @else if(badgeImage(badge);as src){<img [src]="src" alt="" loading="lazy">}
         @else {<i appIcon="medal"></i>}
         <small>{{badgeName(badge)}}</small>
       </span>
     }
     <div class="level">@if(p.level ?? ranks().get(p.alias)?.level;as level){<small>Nv.</small><b>{{level}}</b>}<i appIcon="chevron-right"></i></div>
   </div>
 </button>
 }@empty{<p>{{loading()?'Buscando miembros…':query()?'Sin coincidencias para ese alias o juego.':'No hay perfiles públicos disponibles.'}}</p>}
 </div>
 </dialog>`,
 styles:[`
 dialog{margin:auto;padding:clamp(14px,3vw,24px);width:min(94vw,760px);max-height:90dvh;border:1px solid #344365;border-radius:20px;background:linear-gradient(145deg,#142443,#090e19 60%);color:white;overflow:hidden}
 dialog::backdrop{background:#030817cd;backdrop-filter:blur(6px)}
 header{display:flex;align-items:center;justify-content:space-between;gap:12px}
 header strong{font:italic 900 clamp(21px,4vw,27px)/1.2 var(--font-display,system-ui);letter-spacing:1px}
 button,input{color:inherit;background:transparent;border:0;font:inherit}
 button{cursor:pointer}
 .close{font-size:28px;width:42px;height:42px;border-radius:8px}
 .close:hover{background:#ffffff12}
 .member-search{display:flex;align-items:center;gap:10px;width:100%;border:1px solid #435981;background:#070e1c;padding:10px 12px;border-radius:10px;margin:12px 0;color:#a6bae0}
 .member-search input{padding:3px 0;min-width:0;flex:1;outline:none;border:0;background:transparent;box-shadow:none}.member-search input::placeholder{color:#92a4bf}
 .member-search:focus-within{border-color:#97b9ff;box-shadow:0 0 0 2px #4e83fc44}
 .summary{display:flex;flex-wrap:wrap;justify-content:space-between;gap:5px;color:#a7badb;font-size:.75rem;margin:0 2px 10px}
 .list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;max-height:70dvh;overflow-y:auto;overscroll-behavior:contain;padding:2px 3px 8px;scrollbar-width:thin}
 .member-preview{position:relative;display:block;width:100%;min-width:0;border:1px solid #354969;text-align:left;border-radius:10px;overflow:hidden;background:linear-gradient(110deg,#1b2840,#0b111c 75%);transition:border-color .15s,background .15s;padding:0;--cover-height:100%}
 .member-preview>app-profile-banner{position:absolute;inset:0 auto 0 0;width:112px;opacity:.94;mask-image:linear-gradient(90deg,#000 0 64%,#000b 82%,transparent 100%);pointer-events:none}
 .member-preview:hover,.member-preview:focus-visible{border-color:#83adff;background:#152846;outline:0}
 .identity{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;gap:7px;align-items:center;padding:6px 8px 6px 49px;min-height:74px}
 .identity app-avatar{width:44px;height:44px;position:relative;z-index:1;background:#131d32;font-size:.82rem}
 .names{min-width:0;display:grid;gap:2px}
 .names>b{font:italic 850 .94rem/1.1 var(--font-display,system-ui);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .title{color:#d2bfff;font-size:.65rem;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .games{color:#a9bddb;font-size:.65rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .badge-preview{display:grid;justify-items:center;max-width:45px;gap:0;--pin-size:26px;text-align:center;align-self:center}
 .badge-preview app-founder-badge{max-width:32px;height:33px;display:grid;place-items:center}
 .badge-preview>img{width:27px;height:27px;object-fit:contain}
 .badge-preview>i{font-size:22px;color:#ffe1a0}
 .badge-preview small{color:#cee0ff;font-size:.53rem;line-height:1.05;max-width:44px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .level{display:grid;justify-items:center;gap:1px;color:#b9d1ff;font:700 9px var(--font-tech)}
 .level b{color:#fff;font:italic 850 15px/1 var(--font-display)}
 .level i{margin-top:2px;color:#8daee3;font-size:10px}
 .list>p{grid-column:1/-1;color:#b4c9ef;text-align:center;padding:18px 8px}
 @media(max-width:620px){dialog{padding:12px;width:95vw}.list{grid-template-columns:minmax(0,1fr);max-height:73dvh;gap:6px}.member-preview>app-profile-banner{width:103px}.identity{padding:6px 9px 6px 42px;gap:8px;min-height:72px}.identity app-avatar{width:43px;height:43px}.names>b{font-size:.98rem}.badge-preview{max-width:45px;--pin-size:27px}}
 @media(max-width:360px){.member-preview>app-profile-banner{width:80px}.identity{padding-left:28px;gap:6px}.identity app-avatar{width:39px;height:39px}.badge-preview{max-width:36px}.badge-preview small{max-width:36px}}
 @media(prefers-reduced-motion:reduce){.member-preview{transition:none}}
 `]
})
export class Members {
 readonly pass=inject(PassService);
 readonly scroll=inject(ScrollService);
 readonly seasonPin=seasonPin;
 panel=viewChild.required<ElementRef<HTMLDialogElement>>('panel');
 query=signal('');
 people=signal<Person[]|null>(null);
 loading=signal(false);
 private seq=0;
 ranks=computed(()=>new Map(this.pass.ranking().filter(r=>!r.is_me).map(r=>[r.alias,r] as const)));
 summary(p:Person){const games=p.games??[],q=this.query();return [...games].sort((a,b)=>Number(matchGame(b,q))-Number(matchGame(a,q))).slice(0,3).join(' · ')}
 look(p:Person){return rankLook(p.frame!==undefined?p.frame:this.ranks().get(p.alias)?.frame)}
 theme(p:Person){return this.look(p)?'rank:'+this.look(p):publicBannerTheme(p.banner,p.banner_photo,p.inventory)}
 badgeName(b:NonNullable<Person['badge']>){return b.dragon?'Fundador':seasonPin(b.name,b.season)?.name??b.name}
 badgeImage(b:NonNullable<Person['badge']>){
   if(b.season!==this.pass.season()?.name)return undefined;
   for(const l of this.pass.levels())for(const r of [l.free,l.premium])if(r?.type==='insignia'&&r.name===b.name&&r.image?.src)return this.pass.photoUrl(r.image.src,640);
   return undefined;
 }
 results=computed(()=>{
   const q=fold(this.query());
   const people:Person[]=this.people()??(this.loading()?[]:Array.from(this.ranks().values()));return people.filter(p=>fold(p.alias).includes(q)||p.games?.some(g=>matchGame(g,q))).sort((a,b)=>a.alias.localeCompare(b.alias,'es'));
 });
 reset(){this.seq++;this.people.set(null);this.query.set('');this.loading.set(false)}
 async open(){
   this.reset();
   this.panel().nativeElement.showModal();
   if(!this.pass.userId())return;
   const seq=this.seq;
   this.loading.set(true);
   try{
     const res=await this.pass.call<{people:Person[]}>('ts_member_cards');
     if(seq!==this.seq)return;
     if(res.ok&&Array.isArray(res.people))this.people.set(res.people);
     else {
       const old=await this.pass.call<{people:Person[]}>('ts_discars',{p_action:'people'});
       if(seq===this.seq&&old.ok&&Array.isArray(old.people))this.people.set(old.people);
     }
   }catch{/* Se mantiene el ranking público. */}
   finally{if(seq===this.seq)this.loading.set(false)}
 }
}
