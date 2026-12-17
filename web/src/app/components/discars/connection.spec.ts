import {describe,expect,it} from 'vitest';
import {canTransmit,leaseStale,roomHealth,ROOM_LEASE_MS,STALE_PULSE_MS} from './connection';

const connected={online:true,fresh:true,ownLink:true,connectedOnce:true,linked:3,total:3};

describe('Discars local connection health',()=>{
 it('distinguishes connecting from a connection interrupted after joining',()=>{
  expect(roomHealth({...connected,fresh:false,connectedOnce:false})).toBe('connecting');
  expect(roomHealth({...connected,ownLink:false,connectedOnce:false})).toBe('connecting');
  expect(roomHealth({...connected,ownLink:false})).toBe('recovering');
 });
 it('does not trust an old voice subscription when membership is stale',()=>{
  expect(roomHealth({...connected,fresh:false})).toBe('recovering');
  expect(canTransmit(roomHealth({...connected,fresh:false}))).toBe(false);
 });
 it('lets an otherwise valid caller transmit when a different peer is reconnecting',()=>{
  expect(roomHealth({...connected,linked:2})).toBe('partial');
  expect(canTransmit('partial')).toBe(true);
  expect(roomHealth(connected)).toBe('connected');
 });
 it('gives offline status priority, even with cached successful subscriptions',()=>{
  expect(roomHealth({...connected,online:false})).toBe('offline');
  expect(canTransmit('offline')).toBe(false);
  expect(canTransmit('connecting')).toBe(false);
  expect(canTransmit('recovering')).toBe(false);
  expect(canTransmit('connected')).toBe(true);
 });
 it('warns before lease expiry, but only after the actual staleness threshold',()=>{
  const now=100_000,expires=now+ROOM_LEASE_MS;
  expect(leaseStale(0,now)).toBe(false);
  expect(leaseStale(expires,now+STALE_PULSE_MS-1)).toBe(false);
  expect(leaseStale(expires,now+STALE_PULSE_MS)).toBe(true);
  expect(leaseStale(expires,expires)).toBe(true);
  expect(leaseStale(expires+6000,now+STALE_PULSE_MS)).toBe(false);
 });
});
