import type {
  CompetitionDifficulty,
  TrainingBlock,
  TrainingHUDState,
  TrainingProgram,
  TrainingTier,
} from './types';

export interface DifficultyProfile {
  id: CompetitionDifficulty;
  label: string;
  subtitle: string;
  targetSplitSec: number; // baseline 500m split for AI fleet
  aggression: number; // sprint kick & surge amplitude
  spmBase: number;
}

export const COMPETITION_DIFFICULTIES: Record<CompetitionDifficulty, DifficultyProfile> = {
  easy: {
    id: 'easy',
    label: 'Easy',
    subtitle: 'Club Novice · ~2:12 /500m',
    targetSplitSec: 132,
    aggression: 0.75,
    spmBase: 24,
  },
  medium: {
    id: 'medium',
    label: 'Medium',
    subtitle: 'Henley Varsity · ~1:54 /500m',
    targetSplitSec: 114,
    aggression: 1.0,
    spmBase: 28,
  },
  hard: {
    id: 'hard',
    label: 'Hard',
    subtitle: 'Olympic Final · ~1:40 /500m',
    targetSplitSec: 100,
    aggression: 1.25,
    spmBase: 33,
  },
};

function repeatIntervals(
  reps: number,
  work: Omit<TrainingBlock, 'label'>,
  rest: Omit<TrainingBlock, 'label'> | null,
  workTitle = 'Work'
): TrainingBlock[] {
  const blocks: TrainingBlock[] = [];
  for (let i = 1; i <= reps; i++) {
    blocks.push({ ...work, label: `${workTitle} ${i}/${reps}` });
    if (rest && i < reps) {
      blocks.push({ ...rest, label: `Paddle Rest ${i}/${reps - 1}` });
    }
  }
  return blocks;
}

/**
 * 20 Structured Concept2 Ergometer Training Programmes
 * Taking a rower smoothly from Beginner (10 Basic) -> Club (5 Intermediate) -> Pro (5 Advanced).
 */
