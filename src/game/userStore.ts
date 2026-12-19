import type { GameMode, RaceSummary, SplitRecord } from './types';

export interface WorkoutRecord {
  id: string;
  userId: string;
  timestamp: string; // ISO 8601
  mode: GameMode;
  title: string;
  distanceM: number;
  durationSec: number;
  avgPace500mSec: number;
  avgWatts: number;
  peakWatts: number;
  avgSpm: number;
  avgHr: number;
  peakHr: number;
  calories: number;
  rank?: number;
  totalBoats?: number;
  trainingProgramId?: string;
  splits: SplitRecord[];
}

export interface UserProfile {
  id: string;
  name: string;
  createdAt: string;
  maxHrBpm: number;
  completedProgramIds: string[];
}

export interface UserStoreState {
  activeUserId: string | null;
  users: UserProfile[];
  workouts: WorkoutRecord[];
}

export type HistoryPeriod = 'weekly' | 'monthly' | 'annual';

export interface PeriodBucket {
  label: string;
  meters: number;
  durationSec: number;
  workouts: number;
}

export interface PeriodReport {
  period: HistoryPeriod;
  periodLabel: string;
  totalMeters: number;
  totalDurationSec: number;
  workoutCount: number;
  avgPace500mSec: number;
  avgWatts: number;
  avgHr: number;
  buckets: PeriodBucket[];
  workouts: WorkoutRecord[];
}

const STORAGE_KEY = 'scull3d_user_store_v1';
const LEGACY_COMPLETED_KEY = 'scull3d_completed_programs_v1';

function safeStorageGet(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, val: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, val);
    }
  } catch {
    // Ignore storage quota errors
  }
}

