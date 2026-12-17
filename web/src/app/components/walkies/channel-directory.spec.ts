import {describe,it,expect} from 'vitest';
import {availableFor,channelCounts,channelName,type RadioMember} from './channel-directory';
const members:RadioMember[]=[
 {id:'1',alias:'Rubén',num:2},{id:'2',alias:'Ghosty',num:1},
 {id:'3',alias:'Álex',num:null},{id:'4',alias:'Gabi',num:null}
];
describe('Walkies channel directory',()=>{
 it('counts assignments independently of live participants',()=>{
  expect(channelCounts(members)).toMatchObject({0:2,1:1,2:1,3:0,7:0});
 });
 it('excludes the selected channel and puts unassigned members first',()=>{
  expect(availableFor(members,1,'',false).map(m=>m.id)).toEqual(['3','4','1']);
 });
 it('searches alias case and accent insensitively',()=>{
  expect(availableFor(members,1,'  RUBEN ',false).map(m=>m.id)).toEqual(['1']);
  expect(availableFor(members,1,'alex',true).map(m=>m.id)).toEqual(['3']);
  expect(availableFor(members,1,'ruben',true)).toEqual([]);
 });
 it('shows clear labels for assigned and unassigned members',()=>{
  expect(channelName(7)).toBe('Canal 07');expect(channelName(null)).toBe('Sin canal');
 });
});
