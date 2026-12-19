import { describe, expect, it } from 'vitest';
import {
  GHOST_BYTES_PER_SAMPLE,
  GHOST_MAGIC,
  GhostStore,
  LiveGhostRecorder,
  decodeGhostArchive,
  encodeGhostArchive,
  sampleGhostAtTime,
  type GhostRecording,
} from '../src/game/ghostStore';

function makeSyntheticGhost(
  id: string,
  userId: string,
  avgPace500mSec: number,
  targetDistanceM = 2000,
  sampleCount = 900
): GhostRecording {
  const speedMps = 500 / avgPace500mSec;
  const totalTimeSec = targetDistanceM / speedMps;
  const dist = new Float32Array(sampleCount);
  const spd = new Uint16Array(sampleCount);
  const spm = new Uint8Array(sampleCount);
  const st = new Uint8Array(sampleCount);

  for (let i = 0; i < sampleCount; i++) {
    const t = i / 2; // 2 Hz
    dist[i] = Math.min(targetDistanceM, t * speedMps);
    spd[i] = Math.round(speedMps * 1000);
    spm[i] = 28;
    st[i] = i % 4 === 0 ? 2 : 4; // driving / recovery
  }

  return {
    meta: {
      id,
      userId,
      mode: targetDistanceM === 500 ? 'sprint_500' : 'regatta_2000',
      title: `${targetDistanceM}m Regatta`,
      timestamp: '2026-12-19T12:00:00.000Z',
      targetDistanceM,
      totalDistanceM: targetDistanceM,
      totalTimeSec,
      avgPace500mSec,
      avgWatts: Math.round(2.8 * Math.pow(speedMps, 3)),
      avgSpm: 28,
      sampleHz: 2,
    },
    distanceM: dist,
    speedMms: spd,
    spm,
    strokeStateCode: st,
  };
}