function generateId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export class UserHistoryStore {
  private state: UserStoreState;

  constructor(initialState?: UserStoreState) {
    if (initialState) {
      this.state = initialState;
    } else {
      this.state = this.load();
    }
    this.ensureDefaultUser();
  }

  private load(): UserStoreState {
    const raw = safeStorageGet(STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<UserStoreState>;
        if (Array.isArray(parsed.users) && Array.isArray(parsed.workouts)) {
          return {
            activeUserId: parsed.activeUserId ?? parsed.users[0]?.id ?? null,
            users: parsed.users,
            workouts: parsed.workouts,
          };
        }
      } catch {
        // Fall through to clean state
      }
    }

    // Migrate any legacy completed training programmes onto the initial profile
    let legacyDone: string[] = [];
    const rawLegacy = safeStorageGet(LEGACY_COMPLETED_KEY);
    if (rawLegacy) {
      try {
        const arr = JSON.parse(rawLegacy);
        if (Array.isArray(arr)) legacyDone = arr.filter((x) => typeof x === 'string');
      } catch {
        // Ignore
      }
    }

    const defaultUser: UserProfile = {
      id: generateId('usr'),
      name: 'Rower 1',
      createdAt: new Date().toISOString(),
      maxHrBpm: 190,
      completedProgramIds: legacyDone,
    };

    return {
      activeUserId: defaultUser.id,
      users: [defaultUser],
      workouts: [],
    };
  }

  private save(): void {
    safeStorageSet(STORAGE_KEY, JSON.stringify(this.state));
  }

  private ensureDefaultUser(): void {
    if (this.state.users.length === 0) {
      const u: UserProfile = {
        id: generateId('usr'),
        name: 'Rower 1',
        createdAt: new Date().toISOString(),
        maxHrBpm: 190,
        completedProgramIds: [],
      };
      this.state.users.push(u);
      this.state.activeUserId = u.id;
      this.save();
    } else if (!this.state.activeUserId || !this.state.users.some((u) => u.id === this.state.activeUserId)) {
      this.state.activeUserId = this.state.users[0].id;
      this.save();
    }
  }

  public getUsers(): UserProfile[] {
    return this.state.users.map((u) => ({ ...u, completedProgramIds: [...u.completedProgramIds] }));
  }

  public exportState(): UserStoreState {
    return {
      activeUserId: this.state.activeUserId,
      users: this.state.users.map((u) => ({ ...u, completedProgramIds: [...u.completedProgramIds] })),
      workouts: this.state.workouts.map((w) => ({ ...w, splits: w.splits.map((s) => ({ ...s })) })),
    };
  }

  public importState(next: UserStoreState): boolean {
    if (!next || !Array.isArray(next.users) || !Array.isArray(next.workouts) || next.users.length === 0) {
      return false;
    }
    this.state = {
      activeUserId: next.activeUserId ?? next.users[0].id,
      users: next.users,
      workouts: next.workouts,
    };
    this.ensureDefaultUser();
    this.save();
    return true;
  }

  public getActiveUser(): UserProfile {
    this.ensureDefaultUser();
    const u = this.state.users.find((x) => x.id === this.state.activeUserId) ?? this.state.users[0];
    return { ...u, completedProgramIds: [...u.completedProgramIds] };
  }

  public setActiveUser(userId: string): UserProfile | null {
    const found = this.state.users.find((u) => u.id === userId);
    if (!found) return null;
    this.state.activeUserId = found.id;
    this.save();
    return this.getActiveUser();
  }

  public createUser(name: string, maxHrBpm = 190): UserProfile {
    const trimmed = name.trim() || `Rower ${this.state.users.length + 1}`;
    const user: UserProfile = {
      id: generateId('usr'),
      name: trimmed.slice(0, 32),
      createdAt: new Date().toISOString(),
      maxHrBpm: Math.max(130, Math.min(220, Math.round(maxHrBpm))),
      completedProgramIds: [],
    };
    this.state.users.push(user);
    this.state.activeUserId = user.id;
    this.save();
    return this.getActiveUser();
  }

  public updateActiveUserMaxHr(maxHrBpm: number): void {
    const found = this.state.users.find((u) => u.id === this.state.activeUserId);
    if (!found) return;
    found.maxHrBpm = Math.max(130, Math.min(220, Math.round(maxHrBpm)));
    this.save();
  }

  public deleteUser(userId: string): boolean {
    if (this.state.users.length <= 1) return false;
    const idx = this.state.users.findIndex((u) => u.id === userId);
    if (idx === -1) return false;
    this.state.users.splice(idx, 1);
    this.state.workouts = this.state.workouts.filter((w) => w.userId !== userId);
    if (this.state.activeUserId === userId) {
      this.state.activeUserId = this.state.users[0].id;
    }
    this.save();
    return true;
  }

  public markActiveUserProgramCompleted(programId: string): void {
    const found = this.state.users.find((u) => u.id === this.state.activeUserId);
    if (!found) return;
    if (!found.completedProgramIds.includes(programId)) {
      found.completedProgramIds.push(programId);
      this.save();
    }
  }

  public getActiveUserCompletedPrograms(): Set<string> {
    return new Set(this.getActiveUser().completedProgramIds);
  }

  public recordWorkoutFromSummary(summary: RaceSummary, calories = 0, date = new Date()): WorkoutRecord {
    const user = this.getActiveUser();
    const record: WorkoutRecord = {
      id: generateId('wk'),
      userId: user.id,
      timestamp: date.toISOString(),
      mode: summary.mode,
      title: summary.title,
      distanceM: Math.round(summary.totalDistanceM),
      durationSec: +summary.totalTimeSec.toFixed(1),
      avgPace500mSec: +summary.avgPace500mSec.toFixed(2),
      avgWatts: Math.round(summary.avgWatts),
      peakWatts: Math.round(summary.peakWatts),
      avgSpm: Math.round(summary.avgSpm),
      avgHr: Math.round(summary.avgHr),
      peakHr: Math.round(summary.peakHr),
      calories: Math.round(calories),
      rank: summary.mode === 'regatta_2000' || summary.mode === 'sprint_500' ? summary.rank : undefined,
      totalBoats:
        summary.mode === 'regatta_2000' || summary.mode === 'sprint_500'
          ? summary.totalBoats
          : undefined,
      trainingProgramId: summary.trainingProgramId,
      splits: summary.splits.map((s) => ({ ...s })),
    };

    this.state.workouts.unshift(record);
    if (summary.trainingProgramId) {
      this.markActiveUserProgramCompleted(summary.trainingProgramId);
    }
    this.save();
    return record;
  }

  public addWorkoutRecord(record: WorkoutRecord): void {
    this.state.workouts.unshift(record);
    this.save();
  }

  public getUserWorkouts(userId?: string): WorkoutRecord[] {
    const targetId = userId ?? this.getActiveUser().id;
    return this.state.workouts
      .filter((w) => w.userId === targetId)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }

  /**
   * Compute Weekly (last 7 days), Monthly (last 30 days in 5-day / week buckets),
   * or Annual (last 12 months by month) training history rollups for the active rower.
   */
  public getPeriodReport(period: HistoryPeriod, now = new Date(), userId?: string): PeriodReport {
    const allWorkouts = this.getUserWorkouts(userId);
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    const buckets: PeriodBucket[] = [];
    let startDate: Date;
    let periodLabel: string;

    if (period === 'weekly') {
      periodLabel = 'Last 7 Days';
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0);
      const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      for (let d = 0; d < 7; d++) {
        const dt = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + d);
        buckets.push({
          label: `${dayNames[dt.getDay()]} ${dt.getDate()}`,
          meters: 0,
          durationSec: 0,
          workouts: 0,
        });
      }
    } else if (period === 'monthly') {
      periodLabel = 'Last 30 Days';
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29, 0, 0, 0, 0);
      // 6 crisp 5-day windows across the last 30 days
      for (let b = 0; b < 6; b++) {
        const dt = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + b * 5);
        const mo = dt.toLocaleString('en-US', { month: 'short' });
        buckets.push({
          label: `${mo} ${dt.getDate()}`,
          meters: 0,
          durationSec: 0,
          workouts: 0,
        });
      }
    } else {
      periodLabel = 'Last 12 Months';
      startDate = new Date(now.getFullYear(), now.getMonth() - 11, 1, 0, 0, 0, 0);
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      for (let m = 0; m < 12; m++) {
        const dt = new Date(startDate.getFullYear(), startDate.getMonth() + m, 1);
        buckets.push({
          label: monthNames[dt.getMonth()],
          meters: 0,
          durationSec: 0,
          workouts: 0,
        });
      }
    }

    const filtered: WorkoutRecord[] = [];
    let totalMeters = 0;
    let totalDurationSec = 0;
    let weightedWattsSum = 0;
    let weightedWattsDur = 0;
    let weightedHrSum = 0;
    let weightedHrDur = 0;

    for (const w of allWorkouts) {
      const wt = new Date(w.timestamp);
      if (wt < startDate || wt > endOfToday) continue;
      filtered.push(w);

      totalMeters += w.distanceM;
      totalDurationSec += w.durationSec;
      const weight = Math.max(1, w.durationSec);
      if (w.avgWatts > 0) {
        weightedWattsSum += w.avgWatts * weight;
        weightedWattsDur += weight;
      }
      if (w.avgHr > 0) {
        weightedHrSum += w.avgHr * weight;
        weightedHrDur += weight;
      }

      // Assign into bucket
      let bucketIdx = -1;
      if (period === 'weekly') {
        const diffDays = Math.floor((wt.getTime() - startDate.getTime()) / 86400000);
        bucketIdx = Math.max(0, Math.min(6, diffDays));
      } else if (period === 'monthly') {
        const diffDays = Math.floor((wt.getTime() - startDate.getTime()) / 86400000);
        bucketIdx = Math.max(0, Math.min(5, Math.floor(diffDays / 5)));
      } else {
        const monthDiff =
          (wt.getFullYear() - startDate.getFullYear()) * 12 + (wt.getMonth() - startDate.getMonth());
        bucketIdx = Math.max(0, Math.min(11, monthDiff));
      }

      if (bucketIdx >= 0 && bucketIdx < buckets.length) {
        buckets[bucketIdx].meters += w.distanceM;
        buckets[bucketIdx].durationSec += w.durationSec;
        buckets[bucketIdx].workouts += 1;
      }
    }

    const avgPace500mSec = totalMeters > 1 ? (totalDurationSec / totalMeters) * 500 : 0;
    const avgWatts = weightedWattsDur > 0 ? Math.round(weightedWattsSum / weightedWattsDur) : 0;
    const avgHr = weightedHrDur > 0 ? Math.round(weightedHrSum / weightedHrDur) : 0;

    return {
      period,
      periodLabel,
      totalMeters: Math.round(totalMeters),
      totalDurationSec,
      workoutCount: filtered.length,
      avgPace500mSec,
      avgWatts,
      avgHr,
      buckets,
      workouts: filtered,
    };
  }

  /**
   * Optional helper so a user can populate realistic sample rowing history across the past
   * year to preview Weekly / Monthly / Annual charts right away.
   */
  public seedSampleHistory(now = new Date()): void {
    const user = this.getActiveUser();
    const samples: Array<{
      daysAgo: number;
      mode: GameMode;
      progId?: string;
      title: string;
      dist: number;
      pace: number;
      watts: number;
      spm: number;
      hr: number;
    }> = [
      { daysAgo: 0, mode: 'regatta_2000', title: '2000m Regatta (Medium)', dist: 2000, pace: 113.4, watts: 241, spm: 28, hr: 164 },
      { daysAgo: 2, mode: 'training', progId: 'inter_01', title: 'I1: Classic 4 × 1000m Threshold', dist: 4000, pace: 115.2, watts: 230, spm: 27, hr: 161 },
      { daysAgo: 4, mode: 'training', progId: 'basic_06', title: 'B6: Steady State 15-Min Aerobic Base', dist: 3320, pace: 135.5, watts: 141, spm: 20, hr: 134 },
      { daysAgo: 6, mode: 'sprint_500', title: '500m Sprint (Medium)', dist: 500, pace: 103.8, watts: 314, spm: 33, hr: 174 },
      { daysAgo: 11, mode: 'training', progId: 'inter_05', title: 'I5: 5000m Head-Race Tempo', dist: 5000, pace: 118.6, watts: 210, spm: 25, hr: 158 },
      { daysAgo: 17, mode: 'training', progId: 'basic_09', title: 'B9: Negative Split 3000m', dist: 3000, pace: 127.4, watts: 169, spm: 22, hr: 146 },
      { daysAgo: 24, mode: 'regatta_2000', title: '2000m Regatta (Easy)', dist: 2000, pace: 124.2, watts: 183, spm: 25, hr: 155 },
      { daysAgo: 46, mode: 'training', progId: 'inter_02', title: 'I2: 30-Min Rate 20 Power Test (r20)', dist: 7380, pace: 122.0, watts: 193, spm: 20, hr: 151 },
      { daysAgo: 82, mode: 'training', progId: 'adv_01', title: 'A1: Wolverine 4 × 2000m', dist: 8000, pace: 111.5, watts: 253, spm: 26, hr: 166 },
      { daysAgo: 135, mode: 'regatta_2000', title: '2000m Regatta (Medium)', dist: 2000, pace: 116.8, watts: 221, spm: 27, hr: 162 },
      { daysAgo: 195, mode: 'training', progId: 'basic_03', title: 'B3: Easy 2000m Aerobic Cruise', dist: 2000, pace: 134.0, watts: 146, spm: 21, hr: 136 },
      { daysAgo: 265, mode: 'training', progId: 'inter_04', title: 'I4: 8 × 500m 2K Pace Builder', dist: 4000, pace: 114.1, watts: 236, spm: 28, hr: 165 },
    ];

    for (const s of samples) {
      const dt = new Date(now.getTime() - s.daysAgo * 86400000);
      const durationSec = +((s.dist / 500) * s.pace).toFixed(1);
      this.state.workouts.push({
        id: generateId('wk'),
        userId: user.id,
        timestamp: dt.toISOString(),
        mode: s.mode,
        title: s.title,
        distanceM: s.dist,
        durationSec,
        avgPace500mSec: s.pace,
        avgWatts: s.watts,
        peakWatts: Math.round(s.watts * 1.24),
        avgSpm: s.spm,
        avgHr: s.hr,
        peakHr: Math.min(user.maxHrBpm, s.hr + 12),
        calories: Math.round((durationSec / 3600) * (s.watts * 3.44 + 300)),
        trainingProgramId: s.progId,
        splits: [],
      });
      if (s.progId) {
        this.markActiveUserProgramCompleted(s.progId);
      }
    }
    this.save();
  }

  public exportActiveUserCSV(): string {
    const workouts = this.getUserWorkouts();
    const header = [
      'Date',
      'Mode',
      'Session',
      'Distance_m',
      'Duration_s',
      'Avg_Split_500m_s',
      'Avg_Watts',
      'Peak_Watts',
      'Avg_SPM',
      'Avg_HR_BPM',
      'Peak_HR_BPM',
      'Calories',
    ].join(',');
    const lines = workouts.map((w) =>
      [
        w.timestamp,
        w.mode,
        `"${w.title.replace(/"/g, '""')}"`,
        w.distanceM,
        w.durationSec.toFixed(1),
        w.avgPace500mSec.toFixed(2),
        w.avgWatts,
        w.peakWatts,
        w.avgSpm,
        w.avgHr,
        w.peakHr,
        w.calories,
      ].join(',')
    );
    return [header, ...lines].join('\n');
  }
}
