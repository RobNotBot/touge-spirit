/** Original, deliberately short radio squelch and roger tones, synthesized
 * locally. Nothing from this module is connected to the mic or broadcast. */
export type RadioCue='rxOpen'|'rxClose'|'txEnd';
const sampleRate=24_000;
const duration:Record<RadioCue,number>={rxOpen:.083,rxClose:.118,txEnd:.133};

export function radioSamples(cue:RadioCue):Float32Array{
 const length=Math.round(duration[cue]*sampleRate);
 const samples=new Float32Array(length);
 let seed=0x31a7,low=0,slow=0;
 for(let i=0;i<length;i++){
  const t=i/sampleRate,progress=i/(length-1);
  seed=(Math.imul(seed,1664525)+1013904223)|0;
  const noise=(seed>>>0)/2147483648-1;
  low+=.35*(noise-low);slow+=.045*(low-slow);
  const staticBurst=(low-slow)*Math.exp(-progress*3);
  const envelope=Math.min(1,t/.005,(duration[cue]-t)/.014);
  const tone=cue==='rxOpen'?Math.sin(2*Math.PI*(1160*t-1700*t*t))*.27:
   cue==='rxClose'?Math.sin(2*Math.PI*(820*t-1300*t*t))*.24:
   Math.sin(2*Math.PI*(t<.055?1060*t:740*t))*(t<.055||t>.068?.59:0);
  samples[i]=Math.max(-1,Math.min(1,(staticBurst*(cue==='txEnd'?.32:.93)+tone)*envelope));
 }
 samples[0]=0;samples[length-1]=0;
 return samples;
}
const sampleCache=new Map<RadioCue,Float32Array>();
export function playRadioCue(context:AudioContext,destination:AudioNode,cue:RadioCue,volume:number):number{
 if(context.state!=='running'||!Number.isFinite(volume)||volume<=0)return 0;
 let samples=sampleCache.get(cue);if(!samples){samples=radioSamples(cue);sampleCache.set(cue,samples)}
 const buffer=context.createBuffer(1,samples.length,sampleRate);
 buffer.getChannelData(0).set(samples);
 const source=context.createBufferSource(),gain=context.createGain();
 source.buffer=buffer;gain.gain.value=Math.min(100,volume)/100*.10;
 source.connect(gain).connect(destination);
 source.onended=()=>{source.disconnect();gain.disconnect()};
 source.start(context.currentTime+.006);
 return (duration[cue]+.006)*1000;
}

/** One opening and one closing sound for a continuous reception burst,
 * including overlapping pilots; never one effect per audio packet. */
export class Squelch {
 private active=false;
 update(receiving:boolean):RadioCue|null{
  if(receiving===this.active)return null;
  this.active=receiving;return receiving?'rxOpen':'rxClose';
 }
 reset(){this.active=false}
}
