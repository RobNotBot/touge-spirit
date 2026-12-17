/** Receive-side radio colour. Leave the transmitted PCM, mic, and local
 * squelch cues untouched; each listener can choose radio or natural voice. */
export class RadioVoiceFilter {
 readonly input:GainNode;
 private readonly dry:GainNode;
 private readonly wet:GainNode;
 private readonly highpass:BiquadFilterNode;
 private readonly mid:BiquadFilterNode;
 private readonly lowpass:BiquadFilterNode;
 private enabled:boolean;

 constructor(private readonly context:BaseAudioContext,destination:AudioNode,radio:boolean){
  this.enabled=radio;
  this.input=context.createGain();
  this.dry=context.createGain();this.dry.gain.value=radio?0:1;
  this.wet=context.createGain();this.wet.gain.value=radio?1:0;
  // A deliberately moderate communications band with presence emphasis.
  // Avoid added noise, distortion or aggressive clipping of consonants.
  this.highpass=context.createBiquadFilter();this.highpass.type='highpass';
  this.highpass.frequency.value=300;this.highpass.Q.value=.707;
  this.mid=context.createBiquadFilter();this.mid.type='peaking';
  this.mid.frequency.value=1450;this.mid.Q.value=.85;this.mid.gain.value=2;
  this.lowpass=context.createBiquadFilter();this.lowpass.type='lowpass';
  this.lowpass.frequency.value=2850;this.lowpass.Q.value=.707;
  this.input.connect(this.dry).connect(destination);
  this.input.connect(this.highpass).connect(this.mid).connect(this.lowpass).connect(this.wet).connect(destination);
 }
 setRadio(radio:boolean){
  if(this.enabled===radio)return;
  this.enabled=radio;
  const now=this.context.currentTime;
  // Cross-fade rather than disconnecting a voice packet halfway through it.
  for(const [param,target] of [[this.dry.gain,radio?0:1],[this.wet.gain,radio?1:0]] as const){
   param.cancelScheduledValues(now);param.setTargetAtTime(target,now,.015);
  }
 }
 dispose(){
  for(const node of [this.input,this.dry,this.highpass,this.mid,this.lowpass,this.wet])node.disconnect();
 }
}
