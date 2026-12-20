import { describe, expect, it } from 'vitest';
import type { PassLevel, Reward } from '../../services/pass-api';
import { checkinUnlock, type CheckinSnapshot } from './checkin-unlock';

const reward = (state: Reward['state'] = 'available'): Reward => ({ name: 'Premio', type: 'objeto', image: null, photo: false, state });
const tier = (level: number, free: Reward | null = reward(), premium: Reward | null = null): PassLevel => ({ level, title: '', xp: 100, cum: level * 100, overpass: false, free, premium });
const snapshot = (level: number, visits: number, track: PassLevel[] = [], premium = false): CheckinSnapshot => ({ level, track, premium, history: Array.from({ length: visits }, (_, i) => ({ title: `Ruta ${i}`, date: '2026-12-20', kind: 'ruta', counts: true, xp: 100 })) });

describe('QR level unlock', () => {
  it('only celebrates newly earned rewards after a check-in', () => {
    expect(checkinUnlock(snapshot(2, 2), snapshot(3, 3, [tier(2), tier(3), tier(4)]))).toEqual({ level: 3, rewards: [{ level: 3, track: 'free' }] });
  });
  it('does not celebrate repeat checks, level changes without attendance, or attendance without a level', () => {
    expect(checkinUnlock(snapshot(2, 2), snapshot(2, 2))).toBeNull();
    expect(checkinUnlock(snapshot(2, 2), snapshot(3, 2))).toBeNull();
    expect(checkinUnlock(snapshot(2, 2), snapshot(2, 3))).toBeNull();
  });
  it('includes all newly reached free and eligible premium rewards in order', () => {
    expect(checkinUnlock(snapshot(3, 3), snapshot(6, 4, [tier(6, reward()), tier(4, null), tier(5, reward(), reward())], true))).toEqual({level:6,rewards:[{level:5,track:'free'},{level:5,track:'premium'},{level:6,track:'free'}]});
  });
  it('never offers premium to a free member or already claimed and locked rewards', () => {
    expect(checkinUnlock(snapshot(2, 2), snapshot(5, 3, [tier(3, reward('done'), reward()), tier(4, reward('pending')), tier(5, reward('locked'))]))).toEqual({level:5,rewards:[]});
  });
  it('celebrates a level with no reward without inventing one', () => {
    expect(checkinUnlock(snapshot(6, 6), snapshot(7, 7, [tier(7, null)]))).toEqual({ level: 7, rewards: [] });
  });
});
