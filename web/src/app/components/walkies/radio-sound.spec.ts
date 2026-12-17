import {describe,expect,it,vi} from 'vitest';
import {playRadioCue,radioSamples,Squelch,type RadioCue} from './radio-sound';

describe('Walkies radio effects',()=>{
 it('generates original bounded, short samples with quiet endpoints',()=>{
  for(const cue of ['rxOpen','rxClose','txEnd'] as RadioCue[]){
   const samples=radioSamples(cue);
   expect(samples.length).toBeLessThan(24_000*.15);
   expect(samples.length).toBeGreaterThan(24_000*.05);
   expect(samples[0]).toBe(0);
   expect(samples.at(-1)).toBe(0);
   expect(samples.every(x=>Number.isFinite(x)&&Math.abs(x)<=1)).toBe(true);
   expect(samples.some(x=>Math.abs(x)>.1)).toBe(true);
   expect(samples).toEqual(radioSamples(cue));
  }
 });
 it('sounds once at opening and closing, not on each frame or overlapping speaker',()=>{
  const s=new Squelch();
  expect(s.update(false)).toBeNull();expect(s.update(true)).toBe('rxOpen');
  for(let i=0;i<25;i++)expect(s.update(true)).toBeNull();
  expect(s.update(false)).toBe('rxClose');expect(s.update(false)).toBeNull();
  expect(s.update(true)).toBe('rxOpen');s.reset();expect(s.update(false)).toBeNull();
 });
 it('does not allocate audio when disabled or suspended; caps output volume',()=>{
  const start=vi.fn(),connect=vi.fn(),gain={gain:{value:0},connect,disconnect:vi.fn()};
  const source={buffer:null,connect:()=>gain,disconnect:vi.fn(),start,onended:null};
  const ctx={state:'running',currentTime:1,createBuffer:vi.fn((_:number,n:number)=>({getChannelData:()=>new Float32Array(n)})),createBufferSource:()=>source,createGain:()=>gain};
  const c=ctx as unknown as AudioContext,dest={} as AudioNode;
  expect(playRadioCue(c,dest,'rxOpen',0)).toBe(0);
  expect(playRadioCue(c,dest,'rxOpen',NaN)).toBe(0);
  expect(ctx.createBuffer).not.toHaveBeenCalled();
  ctx.state='suspended';expect(playRadioCue(c,dest,'txEnd',100)).toBe(0);
  ctx.state='running';expect(playRadioCue(c,dest,'rxClose',900)).toBeLessThan(150);
  expect(gain.gain.value).toBe(.1);expect(connect).toHaveBeenCalledWith(dest);expect(start).toHaveBeenCalledOnce();
 });
});
