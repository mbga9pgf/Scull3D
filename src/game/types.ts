export type InputSourceMode = 'webhid' | 'websocket' | 'simulator';

export type StrokeState =
  | 'waiting_min_speed'
  | 'waiting_accelerate'
  | 'driving'
  | 'dwelling'
  | 'recovery';

export type HeartRateState = 'none' | 'searching' | 'locked';

export type GraphicsPreset = 'performance' | 'balanced' | 'high';

export type GameMode = 'regatta_2000' | 'sprint_500' | 'training' | 'free_row';

export type CompetitionDifficulty = 'easy' | 'medium' | 'hard';

export type TrainingTier = 'basic' | 'intermediate' | 'advanced';

export type SceneryTheme = 'alpine_morning' | 'henley_day' | 'twilight_gold';

export type CameraMode = 'chase' | 'cockpit' | 'broadcast' | 'drone';

export interface PM3Telemetry {
  timestamp: number;
  connected: boolean;
  source: InputSourceMode;
  deviceName: string;
  firmwareVersion?: string;
  serialNumber?: string;
  /** Elapsed workout time in seconds (0.01s resolution on PM3) */
  workTimeSec: number;
  /** Accumulated workout distance in meters (0.1m resolution on PM3) */
  workDistanceM: number;
  /** Instantaneous boat speed in m/s derived from pace/watts/distance */
  speedMps: number;
  /** Current 500m split pace in seconds (e.g. 115.4 = 1:55.4 /500m), 0 if stopped */
  pace500mSec: number;
  /** Instantaneous stroke power in Watts */
  watts: number;
  /** Stroke cadence in strokes per minute (SPM) */
  strokeRate: number;
  /** Current PM3 flywheel stroke state */
  strokeState: StrokeState;
  /** Concept2 flywheel drag factor (typically 80–200) */
  dragFactor: number;
  /** Accumulated calories */
  calories: number;
  /** Heart rate in BPM from Concept2 PM3 Polar/ANT+/BLE HRM (0 if no strap) */
  heartRate: number;
  /** PM3 Heart Rate Receiver state (CSAFE_PM_GET_HEARTRATESTATE 0xC3) */
  heartRateState: HeartRateState;
  /** PM3 reported average workout HR if available */
  pm3AvgHeartRate?: number;
  /** 64Hz force curve samples (0..1 normalized) for current/last drive */
  forceCurve: number[];
  /** Monotonic stroke counter */
  strokeCount: number;
  /** Raw CSAFE status byte if coming from PM3 */
  rawStatusByte?: number;
}

export interface PM3DiagnosticEvent {
  timestamp: number;
  direction: 'TX' | 'RX' | 'INFO' | 'ERR';
  hex?: string;
  message: string;
}

export interface SplitRecord {
  splitIndex: number;
  distanceM: number;
  timeSec: number;
  split500mSec: number;
  avgWatts: number;
  avgSpm: number;
  avgHr: number;
}

export interface RaceBoatStatus {
  id: string;
  name: string;
  lane: number;
  isPlayer: boolean;
  isGhost?: boolean;
  color: string;
  distanceM: number;
  speedMps: number;
  pace500mSec: number;
  strokeRate: number;
  finished: boolean;
  finishTimeSec: number | null;
}

export type StartupDelaySec = 5 | 10 | 30;

export interface TrainingBlock {
  label: string;
  type: 'warmup' | 'work' | 'rest' | 'sprint' | 'cooldown';
  targetKind: 'time' | 'distance';
  /** Duration in seconds (if time) or meters (if distance) */
  targetValue: number;
  targetSpmMin: number;
  targetSpmMax: number;
  /** Target 500m split in seconds for visual guidance / auto-sim */
  targetSplitSec: number;
  targetHrZone: 1 | 2 | 3 | 4 | 5;
  cue: string;
}

export interface TrainingProgram {
  id: string;
  code: string;
  name: string;
  tier: TrainingTier;
  summary: string;
  estMinutes: number;
  focus: string;
  blocks: TrainingBlock[];
}

export interface TrainingHUDState {
  program: TrainingProgram;
  blockIndex: number;
  totalBlocks: number;
  currentBlock: TrainingBlock;
  blockProgress: number; // 0..1
  blockRemainingText: string;
  overallProgress: number; // 0..1
  spmInZone: 'low' | 'ok' | 'high';
  completed: boolean;
}

export interface RaceSummary {
  mode: GameMode;
  title: string;
  targetDistanceM: number;
  totalTimeSec: number;
  totalDistanceM: number;
  avgPace500mSec: number;
  avgWatts: number;
  peakWatts: number;
  avgSpm: number;
  avgHr: number;
  peakHr: number;
  totalStrokes: number;
  rank: number;
  totalBoats: number;
  splits: SplitRecord[];
  standings: RaceBoatStatus[];
  trainingProgramId?: string;
}

export interface GPUInfoSnapshot {
  renderer: string;
  vendor: string;
  isDirectXAngle: boolean;
  drawCalls: number;
  triangles: number;
  pixelRatio: number;
}

export type CoxswainVoicePack = 'sonia' | 'ryan';

export interface GameConfig {
  mode: GameMode;
  difficulty: CompetitionDifficulty;
  trainingProgramId: string;
  scenery: SceneryTheme;
  graphics: GraphicsPreset;
  adaptiveResolution: boolean;
  aiTargetSplitSec: number;
  maxHrBpm: number;
  startupDelaySec: StartupDelaySec;
  ghostSelection: string;
  simAutoRow: boolean;
  simTargetSplitSec: number;
  simTargetSpm: number;
  simDragFactor: number;
  coxswainVoice: boolean;
  coxswainVoicePack: CoxswainVoicePack;
}
