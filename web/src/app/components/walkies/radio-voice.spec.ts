import {describe,expect,it,vi} from 'vitest';
import {RadioVoiceFilter} from './radio-voice';

function fakeAudio(){
 const makeParam=()=>({value:0,cancelScheduledValues:vi.fn(),setTargetAtTime:vi.fn()});
 const gains:{gain:ReturnType<typeof makeParam>;connect:ReturnType<typeof vi.fn>;disconnect:ReturnType<typeof vi.fn>}[]=[];
 const filters:{type:string;frequency:{value:number};Q:{value:number};gain:{value:number};connect:ReturnType<typeof vi.fn>;disconnect:ReturnType<typeof vi.fn>}[]=[];
 const makeNode=()=>({connect:vi.fn((target:unknown)=>target),disconnect:vi.fn()});
 const ctx={currentTime:3,createGain:()=>{const n={...makeNode(),gain:makeParam()};gains.push(n);return n},
  createBiquadFilter:()=>{const n={...makeNode(),type:'',frequency:{value:0},Q:{value:0},gain:{value:0}};filters.push(n);return n}};
 return {ctx:ctx as unknown as BaseAudioContext,gains,filters};
}

describe('Walkies receive voice colour',()=>{
 it('starts in radio mode, with a moderate speech-band filter, independent of the dry path',()=>{
  const {ctx,gains,filters}=fakeAudio();
  const destination={} as AudioNode;
  new RadioVoiceFilter(ctx,destination,true);
  expect(gains[1].gain.value).toBe(0);
  expect(gains[2].gain.value).toBe(1);
  expect(filters.map(n=>[n.type,n.frequency.value])).toEqual([['highpass',300],['peaking',1450],['lowpass',2850]]);
  expect(gains[1].connect).toHaveBeenCalledWith(destination);
  expect(gains[2].connect).toHaveBeenCalledWith(destination);
 });
 it('can start natural, crossfades smoothly on changes, and disposes every node',()=>{
  const {ctx,gains,filters}=fakeAudio();
  const f=new RadioVoiceFilter(ctx,{} as AudioNode,false);
  expect(gains[1].gain.value).toBe(1);expect(gains[2].gain.value).toBe(0);
  f.setRadio(true);
  expect(gains[1].gain.setTargetAtTime).toHaveBeenCalledWith(0,3,.015);
  expect(gains[2].gain.setTargetAtTime).toHaveBeenCalledWith(1,3,.015);
  f.setRadio(false);
  expect(gains[1].gain.setTargetAtTime).toHaveBeenLastCalledWith(1,3,.015);
  expect(gains[2].gain.setTargetAtTime).toHaveBeenLastCalledWith(0,3,.015);
  f.setRadio(false);expect(gains[2].gain.setTargetAtTime).toHaveBeenCalledTimes(2);
  f.dispose();for(const n of [...gains,...filters])expect(n.disconnect).toHaveBeenCalledOnce();
 });
});
