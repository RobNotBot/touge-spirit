// Mono speech frames, 12 kHz, 120 ms. Average samples before decimation.
class ConvoyMic extends AudioWorkletProcessor {
 constructor(){
  super();
  this.phase=0; this.sum=0; this.count=0; this.i=0;
  this.frame=new Int16Array(1440);
 }
 process(inputs){
  const samples=inputs[0]?.[0];
  if(samples) for(const value of samples){
   this.sum+=value;this.count++;this.phase+=12000;
   if(this.phase>=sampleRate){
    this.phase-=sampleRate;
    this.frame[this.i++]=Math.round(32767*Math.min(1,Math.max(-1,this.sum/this.count)));
    this.sum=0;this.count=0;
    if(this.i===1440){
     this.port.postMessage(this.frame,[this.frame.buffer]);
     this.frame=new Int16Array(1440);this.i=0;
    }
   }
  }
  return true;
 }
}
registerProcessor('convoy-mic',ConvoyMic);