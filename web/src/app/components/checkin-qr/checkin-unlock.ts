import type { MyProfile } from '../../services/pass-api';

export type RewardRef = { level: number; track: 'free' | 'premium' };
export type CheckinSnapshot = Pick<MyProfile, 'level' | 'history' | 'track' | 'premium'>;
export interface LevelUnlock {
  level: number;
  rewards: RewardRef[];
}

/** Only celebrate an actual new attendance and the newly reached levels, never old unclaimed rewards. */
export function checkinUnlock(before: CheckinSnapshot, after: CheckinSnapshot): LevelUnlock | null {
  if (after.history.length <= before.history.length || after.level <= before.level) return null;
  const rewards: RewardRef[] = [];
  for (const tier of after.track) {
    if (tier.level <= before.level || tier.level > after.level) continue;
    if (tier.free?.state === 'available') rewards.push({ level: tier.level, track: 'free' });
    if (after.premium && tier.premium?.state === 'available') rewards.push({ level: tier.level, track: 'premium' });
  }
  return { level: after.level, rewards: rewards.sort((a, b) => a.level - b.level) };
}
