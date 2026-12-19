import { describe, expect, it } from 'vitest';
import { UserHistoryStore } from '../src/game/userStore';

describe('UserHistoryStore — Profiles & Weekly/Monthly/Annual Rollups', () => {
  it('creates, switches, isolates, and deletes user profiles', () => {
    const store = new UserHistoryStore({
      activeUserId: null,
      users: [],
      workouts: [],
    });

    const u1 = store.getActiveUser();
    expect(u1.name).toBe('Rower 1');

    const u2 = store.createUser('Alex Mercer', 186);
    expect(u2.name).toBe('Alex Mercer');
    expect(u2.maxHrBpm).toBe(186);
    expect(store.getUsers().length).toBe(2);

    store.recordWorkoutFromSummary(
      {
        mode: 'regatta_2000',
        title: '2000m Regatta (Medium)',
        targetDistanceM: 2000,
        totalTimeSec: 452,
        totalDistanceM: 2000,
        avgPace500mSec: 113,
        avgWatts: 242,
        peakWatts: 305,
        avgSpm: 28,
        avgHr: 162,
        peakHr: 176,
        totalStrokes: 210,
        rank: 1,
        totalBoats: 4,
        splits: [],
        standings: [],
      },
      145
    );

    expect(store.getUserWorkouts(u2.id).length).toBe(1);
    expect(store.getUserWorkouts(u1.id).length).toBe(0);

    expect(store.deleteUser(u2.id)).toBe(true);
    expect(store.getUsers().length).toBe(1);
    expect(store.getActiveUser().id).toBe(u1.id);
    // Cannot delete the last remaining profile
    expect(store.deleteUser(u1.id)).toBe(false);
  });

  it('aggregates weekly, monthly, and annual training history accurately', () => {
    const store = new UserHistoryStore({
      activeUserId: null,
      users: [],
      workouts: [],
    });
    const now = new Date('2026-12-19T18:00:00Z');
    store.seedSampleHistory(now);

    const weekly = store.getPeriodReport('weekly', now);
    const monthly = store.getPeriodReport('monthly', now);
    const annual = store.getPeriodReport('annual', now);

    expect(weekly.buckets.length).toBe(7);
    expect(monthly.buckets.length).toBe(6);
    expect(annual.buckets.length).toBe(12);

    expect(weekly.workoutCount).toBe(4);
    expect(monthly.workoutCount).toBe(7);
    expect(annual.workoutCount).toBe(12);

    expect(annual.totalMeters).toBeGreaterThan(monthly.totalMeters);
    expect(monthly.totalMeters).toBeGreaterThan(weekly.totalMeters);
    expect(annual.avgPace500mSec).toBeGreaterThan(90);
    expect(annual.avgHr).toBeGreaterThan(120);
  });
});
