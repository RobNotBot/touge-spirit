import { appearance, type Looks } from '../../support-looks';
import { Component, ChangeDetectionStrategy, ViewEncapsulation, computed, effect, inject, input, signal, untracked } from '@angular/core';
import type { CarPhoto, MyProfile, PublicCar, RankRow } from '../../services/pass-api';
import { SUPPORTER_COLOR } from '../../pass.config';
import { PassService } from '../../services/pass.service';
import { Avatar } from '../avatar/avatar';
import { TitleInfo } from '../title-info/title-info';
import { PinCase, type Collection } from '../pin-case/pin-case';
import { ProfileBanner, publicBannerTheme } from '../profile-banner/profile-banner';
import { ProfileGames } from '../profile-games/profile-games';
import { GarageDoor } from '../garage-door/garage-door';

type Member=Pick<MyProfile,'alias'|'avatar'|'frame'|'is_admin'|'is_organizer'|'title'|'level'|'xp'|'activities'|'premium'>&{
 inventory:Pick<MyProfile['inventory'],'titles'|'frames'|'banners'>;
 looks?:Looks; banner:string|null;equipped:string[];games:string[];cars:PublicCar[];
 medals:Collection;
 streak:number;supporter:RankRow['supporter'];
};

@Component({
 selector:'app-public-profile',
 imports:[Avatar,TitleInfo,PinCase,ProfileBanner,ProfileGames,GarageDoor],
 templateUrl:'./public-profile.html',
 styleUrls:['../my-profile/my-profile.css','./public-profile.css'],
 encapsulation:ViewEncapsulation.None,
 changeDetection:ChangeDetectionStrategy.OnPush
})
export class PublicProfile {
 readonly alias=input.required<string>();
 readonly pass=inject(PassService);
 readonly member=signal<Member|null>(null);
 readonly loading=signal(true);
 readonly error=signal('');
 private request=0;
 readonly supporterColor=SUPPORTER_COLOR;
 readonly ranked=computed(()=>this.pass.ranking().findIndex(r=>r.alias===this.alias())+1);
 readonly cover=computed<CarPhoto|undefined>(()=>{const p=this.member();return p?.cars.flatMap(c=>c.photos).find(ph=>'car:'+ph.src===p.banner);});
 readonly look=computed(()=>appearance(this.member()?.supporter,this.member()?.looks));
 readonly theme=computed(()=>publicBannerTheme(this.member()?.banner,this.cover(),this.member()?.inventory));
 readonly equipped=computed(()=>{
   const p=this.member();if(!p)return [];
   const valid:string[]=[];
   const driving=(t:string)=>/^(novat[oa]|copiloto|principiante|aprendiz|intermedi[oa]|avanzad[oa]|experto|profesional|piloto|maestro|as de temporada|nivel de pilotaje)\b/i.test(t.trim());
   const chosen=p.title==='Fundador'&&!p.equipped.includes(p.title)?[p.title,...p.equipped]:p.equipped;
   for(const t of chosen)if(p.inventory.titles.includes(t)&&!valid.includes(t)&&!(driving(t)&&valid.some(driving)))valid.push(t);
   return valid.slice(0,5);
 });
 constructor(){
   effect(()=>{
     const alias=this.alias(),id=this.pass.userId(),status=this.pass.status();
     untracked(()=>{
       const n=++this.request;this.member.set(null);this.error.set('');
       this.loading.set(status==='loading');
       if(status!=='ready'){if(status==='error'||status==='closed')this.error.set('No se pudo conectar con la comunidad.');return;}
       if(!id){this.error.set('Inicia sesión para consultar el perfil de este piloto.');return;}
       void this.load(alias,n);
     });
   });
 }
 private async load(alias:string,n:number){
   this.loading.set(true);
   const r=await this.pass.call<Member>('ts_member_profile',{p_alias:alias});
   if(n!==this.request)return;
   if(r.ok&&r.alias)this.member.set(r);
   else this.error.set(r.ok?'Perfil no disponible.':r.error);
   this.loading.set(false);
 }
}
