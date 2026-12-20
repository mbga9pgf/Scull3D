import * as THREE from 'three';
import { Concept2PM3Client } from '../pm3/pm3Client';
import { pace500mToSpeedMps, speedMpsToPace500m } from '../pm3/csafe';
import { RowingAudioEngine } from './audio';
import {
  type GhostRecording,
  LiveGhostRecorder,
  sampleGhostAtTime,
} from './ghostStore';
import { RowingShell3D, type ShellColors } from './rowingShell';
import {
  COMPETITION_DIFFICULTIES,
  TrainingSessionRunner,
  getTrainingProgramById,
} from './trainingPrograms';
import type {
  CameraMode,
  GPUInfoSnapshot,
  GameConfig,
  GameMode,
  GraphicsPreset,
  PM3Telemetry,
  RaceBoatStatus,
  RaceSummary,
  SceneryTheme,
  SplitRecord,
  StrokeState,
  TrainingHUDState,
} from './types';
import { RegattaWorld } from './world';

interface AIBoat {
  id: string;
  name: string;
  lane: number;
  color: string;
  shell: RowingShell3D;
  distanceM: number;
  speedMps: number;
  baseSplitSec: number;
  strategy: 'fast_start' | 'metronome' | 'late_kick';
  spm: number;
  cycleTimer: number;
  finished: boolean;
  finishTimeSec: number | null;
  isGhost: boolean;
  ghostStrokeState: StrokeState;
}

export interface EngineCallbacks {
  onHUDUpdate: (state: HUDFrameState) => void;
  onCountdownTick: (label: string | null, subtitle?: string) => void;
  onRaceFinished: (summary: RaceSummary) => void;
  onGhostRecorded?: (recording: GhostRecording) => void;
}

export interface HistorySample {
  tSec: number;
  value: number;
}

export interface HUDFrameState {
  telemetry: PM3Telemetry;
  raceDistanceM: number;
  targetDistanceM: number | null;
  distanceToGoM: number | null;
  distanceToGoIsEstimate: boolean;
  raceTimeSec: number;
  raceActive: boolean;
  mode: GameMode;
  standings: RaceBoatStatus[];
  playerRank: number;
  training: TrainingHUDState | null;
  hrHistory5m: HistorySample[];
  splitHistory5m: HistorySample[];
  fps: number;
  frameMs: number;
  pollHz: number;
  cameraMode: CameraMode;
  graphics: GraphicsPreset;
  scenery: SceneryTheme;
  gpuInfo: GPUInfoSnapshot;
}

const AI_PRESETS: Array<{
  id: string;
  name: string;
  lane: number;
  splitOffsetSec: number;
  strategy: AIBoat['strategy'];
  spmOffset: number;
  colors: ShellColors;
}> = [
  {
    id: 'ai_1',
    name: 'Henley Leander',
    lane: 1,
    splitOffsetSec: -2.0,
    strategy: 'fast_start',
    spmOffset: 2,
    colors: {
      hullPrimary: '#f1f5f9',
      hullStripe: '#e11d48',
      bladeAccent: '#e11d48',
      jerseyColor: '#be123c',
    },
  },
  {
    id: 'ai_2',
    name: 'Lucerne Club',
    lane: 3,
    splitOffsetSec: 0.3,
    strategy: 'metronome',
    spmOffset: 0,
    colors: {
      hullPrimary: '#0f172a',
      hullStripe: '#0284c7',
      bladeAccent: '#38bdf8',
      jerseyColor: '#0369a1',
    },
  },
  {
    id: 'ai_3',
    name: 'Cambridge Blue',
    lane: 4,
    splitOffsetSec: 2.8,
    strategy: 'late_kick',
    spmOffset: -1,
    colors: {
      hullPrimary: '#e2e8f0',
      hullStripe: '#10b981',
      bladeAccent: '#10b981',
      jerseyColor: '#047857',
    },
  },
];

export class RowingGameEngine {
  public readonly pm3: Concept2PM3Client;
  public readonly audio = new RowingAudioEngine();

  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly world: RegattaWorld;
  private readonly playerShell: RowingShell3D;
  private readonly aiBoats: AIBoat[] = [];
  private readonly callbacks: EngineCallbacks;
  private crashLogger: {
    captureException: (
      subsystem: 'webgl' | 'pm3_usb' | 'audio' | 'storage' | 'cloud_backup' | 'runtime',
      err: unknown,
      friendlyMsg: string,
      severity?: 'warning' | 'error' | 'fatal'
    ) => Promise<unknown>;
  } | null = null;
  private consecutiveFrameErrors = 0;

  public setCrashLogger(logger: RowingGameEngine['crashLogger']): void {
    this.crashLogger = logger;
  }

  private config: GameConfig;
  private cameraMode: CameraMode = 'chase';
  private rafId: number | null = null;
  private lastFrameTime = performance.now();
  private totalElapsedSec = 0;

  // GPU / DirectX 11 ANGLE telemetry & adaptive DPR scaling (tuned for GTX 1650 4GB + Ryzen 9 3900X)
  private gpuRendererName = 'WebGL2 GPU';
  private gpuVendorName = 'Unknown';
  private isDirectXAngle = false;
  private targetMaxDpr = 1.25;
  private activeDpr = 1.0;
  private adaptiveCheckAccum = 0;

  // Race & training state
  private raceState: 'menu' | 'countdown' | 'racing' | 'finished' = 'menu';
  private countdownRemaining = 0;
  private lastCountdownInt = -1;
  private raceTimeSec = 0;
  private raceDistanceM = 0;
  private prevRaceDistanceM = 0;
  private playerVisualSpeed = 0;
  private playerFinishTimeSec: number | null = null;
  private trainingRunner: TrainingSessionRunner | null = null;
  private latestTrainingHUD: TrainingHUDState | null = null;
  private coxswainEvalAccum = 0;

  // Hardware PM3 distance baseline
  private pm3BaseDistanceM: number | null = null;
  private lastPm3DistanceM = 0;

  // Binary Ghost recording & competitor replay
  private readonly ghostRecorder = new LiveGhostRecorder();
  private activeGhost: GhostRecording | null = null;
  private activeUserId = 'default';

  public setActiveGhost(ghost: GhostRecording | null): void {
    this.activeGhost = ghost;
  }

