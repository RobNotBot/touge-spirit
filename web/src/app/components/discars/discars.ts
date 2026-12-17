import type {CallAudio} from '../walkies/call-audio';
import {VoiceCard,connectMic,voiceBus} from '../walkies/voice-card';
import {VoiceMonitor} from '../walkies/voice-monitor';
import {Icon} from '../icon/icon';
import {Avatar} from '../avatar/avatar';
import type {CarPhoto} from '../../services/pass-api';
import {afterNextRender,input,untracked,Component,ElementRef,viewChild,signal,computed,inject,effect,OnDestroy} from '@angular/core';
import type {RealtimeChannel} from '@supabase/supabase-js';
import {PassService} from '../../services/pass.service';

import {catalog,matchGame} from './games';
import {playDiscarsCue, type DiscarsCue} from './sound';
import {canTransmit,healthLabels,leaseStale,roomHealth,PULSE_MS,RETRY_MS,ROOM_LEASE_MS} from './connection';
import {adjustPilot,applyLocalGain,clampVolume,heardVolume,localGain,pilotMix,retainPilots,togglePilot,type LocalMixer} from './mixer';
import {DEFAULT_VOICE,VOICE_PREFERENCES_KEY,readVoicePreferences,clampThreshold,thresholdMark,type VoiceMode} from './voice-preferences';
type Room={name:string;team:string};
type Pilot={alias:string;token:string;topic:string;mic:boolean;deaf:boolean};
type RoomMember={alias:string|null;avatar:CarPhoto|null};
type Info={games:string[]|null;slots:number[];roster?:RoomMember[][]};
type Link={ch:RealtimeChannel;ready:boolean;next:number;last:number};
@Component({imports:[VoiceCard,Icon,Avatar],
 selector:'app-discars',templateUrl:'./discars.html',styleUrls:['./discars.css','./mixer.css','./connection.css','./call-deck.css'],
 host:{'(document:visibilitychange)':'visibility()', '(window:pagehide)':'leave()', '(window:blur)':'release()', '(window:online)':'networkChanged(true)', '(window:offline)':'networkChanged(false)'}
})
export class Discars implements OnDestroy {
 readonly pass=inject(PassService);
 panel=viewChild.required<ElementRef<HTMLDialogElement>>('panel');
 content=viewChild<ElementRef<HTMLDivElement>>('content');
 picker=viewChild.required<ElementRef<HTMLDialogElement>>('picker');
 readonly names=['El garaje','La parrilla','Box 03'];
 readonly rooms=[
  {image:'/img/garage/toyota-celica-t23-ghosty-30604d08-640.webp',desc:'Charla y comunidad',accent:'garage'},
  {image:'/img/garage/toyota-gr86-gabi-eb0d9518-640.webp',desc:'Partidas y equipo',accent:'grid'},
  {image:'/img/garage/nissan-370z-nismo-fer-71cdcb7a-640.webp',desc:'Tu escuadrón de voz',accent:'box'}
 ];
 readonly capacity=Array.from({length:10},(_,i)=>i);
 readonly total=computed(()=>this.slots().reduce((a,b)=>a+b,0));
 readonly presenceRoster=signal<RoomMember[][]|null>(null);
 readonly activeSpeakers=computed(()=>this.peers().filter(p=>this.pilotState(p)==='speaking'));
 readonly liveCount=computed(()=>this.activeSpeakers().length);
 readonly callActivityLabel=computed(()=>{
  if(!this.ready())return this.connectionLabel();
  const active=this.activeSpeakers();
  if(!active.length)return this.health()==='partial'?this.connectionLabel():'Nadie hablando';
  const first=active[0];
  return (first.token===this.token()?'Tú':first.alias)+(active.length>1?' +'+(active.length-1):'')+' hablando';
 });
 pilotState(p:Pilot):'speaking'|'listening'|'muted'|'deaf'|'connecting'{
  if(!this.activeLinks().includes(p.token))return 'connecting';
  const self=p.token===this.token();
  if(self&&this.deaf())return 'deaf';
  if(self&&!this.mic())return 'muted';
  if(this.speakers().includes(p.token))return 'speaking';
  if(!self&&p.deaf)return 'deaf';
  return (self?this.mic():p.mic)?'listening':'muted';
 }
 pilotStateLabel(p:Pilot){
  switch(this.pilotState(p)){
   case 'speaking':return 'Hablando';
   case 'listening':return 'En silencio';
   case 'muted':return 'Micro apagado';
   case 'deaf':return 'Sin audio';
   default:return 'Conectando';
  }
 }
 pilotPhoto(p:Pilot){return p.token===this.token()?this.pass.profile()?.avatar:this.pass.ranking().find(r=>r.alias===p.alias)?.avatar}
 readonly orderedPeers=computed(()=>[...this.peers()].sort((a,b)=>Number(b.token===this.token())-Number(a.token===this.token())));
 readonly effects=signal(true);
 readonly fxVolume=signal(40);
 private greeted=signal(false);
 private fxPeers=new Set<string>();
 private fx(cue:DiscarsCue){
  const c=this.context;
  if(!c||!this.effects()||this.deaf()||this.monitor.active()||this.monitor.waiting())return 0;
  try{return playDiscarsCue(c,voiceBus(c),cue,this.fxVolume()*this.master()/100)}catch{return 0}
 }
 updateEffects(enabled:boolean,volume=this.fxVolume()){
  this.effects.set(enabled);this.fxVolume.set(Math.max(0,Math.min(100,volume)));
  try{localStorage.setItem('ts:discars-fx',JSON.stringify({on:enabled,volume:this.fxVolume()}))}catch{}
 }
 async previewEffects(){
  try{await this.audio();this.fx('connect')}catch{this.error.set('No se pudo reproducir el sonido.')}
 }
 async toggleMic(){
  if(this.mic()){this.stopMic();this.fx('micOff');return}
  await this.enable();
  if(this.mic())this.fx('micOn');
 }
 private announcePeers(peers:Pilot[]){
  const next=new Set(peers.filter(p=>p.token!==this.token()).map(p=>p.token));
  if(this.greeted()&&this.ready()){
   if([...next].some(t=>!this.fxPeers.has(t)))this.fx('arrive');
   else if([...this.fxPeers].some(t=>!next.has(t)))this.fx('depart');
  }
  this.fxPeers=next;
 }
 slots=signal([0,0,0]);games=signal<string[]>([]);draft=signal<string[]>([]);
 search=signal('');visible=computed(()=>catalog.filter(g=>matchGame(g.name,this.search())));
 saving=signal(false);gameError=signal(''); mini=signal(false);
 inputs=signal<MediaDeviceInfo[]>([]);input=signal('');noise=signal(DEFAULT_VOICE.noise);deaf=signal(false);
 mixer=signal<LocalMixer>({});master=signal(100);sensitivity=signal(DEFAULT_VOICE.threshold);
 readonly preferredMode=signal<VoiceMode>(DEFAULT_VOICE.mode);
 readonly voiceThresholdMark=computed(()=>thresholdMark(this.sensitivity()));
 private saveVoicePreferences(){
  try{localStorage.setItem(VOICE_PREFERENCES_KEY,JSON.stringify({mode:this.preferredMode(),noise:this.noise(),threshold:this.sensitivity()}))}catch{}
 }
 setVoiceMode(mode:VoiceMode){
  if(mode!=='ptt'&&mode!=='auto')return;
  this.release();this.hang=0;this.preferredMode.set(mode);
  if(this.mic()){
   this.auto.set(mode==='auto');
   if(mode==='ptt'){this.until.delete(this.token());this.speakers.update(keys=>keys.filter(key=>key!==this.token()))}
  }
  this.saveVoicePreferences();
 }
 setNoise(enabled:boolean){this.noise.set(enabled);this.saveVoicePreferences();this.changeInput(this.input())}
 setThreshold(value:number){this.sensitivity.set(clampThreshold(value,this.sensitivity()));this.saveVoicePreferences()}
 readonly mutedCount=computed(()=>this.peers().filter(p=>p.token!==this.token()&&this.locallyMuted(p.token)).length);
 readonly customMix=computed(()=>Object.values(this.mixer()).some(p=>p.muted||p.level!==100));
 private gains=new Map<string,GainNode>();
 private polling=0;
 private destroyed=false;
 room=signal<Room|null>(null);
 peers=signal<Pilot[]>([]); token=signal('');
 me=computed(()=>this.peers().find(p=>p.token===this.token()));
 online=signal<string[]>([]); speakers=signal<string[]>([]);
 readonly networkOnline=signal(true);
 private membershipFresh=signal(false);
 private socketOnline=signal(false);
 readonly activeLinks=computed(()=>this.networkOnline()&&this.socketOnline()?this.online():[]);
 readonly health=computed(()=>roomHealth({
  online:this.networkOnline(),fresh:this.membershipFresh(),
  ownLink:!!this.me()&&this.activeLinks().includes(this.token()),
  connectedOnce:this.greeted(),linked:this.activeLinks().length,total:this.peers().length
 }));
 readonly connectionLabel=computed(()=>healthLabels[this.health()]);
 readonly ready=computed(()=>canTransmit(this.health()));
 readonly linkedCount=computed(()=>this.activeLinks().length);
 readonly connectionHint=computed(()=>{
  switch(this.health()){
   case 'offline':return 'Sin conexión a internet. El micrófono está apagado.';
   case 'recovering':return this.mic()?'La transmisión está en pausa hasta recuperar el enlace.':'Estamos recuperando el enlace. El micrófono no se activará solo.';
   case 'partial':return 'Hay enlaces pendientes con otros pilotos; puedes seguir usando los canales activos.';
   default:return '';
  }
 });
 readonly syncing=signal(false);
 mic=signal(false); auto=signal(false); held=signal(false); meter=signal(0);
 busy=signal(false); loading=signal(false); error=signal(''); notice=signal('');
 outputs=signal<MediaDeviceInfo[]>([]); sink=signal(''); testing=signal(false);
 private context?:AudioContext;
 private stream?:MediaStream;
 private processor?:AudioWorkletNode;
 activity=signal<Record<string,{banner:string;game:string}>>({});
 playing=signal('');
 publishCard(){
 const me=this.peers().find(p=>p.token===this.token()),link=me&&this.links.get(me.topic);
 if(!link?.ready)return;
 const banner=this.pass.profile()?.is_public?this.pass.banner()||'':'';
 void link.ch.send({type:'broadcast',event:'pilot-card',payload:{banner,game:this.playing()}}).catch(()=>{});
 }
 titles=catalog;
 autoGame=signal(false);hint=signal('');private scan=0;
 chooseGame(name:string){
 this.scan++;this.autoGame.set(false);this.hint.set('');this.playing.set(name);this.publishCard();
 }
 async detect(){
 const pick=(window as Window & {showOpenFilePicker?: (opts:object)=>Promise<{getFile():Promise<File>}[]>}).showOpenFilePicker;
 if(!pick){this.hint.set('Usa Chrome o Edge en PC o elige el juego a mano.');return}
 this.chooseGame('');const id=this.scan;
 try{
 const [handle]=await pick.call(window,{multiple:false,types:[{description:'Discars',accept:{'application/json':['.json']}}]});
 if(id!==this.scan)return;
 this.autoGame.set(true);
 while(id===this.scan){
 const file=await handle.getFile();
 if(file.name!=='discars-live.json'||file.size>512)throw Error();
 const data=JSON.parse(await file.text());
 if(id!==this.scan)return;
 const fresh=Math.abs(Date.now()-data.at)<14000;
 const game=fresh?catalog.find(g=>g.name===data.game)?.name||'':'';
 this.hint.set(game?'Detección activa':fresh?'Esperando un juego compatible…':'Abre la utilidad de Windows.');
 if(game!==this.playing()){this.playing.set(game);this.publishCard()}
 await new Promise(resolve=>setTimeout(resolve,4500));
 }
 }catch{if(id===this.scan){this.chooseGame('');this.hint.set('Detección desactivada. Puedes elegir el juego a mano.')}} 
 }
 private links=new Map<string,Link>();
 private retiring=new Map<string,Link>();
 private dropLink(topic:string,link:Link){
  if(this.links.get(topic)===link)this.links.delete(topic);
  if(this.retiring.get(topic)===link)return;
  const db=this.pass.radioClient();if(!db)return;
  // Supabase reuses the same topic object until unsubscribe completes.
  // Never subscribe a replacement against a channel that is still closing.
  this.retiring.set(topic,link);
  void db.removeChannel(link.ch).catch(()=>{}).finally(()=>{
   if(this.retiring.get(topic)===link)this.retiring.delete(topic);
  });
 }
 private until=new Map<string,number>();
 private owner='';
 private generation=0;
 private pulse=0; private tick=0; private timer=0; private limit=0;
 private expires=0;private hang=0;
 
