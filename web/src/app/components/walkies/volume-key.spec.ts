import {describe,it,expect} from 'vitest';
import {isVolumeUp} from './volume-key';
describe('Walkies hardware PTT',()=>{
 it('recognises current and legacy volume-up key names',()=>{
  expect(isVolumeUp({key:'AudioVolumeUp',code:''})).toBe(true);
  expect(isVolumeUp({key:'VolumeUp',code:''})).toBe(true);
  expect(isVolumeUp({key:'Unidentified',code:'AudioVolumeUp'})).toBe(true);
 });
 it('never treats volume down, mute or other keys as PTT',()=>{
  for(const key of ['AudioVolumeDown','VolumeDown','AudioVolumeMute','MediaPlayPause',' ','Enter','Unidentified'])expect(isVolumeUp({key,code:key})).toBe(false);
 });
});