export const TRAINING_PROGRAMS: TrainingProgram[] = [
  // ======================== 10 BASIC PROGRAMMES ========================
  {
    id: 'basic_01',
    code: 'B1',
    name: 'First 10 Minutes — Catch & Rhythm',
    tier: 'basic',
    estMinutes: 10,
    focus: 'Sequence: Legs · Body · Arms',
    summary: 'Gentle foundation row focusing on smooth handle height, relaxed grip, and crisp ratio.',
    blocks: [
      {
        label: 'Easy Warm-Up',
        type: 'warmup',
        targetKind: 'time',
        targetValue: 180,
        targetSpmMin: 16,
        targetSpmMax: 19,
        targetSplitSec: 145,
        targetHrZone: 1,
        cue: 'Light pressure — legs push first, hang off the handle with loose shoulders.',
      },
      {
        label: 'Steady Rhythm',
        type: 'work',
        targetKind: 'time',
        targetValue: 300,
        targetSpmMin: 18,
        targetSpmMax: 21,
        targetSplitSec: 138,
        targetHrZone: 2,
        cue: 'Find a 1:2 drive-to-recovery ratio. Exhale cleanly at the finish.',
      },
      {
        label: 'Cool-Down Paddle',
        type: 'cooldown',
        targetKind: 'time',
        targetValue: 120,
        targetSpmMin: 16,
        targetSpmMax: 18,
        targetSplitSec: 150,
        targetHrZone: 1,
        cue: 'Long relaxed strokes, let your heart rate drift smoothly back to Z1.',
      },
    ],
  },
  {
    id: 'basic_02',
    code: 'B2',
    name: 'Pick Drill Technique Builder',
    tier: 'basic',
    estMinutes: 12,
    focus: 'Stroke Mechanics & Blade Timing',
    summary: 'Breaks the rowing stroke down step-by-step from arms-only to full slide.',
    blocks: [
      {
        label: 'Arms & Body Swing',
        type: 'warmup',
        targetKind: 'time',
        targetValue: 180,
        targetSpmMin: 18,
        targetSpmMax: 21,
        targetSplitSec: 148,
        targetHrZone: 1,
        cue: 'Sit tall: rock forward from the hips to 1 o’clock, swing back to 11 o’clock.',
      },
      {
        label: 'Half-Slide Catch',
        type: 'work',
        targetKind: 'time',
        targetValue: 180,
        targetSpmMin: 18,
        targetSpmMax: 22,
        targetSplitSec: 140,
        targetHrZone: 2,
        cue: 'Add half slide — accelerate the flywheel smoothly right from the catch.',
      },
      {
        label: 'Full-Slide Flow',
        type: 'work',
        targetKind: 'time',
        targetValue: 240,
        targetSpmMin: 20,
        targetSpmMax: 22,
        targetSplitSec: 134,
        targetHrZone: 2,
        cue: 'Full slide! Shins vertical at the catch, connect legs before opening the back.',
      },
      {
        label: 'Easy Paddle Out',
        type: 'cooldown',
        targetKind: 'time',
        targetValue: 120,
        targetSpmMin: 16,
        targetSpmMax: 19,
        targetSplitSec: 148,
        targetHrZone: 1,
        cue: 'Keep the same crisp catch timing at light pressure.',
      },
    ],
  },
  {
    id: 'basic_03',
    code: 'B3',
    name: 'Easy 2000m Aerobic Cruise',
    tier: 'basic',
    estMinutes: 9,
    focus: 'First Continuous 2K Distance',
    summary: 'Complete a smooth 2000m regatta distance at comfortable conversational Z2 effort.',
    blocks: [
      {
        label: 'First 1000m Cruise',
        type: 'work',
        targetKind: 'distance',
        targetValue: 1000,
        targetSpmMin: 19,
        targetSpmMax: 22,
        targetSplitSec: 136,
        targetHrZone: 2,
        cue: 'Lock onto an even split — stay relaxed through the first kilometer.',
      },
      {
        label: 'Second 1000m Hold',
        type: 'work',
        targetKind: 'distance',
        targetValue: 1000,
        targetSpmMin: 20,
        targetSpmMax: 23,
        targetSplitSec: 133,
        targetHrZone: 2,
        cue: 'Match or beat your first 1000m split with steady posture to the gantry.',
      },
    ],
  },
  {
    id: 'basic_04',
    code: 'B4',
    name: 'Rate Control Ladder (18–20–22)',
    tier: 'basic',
    estMinutes: 12,
    focus: 'Cadence Precision',
    summary: 'Three 4-minute steps teaching clean stroke-rate shifts without losing stroke length.',
    blocks: [
      {
        label: 'Step 1 · Rate 18',
        type: 'work',
        targetKind: 'time',
        targetValue: 240,
        targetSpmMin: 17,
        targetSpmMax: 19,
        targetSplitSec: 138,
        targetHrZone: 2,
        cue: 'Patient recovery at 18 s/m — feel the boat glide between strokes.',
      },
      {
        label: 'Step 2 · Rate 20',
        type: 'work',
        targetKind: 'time',
        targetValue: 240,
        targetSpmMin: 19,
        targetSpmMax: 21,
        targetSplitSec: 133,
        targetHrZone: 2,
        cue: 'Lift to 20 s/m by quickening the hands away, not shortening the drive.',
      },
      {
        label: 'Step 3 · Rate 22',
        type: 'work',
        targetKind: 'time',
        targetValue: 240,
        targetSpmMin: 21,
        targetSpmMax: 23,
        targetSplitSec: 128,
        targetHrZone: 3,
        cue: 'Hold 22 s/m cleanly — drop 4–5 seconds off your 500m split!',
      },
    ],
  },
  {
    id: 'basic_05',
    code: 'B5',
    name: 'Intro Intervals (5 × 1 min / 1 min)',
    tier: 'basic',
    estMinutes: 12,
    focus: 'First Speed & Recovery Cycles',
    summary: 'Five punchy 1-minute efforts paired with 1-minute light paddles to build confidence.',
    blocks: [
      {
        label: 'Warm-Up',
        type: 'warmup',
        targetKind: 'time',
        targetValue: 180,
        targetSpmMin: 18,
        targetSpmMax: 20,
        targetSplitSec: 142,
        targetHrZone: 1,
        cue: 'Warm the legs and lungs before the 1-minute pushes begin.',
      },
      ...repeatIntervals(
        5,
        {
          type: 'work',
          targetKind: 'time',
          targetValue: 60,
          targetSpmMin: 23,
          targetSpmMax: 26,
          targetSplitSec: 124,
          targetHrZone: 3,
          cue: 'Crisp catch, strong leg press — hold steady power for the full minute!',
        },
        {
          type: 'rest',
          targetKind: 'time',
          targetValue: 60,
          targetSpmMin: 16,
          targetSpmMax: 18,
          targetSplitSec: 155,
          targetHrZone: 1,
          cue: 'Easy paddle recovery — deep breaths, shake out the forearms.',
        },
        'Push'
      ),
    ],
  },
  {
    id: 'basic_06',
    code: 'B6',
    name: 'Steady State 15-Min Aerobic Base',
    tier: 'basic',
    estMinutes: 15,
    focus: 'Zone 2 Endurance Engine',
    summary: 'Classic rowing aerobic base session keeping heart rate squarely in Zone 2.',
    blocks: [
      {
        label: 'Base Block 1 (5m)',
        type: 'work',
        targetKind: 'time',
        targetValue: 300,
        targetSpmMin: 19,
        targetSpmMax: 21,
        targetSplitSec: 136,
        targetHrZone: 2,
        cue: 'Settle into Zone 2 — every stroke identical on the force curve.',
      },
      {
        label: 'Base Block 2 (5m)',
        type: 'work',
        targetKind: 'time',
        targetValue: 300,
        targetSpmMin: 19,
        targetSpmMax: 21,
        targetSplitSec: 135,
        targetHrZone: 2,
        cue: 'Mid-piece check: keep your chin level and drive straight through the heels.',
      },
      {
        label: 'Base Block 3 (5m)',
        type: 'work',
        targetKind: 'time',
        targetValue: 300,
        targetSpmMin: 20,
        targetSpmMax: 22,
        targetSplitSec: 133,
        targetHrZone: 2,
        cue: 'Strong posture to the finish — keep the handle drawing flat into the lower ribs.',
      },
    ],
  },
  {
    id: 'basic_07',
    code: 'B7',
    name: 'Power Per Stroke Drill (18 s/m)',
    tier: 'basic',
    estMinutes: 10,
    focus: 'Force Curve & Leg Drive',
    summary: 'Low stroke rate forces high power per stroke and teaches a clean, rounded force curve.',
    blocks: [
      {
        label: 'Warm-Up',
        type: 'warmup',
        targetKind: 'time',
        targetValue: 120,
        targetSpmMin: 18,
        targetSpmMax: 20,
        targetSplitSec: 142,
        targetHrZone: 1,
        cue: 'Loosen hips and ankles ready for heavy low-rate strokes.',
      },
      {
        label: 'Heavy 18 s/m Drive',
        type: 'work',
        targetKind: 'time',
        targetValue: 360,
        targetSpmMin: 17,
        targetSpmMax: 19,
        targetSplitSec: 126,
        targetHrZone: 3,
        cue: 'Watch the Force Curve! Build a tall, smooth mountain with every leg drive.',
      },
      {
        label: 'Cool-Down',
        type: 'cooldown',
        targetKind: 'time',
        targetValue: 120,
        targetSpmMin: 16,
        targetSpmMax: 18,
        targetSplitSec: 150,
        targetHrZone: 1,
        cue: 'Light relaxed paddle to flush the legs.',
      },
    ],
  },
  {
    id: 'basic_08',
    code: 'B8',
    name: '4 × 500m Novice Pacing',
    tier: 'basic',
    estMinutes: 14,
    focus: 'Repeatable 500m Splits',
    summary: 'Four 500m pieces with 90s rest to practice holding consistent race-style pacing.',
    blocks: [
      ...repeatIntervals(
        4,
        {
          type: 'work',
          targetKind: 'distance',
          targetValue: 500,
          targetSpmMin: 23,
          targetSpmMax: 26,
          targetSplitSec: 124,
          targetHrZone: 3,
          cue: 'Hold the exact same split across all four 500m pieces!',
        },
        {
          type: 'rest',
          targetKind: 'time',
          targetValue: 90,
          targetSpmMin: 15,
          targetSpmMax: 18,
          targetSplitSec: 156,
          targetHrZone: 1,
          cue: '90s light paddle — bring HR down cleanly before the next 500m.',
        },
        '500m Piece'
      ),
    ],
  },
  {
    id: 'basic_09',
    code: 'B9',
    name: 'Negative Split 3000m',
    tier: 'basic',
    estMinutes: 13,
    focus: 'Discipline & Finishing Speed',
    summary: 'Three continuous 1000m blocks where each kilometer drops 3 seconds faster than the last.',
    blocks: [
      {
        label: '1st 1000m · Controlled',
        type: 'work',
        targetKind: 'distance',
        targetValue: 1000,
        targetSpmMin: 19,
        targetSpmMax: 21,
        targetSplitSec: 134,
        targetHrZone: 2,
        cue: 'Hold back slightly — bank energy for the second and third kilometers.',
      },
      {
        label: '2nd 1000m · Step Up',
        type: 'work',
        targetKind: 'distance',
        targetValue: 1000,
        targetSpmMin: 21,
        targetSpmMax: 23,
        targetSplitSec: 130,
        targetHrZone: 3,
        cue: 'Lift the rate by 2 s/m and shave 3–4 seconds off your split.',
      },
      {
        label: '3rd 1000m · Strong Close',
        type: 'sprint',
        targetKind: 'distance',
        targetValue: 1000,
        targetSpmMin: 23,
        targetSpmMax: 26,
        targetSplitSec: 125,
        targetHrZone: 4,
        cue: 'Bring it home fast! Longest, cleanest strokes of the workout.',
      },
    ],
  },
  {
    id: 'basic_10',
    code: 'B10',
    name: 'Beginner 2K Readiness Test',
    tier: 'basic',
    estMinutes: 11,
    focus: 'Graduation to Intermediate Tier',
    summary: 'Structured 2000m benchmark piece with warm-up and progressive race pacing.',
    blocks: [
      {
        label: 'Pre-Test Warm-Up',
        type: 'warmup',
        targetKind: 'time',
        targetValue: 120,
        targetSpmMin: 18,
        targetSpmMax: 21,
        targetSplitSec: 140,
        targetHrZone: 2,
        cue: '2 minutes to dial in your catch and breathing before the 2K starts.',
      },
      {
        label: 'First 1500m Base',
        type: 'work',
        targetKind: 'distance',
        targetValue: 1500,
        targetSpmMin: 22,
        targetSpmMax: 25,
        targetSplitSec: 124,
        targetHrZone: 3,
        cue: 'Find a brave, sustainable pace — keep the split rock solid.',
      },
      {
        label: 'Final 500m Finish',
        type: 'sprint',
        targetKind: 'distance',
        targetValue: 500,
        targetSpmMin: 25,
        targetSpmMax: 29,
        targetSplitSec: 118,
        targetHrZone: 4,
        cue: 'Final 500m! Lift the cadence and empty the tank across the line!',
      },
    ],
  },

  // ======================== 5 INTERMEDIATE PROGRAMMES ========================
  {
    id: 'inter_01',
    code: 'I1',
    name: 'Classic 4 × 1000m Threshold',
    tier: 'intermediate',
    estMinutes: 22,
    focus: 'Lactate Threshold & 2K Speed',
    summary: 'Staple club rowing workout: four 1000m threshold intervals with 2-minute active rests.',
    blocks: [
      {
        label: 'Warm-Up',
        type: 'warmup',
        targetKind: 'time',
        targetValue: 180,
        targetSpmMin: 18,
        targetSpmMax: 21,
        targetSplitSec: 132,
        targetHrZone: 2,
        cue: 'Build smoothly with a few sharp strokes at the end of warm-up.',
      },
      ...repeatIntervals(
        4,
        {
          type: 'work',
          targetKind: 'distance',
          targetValue: 1000,
          targetSpmMin: 26,
          targetSpmMax: 28,
          targetSplitSec: 114,
          targetHrZone: 4,
          cue: 'Threshold zone (Z4) — stay long and relentless through the middle 500m!',
        },
        {
          type: 'rest',
          targetKind: 'time',
          targetValue: 120,
          targetSpmMin: 16,
          targetSpmMax: 18,
          targetSplitSec: 148,
          targetHrZone: 1,
          cue: '2-minute paddle rest — flush the legs and reset your breathing.',
        },
        '1000m Threshold'
      ),
    ],
  },
  {
    id: 'inter_02',
    code: 'I2',
    name: '30-Min Rate 20 Power Test (r20)',
    tier: 'intermediate',
    estMinutes: 30,
    focus: 'Classic British Rowing r20 Benchmark',
    summary: 'Iconic 30-minute piece strictly capped at 20 s/m to forge raw leg power and efficiency.',
    blocks: [
      {
        label: 'First 10 Min · Lock r20',
        type: 'work',
        targetKind: 'time',
        targetValue: 600,
        targetSpmMin: 19,
        targetSpmMax: 20,
        targetSplitSec: 120,
        targetHrZone: 3,
        cue: 'Strictly 20 s/m! Suspended weight on the handle, slow controlled slide.',
      },
      {
        label: 'Middle 10 Min · Hold Split',
        type: 'work',
        targetKind: 'time',
        targetValue: 600,
        targetSpmMin: 19,
        targetSpmMax: 20,
        targetSplitSec: 119,
        targetHrZone: 3,
        cue: 'Keep HR steady in Z3 — resist creeping up to 21 s/m.',
      },
      {
        label: 'Final 10 Min · Negative Split',
        type: 'work',
        targetKind: 'time',
        targetValue: 600,
        targetSpmMin: 19,
        targetSpmMax: 21,
        targetSplitSec: 116,
        targetHrZone: 4,
        cue: 'Press harder with the legs while holding rate 20 — big watts per stroke!',
      },
    ],
  },
  {
    id: 'inter_03',
    code: 'I3',
    name: 'Regatta Pyramid (250-500-750-500-250m)',
    tier: 'intermediate',
    estMinutes: 18,
    focus: 'Speed-Endurance Gear Changes',
    summary: 'Variable distance pyramid sharpening race-pace transitions and high-rate control.',
    blocks: [
      {
        label: '250m Sharp Opener',
        type: 'sprint',
        targetKind: 'distance',
        targetValue: 250,
        targetSpmMin: 28,
        targetSpmMax: 31,
        targetSplitSec: 109,
        targetHrZone: 4,
        cue: 'Quick, crisp catch — get the shell flying immediately!',
      },
      {
        label: 'Rest 60s',
        type: 'rest',
        targetKind: 'time',
        targetValue: 60,
        targetSpmMin: 16,
        targetSpmMax: 18,
        targetSplitSec: 148,
        targetHrZone: 2,
        cue: 'Light paddle recovery.',
      },
      {
        label: '500m Climb',
        type: 'work',
        targetKind: 'distance',
        targetValue: 500,
        targetSpmMin: 27,
        targetSpmMax: 29,
        targetSplitSec: 112,
        targetHrZone: 4,
        cue: 'Settle into strong race rhythm at 28 s/m.',
      },
      {
        label: 'Rest 90s',
        type: 'rest',
        targetKind: 'time',
        targetValue: 90,
        targetSpmMin: 16,
        targetSpmMax: 18,
        targetSplitSec: 148,
        targetHrZone: 2,
        cue: 'Deep breaths before the 750m apex.',
      },
      {
        label: '750m Pyramid Apex',
        type: 'work',
        targetKind: 'distance',
        targetValue: 750,
        targetSpmMin: 26,
        targetSpmMax: 28,
        targetSplitSec: 114,
        targetHrZone: 4,
        cue: 'The centerpiece! Stay long through 500m and push the last 250m.',
      },
      {
        label: 'Rest 90s',
        type: 'rest',
        targetKind: 'time',
        targetValue: 90,
        targetSpmMin: 16,
        targetSpmMax: 18,
        targetSplitSec: 148,
        targetHrZone: 2,
        cue: 'Halfway down the pyramid — recover cleanly.',
      },
      {
        label: '500m Descent',
        type: 'work',
        targetKind: 'distance',
        targetValue: 500,
        targetSpmMin: 28,
        targetSpmMax: 30,
        targetSplitSec: 111,
        targetHrZone: 4,
        cue: 'Beat your first 500m split!',
      },
      {
        label: 'Rest 60s',
        type: 'rest',
        targetKind: 'time',
        targetValue: 60,
        targetSpmMin: 16,
        targetSpmMax: 18,
        targetSplitSec: 148,
        targetHrZone: 2,
        cue: 'One last sprint left — get ready to wind it up.',
      },
      {
        label: '250m All-Out Closer',
        type: 'sprint',
        targetKind: 'distance',
        targetValue: 250,
        targetSpmMin: 30,
        targetSpmMax: 34,
        targetSplitSec: 105,
        targetHrZone: 5,
        cue: 'Full regatta sprint to the finish!',
      },
    ],
  },
  {
    id: 'inter_04',
    code: 'I4',
    name: '8 × 500m 2K Pace Builder',
    tier: 'intermediate',
    estMinutes: 25,
    focus: '2000m Race Pace Predictor',
    summary: 'The famous Concept2 2K predictor session: 8×500m with 90s rest at target 2K pace.',
    blocks: [
      ...repeatIntervals(
        8,
        {
          type: 'work',
          targetKind: 'distance',
          targetValue: 500,
          targetSpmMin: 27,
          targetSpmMax: 30,
          targetSplitSec: 112,
          targetHrZone: 4,
          cue: 'Target your true 2K race split — keep reps 5–8 as crisp as rep 1!',
        },
        {
          type: 'rest',
          targetKind: 'time',
          targetValue: 90,
          targetSpmMin: 15,
          targetSpmMax: 18,
          targetSplitSec: 150,
          targetHrZone: 2,
          cue: '90s active rest — stay hydrated and relaxed.',
        },
        '500m 2K-Pace'
      ),
    ],
  },
  {
    id: 'inter_05',
    code: 'I5',
    name: '5000m Head-Race Tempo',
    tier: 'intermediate',
    estMinutes: 20,
    focus: '5K Head-Race Stamina',
    summary: 'Continuous 5000m head-race piece divided into four strategic 1250m segments.',
    blocks: [
      {
        label: '0–1250m · Settle',
        type: 'work',
        targetKind: 'distance',
        targetValue: 1250,
        targetSpmMin: 23,
        targetSpmMax: 25,
        targetSplitSec: 118,
        targetHrZone: 3,
        cue: 'Establish an assertive head-race rhythm without red-lining early.',
      },
      {
        label: '1250–2500m · Rhythm',
        type: 'work',
        targetKind: 'distance',
        targetValue: 1250,
        targetSpmMin: 24,
        targetSpmMax: 26,
        targetSplitSec: 117,
        targetHrZone: 3,
        cue: 'Cruise smoothly through halfway — loose grip, heavy drive.',
      },
      {
        label: '2500–3750m · Press',
        type: 'work',
        targetKind: 'distance',
        targetValue: 1250,
        targetSpmMin: 25,
        targetSpmMax: 27,
        targetSplitSec: 115,
        targetHrZone: 4,
        cue: 'Third quarter move! Drop the split by 2 seconds.',
      },
      {
        label: '3750–5000m · Sprint Home',
        type: 'sprint',
        targetKind: 'distance',
        targetValue: 1250,
        targetSpmMin: 27,
        targetSpmMax: 30,
        targetSplitSec: 111,
        targetHrZone: 4,
        cue: 'Final 1250m — wind it up in the last 500m and leave nothing behind!',
      },
    ],
  },

  // ======================== 5 ADVANCED / PRO PROGRAMMES ========================
  {
    id: 'adv_01',
    code: 'A1',
    name: 'Wolverine 4 × 2000m',
    tier: 'advanced',
    estMinutes: 38,
    focus: 'Elite Aerobic Threshold Capacity',
    summary: 'Legendary collegiate/national team staple: four full 2000m pieces with 3-minute rests.',
    blocks: [
      ...repeatIntervals(
        4,
        {
          type: 'work',
          targetKind: 'distance',
          targetValue: 2000,
          targetSpmMin: 25,
          targetSpmMax: 28,
          targetSplitSec: 108,
          targetHrZone: 4,
          cue: 'Hold 2K+6s pace with metronomic precision — drive through the fatigue!',
        },
        {
          type: 'rest',
          targetKind: 'time',
          targetValue: 180,
          targetSpmMin: 15,
          targetSpmMax: 18,
          targetSplitSec: 145,
          targetHrZone: 2,
          cue: '3-minute active paddle — drop HR into Z2 before the next 2000m.',
        },
        '2000m Piece'
      ),
    ],
  },
  {
    id: 'adv_02',
    code: 'A2',
    name: 'VO2 Max 10 × 1 min On / 1 min Off',
    tier: 'advanced',
    estMinutes: 23,
    focus: 'Peak Oxygen Uptake & Race Cadence',
    summary: 'Ten blistering 1-minute VO2 max efforts at 32–34 s/m with 1-minute paddle recovery.',
    blocks: [
      {
        label: 'Warm-Up',
        type: 'warmup',
        targetKind: 'time',
        targetValue: 180,
        targetSpmMin: 20,
        targetSpmMax: 22,
        targetSplitSec: 125,
        targetHrZone: 2,
        cue: 'Include 2 brief 10-stroke bursts to prime fast-twitch fibers.',
      },
      ...repeatIntervals(
        10,
        {
          type: 'sprint',
          targetKind: 'time',
          targetValue: 60,
          targetSpmMin: 31,
          targetSpmMax: 35,
          targetSplitSec: 101,
          targetHrZone: 5,
          cue: 'Zone 5 VO2 Max! High rate, explosive catch, hold watts to the bell!',
        },
        {
          type: 'rest',
          targetKind: 'time',
          targetValue: 60,
          targetSpmMin: 15,
          targetSpmMax: 18,
          targetSplitSec: 150,
          targetHrZone: 2,
          cue: '60s paddle — control your breath immediately.',
        },
        'VO2 Effort'
      ),
    ],
  },
  {
    id: 'adv_03',
    code: 'A3',
    name: '2K Championship Race Simulation',
    tier: 'advanced',
    estMinutes: 10,
    focus: 'Full Olympic 2K Tactical Execution',
    summary: 'Execute a complete championship 2000m race plan: Start-Base-Move-Final Sprint.',
    blocks: [
      {
        label: 'Start · 0–250m',
        type: 'sprint',
        targetKind: 'distance',
        targetValue: 250,
        targetSpmMin: 33,
        targetSpmMax: 37,
        targetSplitSec: 98,
        targetHrZone: 4,
        cue: 'High-rate start off the stake boat! Settle smoothly after 15 strokes.',
      },
      {
        label: 'Base Rhythm · 250–1250m',
        type: 'work',
        targetKind: 'distance',
        targetValue: 1000,
        targetSpmMin: 29,
        targetSpmMax: 32,
        targetSplitSec: 102,
        targetHrZone: 4,
        cue: 'Lock into championship base pace — long, powerful, composed.',
      },
      {
        label: 'Third-500 Move · 1250–1750m',
        type: 'work',
        targetKind: 'distance',
        targetValue: 500,
        targetSpmMin: 30,
        targetSpmMax: 33,
        targetSplitSec: 100,
        targetHrZone: 5,
        cue: 'Break the field! Commit to every catch in the toughest 500m.',
      },
      {
        label: 'Red Buoys Sprint · 1750–2000m',
        type: 'sprint',
        targetKind: 'distance',
        targetValue: 250,
        targetSpmMin: 34,
        targetSpmMax: 38,
        targetSplitSec: 96,
        targetHrZone: 5,
        cue: 'RED BUOYS! Rate up, legs down, empty everything to the gantry!',
      },
    ],
  },
  {
    id: 'adv_04',
    code: 'A4',
    name: 'Lactate Tolerance 6 × 750m',
    tier: 'advanced',
    estMinutes: 26,
    focus: 'Anaerobic Buffering Under Load',
    summary: 'Six hard 750m repeats faster than 2K pace with 2-minute rests to forge mental grit.',
    blocks: [
      ...repeatIntervals(
        6,
        {
          type: 'sprint',
          targetKind: 'distance',
          targetValue: 750,
          targetSpmMin: 29,
          targetSpmMax: 32,
          targetSplitSec: 102,
          targetHrZone: 5,
          cue: 'Attack the middle 250m when the lactate bites — stay tall!',
        },
        {
          type: 'rest',
          targetKind: 'time',
          targetValue: 120,
          targetSpmMin: 15,
          targetSpmMax: 18,
          targetSplitSec: 148,
          targetHrZone: 2,
          cue: '2-minute paddle rest — flush legs and prepare to go again.',
        },
        '750m Attack'
      ),
    ],
  },
  {
    id: 'adv_05',
    code: 'A5',
    name: 'Hour of Power (60-Min Endurance)',
    tier: 'advanced',
    estMinutes: 60,
    focus: 'Pro-Grade Aerobic Engine',
    summary: 'The ultimate Concept2 endurance test: 60 continuous minutes of relentless rhythm.',
    blocks: [
      {
        label: 'Quarter 1 · 0–15m',
        type: 'work',
        targetKind: 'time',
        targetValue: 900,
        targetSpmMin: 21,
        targetSpmMax: 23,
        targetSplitSec: 117,
        targetHrZone: 3,
        cue: 'Settle early — conserve glycogen and keep the stroke effortless.',
      },
      {
        label: 'Quarter 2 · 15–30m',
        type: 'work',
        targetKind: 'time',
        targetValue: 900,
        targetSpmMin: 21,
        targetSpmMax: 23,
        targetSplitSec: 116,
        targetHrZone: 3,
        cue: 'Cruise to the 30-minute mark with silky rhythm and flat handle path.',
      },
      {
        label: 'Quarter 3 · 30–45m',
        type: 'work',
        targetKind: 'time',
        targetValue: 900,
        targetSpmMin: 22,
        targetSpmMax: 24,
        targetSplitSec: 115,
        targetHrZone: 3,
        cue: 'Past halfway! Stay tall through the lower back and protect your split.',
      },
      {
        label: 'Quarter 4 · 45–60m',
        type: 'work',
        targetKind: 'time',
        targetValue: 900,
        targetSpmMin: 23,
        targetSpmMax: 26,
        targetSplitSec: 112,
        targetHrZone: 4,
        cue: 'Final 15 minutes — lift the rate over the closing 5 minutes for a huge meter total!',
      },
    ],
  },
];

