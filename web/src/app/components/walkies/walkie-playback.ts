import {signal} from '@angular/core';

/**
 * Walkies output, isolated from Discars. In priority mode Android's normal
 * media playback route is active only during real radio output. Idle uses
 * Web Audio directly rather than running a silent, always-playing element
 * that can compete with Spotify. If play() is blocked, Web Audio remains.
 */
export class WalkiePlayback {
 readonly paused=signal(false);
 private ctx?:AudioContext;
 private mix?:AudioNode;
 private player?:HTMLAudioElement;
 private output?:MediaStreamAudioDestinationNode;
 private routeGain?:GainNode;
 private routed=false;
 private last=0;
 private active=false;
 private preferMusic=true;
 private android=false;
 private device='';
 private wantsBridge=false;

 start(c:AudioContext,mix:AudioNode,device:string,preferMusic:boolean){
  this.ctx=c;this.mix=mix;this.device=device;this.preferMusic=preferMusic;
  this.android=/Android/i.test(navigator.userAgent)&&typeof c.createMediaStreamDestination==='function';
  c.addEventListener('statechange',this.changed);this.refreshRoute();
 }
 configure(preferMusic:boolean,active:boolean){
  this.preferMusic=preferMusic;this.active=active;this.refreshRoute();
 }
 selectDevice(device:string){this.device=device;this.refreshRoute()}
 private refreshRoute(){
  const wants=!!this.ctx&&this.android&&!this.device&&(!this.preferMusic||this.active);
  if(wants===this.wantsBridge)return;
  this.wantsBridge=wants;
  if(wants)this.bridge();else this.direct();
 }
 private bridge(){
  const c=this.ctx,mix=this.mix;if(!c||!mix||this.player)return;
  try{
   const output=this.output=c.createMediaStreamDestination();
   const routeGain=this.routeGain=c.createGain();routeGain.gain.value=0;
   const player=this.player=new Audio();player.srcObject=output.stream;
   mix.connect(routeGain).connect(output);
   player.onpause=()=>{if(this.player===player)this.direct()};
   void player.play().then(()=>{
    if(this.player!==player||player.paused||!this.wantsBridge)return;
    // No duplicated voice: the media route stays silent until it takes over.
    mix.disconnect(c.destination);this.routed=true;routeGain.gain.value=1;
   }).catch(()=>{if(this.player===player)this.direct()});
  }catch{this.direct()}
 }
 direct(){
  const c=this.ctx,player=this.player;this.player=undefined;
  if(this.routeGain)this.routeGain.gain.value=0;
  if(c&&this.routed)try{this.mix?.connect(c.destination)}catch{}
  this.routed=false;
  if(player){player.onpause=null;player.pause();player.srcObject=null}
  if(this.routeGain){if(c)try{this.mix?.disconnect(this.routeGain)}catch{};this.routeGain.disconnect();this.routeGain=undefined}
  if(this.output){this.output.stream.getTracks().forEach(t=>t.stop());this.output=undefined}
 }
 private changed=()=>this.resume();
 resume(force=false){
  const c=this.ctx;if(!c||c.state==='closed')return;
  this.paused.set(c.state!=='running');
  // Do not repeatedly claim the device from music during silent standby.
  if(!this.paused()||(!force&&this.preferMusic&&!this.active)||(!force&&Date.now()-this.last<3000))return;
  this.last=Date.now();
  void c.resume().then(()=>{if(this.ctx===c)this.paused.set(c.state!=='running')}).catch(()=>{});
 }
 stop(){
  this.ctx?.removeEventListener('statechange',this.changed);
  this.wantsBridge=false;this.direct();this.ctx=undefined;this.mix=undefined;this.last=0;this.active=false;this.paused.set(false);
 }
}
