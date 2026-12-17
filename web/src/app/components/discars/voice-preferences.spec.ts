import {describe,it,expect} from 'vitest';
import {DEFAULT_VOICE,readVoicePreferences,clampThreshold,thresholdMark} from './voice-preferences';
describe('Discars local voice preferences',()=>{
 it('preserves the original defaults when nothing is saved',()=>{
  expect(readVoicePreferences(null)).toEqual(DEFAULT_VOICE);
  expect(readVoicePreferences('invalid')).toEqual(DEFAULT_VOICE);
 });
 it('restores PTT without granting microphone permission',()=>{
  expect(readVoicePreferences('{"mode":"ptt","noise":false,"threshold":4.5}')).toEqual({mode:'ptt',noise:false,threshold:4.5});
 });
 it('rejects invalid mode, noise and threshold rather than trusting storage',()=>{
  expect(readVoicePreferences('{"mode":"open","noise":"false","threshold":"8"}')).toEqual(DEFAULT_VOICE);
  expect(clampThreshold(Infinity)).toBe(2);expect(clampThreshold(-10)).toBe(0);
  expect(clampThreshold(7.23)).toBe(7);expect(clampThreshold(90)).toBe(12);
 });
 it('maps the configured threshold to the visual RMS scale',()=>{
  expect(thresholdMark(2)).toBe(17);expect(thresholdMark(0)).toBe(0);expect(thresholdMark(12)).toBe(100);
 });
});