export function getTrainingProgramById(id: string): TrainingProgram {
  return TRAINING_PROGRAMS.find((p) => p.id === id) ?? TRAINING_PROGRAMS[0];
}

export function getProgramsByTier(tier: TrainingTier): TrainingProgram[] {
  return TRAINING_PROGRAMS.filter((p) => p.tier === tier);
}

const STORAGE_KEY = 'scull3d_completed_programs_v1';

export function getCompletedProgramIds(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as string[];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

export function markProgramCompleted(id: string): void {
  try {
    const set = getCompletedProgramIds();
    set.add(id);
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...set]));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Stateful runner tracking block progression within any of the 20 training programmes.
 */
export class TrainingSessionRunner {
  public readonly program: TrainingProgram;
  private blockIndex = 0;
  private blockElapsedTime = 0;
  private blockElapsedDist = 0;
  private completed = false;

  constructor(program: TrainingProgram) {
    this.program = program;
  }

  public getCurrentBlock(): TrainingBlock {
    return this.program.blocks[Math.min(this.blockIndex, this.program.blocks.length - 1)];
  }

  public isCompleted(): boolean {
    return this.completed;
  }

  /**
   * Compute remaining meters across the current and future training blocks.
   * For distance blocks this is exact; for time blocks it uses target block pace.
   */
  public getRemainingDistanceMeters(): { meters: number; isEstimate: boolean } {
    if (this.completed) return { meters: 0, isEstimate: false };
    let totalM = 0;
    let isEstimate = false;

    for (let i = this.blockIndex; i < this.program.blocks.length; i++) {
      const blk = this.program.blocks[i];
      if (blk.targetKind === 'distance') {
        const rem = i === this.blockIndex ? Math.max(0, blk.targetValue - this.blockElapsedDist) : blk.targetValue;
        totalM += rem;
      } else {
        isEstimate = true;
        const remSec = i === this.blockIndex ? Math.max(0, blk.targetValue - this.blockElapsedTime) : blk.targetValue;
        const speedMps = 500 / Math.max(80, blk.targetSplitSec);
        totalM += remSec * speedMps;
      }
    }
    return { meters: Math.max(0, totalM), isEstimate };
  }