describe('Scull3D Binary Ghost Archive (.s3dg)', () => {
  it('encodes and decodes a full 2,000m (900 samples) race in under 8 KB with lossless fidelity', () => {
    const original = makeSyntheticGhost('ghost_2k_pb', 'user_1', 112.5, 2000, 900);
    const bin = encodeGhostArchive([original]);

    // Header magic "S3DG"
    expect(bin[0]).toBe(GHOST_MAGIC[0]);
    expect(bin[1]).toBe(GHOST_MAGIC[1]);
    expect(bin[2]).toBe(GHOST_MAGIC[2]);
    expect(bin[3]).toBe(GHOST_MAGIC[3]);

    // Ultra-compact binary size: 900 samples * 8 bytes = 7,200 bytes + small header/meta (~7.5 KB)
    expect(bin.byteLength).toBeGreaterThan(900 * GHOST_BYTES_PER_SAMPLE);
    expect(bin.byteLength).toBeLessThan(8192);

    const decoded = decodeGhostArchive(bin);
    expect(decoded).toHaveLength(1);
    const rec = decoded[0];
    expect(rec.meta.id).toBe('ghost_2k_pb');
    expect(rec.meta.userId).toBe('user_1');
    expect(rec.meta.avgPace500mSec).toBeCloseTo(112.5, 4);
    expect(rec.distanceM.length).toBe(900);
    expect(rec.distanceM[100]).toBeCloseTo(original.distanceM[100], 3);
    expect(rec.speedMms[100]).toBe(original.speedMms[100]);
    expect(rec.spm[100]).toBe(28);
    expect(rec.strokeStateCode[0]).toBe(2);
    expect(rec.strokeStateCode[1]).toBe(4);
  });

  it('safely handles invalid, empty, or truncated binary files without throwing', () => {
    expect(decodeGhostArchive(new Uint8Array(0))).toEqual([]);
    expect(decodeGhostArchive(new Uint8Array([0x00, 0x01, 0x02, 0x03]))).toEqual([]);

    const valid = encodeGhostArchive([makeSyntheticGhost('g1', 'u1', 120, 500, 20)]);
    const truncated = valid.slice(0, 24);
    expect(decodeGhostArchive(truncated)).toEqual([]);
  });

  it('interpolates Ghost position and speed smoothly between 2 Hz samples', () => {
    const rec = makeSyntheticGhost('g_interp', 'u1', 100, 2000, 20); // exactly 5.0 m/s
    // At t = 1.25s (halfway between sample 2 @ 1.0s=5.0m and sample 3 @ 1.5s=7.5m)
    const mid = sampleGhostAtTime(rec, 1.25);
    expect(mid.distanceM).toBeCloseTo(6.25, 2);
    expect(mid.speedMps).toBeCloseTo(5.0, 2);
    expect(mid.spm).toBe(28);
    expect(mid.finished).toBe(false);

    // At t = 0
    const start = sampleGhostAtTime(rec, 0);
    expect(start.distanceM).toBeCloseTo(0, 3);
    expect(start.finished).toBe(false);

    // Past end of recording
    const end = sampleGhostAtTime(rec, 999);
    expect(end.distanceM).toBeCloseTo(rec.distanceM[rec.distanceM.length - 1], 3);
    expect(end.finished).toBe(true);
  });

  it('records 2 Hz telemetry via LiveGhostRecorder and filters out accidental aborted clicks', () => {
    const recorder = new LiveGhostRecorder();
    recorder.reset();

    // Too short (aborted right away)
    recorder.pushFrame(0.5, 5, 2.0, 20, 'driving');
    expect(
      recorder.finalize({
        userId: 'u1',
        mode: 'regatta_2000',
        title: '2,000m Regatta',
        targetDistanceM: 2000,
        totalDistanceM: 5,
        totalTimeSec: 1,
        avgPace500mSec: 120,
        avgWatts: 180,
        avgSpm: 20,
      })
    ).toBeNull();

    // Real 30-second row (~125m)
    recorder.reset();
    let dist = 0;
    for (let i = 0; i < 60; i++) {
      dist += 4.2 * 0.5;
      recorder.pushFrame(0.5, dist, 4.2, 26, i % 2 === 0 ? 'driving' : 'recovery');
    }
    const finalized = recorder.finalize({
      userId: 'u1',
      mode: 'regatta_2000',
      title: '2,000m Regatta',
      targetDistanceM: 2000,
      totalDistanceM: dist,
      totalTimeSec: 30,
      avgPace500mSec: 119,
      avgWatts: 207,
      avgSpm: 26,
    });

    expect(finalized).not.toBeNull();
    expect(finalized!.distanceM.length).toBeGreaterThanOrEqual(60);
    expect(finalized!.distanceM[finalized!.distanceM.length - 1]).toBeCloseTo(dist, 1);
  });

  it('resolves Personal Best matching distance per user in GhostStore', async () => {
    const store = new GhostStore();
    const slow2k = makeSyntheticGhost('g_slow', 'alice', 122, 2000, 100);
    const fast2k = makeSyntheticGhost('g_fast', 'alice', 108, 2000, 100);
    const otherUserFast = makeSyntheticGhost('g_bob', 'bob', 95, 2000, 100);
    const sprint500 = makeSyntheticGhost('g_500', 'alice', 99, 500, 40);

    await store.saveRecording(slow2k);
    await store.saveRecording(fast2k);
    await store.saveRecording(otherUserFast);
    await store.saveRecording(sprint500);

    // 'none' returns null
    expect(store.resolveGhost('none', 'alice', 'regatta_2000', 2000)).toBeNull();

    // 'personal_best' for Alice 2,000m picks fast2k (108s/500m), NOT Bob's 95s and NOT Alice's 500m sprint
    const pb2k = store.resolveGhost('personal_best', 'alice', 'regatta_2000', 2000);
    expect(pb2k?.meta.id).toBe('g_fast');

    // 'personal_best' for Alice 500m picks sprint500
    const pb500 = store.resolveGhost('personal_best', 'alice', 'sprint_500', 500);
    expect(pb500?.meta.id).toBe('g_500');

    // Explicit ID picks exact recording
    const explicit = store.resolveGhost('g_slow', 'alice', 'regatta_2000', 2000);
    expect(explicit?.meta.id).toBe('g_slow');
  });
});
