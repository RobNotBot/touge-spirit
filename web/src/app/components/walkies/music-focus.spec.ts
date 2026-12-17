import {describe,it,expect} from 'vitest';
import {MusicFocus} from './music-focus';

const state=(now:number,speaking=false,capturing=false)=>({enabled:true,participating:true,speaking,capturing,now});
const media=(volume=.8)=>({volume,paused:false,muted:false});
describe('Walkies music focus',()=>{
 it('requests transient voice priority and releases music after a short gap',()=>{
  const focus=new MusicFocus(),song=media(),session={type:'auto'},env={session,media:[song],allowSession:true};
  expect(focus.update(state(0),env)).toBe(false);expect(session.type).toBe('ambient');
  expect(focus.update(state(10,true),env)).toBe(true);expect(song.volume).toBeCloseTo(.144);expect(session.type).toBe('transient');
  expect(focus.update(state(200),env)).toBe(true);expect(song.volume).toBeCloseTo(.144);
  expect(focus.update(state(400),env)).toBe(false);expect(song.volume).toBe(.8);expect(session.type).toBe('ambient');
  focus.reset();expect(session.type).toBe('auto');
 });
 it('never switches to a transient or ambient session while capture is pending or open',()=>{
  const focus=new MusicFocus(),session={type:'auto'},env={session,media:[],allowSession:true};
  focus.update(state(0,false,true),env);expect(session.type).toBe('play-and-record');
  focus.update(state(30,true,true),env);expect(session.type).toBe('play-and-record');
  focus.update(state(500,false,true),env);expect(session.type).toBe('play-and-record');
  focus.update(state(600,false,false),env);expect(session.type).toBe('ambient');
  focus.reset();expect(session.type).toBe('auto');
 });
 it('ducks media starting mid-burst and preserves user volume changes',()=>{
  const focus=new MusicFocus(),song=media(),late=media(.6);
  focus.update(state(0,true),{media:[song],allowSession:false});
  focus.update(state(100,true),{media:[song,late],allowSession:false});
  expect(late.volume).toBeCloseTo(.108);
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
 it('disabling priority while recording does not restore an incompatible original mode',()=>{
  const focus=new MusicFocus(),session={type:'playback'},env={session,media:[media()],allowSession:true};
  focus.update(state(0,true,true),env);
  expect(focus.update({...state(10,true,true),enabled:false},env)).toBe(false);
  expect(session.type).toBe('play-and-record');expect(env.media[0].volume).toBe(.8);
  focus.update({...state(20),enabled:false},env);expect(session.type).toBe('playback');
 });
 it('does not overwrite a session changed by another feature on cleanup',()=>{
  const focus=new MusicFocus(),session={type:'auto'},env={session,media:[],allowSession:true};
  focus.update(state(0,true),env);session.type='play-and-record';focus.reset();
  expect(session.type).toBe('play-and-record');
 });
 it('works on browsers without Audio Session and releases at network loss',()=>{
  const focus=new MusicFocus(),song=media(1),env={media:[song],allowSession:true};
  expect(focus.update(state(0,true),env)).toBe(true);expect(song.volume).toBe(.18);
  expect(focus.update({...state(1),participating:false},env)).toBe(false);expect(song.volume).toBe(1);
 });
});