  /**
   * Advance the current training block.
   * Returns `{ blockChanged, completedNow, currentBlock }`.
   */
  public step(
    dt: number,
    deltaDistM: number,
    currentSpm: number
  ): {
    hud: TrainingHUDState;
    blockChanged: boolean;
    completedNow: boolean;
  } {
    let blockChanged = false;
    let completedNow = false;

    if (!this.completed) {
      this.blockElapsedTime += dt;
      this.blockElapsedDist += Math.max(0, deltaDistM);

      const blk = this.getCurrentBlock();
      const done =
        blk.targetKind === 'time'
          ? this.blockElapsedTime >= blk.targetValue
          : this.blockElapsedDist >= blk.targetValue;

      if (done) {
        if (this.blockIndex + 1 < this.program.blocks.length) {
          this.blockIndex++;
          this.blockElapsedTime = 0;
          this.blockElapsedDist = 0;
          blockChanged = true;
        } else {
          this.completed = true;
          completedNow = true;
          markProgramCompleted(this.program.id);
        }
      }
    }

    const blk = this.getCurrentBlock();
    const blockProgress = this.completed
      ? 1
      : Math.min(
          1,
          blk.targetKind === 'time'
            ? this.blockElapsedTime / Math.max(1, blk.targetValue)
            : this.blockElapsedDist / Math.max(1, blk.targetValue)
        );

    const remVal = Math.max(
      0,
      blk.targetValue - (blk.targetKind === 'time' ? this.blockElapsedTime : this.blockElapsedDist)
    );
    const remTotalSec = Math.ceil(remVal);
    const blockRemainingText =
      blk.targetKind === 'time'
        ? `${Math.floor(remTotalSec / 60)}:${String(remTotalSec % 60).padStart(2, '0')} left`
        : `${Math.round(remVal).toLocaleString()} m left`;

    const overallProgress = this.completed
      ? 1
      : (this.blockIndex + blockProgress) / Math.max(1, this.program.blocks.length);

    let spmInZone: 'low' | 'ok' | 'high' = 'ok';
    if (currentSpm > 0) {
      if (currentSpm < blk.targetSpmMin - 1) spmInZone = 'low';
      else if (currentSpm > blk.targetSpmMax + 1) spmInZone = 'high';
    }

    return {
      blockChanged,
      completedNow,
      hud: {
        program: this.program,
        blockIndex: this.blockIndex,
        totalBlocks: this.program.blocks.length,
        currentBlock: blk,
        blockProgress,
        blockRemainingText,
        overallProgress,
        spmInZone,
        completed: this.completed,
      },
    };
  }
}
