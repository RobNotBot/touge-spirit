import {describe,expect,it,vi} from 'vitest';
import {adjustPilot,applyLocalGain,clampVolume,heardVolume,localGain,pilotMix,retainPilots,togglePilot,type LocalMixer} from './mixer';

describe('Discars local audio mixer',()=>{
 it('starts both pilots at normal volume',()=>{
  expect(heardVolume({},'a')).toBe(100);
  expect(localGain({},'b',100,false)).toBe(1);
 });
 it('restores a custom volume after quick mute, without changing another pilot',()=>{
  const mix=adjustPilot(adjustPilot({},'a',65),'b',135);
  const muted=togglePilot(mix,'a');
  expect(pilotMix(muted,'a')).toEqual({level:65,muted:true});
  expect(heardVolume(muted,'a')).toBe(0);
  expect(heardVolume(muted,'b')).toBe(135);
  expect(heardVolume(togglePilot(muted,'a'),'a')).toBe(65);
  expect(heardVolume(mix,'a')).toBe(65);
 });
 it('handles the zero slider and lets a new nonzero value restore listening',()=>{
  let mix:LocalMixer=adjustPilot({},'a',135);
  mix=adjustPilot(mix,'a',0);
  expect(heardVolume(togglePilot(mix,'a'),'a')).toBe(135);
  expect(heardVolume(adjustPilot(mix,'a',40),'a')).toBe(40);
 });
 it('clamps both ranges and ignores invalid slider values',()=>{
  const mix=adjustPilot({},'a',200);
  expect(heardVolume(mix,'a')).toBe(150);
  expect(adjustPilot(mix,'a',NaN)).toBe(mix);
  expect(heardVolume(adjustPilot(mix,'a',-3),'a')).toBe(0);
  expect(clampVolume(120,100,100)).toBe(100);
  expect(clampVolume(Infinity,100,42)).toBe(42);
 });
 it('applies master gain and deafening without changing saved per-pilot levels',()=>{
  const mix=adjustPilot({},'a',125);
  expect(localGain(mix,'a',80,false)).toBe(1);
  expect(localGain(mix,'a',80,true)).toBe(0);
  expect(localGain(mix,'a',0,false)).toBe(0);
  expect(pilotMix(mix,'a').level).toBe(125);
 });
 it('removes settings for departed session tokens only',()=>{
  const mix=adjustPilot(togglePilot({},'a'),'b',120);
  expect(retainPilots(mix,['a','b'])).toBe(mix);
  expect(retainPilots(mix,['b'])).toEqual({b:{level:120,muted:false}});
 });
 it('mutes immediately and ramps nonzero gain without clicks',()=>{
  const audio={cancelScheduledValues:vi.fn(),setValueAtTime:vi.fn(),setTargetAtTime:vi.fn()};
  const param=audio as unknown as AudioParam;
  applyLocalGain(param,0,2);
  expect(audio.cancelScheduledValues).toHaveBeenLastCalledWith(2);
  expect(audio.setValueAtTime).toHaveBeenCalledWith(0,2);
  applyLocalGain(param,.7,3);
  expect(audio.setTargetAtTime).toHaveBeenCalledWith(.7,3,.018);
 });
});
