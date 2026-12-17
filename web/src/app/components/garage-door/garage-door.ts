import { Component, signal, input, computed, inject, effect } from '@angular/core';
import type { CarInput, MyCar } from '../../services/pass-api';
import { PassService } from '../../services/pass.service';
import { AccountGarageService } from '../../services/account-garage.service';

@Component({
 selector:'app-garage-door',
 template:`
 <header class="heading"><div><h3>{{editable()?'Mi garaje':'Garaje'}}</h3><small>{{cars().length}} {{cars().length===1?'vehículo':'vehículos'}}</small></div>
 @if(editable()){<button type="button" class="action" (click)="account.show()">Gestionar garaje</button>}
 </header>
 @if(cars().length > 1){
 <nav class="vehicles" aria-label="Vehículos">
 @for(v of cars();track $index){
  <button type="button" [attr.aria-pressed]="v===car()" (click)="index.set($index);photo.set(0)">
   @if(v.photos[0];as picture){<img [src]="pass.photoUrl(picture.src,640)" alt="" loading="lazy">}
   <span>{{v.brand}} <b>{{v.model}}</b></span>
  </button>
 }
 </nav>}
 @if(car();as v){
 <div class="garage">
 <div class="photo">
 @if(v.photos[photo()] || v.photos[0];as picture){
  <img class="main-photo" [src]="pass.photoUrl(picture.src,1400)" [alt]="v.brand+' '+v.model+' · foto '+(photo()+1)">
  <div class="photo-tools">
    @if(v.photos.length>1){<button class="prev" type="button" (click)="step(-1)" aria-label="Foto anterior">‹</button><button class="next" type="button" (click)="step(1)" aria-label="Foto siguiente">›</button>}
    <span class="counter">{{photo()+1}} / {{v.photos.length}}</span>
  </div>
 }@else{<div class="empty-photo">Sin fotos todavía</div>}
 <div class="caption"><div><small>{{v.brand}}</small><h2>{{v.model}}</h2></div>
 @if(v.year){<span>{{v.year}}</span>}</div>
 </div>
 @if(v.photos.length>1){
  <nav class="thumbs" aria-label="Galería de fotos">
  @for(pic of v.photos;track $index){
   <button type="button" [attr.aria-label]="'Foto '+($index+1)" [attr.aria-pressed]="$index===photo()" (click)="photo.set($index)"><img [src]="pass.photoUrl(pic.src,640)" alt="" loading="lazy"></button>
  }
  </nav>
 }
 <div class="info">
  <div class="spec">
    @if(v.engine){<div><small>Motor</small><strong>{{v.engine}}</strong></div>}
    @if(v.cv){<div><small>Potencia</small><strong>{{v.cv}} <em>CV</em></strong></div>}
    @if(v.year){<div><small>Año</small><strong>{{v.year}}</strong></div>}
  </div>
  <div class="garage-mods"><h4>Modificaciones</h4>
    <ul>@for(mod of mods();track $index){<li>{{mod}}</li>}@empty{<li>De serie</li>}</ul>
  </div>
  @if(editable()){
   <button class="action edit" type="button" (click)="edit(v)">+ Añadir fotos / editar coche</button>
   @if(status(v);as state){<p class="note">{{state}}</p>}
  }
 </div>
 </div>
 }@else{
 <div class="empty"><p>{{editable()?'Añade tu coche y crea su galería.':'Todavía no tiene coches publicados.'}}</p>
 @if(editable()){<button type="button" class="action" (click)="account.show()">+ Añadir coche</button>}</div>
 }
 `,
 styles:[`
 :host{display:block;min-width:0}.heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:15px}.heading h3{margin:0!important}.heading small,.note{font-size:.77rem;color:#9eb0ca}.action{font:650 .78rem system-ui;cursor:pointer;background:#152845;color:#e5edfc;border:1px solid #53688c;padding:9px 12px;border-radius:8px}.action:hover{background:#263f77}.garage{border-radius:13px;border:1px solid #ffffff25;background:#080d17;overflow:hidden}.photo{position:relative;overflow:hidden;background:#050810}.main-photo{display:block;width:100%;height:auto;max-height:460px;aspect-ratio:16/10;object-fit:contain;background:#05070c}.empty-photo{display:grid;place-items:center;aspect-ratio:16/9;color:#9baac0;background:linear-gradient(145deg,#17263b,#080d17)}.photo-tools{position:absolute;inset:0;pointer-events:none}.photo-tools button{position:absolute;top:50%;transform:translateY(-50%);border:1px solid #ffffff70;background:#050b17cc;color:white;border-radius:50%;width:38px;height:38px;font:700 28px/1 system-ui;cursor:pointer;pointer-events:auto}.prev{left:10px}.next{right:10px}.counter{position:absolute;right:10px;top:10px;background:#050b17b8;border:1px solid #ffffff35;padding:5px 9px;border-radius:20px;font:700 11px system-ui}.caption{display:flex;align-items:end;justify-content:space-between;gap:10px;position:relative;padding:14px 16px;background:linear-gradient(110deg,#142440,#090e19);border-top:1px solid #ffffff15}.caption small{font:700 .72rem var(--font-tech);text-transform:uppercase;letter-spacing:2px;color:#99baff}.caption h2{margin:4px 0 0;font:italic 900 clamp(1.45rem,3vw,2.4rem)/1.07 var(--font-display);overflow-wrap:anywhere}.caption>span{font:700 .8rem system-ui;color:#b1c8ee}.vehicles,.thumbs{display:flex;gap:8px;overflow-x:auto;padding:3px 0 12px;scrollbar-width:thin}.vehicles button,.thumbs button{flex:0 0 auto;cursor:pointer;border:1px solid #344360;border-radius:8px;color:#c4d4ed;background:#0d1523;padding:4px;overflow:hidden;text-align:left}.vehicles button{display:flex;align-items:center;gap:8px;max-width:180px;padding-right:10px;font-size:.76rem}.vehicles img{width:53px;height:40px;object-fit:cover;border-radius:5px}.vehicles b{display:block;color:white}.thumbs{padding:10px 12px 0}.thumbs img{width:74px;height:49px;object-fit:cover;display:block;border-radius:4px}.vehicles [aria-pressed=true],.thumbs [aria-pressed=true]{border-color:#90baff;background:#274373;box-shadow:0 0 0 1px #90baff}.info{padding:14px 16px 16px;display:grid;gap:15px}.spec{display:grid;grid-template-columns:repeat(auto-fit,minmax(78px,1fr));gap:7px}.spec div{padding:10px;background:#121c2d;border:1px solid #ffffff12;border-radius:8px;min-width:0}.spec small{display:block;color:#a6badb;font:600 10px var(--font-tech);text-transform:uppercase;letter-spacing:1px}.spec strong{display:block;margin-top:5px;font:700 15px system-ui;overflow-wrap:anywhere}.spec em{font-size:.75em;color:#abc3f0}.garage-mods h4{margin:0 0 7px!important;font-size:.84rem;color:#c6d9fc}.garage-mods ul{display:flex;flex-wrap:wrap;gap:6px;list-style:none;padding:0;margin:0}.garage-mods li{padding:5px 8px;border:1px solid #344660;border-radius:6px;background:#101b2c;color:#c0cfe6;font-size:.75rem;overflow-wrap:anywhere;max-width:100%}.edit{width:100%}.note{margin:0;text-align:center}.empty{text-align:center;border:1px dashed #344660;padding:22px;border-radius:12px;color:#b8c5d9}.empty p{margin:0 0 10px;font-size:.85rem}
 @media(max-width:480px){.main-photo{aspect-ratio:4/3}.caption,.info{padding:12px}.photo-tools button{width:34px;height:34px}.thumbs img{width:62px;height:42px}}
 `]
})
export class GarageDoor {
 readonly pass=inject(PassService);
 readonly account=inject(AccountGarageService);
 readonly cars=input.required<readonly Omit<CarInput,'claimCarId'>[]>();
 readonly editable=input(false);
 readonly index=signal(0);
 readonly photo=signal(0);
 readonly car=computed(()=>this.cars()[this.index()]??this.cars()[0]);
 readonly mods=computed(()=>(this.car()?.mods??'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean));
 constructor(){effect(()=>{const car=this.car();if(this.photo() >= (car?.photos.length||1))this.photo.set(0);});}
 step(dir:number){const n=this.car()?.photos.length??0;if(n)this.photo.update(p=>(p+n+dir)%n);}
 edit(v:Omit<CarInput,'claimCarId'>){if(this.editable() && 'id' in v)this.account.edit(String(v.id));}
 status(v:Omit<CarInput,'claimCarId'>){const c=v as MyCar;return c.isHidden?'Oculto del garaje público':c.status==='pendiente'?'Cambios pendientes de aprobación':c.status==='rechazado'?'Cambios no aprobados':null;}
}
