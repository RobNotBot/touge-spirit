import {signal} from '@angular/core';
export class VoiceMonitor {
 active=signal(false);waiting=signal(false);level=signal(0);gain=signal(20);
 private epoch=0;
 private stream?:MediaStream;
 private node?:GainNode;
 private frame=0;private timer=0;
 adjust(n:number){this.gain.set(n);this.node?.gain.setTargetAtTime(n/100,this.node.context.currentTime,.015)}
 async start(ctx:AudioContext,input:string,noise:boolean){
  this.stop();const id=this.epoch;
  this.waiting.set(true);
  try{
   const stream=await navigator.mediaDevices.getUserMedia({audio:{deviceId:input?{exact:input}:undefined,echoCancellation:true,noiseSuppression:noise,autoGainControl:false}});
   if(this.epoch!==id||ctx.state!=='running'||document.hidden){stream.getTracks().forEach(t=>t.stop());if(id===this.epoch)throw Error();return}
   this.stream=stream;
   const source=ctx.createMediaStreamSource(stream),meter=ctx.createAnalyser();
   meter.fftSize=1024;
   this.node=ctx.createGain();this.node.gain.value=this.gain()/100;
   source.connect(meter).connect(this.node).connect(ctx.destination);
   const data=new Float32Array(meter.fftSize);
   const draw=()=>{
    if(id!==this.epoch)return;
    meter.getFloatTimeDomainData(data);
    this.level.set(Math.min(100,Math.round(600*Math.sqrt(data.reduce((s,n)=>s+n*n,0)/data.length))));
    this.frame=requestAnimationFrame(draw);
   };
   stream.getAudioTracks()[0].onended=()=>{if(id===this.epoch)this.stop()};
   this.active.set(true);draw();this.timer=window.setTimeout(()=>this.stop(),30000);
  }catch(e){if(id===this.epoch){this.stop();throw e}}
  finally{if(id===this.epoch)this.waiting.set(false)}
 }
 stop(){
  ++this.epoch;clearTimeout(this.timer);cancelAnimationFrame(this.frame);
  this.node?.disconnect();this.node=undefined;
  this.stream?.getTracks().forEach(t=>t.stop());this.stream=undefined;
  this.level.set(0);this.active.set(false);this.waiting.set(false);
 }
}