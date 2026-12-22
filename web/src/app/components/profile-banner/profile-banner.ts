import { Component, ChangeDetectionStrategy, inject, input } from '@angular/core';
import type { CarPhoto, MyProfile } from '../../services/pass-api';
import { PassService } from '../../services/pass.service';
import { bannerForFrame, rankLook } from '../../pass.config';

/** Same entitlement and appearance for both the profile and its search preview. */
export function publicBannerTheme(banner:string|null|undefined,photo:CarPhoto|null|undefined,inventory?:Pick<MyProfile['inventory'],'frames'|'banners'>){
  if(photo)return 'car';
  const key=banner??'night';
  if(['night','sunset','jade'].includes(key))return key;
  if(key==='navidad-t1'&&inventory?.banners?.includes('1:4:free'))return key;
  if(key==='luna-t1'&&inventory?.frames.some(f=>f.key==='1:6:free'))return key;
  if(key==='m3-t1')return inventory?.frames.some(f=>f.key==='1:16:free')?key:'night';
  return inventory?.frames.some(f=>bannerForFrame(f.level,Number(f.key.split(':')[0]))?.key===key)?key:'night';
}

@Component({
 selector:'app-profile-banner',
 changeDetection:ChangeDetectionStrategy.OnPush,
 host:{'[attr.data-theme]':'theme()','[class.preview]':'preview()'},
 template:`
   @if(rankLook(theme())){
     <div class="rank-cover-art" aria-hidden="true"><i></i><b>峠</b><em></em></div>
   }@else if(theme()==='luna-t1'||theme()==='navidad-t1'||theme()==='m3-t1'){
     @if(preview()){
       <img [src]="'/img/recompensas/'+theme()+'.webp'" [class.luna]="theme()==='luna-t1'" alt="" loading="lazy" decoding="async">
     }@else{
       <video muted [muted]="true" autoplay loop playsinline preload="metadata" aria-hidden="true" [class.luna]="theme()==='luna-t1'" [poster]="'/img/recompensas/'+theme()+'.webp'" [src]="'/img/recompensas/'+theme()+'.mp4'"></video>
     }
   }@else if(photo();as ph){
     <img [src]="pass.photoUrl(ph.src,preview()?640:1400)" alt="" [attr.loading]="preview()?'lazy':'eager'" decoding="async">
   }@else{
     <div class="driver-sun"></div><div class="driver-ridge"></div><span aria-hidden="true">峠</span>
   }
   <ng-content />
 `,
 styles:[`
   :host{display:block;height:var(--cover-height,clamp(158px,22vw,260px));position:relative;isolation:isolate;overflow:hidden;--sky:#16215c;--horizon:#896cfb;--sun:#a4faff;background:linear-gradient(168deg,#050922,var(--sky) 35%,var(--horizon) 76%,#fbc0db)}
   :host([data-theme=sunset]){--sky:#621543;--horizon:#fa6445;--sun:#ffdf89}
   :host([data-theme=jade]){--sky:#093347;--horizon:#1eb49b;--sun:#ceff94}
   :host([data-theme=ice]){--sky:#134b9e;--horizon:#68caff;--sun:#fff}
   :host([data-theme=neon]){--sky:#410e80;--horizon:#f122a8;--sun:#8ffff7}
   :host([data-theme=gold]){--sky:#763317;--horizon:#e59e18;--sun:#fffbbb}
   img,video{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:cover;pointer-events:none}
   :host([data-theme=navidad-t1]) :is(img,video){object-position:50% 32%}
   .luna{object-fit:contain}
   .driver-sun{position:absolute;width:clamp(108px,17vw,205px);aspect-ratio:1;top:14%;right:19%;border-radius:50%;background:linear-gradient(var(--sun),#ffffff66);box-shadow:0 0 70px var(--horizon);mask-image:linear-gradient(#000 45%,transparent 45%),repeating-linear-gradient(#000 0 8px,transparent 8px 11px)}
   .driver-ridge,:host:not([data-theme=car])::before,:host:not([data-theme=car])::after{content:"";position:absolute;inset:0;background:#0b102b;clip-path:polygon(0 41%,9% 51%,17% 34%,22% 43%,26% 40%,40% 64%,47% 54%,53% 62%,58% 59%,65% 71%,73% 80%,87% 56%,92% 61%,100% 47%,100% 100%,0 100%)}
   :host:not([data-theme=car])::before{transform:scaleX(-1) translateY(-12%);opacity:.42}
   :host:not([data-theme=car])::after{transform:scaleX(-1) translateY(16%);background:#060916}
   :host>span{position:absolute;left:15%;top:-16%;font:900 clamp(160px,24vw,280px)/1 var(--font-jp);transform:skew(-12deg);color:#ffffff13}
   :host([data-theme=gold]) .driver-sun{width:27%;top:5%;mask-image:none}
   :host([data-theme=neon]) .driver-sun{background:transparent;border:5px solid var(--sun)}
   :host([data-theme=ice]) .driver-ridge{background:linear-gradient(180deg,#fff 40%,#3768a9 48%,#071535 75%)}
   :host([data-theme=navidad-t1])::before,:host([data-theme=navidad-t1])::after,:host([data-theme=m3-t1])::before,:host([data-theme=m3-t1])::after{display:none}
   :host([data-theme=m3-t1]){background:#0b0b0d url('/img/recompensas/m3-t1.webp') center/cover}
   @media(prefers-reduced-motion:reduce){:host([data-theme=m3-t1]) video{display:none}}
   :host([data-theme=luna-t1]){background:#091126}
   :host([data-theme=luna-t1])::before{inset:-18px;transform:none;clip-path:none;opacity:.72;background:url('/img/recompensas/luna-t1.webp') center/cover;filter:blur(14px)}
   :host([data-theme=luna-t1])::after{display:none}
   :host(.preview) .driver-sun{width:29%;max-width:90px;box-shadow:0 0 35px var(--horizon)}
   :host(.preview)>span{font-size:120px}
   :host([data-theme^='rank:'])::before,:host([data-theme^='rank:'])::after{display:none}
   @media(prefers-reduced-motion:no-preference){:host:not(.preview) .driver-sun{animation:driver-rise .85s var(--ease)}@keyframes driver-rise{from{transform:translateY(45%);opacity:.3}}}
 `]
})
export class ProfileBanner{
 readonly rankLook=rankLook;
 readonly theme=input('night');
 readonly photo=input<CarPhoto|null|undefined>();
 readonly preview=input(false);
 readonly pass=inject(PassService);
}
