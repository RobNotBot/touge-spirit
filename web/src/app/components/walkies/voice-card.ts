import {Component,computed,inject,input,signal,OnInit} from '@angular/core';
import {PassService} from '../../services/pass.service';
import {Avatar} from '../avatar/avatar';
import {FounderBadge} from '../founder-badge/founder-badge';
import {seasonPin} from '../founder-badge/season-pins';
type Medal = { name: string; season: string; earned_on?: string };
type Collection = { founder: boolean; badges: Medal[]; selected: string | null };
type Pin = Medal & { key: string; image?: string; dragon: boolean };

@Component({
 selector:'ts-voice-card',imports:[Avatar,FounderBadge],
 template:`
 @if(theme()==='navidad-t1'||theme()==='luna-t1'){
 <video [muted]="true" autoplay loop playsinline aria-hidden="true" [poster]="'/img/recompensas/'+theme()+'.webp'" [src]="'/img/recompensas/'+theme()+'.mp4'"></video>
 } @else if(cover();as ph){<img class="cover" alt="" [src]="pass.photoUrl(ph.src,640)">}
 <section><app-avatar [alias]="alias()" [photo]="person()?.avatar" [frame]="person()?.frame" size="md"/>
 <div><strong>{{alias()}}{{mine()?' · Tú':''}}</strong>
 @if(person();as user){<small>Nivel {{user.level}}</small>}
 <ng-content/>
 @if(game()){<em>Jugando a {{game()}}</em>}</div>
 @if(featured();as pin){
 <aside [title]="pin.name" [attr.aria-label]="pin.name">
 @if(pin.dragon){<app-founder-badge/>}
 @else if(medal(pin.name,pin.season);as m){<app-founder-badge [pin]="m" [owned]="true"/>}
 @else if(pin.image){<img width="40" [src]="pin.image" [alt]="pin.name">}
 @else{ {{pin.name}} }</aside>}
 </section>`,
 host:{'[attr.data-theme]':'theme()','[class.live]':'live()'},
 styles:[`
 :host{display:block;position:relative;isolation:isolate;border-radius:16px;flex:1 1 100%;width:100%;min-width:0;background:linear-gradient(120deg,var(--sky),var(--horizon));box-shadow:inset 0 0 0 1px #ffffff30;color:white;transition:box-shadow .16s}
 :host(.live){box-shadow:0 0 0 2px #69ffd3,0 0 16px #36ffbf42}
 :host([data-theme]) { --sky:#16215c; --horizon:#896cfb; --sun:#a4faff; }
:host([data-theme="sunset"]) { --sky:#621543; --horizon:#fa6445; --sun:#ffdf89; }
:host([data-theme="jade"]) { --sky:#093347; --horizon:#1eb49b; --sun:#ceff94; }
:host([data-theme="ice"]) { --sky:#134b9e; --horizon:#68caff; --sun:#fff; }
:host([data-theme="neon"]) { --sky:#410e80; --horizon:#f122a8; --sun:#8ffff7; }
:host([data-theme="gold"]) { --sky:#763317; --horizon:#e59e18; --sun:#fffbbb; }
 video,.cover{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 32%;border-radius:inherit;z-index:-1}
 section{display:flex;gap:15px;align-items:center;padding:24px 16px 14px;min-height:70px;border-radius:inherit;background:linear-gradient(0deg,#060916f5,transparent 105%);text-shadow:0 1px 5px #000}
 div{flex:1;min-width:0;overflow-wrap:anywhere}strong,em{display:block}small,em{font:600 12px/1.6 system-ui;color:#b9ffec}aside{--pin-size:44px;max-width:28%;font-size:11px;overflow-wrap:anywhere}app-avatar{flex:none}
 `]
})
export class VoiceCard implements OnInit{
 pass=inject(PassService);alias=input.required<string>();mine=input(false);live=input(false);banner=input('');game=input('');
 visitor=computed(()=>!this.mine());remote=signal<Collection|null>(null);medal=seasonPin;
 person=computed(()=>this.mine()?this.pass.profile():this.pass.ranking().find(r=>!r.is_me&&r.alias===this.alias()));
 theme=computed(()=>this.mine()?this.pass.banner()||'night':this.banner()||'night');
 cover=computed(()=> (this.mine()?this.pass.myCars():this.pass.publicCars().filter(c=>c.owner===this.alias())).flatMap(c=>c.photos).find(p=>'car:'+p.src===this.theme()));
 async ngOnInit(){
 if(this.mine())return;
 try{const r=await this.pass.call<Collection>('ts_pin_case',{p_alias:this.alias()});
 if(r.ok&&Array.isArray(r.badges))this.remote.set(r)}catch{}
 }
  protected readonly collection = computed<Collection | null>(() => {
    if (this.visitor()) return this.remote();
    const me = this.pass.profile();
    if (!me) return null;
    return {
      founder: me.title === 'Fundador' || me.inventory.titles.includes('Fundador') ||
        (me.is_admin && me.alias.toLowerCase() === 'ghosty'),
      badges: me.inventory.badges, selected: this.pass.badge()
    };
  });

  protected readonly pins = computed(() => {
    const data = this.collection();
    const pins: Pin[] = [];
    if (!data) return pins;
    if (data.founder) pins.push({key:'founder', dragon:true, name:'Fundador', season:'Nº 001'});
    const images = new Map<string,string>();
    for (const l of this.pass.profile()?.track ?? this.pass.levels()) {
      for (const r of [l.free,l.premium]) {
        if (r?.type === 'insignia' && r.image?.src) images.set(r.name,this.pass.photoUrl(r.image.src,640));
      }
    }
    for (const b of data.badges) {
      pins.push({...b, key:JSON.stringify([b.season,b.name]), dragon:false,
        image:b.season === this.pass.season()?.name ? images.get(b.name) : undefined});
    }
    return pins;
  });
  protected readonly hasWinterPins = computed(() => this.pins().some(p => [5,10,15].includes(seasonPin(p.name,p.season)?.level ?? 99)));
  protected readonly hasGoldPin = computed(() => this.pins().some(p => seasonPin(p.name,p.season)?.level === 20));
  protected readonly featured = computed(() => {
    const key = this.collection()?.selected;
    if (key === 'none') return undefined;
    return this.pins().find(p => p.key === key) ?? this.pins().find(p => p.dragon);
  });


}
const buses=new WeakMap<AudioContext,DynamicsCompressorNode>();
export function voiceBus(c:AudioContext){
 let bus=buses.get(c);
 if(!bus){bus=c.createDynamicsCompressor();bus.threshold.value=-10;bus.knee.value=8;bus.ratio.value=8;bus.attack.value=.004;bus.release.value=.16;bus.connect(c.destination);buses.set(c,bus)}
 return bus;
}
export function connectMic(c:AudioContext,s:MediaStream,node:AudioWorkletNode){
 const filter=c.createBiquadFilter();filter.type='highpass';filter.frequency.value=90;filter.Q.value=.707;
 c.createMediaStreamSource(s).connect(filter).connect(node);
}
