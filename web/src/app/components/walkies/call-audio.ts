import {signal} from '@angular/core';
import {voiceBus} from './voice-card';

// Android may suspend Web Audio alone. Route the actual incoming mix through
// one media element, retaining direct playback until play() succeeds.
export class CallAudio {
 readonly paused=signal(false);
 private ctx?:AudioContext;
 private player?:HTMLAudioElement;
 private output?:MediaStreamAudioDestinationNode;
 private routed=false;
 private last=0;
 start(c:AudioContext,device:string){
  this.ctx=c;
  c.addEventListener('statechange',this.changed);
  if(device||!/Android/i.test(navigator.userAgent)||!c.createMediaStreamDestination)return;
  try{
   const output=this.output=c.createMediaStreamDestination();
   const player=this.player=new Audio();
   player.srcObject=output.stream;
   const mix=voiceBus(c);
   mix.connect(output);
   player.onpause=()=>{if(this.player===player)this.direct()};
   void player.play().then(()=>{
    if(this.player!==player||player.paused)return;
    mix.disconnect(c.destination);this.routed=true;
   }).catch(()=>{if(this.player===player)this.direct()});
  }catch{this.direct()}
 }
 direct(){
  const c=this.ctx,player=this.player;
  this.player=undefined;
  if(c&&this.routed)voiceBus(c).connect(c.destination);
  this.routed=false;
  if(player){player.onpause=null;player.pause();player.srcObject=null}
  if(this.output){
   if(c)try{voiceBus(c).disconnect(this.output)}catch{}
   this.output.stream.getTracks().forEach(t=>t.stop());this.output=undefined;
  }
 }
 private changed=()=>this.resume();
 resume(force=false){
  const c=this.ctx;
  if(!c||c.state==='closed')return;
  this.paused.set(c.state!=='running');
  if(!this.paused()||(!force&&Date.now()-this.last<3000))return;
  this.last=Date.now();
  void c.resume().then(()=>{if(this.ctx===c)this.paused.set(c.state!=='running')}).catch(()=>{});
 }
 stop(){
  this.ctx?.removeEventListener('statechange',this.changed);
  this.direct();this.ctx=undefined;this.last=0;this.paused.set(false);
 }
}
