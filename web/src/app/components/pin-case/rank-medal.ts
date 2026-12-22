import {ChangeDetectionStrategy, Component, input} from '@angular/core';

@Component({
 selector:'app-rank-medal',
 changeDetection:ChangeDetectionStrategy.OnPush,
 template:`
 <button type="button" [class]="'rank-'+tier()+(compact()?' token':' rank-medal-preview')" aria-haspopup="dialog"
   [attr.aria-label]="'Examinar medalla '+tier()" (click)="viewer.showModal()">
   <img [src]="base()+'.webp'" alt="">
   @if(!compact()){<div><small>MEDALLA EXCLUSIVA</small><strong>{{tier()}}</strong></div><b aria-hidden="true">↗</b>}
 </button>
 <dialog #viewer [class]="'rank-'+tier()" [attr.aria-label]="'Medalla '+tier()" (close)="reset(stage)"
   (click)="$event.target===viewer && viewer.close()">
   <article>
    <button type="button" class="exit" aria-label="Cerrar medalla" (click)="viewer.close()">×</button>
    <small>TOUGE SPIRIT</small>
    <h3>{{tier()}}</h3>
    <button #stage type="button" class="stage" aria-label="Inclinar medalla con el dedo o las flechas. Pulsa para centrar."
     (pointerdown)="start($event,stage)" (pointermove)="move($event,stage)"
     (lostpointercapture)="reset(stage)" (keydown)="key($event,stage)" (click)="reset(stage)" (blur)="reset(stage)">
     <span class="light"></span>
     <span class="metal" [style.--shape]="'url('+base()+'-hd.webp)'">
      <img [src]="base()+'-hd.webp'" alt="" draggable="false" loading="lazy">
      <i></i>
     </span>
    </button>
    <p>Arrastra para girar la medalla</p>
   </article>
 </dialog>`,
 styleUrl:'./rank-medal.css'
})
export class RankMedal {
 readonly tier=input.required<string>();
 readonly compact=input(false);
 protected base(){return '/img/ranks/medal-'+this.tier().toLowerCase()}
 private x=0;
 private y=0;
 private origin=[0,0];
 protected start(e:PointerEvent,s:HTMLElement){
   if(!e.isPrimary||e.button!==0)return;
   this.origin=[e.clientX,e.clientY];
   s.setPointerCapture(e.pointerId);
   s.classList.add('held');
 }
 protected move(e:PointerEvent,s:HTMLElement){
   if(!s.hasPointerCapture(e.pointerId))return;
   this.tilt(s,(e.clientX-this.origin[0])/90,(e.clientY-this.origin[1])/90);
 }
 protected key(e:KeyboardEvent,s:HTMLElement){
   const keys:Record<string,number[]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
   const d=keys[e.key];if(!d)return;
   e.preventDefault();this.tilt(s,this.x+d[0]*.25,this.y+d[1]*.25);
 }
 private tilt(s:HTMLElement,x:number,y:number){
   this.x=Math.max(-1,Math.min(1,x));this.y=Math.max(-1,Math.min(1,y));
   s.style.setProperty('--x',String(this.x));s.style.setProperty('--y',String(this.y));
 }
 protected reset(s:HTMLElement){s.classList.remove('held');this.tilt(s,0,0)}
}