 private micRequest=0;
 private loaded=false;

 callAudio?:CallAudio;
 visibility(){
  if(document.hidden){this.monitor.stop();this.release()}
  if(!this.room()||!this.expires)return;
  this.callAudio?.resume(true);
  if(!document.hidden){
   this.networkChanged(navigator.onLine,false);
   this.refresh();
   if(this.room()&&this.peers().length)void this.sync('pulse');
  }
 }
 networkChanged(online:boolean,retry=true){
  const wasOnline=this.networkOnline();
  this.networkOnline.set(online);
  if(!this.room())return;
  this.observeSocket();
  if(!online){
   clearTimeout(this.pulse);this.invalidateMembership();
   return;
  }
  if(retry&&!wasOnline)this.retryConnection();
 }
 private observeSocket(){
  const connected=this.pass.radioClient()?.realtime.isConnected()??false;
  if(!connected&&this.socketOnline()){
   // Cached subscription flags must not survive the loss of the socket.
   for(const link of this.links.values()){link.ready=false;link.next=0}
   this.online.set([]);this.until.clear();this.speakers.set([]);
   if(this.mic()||this.busy()||this.held())this.stopMic();
  }
  this.socketOnline.set(connected);
 }
 private invalidateMembership(){
  this.membershipFresh.set(false);
  if(this.mic()||this.busy()||this.held())this.stopMic();
 }
 retryConnection(){
  if(!this.room()||!this.expires||!this.networkOnline())return;
  if(Date.now()>this.expires){this.refresh();return}
  this.callAudio?.resume(true);
  if(!this.syncing())void this.sync('pulse');
 }
 monitor=new VoiceMonitor();
 async listen(){
  if(this.monitor.active()||this.monitor.waiting()){this.monitor.stop();return}
  this.error.set('');this.stopMic();
  try{
   const ctx=await this.audio();
   if(!this.panel().nativeElement.open||this.mic()||this.busy()||this.context!==ctx)return;
   await this.monitor.start(ctx,this.input(),this.noise());
   void this.devices();
  }catch{this.error.set('Comprueba los permisos del micrófono y el dispositivo de entrada.')}
 }
 request=input(0);
 invited=signal(0);
 sharing=signal(0);
 sharePanel=viewChild.required<ElementRef<HTMLDialogElement>>('sharePanel');
 feedback=signal('');
 canShare=typeof navigator!=='undefined'&&typeof navigator.share==='function';
 inviteUrl=computed(()=>'https://touge-spirit.vercel.app/?discars='+this.sharing());
 inviteText=computed(()=>'🎮 ¿Te vienes a jugar? Entra en «'+this.names[this.sharing()-1]+'», nuestra sala de voz en Discars · Touge Spirit.');
 whatsapp=computed(()=>'https://wa.me/?text='+encodeURIComponent(this.inviteText()+'\n'+this.inviteUrl()));
 invite(n:number){
  this.sharing.set(n);this.feedback.set('');
  this.sharePanel().nativeElement.showModal();
 }
 async copyLink(){
  try{await navigator.clipboard.writeText(this.inviteUrl());this.feedback.set('Enlace copiado')}
  catch{this.feedback.set('Selecciona el enlace de arriba y cópialo.')}
 }
 async shareLink(){
  try{await navigator.share({title:'Discars · Touge Spirit',text:this.inviteText(),url:this.inviteUrl()})}
  catch(e){if((e as Error).name!=='AbortError')this.feedback.set('Puedes copiar el enlace y pegarlo en tu chat.')}
 }
 loginForRoom(){
  try{sessionStorage.setItem('ts:invite',this.invited()+'|'+Date.now())}catch{}
  this.panel().nativeElement.close();
 }
 private clearInvite(){
  try{sessionStorage.removeItem('ts:invite')}catch{}
  const url=new URL(location.href);
  if(url.searchParams.has('discars')){url.searchParams.delete('discars');history.replaceState(history.state,'',url)}
 }
 constructor(){
  afterNextRender(()=>{
   this.networkOnline.set(navigator.onLine);
   try{
    const voice=readVoicePreferences(localStorage.getItem(VOICE_PREFERENCES_KEY));
    this.preferredMode.set(voice.mode);this.noise.set(voice.noise);this.sensitivity.set(voice.threshold);
   }catch{}
   try{
    const raw=JSON.parse(localStorage.getItem('ts:discars-fx')||'null');
    if(raw&&typeof raw.on==='boolean'&&Number.isFinite(raw.volume))this.updateEffects(raw.on,raw.volume);
   }catch{}
   try{
    const saved=localStorage.getItem('ts:discars-master');
    if(saved!==null)this.master.set(clampVolume(Number(saved),100,100));
   }catch{}
   const link=new URLSearchParams(location.search).get('discars');
   let n=link;
   if(!link){try{
    const [saved,time]=(sessionStorage.getItem('ts:invite')||'').split('|');
    if(Date.now()-Number(time)<1800000&&/^[1-3]$/.test(saved)){this.invited.set(Number(saved));if(this.pass.userId())n=saved}
   }catch{}}
   if(n&&/^[1-3]$/.test(n)){this.invited.set(Number(n));this.open()}
  });
  effect(()=>{if(this.request())untracked(()=>this.open())});
  effect(()=>{
   const id=this.pass.userId(),profile=this.pass.profile(),accountStatus=this.pass.status();
   if(this.owner&&id!==this.owner){this.leave();this.panel().nativeElement.close();this.picker().nativeElement.close();this.games.set([]);this.draft.set([]);this.presenceRoster.set(null);this.slots.set([0,0,0]);this.owner=''}
   if(id&&profile&&accountStatus==='ready'&&id!==this.owner){this.owner=id;void this.info(true)}
  });
 }
 fallback(e:Event,url:string){const img=e.target as HTMLImageElement;if(img.src===url)img.hidden=true;else img.src=url}
 async info(prompt=false){
  const id=this.pass.userId();if(!id)return;
  const r=await this.pass.call<Info>('ts_discars',{p_action:prompt?'init':'rooms'});
  if(id!==this.pass.userId())return;
  if(!r.ok){if(!prompt)this.error.set(r.error);return}
  this.slots.set(r.slots);
  this.presenceRoster.set(Array.isArray(r.roster)&&r.roster.length===3?r.roster:null);
  if(prompt||!this.picker().nativeElement.open)this.games.set(r.games??[]);
  if(prompt&&this.invited()){this.clearInvite();if(!this.panel().nativeElement.open)this.open();return}
  if(prompt&&r.games===null&&!this.picker().nativeElement.open)this.edit();
 }
 edit(){this.draft.set([...this.games()]);this.gameError.set('');this.search.set('');this.picker().nativeElement.showModal()}
 toggle(name:string){this.draft.update(g=>g.includes(name)?g.filter(x=>x!==name):[...g,name])}
 async save(){
  if(this.saving())return;
  this.saving.set(true);
  const games=this.draft(),id=this.pass.userId();
  try{
   const r=await this.pass.call<Info>('ts_discars',{p_action:'save',p_games:games});
   if(id!==this.pass.userId())return;
   if(!r.ok){this.gameError.set(r.error);return}
   this.games.set(games);this.picker().nativeElement.close();
  }finally{this.saving.set(false)}
 }
 open(){
  this.mini.set(false);if(!this.panel().nativeElement.open)this.panel().nativeElement.showModal();
  this.error.set('');void this.info();void this.devices();
  clearInterval(this.polling);this.polling=window.setInterval(()=>{if(!this.room()&&!document.hidden)void this.info()},5000);
 }
 close(){this.monitor.stop();this.release();clearInterval(this.polling);if(this.room())this.mini.set(true);else this.leave()}
 exit(){const end=this.fx('exit');this.leave(end);this.resetScroll();void this.info()}
 private resetScroll(){this.panel().nativeElement.scrollTop=0;const content=this.content();if(content)content.nativeElement.scrollTop=0}
 private otherPilot(token:string){return token!==this.token()&&this.peers().some(p=>p.token===token)}
 heardVolume(token:string){return heardVolume(this.mixer(),token)}
 locallyMuted(token:string){return pilotMix(this.mixer(),token).muted}
 volume(token:string,v:number){
  if(!this.otherPilot(token))return;
  this.mixer.update(m=>adjustPilot(m,token,v));this.mix()
 }
 mutePilot(token:string){
  if(!this.otherPilot(token))return;
  this.mixer.update(m=>togglePilot(m,token));this.mix()
 }
 resetMix(){this.mixer.set({});this.mix()}
 setMaster(value:number){
  this.master.set(clampVolume(value,100,this.master()));
  try{localStorage.setItem('ts:discars-master',String(this.master()))}catch{}
  this.mix()
 }
 mix(){
  const now=this.context?.currentTime??0;
  for(const [id,g] of this.gains)applyLocalGain(g.gain,localGain(this.mixer(),id,this.master(),this.deaf()),now);
 }
 deafen(){this.monitor.stop();if(!this.deaf())this.fx('deaf');this.deaf.update(x=>!x);if(this.deaf())this.stopMic();else this.fx('restore');this.mix()}
 async devices(){
  try{
   const list=await navigator.mediaDevices.enumerateDevices();
   this.inputs.set(list.filter(d=>d.kind==='audioinput'&&d.deviceId&&d.deviceId!=='default'));
   if(typeof AudioContext!=='undefined'&&'setSinkId' in AudioContext.prototype)this.outputs.set(list.filter(d=>d.kind==='audiooutput'&&d.deviceId&&d.deviceId!=='default'));
  }catch{}
 }
 changeInput(v:string){this.monitor.stop();this.input.set(v);if(this.mic()){this.stopMic();void this.enable()}}
  private async audio(){
  const ctx=this.context??=new AudioContext();
  if(ctx.state!=='running')await ctx.resume();
  if(ctx!==this.context)throw Error();
  void this.devices();
  return ctx;
 }
 async output(id:string){
  this.monitor.stop();
  try{
   const ctx=await this.audio() as AudioContext & {setSinkId:(id:string)=>Promise<void>};
   await ctx.setSinkId(id);this.callAudio?.direct();this.sink.set(id);await this.test();
  }catch{this.error.set('Elige la salida de sonido en el teléfono y prueba otra vez.')}
 }
 async test(){
  this.monitor.stop();
  this.error.set('');
  try{
   const c=await this.audio();
   this.testing.set(true);
   for(const [i,hz] of [440,660].entries()){
    const o=c.createOscillator(),g=c.createGain(),t=c.currentTime+i*.27;
    o.frequency.value=hz;g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(.09*this.master()/100,t+.03);g.gain.linearRampToValueAtTime(0,t+.21);
    o.connect(g).connect(c.destination);o.start(t);o.stop(t+.22);
   }
   clearTimeout(this.timer);this.timer=window.setTimeout(()=>{this.testing.set(false);},650);
  }catch{this.error.set('No se pudo activar el audio. Comprueba los permisos.')}
 }
 async join(room:Room){
  this.monitor.stop();
  if(this.room())return;
  if(!this.pass.userId())return;
  this.networkOnline.set(navigator.onLine);
  if(!this.networkOnline()){this.error.set('Sin conexión a internet. Vuelve a intentarlo cuando tengas red.');return}
  this.membershipFresh.set(false);
  this.invited.set(0);this.clearInvite();this.room.set(room);this.resetScroll();this.error.set('');this.notice.set('');
  const seq=++this.generation;
  this.token.set(crypto.randomUUID());
  try{
   await this.audio();
   if(seq!==this.generation)return;
   const audioModule=await import('../walkies/call-audio');
   if(seq!==this.generation)return;
   this.callAudio=new audioModule.CallAudio();
   if(this.context)this.callAudio.start(this.context,this.sink());
   this.expires=Date.now()+ROOM_LEASE_MS;
   this.tick=window.setInterval(()=>this.refresh(),100);
   if(!this.networkOnline()){this.leave();this.error.set('Sin conexión a internet. Vuelve a entrar cuando tengas red.');return}
   await this.sync('join');
  }catch{if(seq===this.generation){this.leave();this.error.set('No se pudo iniciar el audio. Prueba otro navegador.')}} 
 }
 async sync(action:string){
  const room=this.room(),seq=this.generation;
  if(!room||this.syncing()||!this.networkOnline())return;
  this.syncing.set(true);
  clearTimeout(this.pulse);
  const r=await this.pass.call<{peers:Pilot[];team:string}>('ts_discars',{p_action:action,p_num:Number(room.team),p_token:this.token(),p_mic:this.mic(),p_deaf:this.deaf()});
  if(seq!==this.generation)return;
  this.syncing.set(false);
  if(!r.ok||r.team!==room.team||!Array.isArray(r.peers)||!r.peers.some(p=>p.token===this.token())){
   if(action==='join'||(!r.ok&&r.error==='Sesión caducada')||(r.ok&&r.team!==room.team)){this.leave();this.error.set(r.ok?'La sala ha cambiado. Vuelve a entrar.':r.error);return}
   this.invalidateMembership();
   if(this.networkOnline())this.pulse=window.setTimeout(()=>void this.sync('pulse'),RETRY_MS);
   return;
  }
  this.expires=Date.now()+ROOM_LEASE_MS;this.notice.set('');
  this.announcePeers(r.peers);
  this.membershipFresh.set(this.networkOnline());
  this.peers.set(r.peers);
  this.mixer.update(m=>retainPilots(m,r.peers.map(p=>p.token)));
  this.slots.update(slots=>slots.map((count,i)=>i===Number(room.team)-1?r.peers.length:count));
  for(const [id,g] of this.gains)if(!r.peers.some(p=>p.token===id)){g.disconnect();this.gains.delete(id)}
  const db=this.pass.radioClient();
  if(!db){this.leave();this.error.set('Radio no disponible');return}
  for(const [topic,l] of this.links){
   if(!r.peers.some(p=>p.topic===topic)){
    this.dropLink(topic,l);
   }
  }
  for(const p of r.peers){
   if(!this.networkOnline()||this.links.has(p.topic)||this.retiring.has(p.topic))continue;
   const ch=db.channel(p.topic,{config:{private:true,broadcast:{self:false}}});
   const link:Link={ch,ready:false,next:0,last:0};
   this.links.set(p.topic,link);
   ch.on('broadcast',{event:'pilot-card'},({payload})=>{
    if(this.links.get(p.topic)!==link||typeof payload?.banner!=='string'||payload.banner.length>512)return;
    const game=catalog.find(g=>g.name===payload.game)?.name||'';
    this.activity.update(a=>({...a,[p.token]:{banner:payload.banner,game}}));
   });
   ch.on('broadcast',{event:'voice'},({payload})=>{
    if(this.links.get(p.topic)===link&&p.token!==this.token())this.receive(p,link,payload);
   }).subscribe(status=>{
    if(this.links.get(p.topic)!==link)return;
    link.ready=status==='SUBSCRIBED'&&db.realtime.isConnected();if(link.ready&&p.token===this.token())this.publishCard();
    if(status==='CLOSED'||status==='CHANNEL_ERROR'||status==='TIMED_OUT')this.dropLink(p.topic,link);
    this.updateOnline();
    if(!link.ready&&p.token===this.token()){
     this.stopMic();
     // Retry a dropped own channel sooner than the ordinary room heartbeat.
     if(this.networkOnline()&&!this.syncing()){
      clearTimeout(this.pulse);this.pulse=window.setTimeout(()=>void this.sync('pulse'),RETRY_MS);
     }
    }
   });
  }
  this.updateOnline();
  this.publishCard();
  if(this.networkOnline())this.pulse=window.setTimeout(()=>void this.sync('pulse'),PULSE_MS);
 }
 private updateOnline(){
  this.observeSocket();
  this.online.set(this.peers().filter(p=>this.links.get(p.topic)?.ready).map(p=>p.token));
  if(this.ready()&&!this.greeted()){this.greeted.set(true);this.fx('connect')}
 }
 private receive(p:Pilot,l:Link,payload:unknown){
  const c=this.context;
  if(!c||!l.ready||typeof payload!=='string'||payload.length!==3840||l.next>c.currentTime+.55)return;
  if(c.state!=='running'){this.callAudio?.resume();return}
  try{
   const str=atob(payload);
   if(str.length!==2880)return;
   const pcm=new Int16Array(Uint8Array.from(str,x=>x.charCodeAt(0)).buffer);
   const b=c.createBuffer(1,1440,12000),data=b.getChannelData(0);
   for(let i=0;i<pcm.length;i++)data[i]=pcm[i]/32768;
   const source=c.createBufferSource();source.buffer=b;let gain=this.gains.get(p.token);
   if(!gain){gain=c.createGain();gain.gain.value=localGain(this.mixer(),p.token,this.master(),this.deaf());gain.connect(voiceBus(c));this.gains.set(p.token,gain)}
   source.connect(gain);
   const at=l.next>c.currentTime?l.next:c.currentTime+.14;
   source.start(at);l.next=at+.12;
   this.until.set(p.token,Date.now()+(l.next-c.currentTime)*1000+200);
   
  }catch{}
 }
 async enable(){
  this.monitor.stop();
  if(this.deaf()||this.busy()||!this.ready())return;
  this.busy.set(true);this.error.set('');
  const attempt=++this.micRequest;
  try{
   const c=await this.audio();
   if(!this.loaded){
    await c.audioWorklet.addModule('/ts-mic.js');
    if(attempt!==this.micRequest)return;
    this.loaded=true;
   }
   const s=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,deviceId:this.input()?{exact:this.input()}:undefined,noiseSuppression:this.noise(),autoGainControl:true,channelCount:1}});
   if(attempt!==this.micRequest||!this.ready()){s.getTracks().forEach(t=>t.stop());return}
   this.stream=s;
   const node=this.processor=new AudioWorkletNode(c,'convoy-mic');node.connect(c.destination);
   node.port.onmessage=e=>{if(attempt===this.micRequest)this.send(e.data)};
   connectMic(c,s,node);
   s.getTracks()[0].onended=()=>{if(this.stream===s){this.stopMic();this.error.set('El sistema ha cerrado el micro. Vuelve a activarlo para hablar.')}};
   this.mic.set(true);this.auto.set(this.preferredMode()==='auto');void this.devices();
  }catch{if(attempt===this.micRequest){this.stopMic();this.error.set('No se pudo abrir el micrófono. Comprueba los permisos. Puedes seguir escuchando.')}}finally{if(attempt===this.micRequest)this.busy.set(false)}
 }
 private send(frame:Int16Array){
  const now=Date.now();
  if(now>this.expires){this.invalidateMembership();return}
  if(!this.networkOnline())return;
  this.observeSocket();
  // Background timers may be throttled; do not rely solely on refresh().
  if(leaseStale(this.expires,now)){this.invalidateMembership();if(!this.syncing())void this.sync('pulse');return}
  if(document.hidden&&this.expires-now<14500&&!this.syncing()&&this.ready())void this.sync('pulse');
  if(!this.mic()||!this.ready())return;
  const rms=Math.sqrt(frame.reduce((n,x)=>n+(x/32768)**2,0)/frame.length);
  this.meter.set(Math.min(100,Math.round(rms*850)));
  if(this.auto()&&rms>this.sensitivity()/100)this.hang=now+480;
  if(!this.held()&&!(this.auto()&&now<this.hang))return;
  const link=this.links.get(this.me()!.topic);
  if(!link?.ready)return;
  this.until.set(this.token(),now+220);
  const payload=btoa(String.fromCharCode(...new Uint8Array(frame.buffer)));
  void link.ch.send({type:'broadcast',event:'voice',payload}).then(result=>{
   if(result!=='ok'&&this.links.get(this.me()?.topic??'')===link)this.notice.set('Se ha perdido audio. Comprueba tu cobertura.');
  }).catch(()=>this.release());
 }
 private refresh(){
  if(Date.now()>this.expires){this.leave();this.error.set('Se perdió la conexión con la sala. Vuelve a entrar.');return}
  if(this.membershipFresh()&&leaseStale(this.expires,Date.now()))this.invalidateMembership();
  this.observeSocket();
  this.callAudio?.resume();
  const keys=this.peers().filter(p=>(this.until.get(p.token)??0)>Date.now()).map(p=>p.token);
  if(keys.join()!==this.speakers().join())this.speakers.set(keys);
  
 }
 pressKey(e:Event){e.preventDefault();if(!(e as KeyboardEvent).repeat)this.press()}
 press(e?:PointerEvent){
  if(!this.panel().nativeElement.open||!this.mic()||this.held()||this.auto()||!this.ready())return;
  if(e){if(!e.isPrimary||e.button!==0)return;try{(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)}catch{return}}
  this.held.set(true);
  this.limit=window.setTimeout(()=>this.release(),30000);
 }
 release(){clearTimeout(this.limit);if(!this.held())return;this.held.set(false);this.until.delete(this.token());this.speakers.update(keys=>keys.filter(key=>key!==this.token()))}
 handsFree(){if(this.mic())this.setVoiceMode(this.auto()?'ptt':'auto')}
 stopMic(){
  this.micRequest++;this.busy.set(false);this.release();this.auto.set(false);this.hang=0;
  this.stream?.getTracks().forEach(t=>t.stop());this.stream=undefined;
  if(this.processor){this.processor.port.onmessage=null;this.processor.disconnect();this.processor=undefined}
  this.mic.set(false);this.meter.set(0);this.until.delete(this.token());this.speakers.update(keys=>keys.filter(key=>key!==this.token()));
 }
 leave(fxEnd=0){
  this.monitor.stop();
  const token=this.token();
  this.generation++;this.mini.set(false);for(const g of this.gains.values())g.disconnect();this.gains.clear();this.greeted.set(false);this.membershipFresh.set(false);this.socketOnline.set(false);this.fxPeers.clear();this.deaf.set(false);this.mixer.set({});this.syncing.set(false);
  clearTimeout(this.pulse);clearInterval(this.tick);clearTimeout(this.timer);
  this.stopMic();this.testing.set(false);
  
  this.loaded=false;
  this.callAudio?.stop();this.callAudio=undefined;this.expires=0;
  const context=this.context;this.context=undefined;
  if(context){if(fxEnd>0)window.setTimeout(()=>void context.close().catch(()=>{}),fxEnd+30);else void context.close().catch(()=>{})}
  this.sink.set('');this.outputs.set([]);
  for(const [topic,l] of this.links)this.dropLink(topic,l);
  this.links.clear();this.activity.set({});this.chooseGame('');this.until.clear();this.online.set([]);this.speakers.set([]);
  this.room.set(null);this.token.set('');this.peers.set([]);this.loading.set(false);this.notice.set('');
  if(token)void this.pass.call('ts_discars',{p_action:'leave',p_token:token}).then(()=>{if(!this.destroyed&&!this.room()&&this.panel().nativeElement.open)void this.info()});
 }
 ngOnDestroy(){this.destroyed=true;clearInterval(this.polling);this.leave()}
}
