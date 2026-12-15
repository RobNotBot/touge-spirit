import {Component,signal,input,computed,inject} from '@angular/core';
import type {CarInput} from '../../services/pass-api';
import {PassService} from '../../services/pass.service';

@Component({
 selector:'app-garage-door',
 template:`<div class="bay">
 <button type="button" aria-haspopup="dialog" aria-label="Abrir garaje" (click)="enter(room)">
 <span class="door" aria-hidden="true"><b>TOUGE <em>SPIRIT</em></b><small>GARAGE　/　峠</small></span>
 <span class="handle">⌃　Abrir garaje</span>
 </button></div>
 <dialog #room aria-label="Garaje" (close)="active.set(false)" (pointerdown)="$event.stopPropagation()">
 @if(active()){
 <div class="shutter" aria-hidden="true"></div>
 <main>
 <header><button type="button" autofocus (click)="room.close()">← Volver al perfil</button>
 <strong>{{owner()?'Garaje de '+owner():'Mi garaje'}}</strong></header>
 @if(cars().length>1){
 <nav aria-label="Vehículos">@for(v of cars();track $index){
 <button type="button" [attr.aria-pressed]="v===car()" (click)="index.set($index);photo.set(0)">{{v.brand}} {{v.model}}</button>
 }</nav>}
 @if(car();as v){
 <div class="layout">
 <div>
 @if(v.photos[photo()] || v.photos[0];as picture){
 <img class="cover" [src]="pass.photoUrl(picture.src,1400)" [alt]="v.brand+' '+v.model">
 @if(v.photos.length>1){<nav aria-label="Fotos">@for(pic of v.photos;track $index){
 <button type="button" [attr.aria-label]="'Foto '+($index+1)" [attr.aria-pressed]="$index===photo()" (click)="photo.set($index)"><img [src]="pass.photoUrl(pic.src,640)" alt=""></button>
 }</nav>}
 }@else{<p>Sin fotos todavía</p>}
 </div>
 <section><small>{{v.brand}}</small><h1>{{v.model}}</h1>
 <div class="spec">@if(v.year){<b>{{v.year}}</b>} @if(v.cv){<b>{{v.cv}} CV</b>} @if(v.engine){<b>{{v.engine}}</b>}</div>
 <h2>Modificaciones</h2>
 @for(mod of mods();track $index){<p>{{mod}}</p>}@empty{<p>De serie</p>}
 </section></div>
 }@else{<p>No hay vehículos disponibles.</p>}
 </main>}
 </dialog>`,
 styles:[`
 :host{display:block;margin:14px auto 0}
 .bay{height:174px;position:relative;overflow:hidden;border:4px solid #252b35;border-top:7px solid #343943;border-radius:9px;background:#070a10;isolation:isolate}
 .bay button{position:absolute;inset:0;width:100%;height:100%;padding:0;border:0;background:#11151b;color:white;cursor:pointer;transition:transform .85s cubic-bezier(.45,0,.2,1);z-index:1}
 button:focus-visible .handle{outline:2px solid #89bfff;outline-offset:-3px}
 .door{display:grid;align-content:center;justify-items:center;position:absolute;inset:0 0 34px;background:linear-gradient(90deg,#000a,transparent 9%,#fff1 48%,transparent 91%,#000a),repeating-linear-gradient(#464b53 0,#292e36 2px,#1c2128 17px,#080a0d 18px,#101318 20px);box-shadow:inset 0 10px 20px #000b}
 b{font:italic 1000 clamp(21px,5vw,32px) system-ui;letter-spacing:-1px;text-shadow:0 2px 3px #000}
 em{color:#b4bfce}
 small{font:700 10px system-ui;letter-spacing:4px;color:#dbe0e6}
 .handle{display:grid;place-items:center;position:absolute;bottom:0;width:100%;height:34px;background:linear-gradient(#252a30,#11151b);border-top:2px solid #788395;font:700 11px system-ui;text-transform:uppercase;letter-spacing:1.6px}

 dialog{position:fixed;inset:0;width:100vw;height:100dvh;max-width:none;max-height:none;box-sizing:border-box;margin:0;padding:0;border:0;border-radius:0;color:#f5f7fc;background:radial-gradient(ellipse at top left,#1a2539,#080b11 70%);overflow:auto;overscroll-behavior:contain;text-align:left}
 .shutter{position:fixed;inset:0;background:repeating-linear-gradient(#464b53,#1c2128 38px,#080a0d 40px);border-bottom:5px solid #959eab;z-index:2;animation:lift .72s cubic-bezier(.45,0,.2,1) forwards;pointer-events:none}
 @keyframes lift{to{transform:translateY(-101%)}}
 @media(prefers-reduced-motion:reduce){.shutter{display:none}}
 main{width:min(1200px,91vw);margin:auto;padding:clamp(16px,4vw,50px) 0 64px}
 header,nav,.spec{display:flex;align-items:center;gap:10px}
 header{justify-content:space-between;border-bottom:1px solid #ffffff25;padding-bottom:18px;margin-bottom:24px}
 header strong{font:italic 900 18px system-ui;text-transform:uppercase;text-align:right}
 nav{overflow:auto;padding:8px 0 16px}
 dialog button,.spec b{background:#ffffff09;color:inherit;padding:10px 14px;border:1px solid #ffffff32;border-radius:9px;font:600 14px system-ui;white-space:nowrap;cursor:pointer}
 button[aria-pressed=true]{border-color:#729aff;background:#234db5}
 .layout{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:4vw;margin-top:3vh}
 img{display:block;object-fit:cover;width:76px;height:50px;border-radius:6px}
 nav button:has(img){padding:3px}
 .cover{width:100%;height:min(65dvh,54vw);object-fit:contain;background:#050609;border-radius:14px}
 small{color:#92afff;letter-spacing:3px;text-transform:uppercase;font-weight:800}
 h1{font:italic 950 clamp(28px,4vw,54px)/1 system-ui;margin:10px 0 20px;overflow-wrap:anywhere}
 .spec{flex-wrap:wrap}.spec b{cursor:default;white-space:normal}
 h2{font:italic 800 20px system-ui;margin-top:28px}
 p{border-top:1px solid #ffffff20;padding:12px 0;margin:0;color:#d4dceb;overflow-wrap:anywhere}
 @media(max-width:760px){.layout{grid-template-columns:minmax(0,1fr);gap:20px}.cover{height:auto;max-height:48dvh}header strong{font-size:14px}}
 `]
})
export class GarageDoor {
 readonly pass=inject(PassService);
 readonly cars=input.required<readonly Omit<CarInput,'claimCarId'>[]>();
 readonly owner=input('');
 readonly active=signal(false);
 readonly index=signal(0);
 readonly photo=signal(0);
 readonly car=computed(()=>this.cars()[this.index()]??this.cars()[0]);
 readonly mods=computed(()=>(this.car()?.mods??'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean));
 enter(room:HTMLDialogElement){
   this.index.set(0);this.photo.set(0);this.active.set(true);
   room.showModal();room.scrollTop=0;
 }
}