  public setActiveUserId(userId: string): void {
    this.activeUserId = userId;
  }

  public skipCountdownNow(): void {
    if (this.raceState === 'countdown') {
      this.countdownRemaining = 0.01;
    }
  }

  // Split & physiological stats tracking
  private splits: SplitRecord[] = [];
  private nextSplitMarkM = 500;
  private splitStartTime = 0;
  private splitWattSum = 0;
  private splitWattSamples = 0;
  private splitSpmSum = 0;
  private splitHrSum = 0;
  private splitHrSamples = 0;
  private totalWattSum = 0;
  private totalWattSamples = 0;
  private totalSpmSum = 0;
  private totalHrSum = 0;
  private totalHrSamples = 0;
  private peakWatts = 0;
  private peakHr = 0;
  private startStrokeCount = 0;

  // Rolling 5-minute (300s) HR & 500m Split history buffers (1 Hz)
  private hrHistory5m: HistorySample[] = [];
  private splitHistory5m: HistorySample[] = [];
  private historySampleAccum = 0.6;

  // Performance metrics
  private fpsFrames = 0;
  private fpsWindowStart = performance.now();
  private currentFps = 60;
  private smoothedFrameMs = 16.6;
  private hudEmitAccum = 0;

  // Reusable scratch vectors (zero per-frame heap allocations)
  private readonly _camDesiredPos = new THREE.Vector3();
  private readonly _camDesiredLook = new THREE.Vector3();
  private readonly _camCurrentLook = new THREE.Vector3(0, 1, -10);
  private readonly _portTip = new THREE.Vector3();
  private readonly _stbdTip = new THREE.Vector3();
  private readonly _bowTip = new THREE.Vector3();

  constructor(
    container: HTMLElement,
    pm3: Concept2PM3Client,
    initialConfig: GameConfig,
    callbacks: EngineCallbacks
  ) {
    this.container = container;
    this.pm3 = pm3;
    this.config = { ...initialConfig };
    this.callbacks = callbacks;

    // WebGL2 renderer tuned for Windows 10 DirectX 11 (ANGLE D3D11) + NVIDIA GTX 1650 (4GB VRAM)
    this.renderer = new THREE.WebGLRenderer({
      antialias: initialConfig.graphics !== 'performance',
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = initialConfig.graphics !== 'performance';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.container.appendChild(this.renderer.domElement);

    // Sympathetic GPU / DirectX driver reset recovery
    this.renderer.domElement.addEventListener('webglcontextlost', (ev) => {
      ev.preventDefault();
      void this.crashLogger?.captureException(
        'webgl',
        new Error('WebGL2 / DirectX graphics context lost'),
        'Graphics context was interrupted (e.g. display sleep or GPU driver reset). Your workout is preserved — Scull3D will recover automatically.',
        'error'
      );
    });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.applyGraphicsPreset('performance');
      this.handleResize();
    });

    this.detectGPUAndDirectXBackend();

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(56, 16 / 9, 0.2, 1600);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.world = new RegattaWorld(this.scene, initialConfig.scenery, initialConfig.graphics, maxAniso);

    // Player single scull in center lane 2
    this.playerShell = new RowingShell3D(
      {
        hullPrimary: '#fefefe',
        hullStripe: '#f59e0b',
        bladeAccent: '#f59e0b',
        jerseyColor: '#ea580c',
      },
      3
    );
    this.playerShell.root.position.set(RegattaWorld.getLaneX(2), 0, 0);
    this.scene.add(this.playerShell.root);

    // Spawn 3 AI competitor shells
    const diff = COMPETITION_DIFFICULTIES[initialConfig.difficulty];
    for (const preset of AI_PRESETS) {
      const shell = new RowingShell3D(preset.colors, preset.lane + 1);
      shell.root.position.set(RegattaWorld.getLaneX(preset.lane), 0, 0);
      this.scene.add(shell.root);
      this.aiBoats.push({
        id: preset.id,
        name: preset.name,
        lane: preset.lane,
        color: preset.colors.hullStripe,
        shell,
        distanceM: 0,
        speedMps: 0,
        baseSplitSec: initialConfig.aiTargetSplitSec + preset.splitOffsetSec,
        strategy: preset.strategy,
        spm: diff.spmBase + preset.spmOffset,
        cycleTimer: Math.random() * 2,
        finished: false,
        finishTimeSec: null,
        isGhost: false,
        ghostStrokeState: 'waiting_min_speed',
      });
    }

    this.applyGraphicsPreset(initialConfig.graphics);
    this.applySimulatorSettings();
    this.audio.setVoiceEnabled(initialConfig.coxswainVoice);
    this.audio.setVoicePack(initialConfig.coxswainVoicePack);
    this.handleResize();
    window.addEventListener('resize', this.handleResize);

    // Initial scenic camera framing
    this.camera.position.set(RegattaWorld.getLaneX(2) + 4.5, 3.1, 9.5);
    this._camCurrentLook.set(RegattaWorld.getLaneX(2), 0.7, -8);
    this.camera.lookAt(this._camCurrentLook);
  }

