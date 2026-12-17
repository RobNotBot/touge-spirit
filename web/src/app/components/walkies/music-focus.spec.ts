import {describe,it,expect} from 'vitest';
import {MusicFocus} from './music-focus';

const state=(now:number,speaking=false,capturing=false)=>({enabled:true,participating:true,speaking,capturing,now});
const media=(volume=.8)=>({volume,paused:false,muted:false});
describe('Walkies music focus',()=>{
 it('leaves the session and music untouched while the PTT is armed',()=>{
  const focus=new MusicFocus(),song=media(),session={type:'playback'},env={session,media:[song],allowSession:true};
  expect(focus.update(state(0),env)).toBe(false);expect(session.type).toBe('playback');expect(song.volume).toBe(.8);
  expect(focus.update(state(5,false,true),env)).toBe(false);expect(session.type).toBe('playback');expect(song.volume).toBe(.8);
 });
 it('requests only transient priority for receiving and keeps music audible',()=>{
  const focus=new MusicFocus(),song=media(),session={type:'auto'},env={session,media:[song],allowSession:true};
  expect(focus.update(state(0,true),env)).toBe(true);expect(song.volume).toBeCloseTo(.24);expect(session.type).toBe('transient');
  expect(focus.update(state(200),env)).toBe(true);expect(session.type).toBe('auto');expect(song.volume).toBeCloseTo(.24);
  expect(focus.update(state(400),env)).toBe(false);expect(song.volume).toBe(.8);
 });
 it('never forces call mode on transmission and restores music after release',()=>{
  const focus=new MusicFocus(),song=media(),session={type:'auto'},env={session,media:[song],allowSession:true};
  focus.update(state(0,true,true),env);expect(session.type).toBe('auto');expect(song.volume).toBeCloseTo(.24);
  focus.update(state(500,false,false),env);expect(session.type).toBe('auto');expect(song.volume).toBe(.8);
 });
 it('ducks media starting mid-burst and preserves user volume changes',()=>{
  const focus=new MusicFocus(),song=media(),late=media(.6);
  focus.update(state(0,true),{media:[song],allowSession:false});
  focus.update(state(100,true),{media:[song,late],allowSession:false});
  expect(late.volume).toBeCloseTo(.18);
  song.volume=.42;focus.reset();
  expect(song.volume).toBe(.42);expect(late.volume).toBe(.6);
 });
 it('restores immediately when disabled or leaving; skips paused and muted media',()=>{
  const focus=new MusicFocus(),song=media(),paused={...media(),paused:true},muted={...media(),muted:true};
  const session={type:'playback'},env={media:[song,paused,muted],session,allowSession:true};
  focus.update(state(0,true),env);expect(paused.volume).toBe(.8);expect(muted.volume).toBe(.8);
  expect(focus.update({...state(10,true),enabled:false},env)).toBe(false);
  expect(song.volume).toBe(.8);expect(session.type).toBe('playback');
 });
 it('does not overwrite a session changed by another feature on cleanup',()=>{
  const focus=new MusicFocus(),session={type:'auto'},env={session,media:[],allowSession:true};
  focus.update(state(0,true),env);session.type='play-and-record';focus.reset();
  expect(session.type).toBe('play-and-record');
 });
 it('works on browsers without Audio Session and releases at network loss',()=>{
  const focus=new MusicFocus(),song=media(1),env={media:[song],allowSession:true};
  expect(focus.update(state(0,true),env)).toBe(true);expect(song.volume).toBe(.30);
  expect(focus.update({...state(1),participating:false},env)).toBe(false);expect(song.volume).toBe(1);
 });
});
