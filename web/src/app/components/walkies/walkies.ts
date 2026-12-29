import {isVolumeUp} from './volume-key';
import type {WalkiePlayback} from './walkie-playback';
import {MusicFocus,type BrowserAudioSession} from './music-focus';
import {VoiceCard,connectMic} from '../walkies/voice-card';
import {VoiceMonitor} from '../walkies/voice-monitor';
import {afterNextRender,Component,ElementRef,viewChild,signal,computed,inject,effect,OnDestroy} from '@angular/core';
import type {RealtimeChannel} from '@supabase/supabase-js';
import {PassService} from '../../services/pass.service';
import {playRadioCue,Squelch,type RadioCue} from './radio-sound';
import {RadioVoiceFilter} from './radio-voice';

import {availableFor,channelCounts,channelName,fixedChannelNumbers,type RadioMember as Member,type RadioDirectory as Directory} from './channel-directory';
type Room={num?:number;id:string;name:string;day:string;team:string};
type Pilot={alias:string;token:string;topic:string;role:'Piloto'|'Líder'|'Cierre'|'Admin'};
type Link={ch:RealtimeChannel;ready:boolean;next:number;last:number};
@Component({imports:[VoiceCard],
 selector:'app-walkies',
 templateUrl:'./walkies.html', styleUrls:['./walkies.css','./walkies-admin.css','./walkies-controls.css'],
 host:{'(window:pagehide)':'leave()', '(window:keydown)':'volumeKeyDown($event)', '(window:keyup)':'volumeKeyUp($event)', '(window:blur)':'release(false)', '(document:visibilitychange)':'visibility()', '(window:offline)':'networkChanged(false)', '(window:online)':'networkChanged(true)'}
})
export class Walkies implements OnDestroy {
 readonly pass=inject(PassService);
 panel=viewChild.required<ElementRef<HTMLDialogElement>>('panel');
 rooms=signal<Room[]>([]); room=signal<Room|null>(null);
 peers=signal<Pilot[]>([]); token=signal('');
 me=computed(()=>this.peers().find(p=>p.token===this.token()));
 online=signal<string[]>([]); speakers=signal<string[]>([]);
 readonly networkOnline=signal(true);
 ready=computed(()=>this.networkOnline()&&!!this.me()&&this.online().includes(this.token()));
 readonly remoteSpeakers=computed(()=>this.peers().filter(p=>p.token!==this.token()&&this.speakers().includes(p.token)&&this.online().includes(p.token)));
 readonly radioMode=computed(()=>{
  if(this.testing())return 'test';
  if(!this.room())return 'idle';
  if(!this.ready())return 'connecting';
  if(this.held()||(this.mic()&&this.speakers().includes(this.token())))return 'tx';
  if(this.remoteSpeakers().length)return 'rx';
  return 'standby';
 });
 readonly radioLabel=computed(()=>{
  switch(this.radioMode()){
   case 'tx':return 'TRANSMITIENDO';
   case 'rx':return 'RECIBIENDO';
   case 'test':return 'PRUEBA DE AUDIO';
   case 'connecting':return this.networkOnline()?'CONECTANDO':'SIN RED';
   case 'standby':return 'EN ESCUCHA';
   default:return 'EN ESPERA';
  }
 });
 readonly channelCode=computed(()=>{
  const r=this.room();return r?(r.num?'CH ':'CV ')+String(r.num??r.team).padStart(2,'0'):'CH —';
 });
 readonly radioVoice=signal(true);
 private voiceFilter?:RadioVoiceFilter;
 setRadioVoice(enabled:boolean){
  this.radioVoice.set(enabled);this.voiceFilter?.setRadio(enabled);
  try{localStorage.setItem('ts:walkies-voice',enabled?'radio':'natural')}catch{}
 }
 readonly walkieVolume=signal(100);
 readonly volumeKeyEnabled=signal(true);
 readonly volumeKeySeen=signal(false);
 private volumeKeyHeld=false;
 private keyWatchdog=0;
 private master?:GainNode;
 private mix?:DynamicsCompressorNode;
 private outputBus(c:AudioContext){
  if(!this.mix){
   const mix=this.mix=c.createDynamicsCompressor();
   mix.threshold.value=-10;mix.knee.value=8;mix.ratio.value=8;mix.attack.value=.004;mix.release.value=.16;
   this.master=c.createGain();this.master.gain.value=this.walkieVolume()/100;
   mix.connect(this.master).connect(c.destination);
  }
  return this.mix;
 }
 setWalkieVolume(value:number){
  if(!Number.isFinite(value))return;
  const level=Math.round(Math.max(0,Math.min(100,value)));
  this.walkieVolume.set(level);
  if(this.master)this.master.gain.setTargetAtTime(level/100,this.master.context.currentTime,.018);
  try{localStorage.setItem('ts:walkies-master-volume',String(level))}catch{}
 }
 setVolumeKey(enabled:boolean){
  if(this.volumeKeyHeld)this.release(false);
  this.volumeKeyEnabled.set(enabled);this.volumeKeySeen.set(false);
  try{localStorage.setItem('ts:walkies-volume-ptt',enabled?'on':'off')}catch{}
 }
 volumeKeyDown(e:KeyboardEvent){
  if(!isVolumeUp(e)||!this.volumeKeyEnabled()||!this.panel().nativeElement.open||document.hidden||!this.room())return;
  this.volumeKeySeen.set(true);
  if(!this.mic()||!this.ready()||this.auto()||this.testing()||e.altKey||e.ctrlKey||e.metaKey||!e.cancelable)return;
  if(e.repeat){
   if(!this.volumeKeyHeld)return;
  }else{
   if(this.held())return;
   this.press();if(!this.held())return;
   this.volumeKeyHeld=true;
  }
  e.preventDefault();
  // Some devices send only keydown, not keyup. Never leave TX open.
  clearTimeout(this.keyWatchdog);this.keyWatchdog=window.setTimeout(()=>this.release(false),1600);
 }
 volumeKeyUp(e:KeyboardEvent){
  if(!isVolumeUp(e)||!this.volumeKeyHeld)return;
  e.preventDefault();this.release();
 }
 readonly radioEffects=signal(true);
 readonly radioVolume=signal(45);
 private squelch=new Squelch();
 setRadioEffects(enabled:boolean,volume=this.radioVolume()){
  const level=Number.isFinite(volume)?Math.round(Math.max(0,Math.min(100,volume))):this.radioVolume();
  this.radioEffects.set(enabled);this.radioVolume.set(level);
  try{localStorage.setItem('ts:walkies-fx',JSON.stringify({on:enabled,volume:level}))}catch{}
 }
 private radioCue(cue:RadioCue){
  const c=this.context;
  // Do not play squelch over a held microphone or automatic transmission.
  if(!c||this.walkieVolume()===0||!this.radioEffects()||this.held()||this.auto()||this.monitor.active()||this.monitor.waiting())return;
  try{
   playRadioCue(c,this.outputBus(c),cue,this.radioVolume());

  }catch{}
 }
 async previewRadio(){
  if(this.mic()||this.busy()||this.monitor.active()||this.monitor.waiting()||!this.radioEffects())return;
  try{await this.audio();if(!this.mic()&&!this.busy())this.radioCue('txEnd')}catch{this.error.set('No se pudo reproducir el tono de radio.')}
 }
 private receiveSquelch(receiving:boolean){
  const cue=this.squelch.update(receiving);if(cue)this.radioCue(cue);
 }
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
 private links=new Map<string,Link>();
 private until=new Map<string,number>();
 readonly musicPriority=signal(true);
 readonly systemFocusSupported=signal(false);
 readonly musicFocusActive=signal(false);
 private readonly focus=new MusicFocus();
 private readonly browserReady=signal(false);
 private readonly monitorOpening=signal(false);
 private outputUntil=0;
 setMusicPriority(enabled:boolean){
  this.musicPriority.set(enabled);
  try{localStorage.setItem('ts:walkies-music-priority',enabled?'on':'off')}catch{}
  this.updatePriority();
 }
 private updatePriority(voice=false,output=false){
  if(!this.browserReady())return;
  const now=Date.now(),online=this.networkOnline()&&!!this.room();
  const capturing=this.captureOpening||!!this.stream||this.monitorOpening()||this.monitor.active()||this.monitor.waiting();
  const remote=online&&this.remoteSpeakers().length>0;
  // Arming PTT, radio cues and tests do not claim music priority. Only TX/RX.
  const speaking=online&&(voice||remote||this.held()||this.speakers().includes(this.token()));
  const playing=online&&(output||remote);
  if(playing)this.outputUntil=now+380;
  const participating=online;
  const session=(navigator as Navigator&{audioSession?:BrowserAudioSession}).audioSession;
  // Audio Session is document-wide; never reclassify another voice room.
  const allowSession=!document.querySelector('app-discars .dock, app-discars dialog.discars.inCall[open]');
  const active=this.focus.update({enabled:this.musicPriority(),participating,speaking,capturing,now},{
   session,allowSession,media:Array.from(document.querySelectorAll<HTMLMediaElement>('audio,video')).filter(el=>!el.srcObject)
  });
  this.musicFocusActive.set(active);
  this.callAudio?.configure(this.musicPriority()||!participating,participating&&(playing||now<this.outputUntil));
 }
 private resetPriority(){
  this.outputUntil=0;
  this.focus.reset();this.musicFocusActive.set(false);this.callAudio?.configure(true,false);
 }
 private owner='';
 private generation=0;
 private pulse=0; private tick=0; private timer=0; private limit=0;
 private expires=0;private hang=0;private sending=false;
 private wake?:WakeLockSentinel;
 private micRequest=0;
 private captureRequest=0;
 private captureOpening=false;
 private loaded=false;
 readonly channels=signal<Directory['channels']>([]);
 readonly members=signal<Member[]>([]);
 readonly filter=signal('');
 readonly saving=signal(false);
 readonly directoryReady=signal(false);
 readonly directoryError=signal('');
 readonly assignmentNotice=signal('');
 readonly pendingMember=signal<string|null>(null);
 readonly adminView=signal(false);
 readonly selectedChannel=signal(1);
 readonly onlyUnassigned=signal(false);
 readonly fixedChannelNumbers=fixedChannelNumbers;
 readonly channelName=channelName;
 readonly assignmentCounts=computed(()=>channelCounts(this.members()));
 readonly assignedMembers=computed(()=>this.members().filter(m=>m.num===this.selectedChannel()));
 readonly availableMembers=computed(()=>availableFor(this.members(),this.selectedChannel(),this.filter(),this.onlyUnassigned()));
 private directoryVersion=0;
 private directoryTimer=0;
 private resetDirectory(){
  ++this.directoryVersion;this.saving.set(false);this.directoryReady.set(false);
  this.channels.set([]);this.members.set([]);this.directoryError.set('');this.assignmentNotice.set('');
  this.pendingMember.set(null);this.adminView.set(false);this.selectedChannel.set(1);
  this.filter.set('');this.onlyUnassigned.set(false);
 }
 showAdmin(show:boolean){
  if(show&&(!this.pass.isAdmin()||!this.pass.userId()||this.room()))return;
  this.adminView.set(show);
  if(show&&!this.directoryReady())void this.directory();
  this.panel().nativeElement.scrollTop=0;
 }
 selectChannel(num:number){
  if(this.saving()&&this.pendingMember())return;
  this.selectedChannel.set(num);this.filter.set('');this.assignmentNotice.set('');
 }
 async directory(member?:Member,num:number|null=null){
  const user=this.pass.userId();
  if(this.saving()||!user||this.room()||!this.panel().nativeElement.open)return;
  if(member&&(!this.pass.isAdmin()||!this.adminView()||!this.members().some(m=>m.id===member.id&&m.num!==num)||
    (num!==null&&!fixedChannelNumbers.some(n=>n===num))))return;
  const version=++this.directoryVersion;
  this.saving.set(true);this.pendingMember.set(member?.id??null);
  if(member){this.directoryError.set('');this.assignmentNotice.set('')}
  try{
   const r=await this.pass.call<Directory>('ts_fixed_radio',member?
    {p_action:'assign',p_member:member.id,p_num:num}:{p_action:'list'});
   if(user!==this.pass.userId()||version!==this.directoryVersion)return;
   if(!r.ok){this.directoryError.set(r.error);return}
   if(!Array.isArray(r.channels)||!Array.isArray(r.members)){
    this.directoryError.set('No se pudo cargar el directorio de canales.');return;
   }
   this.channels.set(r.channels);this.members.set(this.pass.isAdmin()?r.members:[]);
   this.directoryReady.set(true);this.directoryError.set('');
   if(member){
    if(r.members.some(m=>m.id===member.id&&m.num===num))this.assignmentNotice.set(member.alias+(num===null?' · Sin canal asignado':' · Asignado a '+channelName(num)));
    else this.directoryError.set('No se ha podido confirmar la asignación. Actualiza el directorio.');
   }
  }finally{if(version===this.directoryVersion){this.saving.set(false);this.pendingMember.set(null)}}
 }
 fixed(num:number){
  if(!this.channels().some(c=>c.num===num))return;
  void this.join({id:'fixed-'+num,num,name:channelName(num),team:String(num),day:''});
 }
 monitor=new VoiceMonitor();
 async listen(){
  if(this.monitor.active()||this.monitor.waiting()){this.monitor.stop();this.updatePriority();return}
  this.error.set('');this.stopMic();this.monitorOpening.set(true);this.updatePriority();
  try{
   const ctx=await this.audio();
   if(!this.panel().nativeElement.open||this.mic()||this.busy()||this.context!==ctx)return;
   await this.monitor.start(ctx,this.input(),true);
   void this.devices();
  }catch{this.error.set('Comprueba los permisos del micrófono y el dispositivo de entrada.')}finally{this.monitorOpening.set(false);this.updatePriority()}
 }
 constructor(){
  afterNextRender(()=>{
   this.networkOnline.set(navigator.onLine);
   try{this.musicPriority.set(localStorage.getItem('ts:walkies-music-priority')!=='off')}catch{}
   this.systemFocusSupported.set(!!(navigator as Navigator&{audioSession?:BrowserAudioSession}).audioSession);
   try{
    const saved=localStorage.getItem('ts:walkies-master-volume');
    if(saved!==null)this.setWalkieVolume(Number(saved));
    this.volumeKeyEnabled.set(localStorage.getItem('ts:walkies-volume-ptt')!=='off');
   }catch{}
   this.browserReady.set(true);
   try{this.setRadioVoice(localStorage.getItem('ts:walkies-voice')!=='natural')}catch{}
   try{const saved=JSON.parse(localStorage.getItem('ts:walkies-fx')||'null');
    if(saved&&typeof saved.on==='boolean'&&Number.isFinite(saved.volume))this.setRadioEffects(saved.on,saved.volume)
   }catch{}
  });
  effect(()=>{if(this.browserReady())this.updatePriority()});
  effect(()=>{
   const id=this.pass.userId();
   if(this.owner&&id!==this.owner){
    this.close();this.panel().nativeElement.close();
   }
  });
 }
 async open(){
  if(this.panel().nativeElement.open)return;
  this.panel().nativeElement.showModal();void this.devices();
  this.error.set('');this.notice.set('');this.rooms.set([]);this.resetDirectory();
  if(!this.pass.userId())return;
  this.owner=this.pass.userId()!;
  const seq=this.generation;
  this.loading.set(true);void this.directory();
  clearInterval(this.directoryTimer);
  // A member already looking at Walkies can see an administrator's assignment
  // without signing out, reloading the site or activating their microphone.
  this.directoryTimer=window.setInterval(()=>{
   if(!document.hidden&&!this.room()&&this.panel().nativeElement.open)void this.directory();
  },8000);
  const r=await this.pass.call<{rooms:Room[]}>('ts_walk',{p_action:'list'});
  if(seq!==this.generation)return;
  this.loading.set(false);
  if(r.ok)this.rooms.set(r.rooms);else this.error.set(r.error);
 }
 close(){
  clearInterval(this.directoryTimer);this.owner='';this.leave();this.resetDirectory();this.rooms.set([]);
 }
 private async audio(){
  const ctx=this.context??=new AudioContext();
  if(ctx.state!=='running')await ctx.resume();
  if(ctx!==this.context)throw Error();
  void this.devices();
  return ctx;
 }
 inputs=signal<MediaDeviceInfo[]>([]);input=signal('');
 changeInput(v:string){this.monitor.stop();this.input.set(v);if(this.mic()){this.stopMic();void this.enable()}}
 async devices(){
  try{this.inputs.set((await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audioinput'&&d.deviceId&&d.deviceId!=='default'))}catch{}
  if(!this.context||!('setSinkId' in this.context))return;
  try{this.outputs.set((await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audiooutput'&&d.deviceId&&d.deviceId!=='default'))}catch{}
 }
 async output(id:string){
  this.monitor.stop();
  try{
   const ctx=await this.audio() as AudioContext & {setSinkId:(id:string)=>Promise<void>};
   await ctx.setSinkId(id);this.callAudio?.selectDevice(id);this.sink.set(id);await this.test();
  }catch{this.error.set('Elige la salida de sonido en el teléfono y prueba otra vez.')}
 }
 async test(){
  this.monitor.stop();this.stopMic();
  this.error.set('');
  try{
   const c=await this.audio();
   this.testing.set(true);this.updatePriority();
   for(const [i,hz] of [440,660].entries()){
    const o=c.createOscillator(),g=c.createGain(),t=c.currentTime+i*.27;
    o.frequency.value=hz;g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(.09,t+.03);g.gain.linearRampToValueAtTime(0,t+.21);
    o.connect(g).connect(this.outputBus(c));o.start(t);o.stop(t+.22);
   }
   clearTimeout(this.timer);this.timer=window.setTimeout(()=>{this.testing.set(false);this.updatePriority()},650);
  }catch{this.testing.set(false);this.updatePriority();this.error.set('No se pudo activar el audio. Comprueba los permisos.')}
 }
 async join(room:Room){
  this.monitor.stop();
  if(this.room())return;
  this.networkOnline.set(navigator.onLine);
  if(!this.networkOnline()){this.error.set('Sin conexión a internet. Vuelve a intentarlo cuando tengas red.');return}
  this.squelch.reset();
  this.owner=this.pass.userId()??'';
  this.room.set(room);this.error.set('');this.notice.set('');this.updatePriority();
  const seq=++this.generation;
  this.panel().nativeElement.scrollTop=0;
  requestAnimationFrame(()=>{if(seq===this.generation)this.panel().nativeElement.scrollTop=0});
  this.token.set(crypto.randomUUID());
  try{
   await this.audio();
   if(seq!==this.generation)return;
   const {WalkiePlayback}=await import('./walkie-playback');
   if(seq!==this.generation)return;
   this.callAudio=new WalkiePlayback();
   if(this.context){this.outputBus(this.context);this.callAudio.start(this.context,this.master!,this.sink(),this.musicPriority())}
   this.updatePriority();
   this.expires=Date.now()+22000;
   this.tick=window.setInterval(()=>this.refresh(),100);
   void this.keepAwake();
   if(!this.networkOnline()){this.leave();this.error.set('Sin conexión a internet. Vuelve a entrar cuando tengas red.');return}
   await this.sync('join');
  }catch{if(seq===this.generation){this.leave();this.error.set('No se pudo iniciar el audio. Prueba otro navegador.')}} 
 }
 private async keepAwake(){
  const seq=this.generation;
  try{const lock=await navigator.wakeLock.request('screen');if(seq===this.generation)this.wake=lock;else void lock.release()}catch{}
 }
 async sync(action:string,tail?:string){
  const room=this.room(),seq=this.generation;
  if(!room||this.sending||!this.networkOnline())return;
  this.sending=true;
  clearTimeout(this.pulse);
  const r=await this.pass.call<{peers:Pilot[];team:string}>(room.num?'ts_fixed_radio':'ts_walk',room.num?
   {p_action:action,p_num:room.num,p_token:this.token()}:
   {p_action:action,p_route:room.id,p_token:this.token(),p_tail:tail??null});
  if(seq!==this.generation)return;
  this.sending=false;
  if(!r.ok||r.team!==room.team||!Array.isArray(r.peers)||!r.peers.some(p=>p.token===this.token())){
   if(action==='join'||(room.num&&!r.ok&&['Canal no asignado','Sesión caducada'].includes(r.error))||(r.ok&&r.team!==room.team)){this.leave();this.error.set(r.ok?'Tu convoy ha cambiado. Abre Walkies de nuevo.':r.error);return}
   this.notice.set('Verificando conexión…');this.stopMic();
   this.pulse=window.setTimeout(()=>void this.sync('pulse'),2500);return;
  }
  this.expires=Date.now()+22000;this.notice.set('');
  this.peers.set(r.peers);
  const db=this.pass.radioClient();
  if(!db){this.leave();this.error.set('Radio no disponible');return}
  for(const [topic,l] of this.links){
   if(!r.peers.some(p=>p.topic===topic)){
    this.links.delete(topic);void db.removeChannel(l.ch);
   }
  }
  for(const p of r.peers){
   if(this.links.has(p.topic))continue;
   const ch=db.channel(p.topic,{config:{private:true,broadcast:{self:false}}});
   const link:Link={ch,ready:false,next:0,last:0};
   this.links.set(p.topic,link);
   ch.on('broadcast',{event:'pilot-card'},({payload})=>{
    if(this.links.get(p.topic)!==link||typeof payload?.banner!=='string'||payload.banner.length>512)return;
    const game='';
    this.activity.update(a=>({...a,[p.token]:{banner:payload.banner,game}}));
   });
   ch.on('broadcast',{event:'voice'},({payload})=>{
    if(this.links.get(p.topic)===link&&p.token!==this.token())this.receive(p,link,payload);
   }).subscribe(status=>{
    if(this.links.get(p.topic)!==link)return;
    link.ready=status==='SUBSCRIBED';if(link.ready&&p.token===this.token())this.publishCard();
    if(status==='CLOSED')this.links.delete(p.topic);
    this.updateOnline();
    if(!link.ready&&p.token===this.token())this.stopMic();
   });
  }
  this.updateOnline();
  this.publishCard();
  this.pulse=window.setTimeout(()=>void this.sync('pulse'),6000);
 }
 private updateOnline(){
  this.online.set(this.peers().filter(p=>this.links.get(p.topic)?.ready).map(p=>p.token));
 }
 private receive(p:Pilot,l:Link,payload:unknown){
  const c=this.context;
  if(!this.networkOnline()||!c||!l.ready||typeof payload!=='string'||payload.length!==3840||l.next>c.currentTime+.55)return;
  try{
   const str=atob(payload);
   if(str.length!==2880)return;
   // Request the real voice output before trying to resume a suspended audio
   // context; do not fight the music app during silent standby.
   if(c.state!=='running'){
    this.until.set(p.token,Date.now()+450);
    this.speakers.update(keys=>keys.includes(p.token)?keys:[...keys,p.token]);
    this.updatePriority(true,true);this.callAudio?.resume();return;
   }
   this.updatePriority(true,true);
   const pcm=new Int16Array(Uint8Array.from(str,x=>x.charCodeAt(0)).buffer);
   const b=c.createBuffer(1,1440,12000),data=b.getChannelData(0);
   for(let i=0;i<pcm.length;i++)data[i]=pcm[i]/32768;
   const source=c.createBufferSource();source.buffer=b;
   const filter=this.voiceFilter??=new RadioVoiceFilter(c,this.outputBus(c),this.radioVoice());
   source.connect(filter.input);
   const at=l.next>c.currentTime?l.next:c.currentTime+.14;
   source.start(at);l.next=at+.12;
   this.until.set(p.token,Date.now()+(l.next-c.currentTime)*1000+200);
   this.speakers.update(keys=>keys.includes(p.token)?keys:[...keys,p.token]);
   this.receiveSquelch(true);
  }catch{}
 }
 async enable(){
  this.monitor.stop();
  if(this.busy()||this.testing()||!this.ready()||this.mic())return;
  this.busy.set(true);this.error.set('');
  const attempt=++this.micRequest;
  try{
   // Arm PTT without opening the physical microphone or taking audio focus.
   const c=this.context;if(!c||!navigator.mediaDevices?.getUserMedia)throw Error();
   if(!this.loaded){await c.audioWorklet.addModule('/ts-mic.js');if(attempt!==this.micRequest)return;this.loaded=true}
   if(attempt!==this.micRequest||document.hidden||!this.ready())return;
   this.mic.set(true);
  }catch{if(attempt===this.micRequest){this.stopMic();this.error.set('No se pudo preparar el micro. Puedes seguir escuchando.')}}finally{if(attempt===this.micRequest){this.busy.set(false);this.updatePriority()}}
 }
 private captureWanted(){return this.mic()&&this.ready()&&!document.hidden&&(this.held()||this.auto())}
 private async startCapture(){
  if(!this.captureWanted()||this.stream||this.captureOpening)return;
  const attempt=++this.captureRequest;this.captureOpening=true;this.updatePriority();
  let stream:MediaStream|undefined;
  try{
   const c=await this.audio();
   if(attempt!==this.captureRequest||!this.captureWanted())return;
   stream=await navigator.mediaDevices.getUserMedia({audio:{deviceId:this.input()?{exact:this.input()}:undefined,echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1}});
   if(attempt!==this.captureRequest||!this.captureWanted()||c!==this.context)return;
   const node=this.processor=new AudioWorkletNode(c,'convoy-mic');node.connect(c.destination);
   node.port.onmessage=e=>{if(attempt===this.captureRequest)this.send(e.data)};
   connectMic(c,stream,node);
   this.stream=stream;stream=undefined;
   const active=this.stream;
   active.getAudioTracks()[0].onended=()=>{if(this.stream===active){this.stopMic();this.error.set('El sistema ha cerrado el micro. Vuelve a activarlo para hablar.')}};
   void this.devices();
  }catch{
   if(attempt===this.captureRequest){this.stopMic();this.error.set('No se pudo abrir el micrófono. Comprueba los permisos. Puedes seguir escuchando.')}
  }finally{
   stream?.getTracks().forEach(t=>t.stop());
   if(attempt===this.captureRequest){this.captureOpening=false;this.updatePriority()}
  }
 }
 private stopCapture(){
  ++this.captureRequest;this.captureOpening=false;
  const stream=this.stream;this.stream=undefined;
  stream?.getTracks().forEach(t=>{t.onended=null;t.stop()});
  if(this.processor){this.processor.port.onmessage=null;this.processor.disconnect();this.processor=undefined}
  this.meter.set(0);
 }
 private send(frame:Int16Array){
  if(Date.now()>this.expires||!this.networkOnline())return;
  if(document.hidden&&this.expires-Date.now()<14500&&!this.sending&&this.ready())void this.sync('pulse');
  if(!this.mic()||!this.ready()||!this.pass.radioClient()?.realtime.isConnected())return;
  const rms=Math.sqrt(frame.reduce((n,x)=>n+(x/32768)**2,0)/frame.length);
  this.meter.set(Math.min(100,Math.round(rms*850)));
  const now=Date.now();
  if(this.auto()&&rms>.032&&!this.peers().some(p=>p.token!==this.token()&&(this.until.get(p.token)??0)>now))this.hang=now+480;
  if(!this.held()&&!(this.auto()&&now<this.hang))return;
  const link=this.links.get(this.me()!.topic);
  if(!link?.ready)return;
  this.until.set(this.token(),now+220);this.updatePriority(true);
  const payload=btoa(String.fromCharCode(...new Uint8Array(frame.buffer)));
  void link.ch.send({type:'broadcast',event:'voice',payload}).then(result=>{
   if(result!=='ok'&&this.links.get(this.me()?.topic??'')===link)this.notice.set('Se ha perdido audio. Comprueba tu cobertura.');
  }).catch(()=>this.release());
 }
 private refresh(){
  if(Date.now()>this.expires){this.leave();this.error.set('Se perdió la conexión con el convoy. Vuelve a entrar.');return}
  const keys=this.peers().filter(p=>(this.until.get(p.token)??0)>Date.now()).map(p=>p.token);
  if(keys.join()!==this.speakers().join())this.speakers.set(keys);
  this.receiveSquelch(this.networkOnline()&&this.peers().some(p=>p.token!==this.token()&&keys.includes(p.token)));
  this.updatePriority();this.callAudio?.resume();
 }
 press(e?:PointerEvent){
  if(!this.mic()||this.held()||this.auto()||!this.ready()||this.testing()||!this.pass.radioClient()?.realtime.isConnected())return;
  if(e){if(!e.isPrimary||e.button!==0)return;try{(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)}catch{return}}
  this.held.set(true);void this.startCapture();this.updatePriority(true);
  this.limit=window.setTimeout(()=>this.release(),30000);
 }
 release(sound=true){
  const wasHeld=this.held();this.volumeKeyHeld=false;clearTimeout(this.keyWatchdog);clearTimeout(this.limit);this.held.set(false);
  if(!this.auto())this.stopCapture();
  if(wasHeld&&!this.auto()){
   this.until.delete(this.token());this.speakers.update(keys=>keys.filter(key=>key!==this.token()));
   if(sound&&this.ready()&&this.room()&&!this.remoteSpeakers().length)this.radioCue('txEnd');
  }
  this.updatePriority();
 }
 handsFree(){
  this.release(false);this.hang=0;this.auto.update(v=>!v);
  if(this.auto())void this.startCapture();else this.stopCapture();
  this.updatePriority();
 }
 stopMic(){
  this.micRequest++;this.busy.set(false);this.release(false);this.auto.set(false);this.hang=0;
  this.stopCapture();
  this.mic.set(false);this.meter.set(0);this.until.delete(this.token());this.speakers.update(keys=>keys.filter(key=>key!==this.token()));this.updatePriority();
 }
 callAudio?:WalkiePlayback;
 networkChanged(online:boolean){
  this.networkOnline.set(online);
  if(!this.room())return;
  if(!online){
   clearTimeout(this.pulse);this.stopMic();this.squelch.reset();this.until.clear();this.speakers.set([]);this.resetPriority();
   this.notice.set('Sin conexión a internet. Micro apagado.');
  }else if(this.expires&&Date.now()<this.expires)void this.sync('pulse');
 }
 visibility(){
  if(document.hidden){this.monitor.stop();this.release(false);if(this.auto())this.stopMic()}
  if(!this.room()||!this.expires)return;
  if(!document.hidden)this.callAudio?.resume();
  if(!document.hidden&&Date.now()<this.expires&&this.peers().length)void this.sync('pulse');
 }
 leave(){
  this.monitor.stop();
  const token=this.token(),fixed=this.room()?.num;
  this.generation++;this.sending=false;
  clearTimeout(this.pulse);clearInterval(this.tick);clearTimeout(this.timer);
  this.stopMic();this.squelch.reset();this.testing.set(false);this.monitorOpening.set(false);this.resetPriority();
  void this.wake?.release();this.wake=undefined;
  this.loaded=false;
  this.callAudio?.stop();this.callAudio=undefined;this.expires=0;
  this.voiceFilter?.dispose();this.voiceFilter=undefined;
  this.mix=undefined;this.master=undefined;void this.context?.close();this.context=undefined;this.sink.set('');this.outputs.set([]);
  const db=this.pass.radioClient();
  for(const l of this.links.values())void db?.removeChannel(l.ch);
  this.links.clear();this.activity.set({});this.until.clear();this.online.set([]);this.speakers.set([]);
  this.room.set(null);this.token.set('');this.peers.set([]);this.loading.set(false);this.notice.set('');
  if(token)void this.pass.call(fixed?'ts_fixed_radio':'ts_walk',{p_action:'leave',p_token:token}).then(()=>{
   if(!this.destroyed&&this.panel().nativeElement.open&&!this.room())void this.directory();
  });
 }
 private destroyed=false;
 ngOnDestroy(){this.destroyed=true;clearInterval(this.directoryTimer);this.owner='';this.resetDirectory();this.leave()}
}