  private detectGPUAndDirectXBackend(): void {
    try {
      const gl = this.renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        this.gpuRendererName = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || 'WebGL2 GPU');
        this.gpuVendorName = String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || 'Unknown');
      } else {
        this.gpuRendererName = String(gl.getParameter(gl.RENDERER) || 'WebGL2 GPU');
      }
      this.isDirectXAngle = /Direct3D11|D3D11|ANGLE.*NVIDIA/i.test(this.gpuRendererName);
    } catch {
      this.gpuRendererName = 'WebGL2 GPU';
    }
  }

  public start(): void {
    if (this.rafId !== null) return;
    this.lastFrameTime = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  public dispose(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.handleResize);
    this.renderer.dispose();
  }

  public getConfig(): GameConfig {
    return { ...this.config };
  }

  public getRaceState(): 'menu' | 'countdown' | 'racing' | 'finished' {
    return this.raceState;
  }

  public updateConfig(partial: Partial<GameConfig>): void {
    const prevGraphics = this.config.graphics;
    const prevScenery = this.config.scenery;
    this.config = { ...this.config, ...partial };

    if (partial.graphics && partial.graphics !== prevGraphics) {
      this.applyGraphicsPreset(partial.graphics);
    }
    if (partial.scenery && partial.scenery !== prevScenery) {
      this.world.setTheme(partial.scenery);
    }
    if (partial.coxswainVoice !== undefined) {
      this.audio.setVoiceEnabled(partial.coxswainVoice);
    }
    if (partial.coxswainVoicePack !== undefined) {
      this.audio.setVoicePack(partial.coxswainVoicePack);
    }
    this.applySimulatorSettings();
    this.updateAITargetSplits();
  }

  private applySimulatorSettings(): void {
    this.pm3.simulator.autoRow = this.config.simAutoRow;
    this.pm3.simulator.targetSplitSec = this.config.simTargetSplitSec;
    this.pm3.simulator.targetSpm = this.config.simTargetSpm;
    this.pm3.simulator.dragFactor = this.config.simDragFactor;
  }

  private computeAISpmForSplit(splitSec: number, spmOffset: number): number {
    // Map split naturally: 1:40 (100s) -> ~33 s/m, 2:12 (132s) -> ~24 s/m, 3:40 (220s) -> ~17 s/m
    const base = THREE.MathUtils.clamp(33 - ((splitSec - 100) / 120) * 16, 16, 36);
    return Math.round(base + spmOffset);
  }

  private updateAITargetSplits(): void {
    for (let i = 0; i < this.aiBoats.length; i++) {
      const split = this.config.aiTargetSplitSec + AI_PRESETS[i].splitOffsetSec;
      this.aiBoats[i].baseSplitSec = split;
      this.aiBoats[i].spm = this.computeAISpmForSplit(split, AI_PRESETS[i].spmOffset);
    }
  }

  public applyGraphicsPreset(preset: GraphicsPreset): void {
    this.config.graphics = preset;
    // GTX 1650 (4GB VRAM, 128-bit bus) sweet spot: 1.25x DPR max on Balanced (DX11), 1.0x on Performance, 1.75x on High
    this.targetMaxDpr = preset === 'performance' ? 1.0 : preset === 'balanced' ? 1.25 : 1.75;
    this.activeDpr = Math.min(window.devicePixelRatio || 1, this.targetMaxDpr);
    this.renderer.setPixelRatio(this.activeDpr);
    this.renderer.shadowMap.enabled = preset !== 'performance';
    this.world.applyGraphicsPreset(preset);
    this.handleResize();
  }

  public cycleCamera(): CameraMode {
    const order: CameraMode[] = ['chase', 'cockpit', 'broadcast', 'drone'];
    const idx = (order.indexOf(this.cameraMode) + 1) % order.length;
    this.cameraMode = order[idx];
    return this.cameraMode;
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
  }

  public getTargetDistanceM(mode: GameMode = this.config.mode): number | null {
    if (mode === 'regatta_2000') return 2000;
    if (mode === 'sprint_500') return 500;
    return null;
  }

  public startSession(skipCountdown = false): void {
    const targetDist = this.getTargetDistanceM();
    this.world.setFinishDistance(targetDist);
    this.audio.resetRaceCallouts();
    this.ghostRecorder.reset();

    // Reset race metrics
    this.raceTimeSec = 0;
    this.raceDistanceM = 0;
    this.prevRaceDistanceM = 0;
    this.playerVisualSpeed = 0;
    this.playerFinishTimeSec = null;
    this.coxswainEvalAccum = 0;
    this.splits = [];
    this.nextSplitMarkM = 500;
    this.splitStartTime = 0;
    this.splitWattSum = 0;
    this.splitWattSamples = 0;
    this.splitSpmSum = 0;
    this.splitHrSum = 0;
    this.splitHrSamples = 0;
    this.totalWattSum = 0;
    this.totalWattSamples = 0;
    this.totalSpmSum = 0;
    this.totalHrSum = 0;
    this.totalHrSamples = 0;
    this.peakWatts = 0;
    this.peakHr = 0;
    this.hrHistory5m = [];
    this.splitHistory5m = [];
    this.historySampleAccum = 0.6;

    // Setup training programme runner if in Training Mode
    if (this.config.mode === 'training') {
      const prog = getTrainingProgramById(this.config.trainingProgramId);
      this.trainingRunner = new TrainingSessionRunner(prog);
      const firstBlock = this.trainingRunner.getCurrentBlock();
      this.latestTrainingHUD = {
        program: prog,
        blockIndex: 0,
        totalBlocks: prog.blocks.length,
        currentBlock: firstBlock,
        blockProgress: 0,
        blockRemainingText:
          firstBlock.targetKind === 'time'
            ? `${Math.floor(firstBlock.targetValue / 60)}:00 left`
            : `${firstBlock.targetValue} m left`,
        overallProgress: 0,
        spmInZone: 'ok',
        completed: false,
      };
    } else {
      this.trainingRunner = null;
      this.latestTrainingHUD = null;
    }

    // Reset simulator or capture physical PM3 distance baseline
    if (this.pm3.getMode() === 'simulator') {
      this.pm3.simulator.reset();
      this.pm3BaseDistanceM = 0;
      this.lastPm3DistanceM = 0;
      this.startStrokeCount = 0;
    } else {
      const cur = this.pm3.getTelemetry();
      this.pm3BaseDistanceM = cur.workDistanceM;
      this.lastPm3DistanceM = cur.workDistanceM;
      this.startStrokeCount = cur.strokeCount;
    }

    // Reset shell positions & replace Lane 3 competitor (aiBoats[1]) with Ghost when active!
    this.playerShell.root.position.set(RegattaWorld.getLaneX(2), 0, 0);
    const showAI = this.config.mode === 'regatta_2000' || this.config.mode === 'sprint_500';
    const diff = COMPETITION_DIFFICULTIES[this.config.difficulty];
    const hasGhost = this.activeGhost !== null;
    const ghostLabel = this.activeGhost
      ? `Ghost (${new Date(this.activeGhost.meta.timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })})`
      : 'Ghost';

    for (let i = 0; i < this.aiBoats.length; i++) {
      const ai = this.aiBoats[i];
      const preset = AI_PRESETS[i];
      const replaceWithGhost = hasGhost && i === 1; // Lane 3 right beside Player Lane 2
      ai.isGhost = replaceWithGhost;
      ai.ghostStrokeState = 'waiting_min_speed';
      ai.name = replaceWithGhost ? ghostLabel : preset.name;
      ai.color = replaceWithGhost ? '#22d3ee' : preset.colors.hullStripe;
      ai.shell.setGhostAppearance(replaceWithGhost);
      ai.shell.root.visible = replaceWithGhost ? true : showAI;
      ai.distanceM = 0;
      ai.speedMps = 0;
      ai.finished = false;
      ai.finishTimeSec = null;
      ai.baseSplitSec = this.config.aiTargetSplitSec + preset.splitOffsetSec;
      ai.spm = this.computeAISpmForSplit(ai.baseSplitSec, preset.spmOffset);
      ai.shell.root.position.set(RegattaWorld.getLaneX(ai.lane), 0, 0);
    }

    if (skipCountdown) {
      this.raceState = 'racing';
      this.callbacks.onCountdownTick(null);
      this.announceSessionStart();
    } else {
      const delaySec = this.config.startupDelaySec || 5;
      this.raceState = 'countdown';
      this.countdownRemaining = delaySec + 0.12;
      this.lastCountdownInt = delaySec + 1;
      const modeDesc =
        this.config.mode === 'training' && this.trainingRunner
          ? this.trainingRunner.program.name
          : this.config.mode === 'free_row'
            ? 'Free Row'
            : `${diff.label} division`;
      const delayClip = delaySec >= 30 ? 'cd_30' : delaySec >= 10 ? 'cd_10' : 'cd_5';
      this.audio.callout(
        `${delaySec} seconds to start for ${modeDesc} — head to the erg and strap in!`,
        'neutral',
        true,
        delayClip
      );
    }
  }

  private announceSessionStart(): void {
    if (this.trainingRunner) {
      const blk = this.trainingRunner.getCurrentBlock();
      this.audio.playIntervalChime();
      this.audio.callout(
        `${this.trainingRunner.program.name}: ${blk.label} — target ${blk.targetSpmMin}–${blk.targetSpmMax} s/m. ${blk.cue}`,
        'training',
        true,
        'go_train'
      );
    } else if (this.config.mode === 'free_row') {
      this.audio.callout(
        this.activeGhost
          ? 'Go! Your Ghost boat is alongside in Lane 3 — match or beat your previous row!'
          : 'And away we go! Calm water ahead — settle into a long, silky sculling rhythm.',
        'neutral',
        true,
        this.activeGhost ? 'go_ghost' : 'go_free'
      );
    } else {
      this.audio.callout(
        this.activeGhost
          ? 'Go! Your Ghost is right beside you in Lane 3 — chase yourself down!'
          : 'Go! Drive! Ten explosive strokes off the stake boat — get that hull flying!',
        'push',
        true,
        this.activeGhost ? 'go_ghost' : 'go_race'
      );
    }
  }

  public pauseToMenu(): void {
    this.raceState = 'menu';
    this.callbacks.onCountdownTick(null);
  }

  private handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  };

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);

    try {
      const rawDt = (now - this.lastFrameTime) / 1000;
      this.lastFrameTime = now;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.06);
      this.totalElapsedSec += dt;

      // Track FPS & frame time
      this.smoothedFrameMs = this.smoothedFrameMs * 0.92 + rawDt * 1000 * 0.08;
      this.fpsFrames++;
      if (now - this.fpsWindowStart >= 500) {
        this.currentFps = Math.round((this.fpsFrames * 1000) / (now - this.fpsWindowStart));
        this.fpsFrames = 0;
        this.fpsWindowStart = now;
      }

      // Adaptive Dynamic Resolution Scaling for locked 60+ FPS on GTX 1650 (only active on hardware GPUs >=18 FPS)
      if (this.config.adaptiveResolution && this.currentFps >= 18) {
        this.adaptiveCheckAccum += dt;
        if (this.adaptiveCheckAccum >= 1.5) {
          this.adaptiveCheckAccum = 0;
          const maxDpr = Math.min(window.devicePixelRatio || 1, this.targetMaxDpr);
          if (this.smoothedFrameMs > 18.5 && this.activeDpr > 0.78) {
            this.activeDpr = Math.max(0.75, +(this.activeDpr - 0.1).toFixed(2));
            this.renderer.setPixelRatio(this.activeDpr);
          } else if (this.smoothedFrameMs < 13.0 && this.activeDpr < maxDpr) {
            this.activeDpr = Math.min(maxDpr, +(this.activeDpr + 0.08).toFixed(2));
            this.renderer.setPixelRatio(this.activeDpr);
          }
        }
      }

      const activeWorkout = this.raceState === 'racing';

      // In Training Mode with Auto-Pace Demo Simulator, automatically pace simulator to the active training block!
      if (
        activeWorkout &&
        this.trainingRunner &&
        this.pm3.getMode() === 'simulator' &&
        this.config.simAutoRow
      ) {
        const blk = this.trainingRunner.getCurrentBlock();
        this.pm3.simulator.targetSplitSec = blk.targetSplitSec;
        this.pm3.simulator.targetSpm = Math.round((blk.targetSpmMin + blk.targetSpmMax) * 0.5);
      }

      const telemetry = this.pm3.tick(dt, activeWorkout);

      this.updateRaceLogic(dt, telemetry);
      this.updateBoatsAndVisuals(dt, telemetry);
      this.updateCamera(dt);

      this.world.update(dt, this.totalElapsedSec, this.playerShell.root.position, this.playerVisualSpeed);
      this.audio.updateHullWater(this.playerVisualSpeed);

      this.renderer.render(this.scene, this.camera);
      this.consecutiveFrameErrors = 0;

      // Throttle DOM HUD updates to ~20 Hz so Ryzen 9 3900X main thread stays feather-light
      this.hudEmitAccum += dt;
      if (this.hudEmitAccum >= 0.05) {
        this.hudEmitAccum = 0;
        this.emitHUD(telemetry);
      }
    } catch (err) {
      this.consecutiveFrameErrors++;
      if (this.consecutiveFrameErrors === 1 || this.consecutiveFrameErrors === 5) {
        if (this.consecutiveFrameErrors === 5 && this.config.graphics !== 'performance') {
          this.applyGraphicsPreset('performance');
        }
        void this.crashLogger?.captureException(
          'webgl',
          err,
          'A graphics frame hiccup was safely caught. Scull3D kept your workout running and logged the error.',
          this.consecutiveFrameErrors >= 5 ? 'error' : 'warning'
        );
      }
    }
  };

  private updateRaceLogic(dt: number, telemetry: PM3Telemetry): void {
    if (this.raceState === 'countdown') {
      this.countdownRemaining -= dt;
      const ceilVal = Math.ceil(this.countdownRemaining);
      if (ceilVal !== this.lastCountdownInt && ceilVal >= 1) {
        this.lastCountdownInt = ceilVal;
        const subtitle =
          ceilVal > 3
            ? 'GET STRAPPED IN & HANDS ON THE HANDLE'
            : ceilVal === 3
              ? 'SIT READY...'
              : ceilVal === 2
                ? 'ATTENTION...'
                : 'GET SET!';
        this.callbacks.onCountdownTick(String(ceilVal), subtitle);

        if (ceilVal <= 3 || ceilVal === 5 || ceilVal === 10) {
          this.audio.playCountdownTone(false);
        }
        if (ceilVal === 10 && this.config.startupDelaySec >= 30) {
          this.audio.callout(
            'Ten seconds! Feet locked in, hands on the handle — eyes down the course!',
            'neutral',
            true,
            'cd_10'
          );
        } else if (ceilVal === 5 && this.config.startupDelaySec >= 10) {
          this.audio.callout(
            'Five seconds! Sit ready at the catch — attention!',
            'push',
            true,
            'cd_5'
          );
        }
      }
      if (this.countdownRemaining <= 0) {
        // Re-anchor PM3 baseline at the exact start horn so strapping in never causes a false start
        if (this.pm3.getMode() !== 'simulator') {
          this.pm3BaseDistanceM = telemetry.workDistanceM;
          this.lastPm3DistanceM = telemetry.workDistanceM;
          this.startStrokeCount = telemetry.strokeCount;
        }
        this.raceState = 'racing';
        this.callbacks.onCountdownTick('ROW!', 'GO!');
        this.audio.playCountdownTone(true);
        this.announceSessionStart();
        window.setTimeout(() => {
          if (this.raceState === 'racing') {
            this.callbacks.onCountdownTick(null);
          }
        }, 750);
      }
      return;
    }

    if (this.raceState !== 'racing') {
      this.playerVisualSpeed = THREE.MathUtils.lerp(this.playerVisualSpeed, 0, Math.min(1, dt * 1.8));
      return;
    }

    const targetSpeed = telemetry.speedMps;
    this.playerVisualSpeed = THREE.MathUtils.lerp(
      this.playerVisualSpeed,
      targetSpeed,
      Math.min(1, dt * 6.5)
    );

    this.prevRaceDistanceM = this.raceDistanceM;

    if (this.pm3.getMode() !== 'simulator') {
      if (this.pm3BaseDistanceM === null) {
        this.pm3BaseDistanceM = telemetry.workDistanceM;
      }
      if (telemetry.workDistanceM < this.lastPm3DistanceM - 2) {
        // PM3 workout was reset mid-session; re-anchor without losing Scull3D progress
        this.pm3BaseDistanceM = telemetry.workDistanceM - this.raceDistanceM;
      }
      this.lastPm3DistanceM = telemetry.workDistanceM;
      const pm3DeltaDist = Math.max(0, telemetry.workDistanceM - this.pm3BaseDistanceM);
      const predictedDist = this.raceDistanceM + this.playerVisualSpeed * dt;
      if (pm3DeltaDist > 0.05) {
        const targetDist = Math.max(this.raceDistanceM, pm3DeltaDist);
        this.raceDistanceM = THREE.MathUtils.lerp(predictedDist, targetDist, Math.min(1, dt * 4.0));
      } else {
        this.raceDistanceM = predictedDist;
      }
    } else {
      this.raceDistanceM += this.playerVisualSpeed * dt;
    }

    const deltaDistM = Math.max(0, this.raceDistanceM - this.prevRaceDistanceM);

    const isFree = this.config.mode === 'free_row';
    if (!isFree || this.playerVisualSpeed > 0.15) {
      this.raceTimeSec += dt;
    }

    // Record live 2 Hz Ghost track for binary .s3dg persistence
    if (this.raceTimeSec > 0 || this.raceDistanceM > 0.05) {
      this.ghostRecorder.pushFrame(
        dt,
        this.raceDistanceM,
        this.playerVisualSpeed,
        telemetry.strokeRate,
        telemetry.strokeState
      );
    }

    // Accumulate watts, SPM, and Heart Rate statistics
    if (telemetry.watts > 5) {
      this.splitWattSum += telemetry.watts;
      this.splitSpmSum += telemetry.strokeRate;
      this.splitWattSamples++;
      this.totalWattSum += telemetry.watts;
      this.totalSpmSum += telemetry.strokeRate;
      this.totalWattSamples++;
      if (telemetry.watts > this.peakWatts) this.peakWatts = telemetry.watts;
    }
    if (telemetry.heartRate >= 35 && telemetry.heartRate <= 235) {
      this.splitHrSum += telemetry.heartRate;
      this.splitHrSamples++;
      this.totalHrSum += telemetry.heartRate;
      this.totalHrSamples++;
      if (telemetry.heartRate > this.peakHr) this.peakHr = telemetry.heartRate;
    }

    // Record rolling 5-minute (300s) HR & Split history samples at 1 Hz
    this.historySampleAccum += dt;
    if (this.historySampleAccum >= 1.0) {
      this.historySampleAccum -= 1.0;
      const tSec = this.raceTimeSec;
      const cutoff = tSec - 300;
      if (telemetry.heartRate >= 35 && telemetry.heartRate <= 235) {
        this.hrHistory5m.push({ tSec, value: Math.round(telemetry.heartRate) });
        while (this.hrHistory5m.length > 0 && this.hrHistory5m[0].tSec < cutoff) {
          this.hrHistory5m.shift();
        }
      }
      if (telemetry.pace500mSec > 40 && telemetry.pace500mSec < 600) {
        this.splitHistory5m.push({ tSec, value: telemetry.pace500mSec });
        while (this.splitHistory5m.length > 0 && this.splitHistory5m[0].tSec < cutoff) {
          this.splitHistory5m.shift();
        }
      }
    }

    // Record 500m splits
    while (this.raceDistanceM >= this.nextSplitMarkM) {
      const splitDuration = this.raceTimeSec - this.splitStartTime;
      this.splits.push({
        splitIndex: this.splits.length + 1,
        distanceM: this.nextSplitMarkM,
        timeSec: this.raceTimeSec,
        split500mSec: splitDuration,
        avgWatts:
          this.splitWattSamples > 0 ? Math.round(this.splitWattSum / this.splitWattSamples) : 0,
        avgSpm:
          this.splitWattSamples > 0 ? Math.round(this.splitSpmSum / this.splitWattSamples) : 0,
        avgHr:
          this.splitHrSamples > 0 ? Math.round(this.splitHrSum / this.splitHrSamples) : 0,
      });
      this.splitStartTime = this.raceTimeSec;
      this.splitWattSum = 0;
      this.splitSpmSum = 0;
      this.splitWattSamples = 0;
      this.splitHrSum = 0;
      this.splitHrSamples = 0;
      this.nextSplitMarkM += 500;
    }

    // Update Ghost boat (in Lane 3) in ALL modes when active
    const targetDist = this.getTargetDistanceM();
    if (this.activeGhost) {
      const ghostBoat = this.aiBoats.find((b) => b.isGhost);
      if (ghostBoat) {
        const sample = sampleGhostAtTime(this.activeGhost, this.raceTimeSec);
        ghostBoat.distanceM = sample.distanceM;
        ghostBoat.speedMps = sample.speedMps;
        ghostBoat.spm = sample.spm || 22;
        ghostBoat.ghostStrokeState = sample.strokeState;
        if (targetDist !== null && ghostBoat.distanceM >= targetDist && !ghostBoat.finished) {
          ghostBoat.finished = true;
          ghostBoat.finishTimeSec = this.raceTimeSec;
        }
      }
    }

    // Structured Training Mode progression
    if (this.trainingRunner) {
      const stepRes = this.trainingRunner.step(dt, deltaDistM, telemetry.strokeRate);
      this.latestTrainingHUD = stepRes.hud;

      if (stepRes.blockChanged) {
        const blk = stepRes.hud.currentBlock;
        this.audio.playIntervalChime();
        const prefix =
          blk.type === 'rest'
            ? `Easy paddle! ${blk.label}.`
            : blk.type === 'sprint'
              ? `Sprint block! ${blk.label} — lift to ${blk.targetSpmMin}–${blk.targetSpmMax} s/m!`
              : `Next block: ${blk.label} — target ${blk.targetSpmMin}–${blk.targetSpmMax} s/m.`;
        const blockClip = this.audio.pickTrainingBlockClip(blk.type);
        this.audio.callout(
          `${prefix} ${blk.cue}`,
          blk.type === 'sprint' ? 'push' : 'training',
          true,
          blockClip
        );
      }

      if (stepRes.completedNow) {
        this.raceState = 'finished';
        this.audio.playFinishHorn();
        this.audio.callout(
          `Programme complete! Outstanding effort finishing ${this.trainingRunner.program.name} — you smashed it!`,
          'lead',
          true,
          'finish_train'
        );
        const summary = this.buildRaceSummary(telemetry, Math.round(this.raceDistanceM));
        this.emitGhostRecording(summary);
        this.callbacks.onRaceFinished(summary);
      }
      return;
    }

    // Competition Mode AI boats (2000m Regatta & 500m Sprint)
    if (targetDist !== null) {
      const diff = COMPETITION_DIFFICULTIES[this.config.difficulty];
      for (const ai of this.aiBoats) {
        if (ai.isGhost) continue; // Ghost boat already updated directly from recorded binary samples
        if (ai.finished) {
          ai.speedMps = THREE.MathUtils.lerp(ai.speedMps, 0.8, Math.min(1, dt * 1.2));
          ai.distanceM += ai.speedMps * dt;
          continue;
        }
        const progress = Math.min(1, ai.distanceM / targetDist);
        let strategyFactor = 1.0;
        if (ai.strategy === 'fast_start') {
          strategyFactor =
            progress < 0.25
              ? 1.0 + 0.045 * diff.aggression
              : progress > 0.78
                ? 1.0 - 0.02 * diff.aggression
                : 0.996;
        } else if (ai.strategy === 'late_kick') {
          strategyFactor =
            progress < 0.3
              ? 0.98
              : progress > 0.72
                ? 1.0 + 0.055 * diff.aggression
                : 1.0;
        } else {
          strategyFactor = 1.0 + Math.sin(progress * Math.PI * 4) * 0.015 * diff.aggression;
        }

        const aiTargetSpeed = pace500mToSpeedMps(ai.baseSplitSec) * strategyFactor;
        const cycleSec = 60 / ai.spm;
        ai.cycleTimer = (ai.cycleTimer + dt) % cycleSec;
        const phaseNorm = ai.cycleTimer / cycleSec;
        const surge = phaseNorm < 0.36 ? 1.06 : 0.96;

        ai.speedMps = THREE.MathUtils.lerp(
          ai.speedMps,
          aiTargetSpeed * surge,
          Math.min(1, dt * 3.5)
        );
        ai.distanceM += ai.speedMps * dt;

        if (ai.distanceM >= targetDist && !ai.finished) {
          ai.finished = true;
          ai.finishTimeSec = this.raceTimeSec;
        }
      }

      // Dynamic Coxswain / Coach race situation evaluation (~every 1.0s)
      this.coxswainEvalAccum += dt;
      if (this.coxswainEvalAccum >= 1.0) {
        this.coxswainEvalAccum = 0;
        const standings = this.buildStandings(telemetry);
        const rank = Math.max(1, standings.findIndex((s) => s.isPlayer) + 1);
        let closestRival = this.aiBoats[0];
        let minAbsGap = Infinity;
        for (const ai of this.aiBoats) {
          const absGap = Math.abs(ai.distanceM - this.raceDistanceM);
          if (absGap < minAbsGap) {
            minAbsGap = absGap;
            closestRival = ai;
          }
        }
        const signedGap = closestRival.distanceM - this.raceDistanceM;
        this.audio.evaluateRaceSituation(
          this.raceTimeSec,
          this.raceDistanceM,
          targetDist,
          rank,
          signedGap,
          closestRival.name
        );
      }

      // Player finishes race
      if (this.raceDistanceM >= targetDist) {
        this.raceDistanceM = targetDist;
        this.playerFinishTimeSec = this.raceTimeSec;
        this.raceState = 'finished';
        this.audio.playFinishHorn();
        const summary = this.buildRaceSummary(telemetry, targetDist);
        this.audio.callout(
          summary.rank === 1
            ? 'Boom! Across the line in FIRST PLACE — what an absolutely magnificent row!'
            : `Across the line in position ${summary.rank}! Brilliant grit and heart all the way down the course!`,
          'lead',
          true,
          summary.rank === 1 ? 'finish_win' : 'finish_race'
        );
        this.emitGhostRecording(summary);
        this.callbacks.onRaceFinished(summary);
      }
    }
  }

  private emitGhostRecording(summary: RaceSummary): void {
    const rec = this.ghostRecorder.finalize({
      userId: this.activeUserId,
      mode: summary.mode,
      title: summary.title,
      targetDistanceM: summary.targetDistanceM,
      totalDistanceM: summary.totalDistanceM,
      totalTimeSec: summary.totalTimeSec,
      avgPace500mSec: summary.avgPace500mSec,
      avgWatts: summary.avgWatts,
      avgSpm: summary.avgSpm,
    });
    if (rec && this.callbacks.onGhostRecorded) {
      this.callbacks.onGhostRecorded(rec);
    }
  }

  private updateBoatsAndVisuals(dt: number, telemetry: PM3Telemetry): void {
    // Seamlessly loop the scenic 2000m Alpine valley during Free Row or long Training workouts
    const wrapsCourse = this.config.mode === 'free_row' || this.config.mode === 'training';
    const visualDistPlayer = wrapsCourse ? this.raceDistanceM % 1900 : this.raceDistanceM;
    this.playerShell.root.position.z = -visualDistPlayer;

    const anim = this.playerShell.updateAnimation(
      dt,
      telemetry.strokeState,
      telemetry.strokeRate,
      this.playerVisualSpeed,
      telemetry.watts,
      this.totalElapsedSec
    );

    // Rich dual-layer splashes + expanding oar puddles in the water shader
    if (anim.catchTriggered && (telemetry.watts > 15 || this.playerVisualSpeed > 0.7)) {
      this.playerShell.getBladeTipWorldPositions(this._portTip, this._stbdTip);
      const intensity = Math.min(1.5, Math.max(0.65, telemetry.watts / 215));
      this.world.splashes.emitBurst(this._portTip, 18, this.playerVisualSpeed * 0.35, intensity, 0.35);
      this.world.splashes.emitBurst(this._stbdTip, 18, this.playerVisualSpeed * 0.35, intensity, 0.35);
      this.world.splashes.spawnOarPuddle(this._portTip, intensity);
      this.world.splashes.spawnOarPuddle(this._stbdTip, intensity);
      this.audio.playOarSplash(intensity);
    } else if (anim.isDriving && Math.random() < 0.55 && this.playerVisualSpeed > 1.1) {
      this.playerShell.getBladeTipWorldPositions(this._portTip, this._stbdTip);
      this.world.splashes.emitBurst(this._portTip, 4, this.playerVisualSpeed * 0.22, 0.65, 0.5);
      this.world.splashes.emitBurst(this._stbdTip, 4, this.playerVisualSpeed * 0.22, 0.65, 0.5);
    }

    if (this.playerVisualSpeed > 3.0 && Math.random() < 0.45) {
      this.playerShell.getBowWorldPosition(this._bowTip);
      this.world.splashes.emitBurst(this._bowTip, 2, this.playerVisualSpeed * 0.16, 0.45, 0.6);
    }

    // Update AI & Ghost shells
    for (const ai of this.aiBoats) {
      if (!ai.shell.root.visible) continue;
      const visualDistAi = wrapsCourse ? ai.distanceM % 1900 : ai.distanceM;
      ai.shell.root.position.z = -visualDistAi;

      let aiStrokeState: StrokeState;
      if (this.raceState !== 'racing') {
        aiStrokeState = 'waiting_min_speed';
      } else if (ai.isGhost) {
        aiStrokeState = ai.ghostStrokeState;
      } else {
        const cycleSec = 60 / Math.max(14, ai.spm);
        const pNorm = ai.cycleTimer / cycleSec;
        aiStrokeState =
          pNorm < 0.35 ? 'driving' : pNorm < 0.42 ? 'dwelling' : 'recovery';
      }
      ai.shell.updateAnimation(dt, aiStrokeState, ai.spm, ai.speedMps, 240, this.totalElapsedSec);
    }
  }

  private updateCamera(dt: number): void {
    const px = this.playerShell.root.position.x;
    const pz = this.playerShell.root.position.z;

    if (this.raceState === 'menu') {
      const angle = Math.sin(this.totalElapsedSec * 0.22) * 0.52;
      this._camDesiredPos.set(px + Math.sin(angle) * 7.5 + 3.2, 2.85, pz + Math.cos(angle) * 8.2);
      this._camDesiredLook.set(px, 0.75, pz - 4.5);
    } else if (this.cameraMode === 'chase') {
      this._camDesiredPos.set(px, 2.55, pz + 7.2);
      this._camDesiredLook.set(px, 0.9, pz - 20.0);
    } else if (this.cameraMode === 'cockpit') {
      this._camDesiredPos.set(px, 1.38, pz - 0.85);
      this._camDesiredLook.set(px, 1.0, pz - 36.0);
    } else if (this.cameraMode === 'broadcast') {
      this._camDesiredPos.set(px + 13.5, 3.0, pz - 2.5);
      this._camDesiredLook.set(px, 0.75, pz - 3.5);
    } else {
      // Direct top-down Drone camera locked dead-center above the player's boat
      // Tiny +0.01 Z offset prevents lookAt gimbal lock while keeping bow (-Z) oriented straight up
      this._camDesiredPos.set(px, 28.0, pz + 0.01);
      this._camDesiredLook.set(px, 0.0, pz);
    }

    const smooth = Math.min(1, dt * (this.cameraMode === 'drone' ? 14.0 : 6.0));
    this.camera.position.lerp(this._camDesiredPos, smooth);
    this._camCurrentLook.lerp(this._camDesiredLook, smooth);
    this.camera.lookAt(this._camCurrentLook);

    const targetFov =
      this.cameraMode === 'cockpit'
        ? 64 + Math.min(6, this.playerVisualSpeed * 0.9)
        : this.cameraMode === 'drone'
          ? 52
          : 54 + Math.min(5, this.playerVisualSpeed * 0.7);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 3));
      this.camera.updateProjectionMatrix();
    }
  }

  private buildStandings(telemetry: PM3Telemetry): RaceBoatStatus[] {
    const list: RaceBoatStatus[] = [
      {
        id: 'player',
        name: 'You (PM3)',
        lane: 2,
        isPlayer: true,
        color: '#f59e0b',
        distanceM: this.raceDistanceM,
        speedMps: this.playerVisualSpeed,
        pace500mSec: telemetry.pace500mSec,
        strokeRate: telemetry.strokeRate,
        finished: this.playerFinishTimeSec !== null,
        finishTimeSec: this.playerFinishTimeSec,
      },
    ];

    const isComp = this.config.mode === 'regatta_2000' || this.config.mode === 'sprint_500';
    for (const ai of this.aiBoats) {
      if (!isComp && !ai.isGhost) continue;
      if (!ai.shell.root.visible) continue;
      list.push({
        id: ai.id,
        name: ai.name,
        lane: ai.lane,
        isPlayer: false,
        isGhost: ai.isGhost,
        color: ai.color,
        distanceM: ai.distanceM,
        speedMps: ai.speedMps,
        pace500mSec: speedMpsToPace500m(ai.speedMps),
        strokeRate: ai.spm,
        finished: ai.finished,
        finishTimeSec: ai.finishTimeSec,
      });
    }

    list.sort((a, b) => {
      if (a.finished && b.finished && a.finishTimeSec !== null && b.finishTimeSec !== null) {
        return a.finishTimeSec - b.finishTimeSec;
      }
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      return b.distanceM - a.distanceM;
    });

    return list;
  }

  private buildRaceSummary(telemetry: PM3Telemetry, targetDist: number): RaceSummary {
    const standings = this.buildStandings(telemetry);
    const rank = Math.max(1, standings.findIndex((s) => s.isPlayer) + 1);
    const avgPace500mSec =
      this.raceDistanceM > 1 ? (this.raceTimeSec / this.raceDistanceM) * 500 : 0;

    const avgHr =
      this.totalHrSamples > 0
        ? Math.round(this.totalHrSum / this.totalHrSamples)
        : telemetry.pm3AvgHeartRate ?? 0;

    let title = '2000m Regatta';
    if (this.config.mode === 'sprint_500') {
      title = `500m Sprint (${COMPETITION_DIFFICULTIES[this.config.difficulty].label})`;
    } else if (this.config.mode === 'regatta_2000') {
      title = `2000m Regatta (${COMPETITION_DIFFICULTIES[this.config.difficulty].label})`;
    } else if (this.trainingRunner) {
      title = `${this.trainingRunner.program.code}: ${this.trainingRunner.program.name}`;
    }

    return {
      mode: this.config.mode,
      title,
      targetDistanceM: targetDist,
      totalTimeSec: this.raceTimeSec,
      totalDistanceM: this.raceDistanceM,
      avgPace500mSec,
      avgWatts:
        this.totalWattSamples > 0 ? Math.round(this.totalWattSum / this.totalWattSamples) : 0,
      peakWatts: Math.round(this.peakWatts),
      avgSpm:
        this.totalWattSamples > 0 ? Math.round(this.totalSpmSum / this.totalWattSamples) : 0,
      avgHr,
      peakHr: Math.round(this.peakHr),
      totalStrokes: Math.max(0, telemetry.strokeCount - this.startStrokeCount),
      rank,
      totalBoats: standings.length,
      splits: [...this.splits],
      standings,
      trainingProgramId: this.trainingRunner?.program.id,
    };
  }

  /**
   * Manually finish and return a summary for Free Row or an in-progress session so the user
   * can save their meters & Ghost track to their logbook at any time.
   */
  public endAndCaptureSummary(): RaceSummary | null {
    if (this.raceDistanceM < 10 && this.raceTimeSec < 5) return null;
    const telemetry = this.pm3.getTelemetry();
    const targetDist = this.getTargetDistanceM() ?? Math.round(this.raceDistanceM);
    this.raceState = 'finished';
    const summary = this.buildRaceSummary(telemetry, targetDist);
    if (this.config.mode === 'free_row') {
      summary.title = `Free Row (${Math.round(this.raceDistanceM).toLocaleString()}m)`;
    }
    this.emitGhostRecording(summary);
    return summary;
  }

  private emitHUD(telemetry: PM3Telemetry): void {
    const standings = this.buildStandings(telemetry);
    const playerRank = Math.max(1, standings.findIndex((s) => s.isPlayer) + 1);
    const targetDistanceM = this.getTargetDistanceM();

    let distanceToGoM: number | null = null;
    let distanceToGoIsEstimate = false;
    if (targetDistanceM !== null) {
      distanceToGoM = Math.max(0, targetDistanceM - this.raceDistanceM);
    } else if (this.trainingRunner) {
      const rem = this.trainingRunner.getRemainingDistanceMeters();
      distanceToGoM = rem.meters;
      distanceToGoIsEstimate = rem.isEstimate;
    }

    this.callbacks.onHUDUpdate({
      telemetry,
      raceDistanceM: this.raceDistanceM,
      targetDistanceM,
      distanceToGoM,
      distanceToGoIsEstimate,
      raceTimeSec: this.raceTimeSec,
      raceActive: this.raceState === 'racing',
      mode: this.config.mode,
      standings,
      playerRank,
      training: this.latestTrainingHUD,
      hrHistory5m: this.hrHistory5m,
      splitHistory5m: this.splitHistory5m,
      fps: this.currentFps,
      frameMs: this.smoothedFrameMs,
      pollHz: this.pm3.getPollHz(),
      cameraMode: this.cameraMode,
      graphics: this.config.graphics,
      scenery: this.config.scenery,
      gpuInfo: {
        renderer: this.gpuRendererName,
        vendor: this.gpuVendorName,
        isDirectXAngle: this.isDirectXAngle,
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        pixelRatio: this.activeDpr,
      },
    });
  }
}
