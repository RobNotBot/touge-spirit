import {Component,input,signal} from '@angular/core';

@Component({
 selector:'app-air-freshener',
 template:`<div role="img" [attr.tabindex]="movable()?0:null" [class.big]="large()" [class.move]="movable()" [class.held]="id!==null"
 aria-label="Ambientador Touge Spirit" (pointerdown)="start($event)" (pointermove)="move($event)"
 (pointerup)="reset()" (pointercancel)="reset()" (lostpointercapture)="reset()"
 (keydown.arrowleft)="angle.set(19)" (keydown.arrowright)="angle.set(-19)" (keyup)="reset()" (blur)="reset()"
 [style.transform]="'perspective(600px) rotateZ('+angle()+'deg) rotateY('+angle()*1.5+'deg)'"></div>
 @if(large()){<small>Arrastra para balancearlo</small>}`,
 styles:[`
 :host{display:grid;place-items:center;position:relative;margin:auto}
 div{width:80px;height:76px;background:url('/img/recompensas/ambientador-ts.webp') center/contain no-repeat;transform-origin:50% 5%;transition:transform .65s cubic-bezier(.22,1.55,.44,1)}
 .big{width:min(230px,60vw);height:185px}
 .move{cursor:grab;touch-action:pan-y;user-select:none}
 .held{transition:none;cursor:grabbing}
 small{color:#bec8db;font-size:12px}
 @media(prefers-reduced-motion:reduce){div{transition:none}}`]
})
export class AirFreshener {
 large=input(false);
 movable=input(false);
 angle=signal(0);
 id:number|null=null;
 private x=0;
 start(e:PointerEvent){
   if(!this.movable()||!e.isPrimary||e.button!==0)return;
   e.stopPropagation();
   (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
   this.x=e.clientX;
   this.id=e.pointerId;
 }
 move(e:PointerEvent){
   if(e.pointerId===this.id)this.angle.set(Math.max(-28,Math.min(28,(this.x-e.clientX)*.35)));
 }
 reset(){this.id=null;this.angle.set(0)}
}
