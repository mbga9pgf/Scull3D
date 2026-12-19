import { describe, expect, it } from 'vitest';
import {
  COMPETITION_DIFFICULTIES,
  TRAINING_PROGRAMS,
  TrainingSessionRunner,
  getProgramsByTier,
  getTrainingProgramById,
} from '../src/game/trainingPrograms';

describe('Training Programmes & Competition Difficulty Tiers', () => {
  it('provides exactly 20 structured programmes: 10 Basic, 5 Intermediate, 5 Advanced', () => {
    expect(TRAINING_PROGRAMS.length).toBe(20);
    expect(getProgramsByTier('basic').length).toBe(10);
    expect(getProgramsByTier('intermediate').length).toBe(5);
    expect(getProgramsByTier('advanced').length).toBe(5);

    const uniqueIds = new Set(TRAINING_PROGRAMS.map((p) => p.id));
    expect(uniqueIds.size).toBe(20);
    for (const p of TRAINING_PROGRAMS) {
      expect(p.blocks.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('orders Easy, Medium, and Hard competition splits monotonically faster', () => {
    expect(COMPETITION_DIFFICULTIES.easy.targetSplitSec).toBeGreaterThan(
      COMPETITION_DIFFICULTIES.medium.targetSplitSec
    );
    expect(COMPETITION_DIFFICULTIES.medium.targetSplitSec).toBeGreaterThan(
      COMPETITION_DIFFICULTIES.hard.targetSplitSec
    );
  });

  it('advances blocks cleanly through a time-based training programme to completion', () => {
    const prog = getTrainingProgramById('basic_01'); // 180s + 300s + 120s
    const runner = new TrainingSessionRunner(prog);

    const s1 = runner.step(181, 600, 18);
    expect(s1.blockChanged).toBe(true);
    expect(s1.completedNow).toBe(false);
    expect(s1.hud.blockIndex).toBe(1);

    const s2 = runner.step(301, 1000, 20);
    expect(s2.blockChanged).toBe(true);
    expect(s2.hud.blockIndex).toBe(2);

    const s3 = runner.step(121, 400, 17);
    expect(s3.completedNow).toBe(true);
    expect(runner.isCompleted()).toBe(true);
  });
});
