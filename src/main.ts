import './styles.css';
import { RowingGameEngine, type HUDFrameState, type HistorySample } from './game/engine';
import { GhostStore } from './game/ghostStore';
import {
  COMPETITION_DIFFICULTIES,
  getProgramsByTier,
  getTrainingProgramById,
} from './game/trainingPrograms';
import type {
  CompetitionDifficulty,
  CoxswainVoicePack,
  GameConfig,
  GameMode,
  GraphicsPreset,
  PM3DiagnosticEvent,
  RaceSummary,
  SceneryTheme,
  StartupDelaySec,
  TrainingTier,
} from './game/types';
import { type HistoryPeriod, UserHistoryStore } from './game/userStore';
import { CrashLogger, type CrashLogEntry } from './game/crashLogger';
import { CloudBackupManager } from './game/cloudBackup';
import { computeHeartRateZone, pace500mToSpeedMps, speedMpsToWatts } from './pm3/csafe';
import { Concept2PM3Client } from './pm3/pm3Client';

const STARTUP_DELAY_STORAGE_KEY = 'scull3d_startup_delay_sec_v1';
const VOICE_PACK_STORAGE_KEY = 'scull3d_voice_pack_v1';

function loadSavedStartupDelay(): StartupDelaySec {
  try {
    const raw = Number(localStorage.getItem(STARTUP_DELAY_STORAGE_KEY));
    if (raw === 5 || raw === 10 || raw === 30) return raw;
  } catch {
    // Ignore storage errors
  }
  return 5;
}

function loadSavedVoicePack(): CoxswainVoicePack {
  try {
    const raw = localStorage.getItem(VOICE_PACK_STORAGE_KEY);
    if (raw === 'ryan' || raw === 'sonia') return raw;
  } catch {
    // Ignore storage errors
  }
  return 'sonia';
}

// Formatting helpers
function formatSplit(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 10 || sec > 900) return '--:--.-';
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${mins}:${rem.toFixed(1).padStart(4, '0')}`;
}

function formatSplitShort(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 10 || sec > 900) return '--:--';
  const mins = Math.floor(sec / 60);
  const rem = Math.round(sec - mins * 60);
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function formatClock(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${mins}:${rem.toFixed(1).padStart(4, '0')}`;
}

function formatDurationHm(totalSec: number): string {
  const rounded = Math.max(0, Math.round(totalSec));
  const hrs = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function ordinal(rank: number): string {
  if (rank === 1) return '1st';
  if (rank === 2) return '2nd';
  if (rank === 3) return '3rd';
  return `${rank}th`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Persistent User Profile Store, Binary Ghost Store, Crash Logger & Google Drive Backup Manager
const crashLogger = new CrashLogger();
crashLogger.installGlobalHandlers();
const cloudBackup = new CloudBackupManager(crashLogger);
const userStore = new UserHistoryStore();
const ghostStore = new GhostStore();
ghostStore.setCloudSync(
  (binary) => cloudBackup.uploadGhostArchiveToDriveAPI(binary),
  () => cloudBackup.downloadGhostArchiveFromDriveAPI()
);

// DOM References
const elCanvasContainer = document.getElementById('canvas-container')!;
const elCountdownOverlay = document.getElementById('countdown-overlay')!;
const elCountdownText = document.getElementById('countdown-text')!;
const elCountdownSubtitle = document.getElementById('countdown-subtitle')!;
const elBtnSkipCountdown = document.getElementById('btn-skip-countdown')!;
const elCoxBanner = document.getElementById('coxswain-banner')!;
const elCoxText = document.getElementById('coxswain-text')!;
const elHudTop = document.getElementById('hud-top')!;
const elHudBottom = document.getElementById('hud-bottom')!;
const elLauncherModal = document.getElementById('launcher-modal')!;
const elHistoryModal = document.getElementById('history-modal')!;
const elSummaryModal = document.getElementById('summary-modal')!;
const elDiagDrawer = document.getElementById('diag-drawer')!;

// Top HUD
const elHudSourceBadge = document.getElementById('hud-source-badge')!;
const elHudSourceLabel = document.getElementById('hud-source-label')!;
const elHudPollRate = document.getElementById('hud-poll-rate')!;
const elHudActiveUser = document.getElementById('hud-active-user')!;
const elRadarPanel = document.getElementById('race-radar-panel')!;
const elHudRank = document.getElementById('hud-rank-label')!;
const elHudRemaining = document.getElementById('hud-remaining-label')!;
const elRadarLanes = document.getElementById('radar-lanes')!;

// Training HUD (Left Block Card + Top-Center 70% Translucent Target Banner)
const elTrainingHudPanel = document.getElementById('training-hud-panel')!;
const elTrCodeBadge = document.getElementById('tr-code-badge')!;
const elTrProgName = document.getElementById('tr-prog-name')!;
const elTrBlockCount = document.getElementById('tr-block-count')!;
const elTrBlockLabel = document.getElementById('tr-block-label')!;
const elTrBlockRem = document.getElementById('tr-block-rem')!;
const elTrProgressFill = document.getElementById('tr-progress-fill')!;
const elTrTargetSpm = document.getElementById('tr-target-spm')!;
const elTrTargetHr = document.getElementById('tr-target-hr')!;
const elTrTargetSplit = document.getElementById('tr-target-split')!;
const elTrCueText = document.getElementById('tr-cue-text')!;

const elTrainingTargetBanner = document.getElementById('training-target-banner')!;
const elTbTargetSplitVal = document.getElementById('tb-target-split-val')!;
const elTbTargetWattsVal = document.getElementById('tb-target-watts-val')!;
const elTbTargetDur = document.getElementById('tb-target-dur')!;
const elTbBarFill = document.getElementById('tb-bar-fill')!;
const elTbBarRem = document.getElementById('tb-bar-rem')!;
const elTbLiveSplit = document.getElementById('tb-live-split')!;
const elTbLiveWatts = document.getElementById('tb-live-watts')!;
const elTbTargetWattsInline = document.getElementById('tb-target-watts-inline')!;
const elTbHrVal = document.getElementById('tb-hr-val')!;
const elTbSpmVal = document.getElementById('tb-spm-val')!;

const elHudCameraLabel = document.getElementById('hud-camera-label')!;
const elHudAudioLabel = document.getElementById('hud-audio-label')!;
const elHudVoiceLabel = document.getElementById('hud-voice-label')!;
const elHudFps = document.getElementById('hud-fps')!;
const elHudFrameMs = document.getElementById('hud-framems')!;

// Bottom HUD Row 1
const elValSplit = document.getElementById('val-split')!;
const elValWatts = document.getElementById('val-watts')!;
const elValSpm = document.getElementById('val-spm')!;
const elValHr = document.getElementById('val-hr')!;
const elValHrZone = document.getElementById('val-hr-zone')!;
const elHrHeartIcon = document.getElementById('hr-heart-icon')!;
const elValTime = document.getElementById('val-time')!;
const elValDrag = document.getElementById('val-drag')!;
const elValDistRowed = document.getElementById('val-dist-rowed')!;
const elValDistTogo = document.getElementById('val-dist-togo')!;
const elValDistTogoUnit = document.getElementById('val-dist-togo-unit')!;

// Bottom HUD Row 2 (3 Live Graphs)
const elValStrokeState = document.getElementById('val-stroke-state')!;
const elValHrGraphMeta = document.getElementById('val-hr-graph-meta')!;
const elValSplitGraphMeta = document.getElementById('val-split-graph-meta')!;
const elForceCanvas = document.getElementById('force-curve-canvas') as HTMLCanvasElement;
const forceCtx = elForceCanvas.getContext('2d')!;
const elHrCanvas = document.getElementById('hr-graph-canvas') as HTMLCanvasElement;
const hrCtx = elHrCanvas.getContext('2d')!;
const elSplitCanvas = document.getElementById('split-graph-canvas') as HTMLCanvasElement;
const splitCtx = elSplitCanvas.getContext('2d')!;

// Launcher controls
const elSelUserProfile = document.getElementById('sel-user-profile') as HTMLSelectElement;
const elSelGhostRow = document.getElementById('sel-ghost-row') as HTMLSelectElement;
const elGhostArchiveBadge = document.getElementById('ghost-archive-badge')!;
const elLauncherConnPill = document.getElementById('launcher-conn-pill')!;
const elLauncherConnText = document.getElementById('launcher-conn-text')!;
const elWebHidHint = document.getElementById('webhid-hint')!;
const elChkAdaptiveRes = document.getElementById('chk-adaptive-res') as HTMLInputElement;
const elChkCoxVoice = document.getElementById('chk-cox-voice') as HTMLInputElement;
const elRngAiSplit = document.getElementById('rng-ai-split') as HTMLInputElement;
const elLblAiSplit = document.getElementById('lbl-ai-split')!;
const elRngMaxHr = document.getElementById('rng-max-hr') as HTMLInputElement;
const elLblMaxHr = document.getElementById('lbl-max-hr')!;
const elCompetitionPanel = document.getElementById('competition-panel')!;
const elTrainingPanel = document.getElementById('training-panel')!;
const elTrainingProgramList = document.getElementById('training-program-list')!;

// History Modal elements
const elHistUserHeading = document.getElementById('hist-user-heading')!;
const elHistUserSelect = document.getElementById('hist-user-select') as HTMLSelectElement;
const elBtnDeleteUser = document.getElementById('btn-delete-user') as HTMLButtonElement;
const elFormCreateUser = document.getElementById('form-create-user') as HTMLFormElement;
const elInpNewUserName = document.getElementById('inp-new-user-name') as HTMLInputElement;
const elInpNewUserHr = document.getElementById('inp-new-user-hr') as HTMLInputElement;
const elHistProgsCompleted = document.getElementById('hist-progs-completed')!;
const elHistKpiMeters = document.getElementById('hist-kpi-meters')!;
const elHistKpiTime = document.getElementById('hist-kpi-time')!;
const elHistKpiCount = document.getElementById('hist-kpi-count')!;
const elHistKpiSplit = document.getElementById('hist-kpi-split')!;
const elHistKpiWatts = document.getElementById('hist-kpi-watts')!;
const elHistKpiHr = document.getElementById('hist-kpi-hr')!;
const elHistChartTitle = document.getElementById('hist-chart-title')!;
const elHistChartPeak = document.getElementById('hist-chart-peak')!;
const elHistChartCanvas = document.getElementById('history-chart-canvas') as HTMLCanvasElement;
const histChartCtx = elHistChartCanvas.getContext('2d')!;
const elHistWorkoutsBody = document.getElementById('hist-workouts-body')!;

// Diagnostics elements
const elDiagDeviceInfo = document.getElementById('diag-device-info')!;
const elDiagPollHz = document.getElementById('diag-poll-hz')!;
const elDiagHrmState = document.getElementById('diag-hrm-state')!;
const elDiagFirmware = document.getElementById('diag-firmware')!;
const elDiagGpuRenderer = document.getElementById('diag-gpu-renderer')!;
const elDiagDrawStats = document.getElementById('diag-draw-stats')!;
const elDiagDpr = document.getElementById('diag-dpr')!;
const elDiagLog = document.getElementById('diag-log')!;

// Summary elements
const elSumEyebrow = document.getElementById('sum-eyebrow')!;
const elSumTitle = document.getElementById('sum-title')!;
const elSumTotalTime = document.getElementById('sum-total-time')!;
const elSumAvgSplit = document.getElementById('sum-avg-split')!;
const elSumAvgWatts = document.getElementById('sum-avg-watts')!;
const elSumPeakWatts = document.getElementById('sum-peak-watts')!;
const elSumAvgSpm = document.getElementById('sum-avg-spm')!;
const elSumAvgHr = document.getElementById('sum-avg-hr')!;
const elSumPeakHr = document.getElementById('sum-peak-hr')!;
const elSumSplitsBody = document.getElementById('sum-splits-body')!;

// Initialize PM3 client & game engine
const pm3 = new Concept2PM3Client();
const activeInitialUser = userStore.getActiveUser();
const savedStartupDelay = loadSavedStartupDelay();
const savedVoicePack = loadSavedVoicePack();

const initialConfig: GameConfig = {
  mode: 'regatta_2000',
  difficulty: 'medium',
  trainingProgramId: 'basic_01',
  scenery: 'alpine_morning',
  graphics: 'balanced',
  adaptiveResolution: true,
  aiTargetSplitSec: COMPETITION_DIFFICULTIES.medium.targetSplitSec,
  maxHrBpm: activeInitialUser.maxHrBpm,
  startupDelaySec: savedStartupDelay,
  ghostSelection: 'none',
  simAutoRow: false,
  simTargetSplitSec: 114,
  simTargetSpm: 28,
  simDragFactor: 120,
  coxswainVoice: true,
  coxswainVoicePack: savedVoicePack,
};

let lastSummary: RaceSummary | null = null;
let activeTrainingTier: TrainingTier = 'basic';
let activeHistoryPeriod: HistoryPeriod = 'weekly';
let coxHideTimer: number | null = null;

const engine = new RowingGameEngine(elCanvasContainer, pm3, initialConfig, {
  onHUDUpdate: renderHUD,
  onCountdownTick: (label, subtitle) => {
    if (!label) {
      elCountdownOverlay.classList.add('hidden');
    } else {
      elCountdownText.textContent = label;
      elCountdownSubtitle.textContent = subtitle ?? 'GET READY ON THE HANDLE';
      elBtnSkipCountdown.classList.toggle('hidden', label === 'ROW!');
      elCountdownOverlay.classList.remove('hidden');
    }
  },
  onRaceFinished: (summary) => {
    lastSummary = summary;
    userStore.recordWorkoutFromSummary(summary, pm3.getTelemetry().calories);
    crashLogger.addBreadcrumb(`Completed ${summary.title} (${Math.round(summary.totalDistanceM)}m)`);
    void cloudBackup.backupUserData(userStore.exportState());
    renderTrainingProgramList();
    showSummaryModal(summary);
  },
  onGhostRecorded: (recording) => {
    void ghostStore.saveRecording(recording).then((res) => {
      crashLogger.addBreadcrumb(
        `Saved binary Ghost (${(res.bytes / 1024).toFixed(1)} KB .s3dg, drive=${res.savedToDrive})`
      );
      syncGhostSelector();
    });
  },
});

engine.setActiveUserId(activeInitialUser.id);
engine.setCrashLogger(crashLogger);
crashLogger.setContextProvider(() => ({
  activeUser: userStore.getActiveUser().name,
  mode: engine.getConfig().mode,
  graphics: engine.getConfig().graphics,
  pm3Source: pm3.getMode(),
  desktopApp: Boolean(window.scull3dDesktop?.isElectron),
}));

// Sync saved Startup Delay & Voice Pack button states on load
document.querySelectorAll<HTMLButtonElement>('#seg-startup-delay .seg-btn').forEach((btn) => {
  btn.classList.toggle('active', Number(btn.dataset.val) === savedStartupDelay);
});
document.querySelectorAll<HTMLButtonElement>('#seg-voice-pack .seg-btn').forEach((btn) => {
  btn.classList.toggle('active', btn.dataset.val === savedVoicePack);
});

// Load persisted binary Ghost recordings (.s3dg) from local AppData / Google Drive / IndexedDB
ghostStore.onChange(() => syncGhostSelector());
void ghostStore.load().then(() => syncGhostSelector());

// Wire Coxswain radio visual banner
engine.audio.setBannerCallback((text, tone) => {
  elCoxText.textContent = text;
  const belowTraining = engine.getConfig().mode === 'training' ? ' below-training-banner' : '';
  elCoxBanner.className = `coxswain-banner tone-${tone}${belowTraining}`;
  if (coxHideTimer !== null) window.clearTimeout(coxHideTimer);
  coxHideTimer = window.setTimeout(() => {
    elCoxBanner.classList.add('hidden');
  }, 6200);
});

engine.start();

if (!Concept2PM3Client.isWebHIDSupported()) {
  elWebHidHint.textContent =
    'WebHID is unavailable in this browser. Open in Chrome/Edge or use bridge/pm3_bridge.py.';
} else {
  void pm3.tryAutoReconnectHID().then((ok) => {
    if (ok) syncConnectionBadges();
  });
}

// ==================== GHOST COMPETITOR SELECTOR ====================

function syncGhostSelector(): void {
  const activeUser = userStore.getActiveUser();
  const userGhosts = ghostStore.getRecordingsForUser(activeUser.id);
  const allBytes = ghostStore.exportBinary().byteLength;
  const kbStr = (allBytes / 1024).toFixed(1);
  elGhostArchiveBadge.textContent = `${userGhosts.length} row${userGhosts.length === 1 ? '' : 's'} · ${kbStr} KB (.s3dg)`;

  const currentSel = engine.getConfig().ghostSelection;
  const opts: string[] = ['<option value="none">Off — AI Fleet Only</option>'];

  if (userGhosts.length > 0) {
    opts.push(
      '<option value="personal_best">★ Personal Best (Auto-Match Distance — Lane 3)</option>'
    );
    for (const rec of userGhosts.slice(0, 30)) {
      const dt = new Date(rec.meta.timestamp).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
      });
      const label = `${dt} · ${Math.round(rec.meta.totalDistanceM).toLocaleString()}m · ${formatClock(
        rec.meta.totalTimeSec
      )} (${formatSplit(rec.meta.avgPace500mSec)} /500m)`;
      opts.push(`<option value="${escapeHtml(rec.meta.id)}">${escapeHtml(label)}</option>`);
    }
  }

  elSelGhostRow.innerHTML = opts.join('');
  const validSel =
    currentSel === 'none' ||
    (currentSel === 'personal_best' && userGhosts.length > 0) ||
    userGhosts.some((g) => g.meta.id === currentSel);
  const nextSel = validSel ? currentSel : 'none';
  elSelGhostRow.value = nextSel;
  if (nextSel !== currentSel) {
    engine.updateConfig({ ghostSelection: nextSel });
  }
}

// ==================== USER PROFILES & HISTORY ====================

function syncProfileSelectors(): void {
  const users = userStore.getUsers();
  const active = userStore.getActiveUser();
  const optionsHtml = users
    .map(
      (u) =>
        `<option value="${u.id}" ${u.id === active.id ? 'selected' : ''}>${escapeHtml(u.name)}</option>`
    )
    .join('');

  elSelUserProfile.innerHTML = optionsHtml;
  elHistUserSelect.innerHTML = optionsHtml;
  elHudActiveUser.textContent = active.name;
  elBtnDeleteUser.disabled = users.length <= 1;

  // Sync active rower's ID & Max HR to engine & slider
  engine.setActiveUserId(active.id);
  elRngMaxHr.value = String(active.maxHrBpm);
  elLblMaxHr.textContent = `${active.maxHrBpm} bpm`;
  engine.updateConfig({ maxHrBpm: active.maxHrBpm });
  renderTrainingProgramList();
  syncGhostSelector();
}

function renderHistoryModal(): void {
  const active = userStore.getActiveUser();
  const report = userStore.getPeriodReport(activeHistoryPeriod);

  elHistUserHeading.textContent = `${active.name} — ${report.periodLabel}`;
  elHistProgsCompleted.textContent = `${active.completedProgramIds.length} / 20 Programmes Completed`;

  elHistKpiMeters.textContent = `${report.totalMeters.toLocaleString()} m`;
  elHistKpiTime.textContent = formatDurationHm(report.totalDurationSec);
  elHistKpiCount.textContent = String(report.workoutCount);
  elHistKpiSplit.textContent = formatSplit(report.avgPace500mSec);
  elHistKpiWatts.textContent = report.avgWatts > 0 ? `${report.avgWatts} W` : '-- W';
  elHistKpiHr.textContent = report.avgHr > 0 ? `${report.avgHr} bpm` : '-- bpm';

  const periodTitles: Record<HistoryPeriod, string> = {
    weekly: 'WEEKLY TRAINING VOLUME (LAST 7 DAYS · METRES)',
    monthly: 'MONTHLY TRAINING VOLUME (LAST 30 DAYS · METRES)',
    annual: 'ANNUAL TRAINING VOLUME (LAST 12 MONTHS · METRES)',
  };
  elHistChartTitle.textContent = periodTitles[activeHistoryPeriod];

  const peakMeters = Math.max(0, ...report.buckets.map((b) => b.meters));
  elHistChartPeak.textContent = `Peak: ${peakMeters.toLocaleString()} m`;
  drawHistoryBarChart(report.buckets);

  if (report.workouts.length === 0) {
    elHistWorkoutsBody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#72859c;padding:18px;">No workouts recorded in this period yet. Complete a race/training session or press "Save Row" on the water to log your row and save a Ghost track.</td></tr>`;
  } else {
    elHistWorkoutsBody.innerHTML = report.workouts
      .slice(0, 40)
      .map((w) => {
        const dt = new Date(w.timestamp);
        const dateStr = dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        return `<tr>
          <td>${dateStr}</td>
          <td style="font-family:var(--font-sans);">${escapeHtml(w.title)}</td>
          <td>${w.distanceM.toLocaleString()} m</td>
          <td>${formatDurationHm(w.durationSec)}</td>
          <td>${formatSplit(w.avgPace500mSec)}</td>
          <td>${w.avgWatts} W</td>
          <td>${w.avgHr > 0 ? `${w.avgHr} bpm` : '--'}</td>
        </tr>`;
      })
      .join('');
  }
}

function drawHistoryBarChart(
  buckets: Array<{ label: string; meters: number; workouts: number }>
): void {
  const ctx = histChartCtx;
  const w = elHistChartCanvas.width;
  const h = elHistChartCanvas.height;
  ctx.clearRect(0, 0, w, h);

  const padL = 14;
  const padR = 14;
  const padT = 22;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  // Baseline & mid guide
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL, padT + plotH);
  ctx.lineTo(w - padR, padT + plotH);
  ctx.moveTo(padL, padT + plotH * 0.5);
  ctx.lineTo(w - padR, padT + plotH * 0.5);
  ctx.stroke();

  const maxVal = Math.max(1000, ...buckets.map((b) => b.meters));
  const n = buckets.length;
  const slotW = plotW / Math.max(1, n);
  const barW = Math.min(48, slotW * 0.58);

  for (let i = 0; i < n; i++) {
    const b = buckets[i];
    const cx = padL + i * slotW + slotW * 0.5;
    const barH = b.meters > 0 ? Math.max(4, (b.meters / maxVal) * plotH) : 2;
    const x = cx - barW * 0.5;
    const y = padT + plotH - barH;

    if (b.meters > 0) {
      const grad = ctx.createLinearGradient(0, y, 0, padT + plotH);
      grad.addColorStop(0, '#fbbf24');
      grad.addColorStop(1, 'rgba(245, 158, 11, 0.35)');
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
    }
    ctx.beginPath();
    ctx.roundRect(x, y, barW, barH, [4, 4, 0, 0]);
    ctx.fill();

    // Meters value above non-zero bar
    if (b.meters > 0) {
      ctx.fillStyle = '#f4f7fb';
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      const labelTxt = b.meters >= 1000 ? `${(b.meters / 1000).toFixed(1)}k` : `${b.meters}`;
      ctx.fillText(labelTxt, cx, y - 5);
    }

    // X-axis label
    ctx.fillStyle = '#8fa3ba';
    ctx.font = '500 11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(b.label, cx, h - 7);
  }
}

function openHistoryModal(): void {
  syncProfileSelectors();
  renderHistoryModal();
  elHistoryModal.classList.remove('hidden');
}

function closeHistoryModal(): void {
  elHistoryModal.classList.add('hidden');
}

// ==================== TRAINING PROGRAMMES ====================

function renderTrainingProgramList(): void {
  const progs = getProgramsByTier(activeTrainingTier);
  const completed = userStore.getActiveUserCompletedPrograms();
  const selectedId = engine.getConfig().trainingProgramId;

  elTrainingProgramList.innerHTML = progs
    .map((p) => {
      const isSel = p.id === selectedId;
      const isDone = completed.has(p.id);
      return `<button type="button" class="program-item ${isSel ? 'selected' : ''}" data-prog-id="${p.id}" role="option" aria-selected="${isSel}">
        <div class="prog-item-top">
          <span class="prog-code">${p.code}</span>
          <span>${escapeHtml(p.name)}</span>
          ${isDone ? '<span class="prog-done-badge">✓ DONE</span>' : ''}
        </div>
        <div class="prog-meta">${p.estMinutes} min · ${p.blocks.length} blocks · ${escapeHtml(p.focus)}</div>
      </button>`;
    })
    .join('');
}

elTrainingProgramList.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.program-item');
  if (!btn || !btn.dataset.progId) return;
  engine.updateConfig({ trainingProgramId: btn.dataset.progId });
  renderTrainingProgramList();
});

// ==================== DIAGNOSTICS & LIVE GRAPHS ====================

pm3.onDiagnostic((evt: PM3DiagnosticEvent) => {
  const row = document.createElement('div');
  row.className = 'diag-entry';
  const timeStr = (evt.timestamp / 1000).toFixed(1).padStart(6, ' ');
  row.innerHTML = `<span class="dir-${evt.direction}">[${evt.direction}]</span> <span>${timeStr}s</span> ${escapeHtml(evt.message)}${
    evt.hex ? `<span class="diag-hex">${evt.hex}</span>` : ''
  }`;
  elDiagLog.appendChild(row);
  while (elDiagLog.children.length > 80) {
    elDiagLog.removeChild(elDiagLog.firstChild!);
  }
  elDiagLog.scrollTop = elDiagLog.scrollHeight;
  syncConnectionBadges();
});

function syncConnectionBadges(): void {
  const t = pm3.getTelemetry();
  const isHw = t.source === 'webhid' || t.source === 'websocket';
  elLauncherConnPill.classList.toggle('hw-connected', isHw);
  elHudSourceBadge.classList.toggle('hw-connected', isHw);
  elLauncherConnText.textContent = isHw
    ? `${t.deviceName} Connected`
    : 'Connect Concept2 PM3 (USB)';
  elHudSourceLabel.textContent = isHw ? t.deviceName : 'PM3 Disconnected';
  elDiagDeviceInfo.textContent = isHw
    ? `${t.deviceName} (${t.source === 'webhid' ? 'Direct WebHID USB' : 'Local WebSocket Bridge'})`
    : 'Waiting for Concept2 PM3 / PM4 / PM5 USB';
}

function drawForceCurve(samples: number[]): void {
  const w = elForceCanvas.width;
  const h = elForceCanvas.height;
  forceCtx.clearRect(0, 0, w, h);

  forceCtx.strokeStyle = 'rgba(255,255,255,0.08)';
  forceCtx.lineWidth = 1;
  forceCtx.beginPath();
  forceCtx.moveTo(0, h * 0.5);
  forceCtx.lineTo(w, h * 0.5);
  forceCtx.stroke();

  if (!samples || samples.length < 2) return;

  forceCtx.beginPath();
  const n = samples.length;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * (w - 12) + 6;
    const y = h - 5 - Math.min(1, Math.max(0, samples[i])) * (h - 12);
    if (i === 0) forceCtx.moveTo(x, y);
    else forceCtx.lineTo(x, y);
  }
  forceCtx.strokeStyle = '#38bdf8';
  forceCtx.lineWidth = 2.2;
  forceCtx.stroke();

  forceCtx.lineTo(w - 6, h - 5);
  forceCtx.lineTo(6, h - 5);
  forceCtx.closePath();
  const grad = forceCtx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(56, 189, 248, 0.34)');
  grad.addColorStop(1, 'rgba(56, 189, 248, 0.02)');
  forceCtx.fillStyle = grad;
  forceCtx.fill();
}

function drawHeartRateGraph(samples: HistorySample[], maxHrBpm: number): void {
  const ctx = hrCtx;
  const w = elHrCanvas.width;
  const h = elHrCanvas.height;
  ctx.clearRect(0, 0, w, h);

  const padL = 30;
  const padR = 8;
  const padT = 6;
  const padB = 6;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const minHr = 60;
  const topHr = Math.max(180, maxHrBpm);

  // Subtle horizontal grid + Y-axis labels
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL, padT + plotH * 0.5);
  ctx.lineTo(w - padR, padT + plotH * 0.5);
  ctx.stroke();

  ctx.fillStyle = '#72859c';
  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(String(topHr), padL - 4, padT + 7);
  ctx.fillText(String(minHr), padL - 4, h - 4);

  if (samples.length === 0) {
    elValHrGraphMeta.textContent = 'WAITING HRM';
    return;
  }

  const latest = samples[samples.length - 1];
  const minSeen = Math.min(...samples.map((s) => s.value));
  const maxSeen = Math.max(...samples.map((s) => s.value));
  elValHrGraphMeta.textContent = `${minSeen}–${maxSeen} bpm`;

  const tEnd = latest.tSec;
  const windowSec = Math.max(30, Math.min(300, tEnd > 30 ? tEnd : 30));
  const tStart = Math.max(0, tEnd - windowSec);

  const zoneColor = computeHeartRateZone(latest.value, maxHrBpm).color;
  ctx.beginPath();
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const xNorm = windowSec > 0 ? Math.max(0, Math.min(1, (s.tSec - tStart) / windowSec)) : 1;
    const yNorm = Math.max(0, Math.min(1, (s.value - minHr) / (topHr - minHr)));
    const x = padL + xNorm * plotW;
    const y = padT + plotH - yNorm * plotH;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = zoneColor;
  ctx.lineWidth = 2.1;
  ctx.stroke();

  if (samples.length >= 2) {
    const firstX =
      padL + Math.max(0, Math.min(1, (samples[0].tSec - tStart) / windowSec)) * plotW;
    const lastX = padL + plotW;
    ctx.lineTo(lastX, padT + plotH);
    ctx.lineTo(firstX, padT + plotH);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, padT, 0, h);
    grad.addColorStop(0, `${zoneColor}55`);
    grad.addColorStop(1, `${zoneColor}05`);
    ctx.fillStyle = grad;
    ctx.fill();
  }
}

function drawSplitHistoryGraph(samples: HistorySample[]): void {
  const ctx = splitCtx;
  const w = elSplitCanvas.width;
  const h = elSplitCanvas.height;
  ctx.clearRect(0, 0, w, h);

  const padL = 36;
  const padR = 8;
  const padT = 6;
  const padB = 6;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  if (samples.length === 0) {
    elValSplitGraphMeta.textContent = 'AVG --:--.-';
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.beginPath();
    ctx.moveTo(padL, padT + plotH * 0.5);
    ctx.lineTo(w - padR, padT + plotH * 0.5);
    ctx.stroke();
    return;
  }

  let sum = 0;
  let minPace = Infinity;
  let maxPace = 0;
  for (const s of samples) {
    sum += s.value;
    if (s.value < minPace) minPace = s.value;
    if (s.value > maxPace) maxPace = s.value;
  }
  const avgPace = sum / samples.length;
  elValSplitGraphMeta.textContent = `5M AVG ${formatSplit(avgPace)}`;

  // Faster pace (lower seconds) plotted higher on graph!
  const fastBound = Math.max(75, Math.floor((minPace - 8) / 5) * 5);
  const slowBound = Math.min(260, Math.ceil((maxPace + 8) / 5) * 5);
  const span = Math.max(15, slowBound - fastBound);

  // Average pace dashed line
  const avgY = padT + ((avgPace - fastBound) / span) * plotH;
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.28)';
  ctx.setLineDash([3, 3]);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL, avgY);
  ctx.lineTo(w - padR, avgY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Y-axis pace bounds (faster at top, slower at bottom)
  ctx.fillStyle = '#72859c';
  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(formatSplitShort(fastBound), padL - 4, padT + 7);
  ctx.fillText(formatSplitShort(slowBound), padL - 4, h - 4);

  const latest = samples[samples.length - 1];
  const tEnd = latest.tSec;
  const windowSec = Math.max(30, Math.min(300, tEnd > 30 ? tEnd : 30));
  const tStart = Math.max(0, tEnd - windowSec);

  ctx.beginPath();
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const xNorm = windowSec > 0 ? Math.max(0, Math.min(1, (s.tSec - tStart) / windowSec)) : 1;
    // Lower split seconds -> closer to top (padT)
    const yNorm = Math.max(0, Math.min(1, (s.value - fastBound) / span));
    const x = padL + xNorm * plotW;
    const y = padT + yNorm * plotH;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 2.1;
  ctx.stroke();

  if (samples.length >= 2) {
    const firstX =
      padL + Math.max(0, Math.min(1, (samples[0].tSec - tStart) / windowSec)) * plotW;
    ctx.lineTo(padL + plotW, padT + plotH);
    ctx.lineTo(firstX, padT + plotH);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, padT, 0, h);
    grad.addColorStop(0, 'rgba(251, 191, 36, 0.32)');
    grad.addColorStop(1, 'rgba(251, 191, 36, 0.02)');
    ctx.fillStyle = grad;
    ctx.fill();
  }
}

// ==================== HUD RENDER LOOP ====================

function renderHUD(state: HUDFrameState): void {
  const { telemetry } = state;

  elValSplit.textContent = formatSplit(telemetry.pace500mSec);
  elValWatts.textContent = String(Math.round(telemetry.watts));
  elValSpm.textContent = String(Math.round(telemetry.strokeRate));
  elValTime.textContent = formatClock(state.raceTimeSec);
  elValDrag.textContent = String(telemetry.dragFactor);

  // Distance Rowed / Distance To Go (in metres)
  elValDistRowed.textContent = Math.round(state.raceDistanceM).toLocaleString();
  if (state.distanceToGoM === null) {
    elValDistTogo.textContent = 'OPEN';
    elValDistTogoUnit.textContent = '';
  } else {
    const prefix = state.distanceToGoIsEstimate ? '~' : '';
    elValDistTogo.textContent = `${prefix}${Math.round(state.distanceToGoM).toLocaleString()}`;
    elValDistTogoUnit.textContent = 'm';
  }

  // Heart Rate Monitor HUD cell & live zone badge
  const bpm = Math.round(telemetry.heartRate);
  const maxHr = engine.getConfig().maxHrBpm;
  const hrZone = computeHeartRateZone(bpm, maxHr);
  if (bpm >= 35) {
    elValHr.textContent = String(bpm);
    elValHrZone.textContent = hrZone.label;
    elValHrZone.style.color = hrZone.color;
    elValHrZone.style.background = `${hrZone.color}28`;
    elHrHeartIcon.classList.add('beating');
    elHrHeartIcon.style.animationDuration = `${(60 / Math.min(210, Math.max(45, bpm))).toFixed(2)}s`;
  } else {
    elValHr.textContent = '--';
    elValHrZone.textContent =
      telemetry.heartRateState === 'searching' ? 'SEARCHING' : 'NO HRM';
    elValHrZone.style.color = '#72859c';
    elValHrZone.style.background = 'rgba(255,255,255,0.08)';
    elHrHeartIcon.classList.remove('beating');
  }

  // Stroke state pill
  const ss = telemetry.strokeState;
  elValStrokeState.textContent =
    ss === 'driving'
      ? 'DRIVE'
      : ss === 'dwelling'
        ? 'FINISH'
        : ss === 'recovery'
          ? 'RECOVER'
          : 'IDLE';
  elValStrokeState.className = `stroke-state-tag ${ss === 'driving' ? 'driving' : ss === 'recovery' ? 'recovery' : ''}`;

  // Row 2 Live Graphs
  drawForceCurve(telemetry.forceCurve);
  drawHeartRateGraph(state.hrHistory5m, maxHr);
  drawSplitHistoryGraph(state.splitHistory5m);

  // Performance, GPU & USB badges
  elHudFps.textContent = `${state.fps} FPS`;
  elHudFrameMs.textContent = `${state.frameMs.toFixed(1)} ms`;
  elHudPollRate.textContent = `${state.pollHz} Hz`;
  elDiagPollHz.textContent = `${state.pollHz} Hz`;
  elDiagHrmState.textContent =
    bpm >= 35
      ? `${bpm} bpm (${telemetry.heartRateState.toUpperCase()})`
      : telemetry.heartRateState.toUpperCase();
  elDiagFirmware.textContent = telemetry.firmwareVersion ?? '--';
  elDiagGpuRenderer.textContent = state.gpuInfo.renderer;
  elDiagDrawStats.textContent = `${state.gpuInfo.drawCalls} calls · ${Math.round(state.gpuInfo.triangles / 1000)}k tris`;
  elDiagDpr.textContent = `${state.gpuInfo.pixelRatio.toFixed(2)}x${engine.getConfig().adaptiveResolution ? ' (Auto)' : ''}`;

  const camLabels = {
    chase: 'Chase',
    cockpit: 'Coxswain',
    broadcast: 'Broadcast',
    drone: 'Drone (Top)',
  };
  elHudCameraLabel.textContent = camLabels[state.cameraMode];

  // Competition / Ghost Radar OR Training Programme HUD + Top-Center 70% Translucent Target Banner
  const isOnWater = elLauncherModal.classList.contains('hidden') && elSummaryModal.classList.contains('hidden');
  if (state.mode === 'training' && state.training) {
    elRadarPanel.classList.add('hidden');
    elTrainingHudPanel.classList.remove('hidden');
    const tr = state.training;
    const blk = tr.currentBlock;
    const targetWatts = Math.round(speedMpsToWatts(pace500mToSpeedMps(blk.targetSplitSec)));
    const pct = Math.round(tr.blockProgress * 100);

    // Left block card
    elTrCodeBadge.textContent = tr.program.code;
    elTrProgName.textContent = tr.program.name;
    elTrBlockCount.textContent = `${tr.blockIndex + 1} / ${tr.totalBlocks}`;
    elTrBlockLabel.textContent = blk.label;
    elTrBlockRem.textContent = tr.blockRemainingText;
    elTrProgressFill.style.width = `${pct}%`;
    elTrTargetSpm.textContent = `Rate: ${blk.targetSpmMin}–${blk.targetSpmMax} s/m`;
    elTrTargetSpm.className = `tr-chip ${tr.spmInZone === 'ok' ? 'in-zone' : 'off-zone'}`;
    elTrTargetHr.textContent = `Target: Z${blk.targetHrZone}`;
    elTrTargetSplit.textContent = `Pace: ${formatSplitShort(blk.targetSplitSec)} (${targetWatts}W)`;
    elTrCueText.textContent = blk.cue;

    // Top-Center 70% Translucent Zwift-Style Target Banner
    if (isOnWater) {
      elTrainingTargetBanner.className = `training-target-banner zone-${blk.targetHrZone}`;
    } else {
      elTrainingTargetBanner.classList.add('hidden');
    }
    elTbTargetSplitVal.textContent = formatSplitShort(blk.targetSplitSec);
    elTbTargetWattsVal.textContent = `${targetWatts}W`;
    elTbTargetDur.textContent =
      blk.targetKind === 'distance'
        ? `for ${blk.targetValue.toLocaleString()}m`
        : blk.targetValue < 60
          ? `for ${blk.targetValue} sec`
          : `for ${formatDurationHm(blk.targetValue)}`;
    elTbBarFill.style.width = `${pct}%`;
    elTbBarRem.textContent = tr.blockRemainingText.replace(/\s*left$/i, '');

    // Live Split + color-coded adherence vs Target Split + Live/Target Power
    elTbLiveSplit.textContent = formatSplit(telemetry.pace500mSec);
    let splitClass = 'tb-live-split';
    if (telemetry.pace500mSec > 10 && telemetry.pace500mSec < 900) {
      const diffSec = Math.abs(telemetry.pace500mSec - blk.targetSplitSec);
      splitClass += diffSec <= 4 ? ' on-target' : diffSec <= 10 ? ' near-target' : ' off-target';
    } else {
      splitClass += ' off-target';
    }
    elTbLiveSplit.className = splitClass;
    elTbLiveWatts.textContent = `${Math.round(telemetry.watts)}W`;
    elTbTargetWattsInline.textContent = `${targetWatts}W`;

    // Right-hand stacked Heart Rate & Rowing Rate
    elTbHrVal.textContent = bpm >= 35 ? String(bpm) : '--';
    elTbSpmVal.textContent = String(Math.round(telemetry.strokeRate));
    elTbSpmVal.className = `tb-vital-num ${
      telemetry.strokeRate > 0 ? (tr.spmInZone === 'ok' ? 'in-zone' : 'off-zone') : ''
    }`;
  } else if (state.targetDistanceM !== null || state.standings.length > 1) {
    elTrainingHudPanel.classList.add('hidden');
    elTrainingTargetBanner.classList.add('hidden');
    elRadarPanel.classList.remove('hidden');
    elHudRank.textContent = `${ordinal(state.playerRank)} / ${state.standings.length}`;
    if (state.targetDistanceM !== null) {
      const rem = Math.max(0, Math.round(state.targetDistanceM - state.raceDistanceM));
      elHudRemaining.textContent = `${rem.toLocaleString()} m to go`;
    } else {
      elHudRemaining.textContent = 'GHOST PACER';
    }

    const playerDist = state.raceDistanceM;
    elRadarLanes.innerHTML = state.standings
      .map((b, idx) => {
        const diff = b.distanceM - playerDist;
        const deltaStr = b.isPlayer
          ? `${Math.round(b.distanceM)}m`
          : `${diff >= 0 ? '+' : ''}${diff.toFixed(1)}m`;
        const cls = b.isPlayer ? '' : diff > 0.2 ? 'behind' : 'ahead';
        return `<div class="radar-row ${b.isPlayer ? 'is-player' : ''}">
          <span class="radar-swatch" style="background:${b.color}"></span>
          <span class="radar-name">${idx + 1}. ${escapeHtml(b.name)}</span>
          <span class="radar-delta ${cls}">${deltaStr}</span>
        </div>`;
      })
      .join('');
  } else {
    elRadarPanel.classList.add('hidden');
    elTrainingHudPanel.classList.add('hidden');
    elTrainingTargetBanner.classList.add('hidden');
  }
}

function showSummaryModal(summary: RaceSummary): void {
  elHudTop.classList.add('hidden');
  elHudBottom.classList.add('hidden');
  elTrainingTargetBanner.classList.add('hidden');
  elCoxBanner.classList.add('hidden');

  const activeName = userStore.getActiveUser().name;
  if (summary.mode === 'training') {
    elSumEyebrow.textContent = `TRAINING COMPLETED · SAVED FOR ${activeName.toUpperCase()}`;
    elSumTitle.textContent = summary.title;
  } else if (summary.mode === 'free_row') {
    elSumEyebrow.textContent = `SESSION SAVED FOR ${activeName.toUpperCase()}`;
    elSumTitle.textContent = summary.title;
  } else {
    elSumEyebrow.textContent = `FINISH LINE CROSSED · SAVED FOR ${activeName.toUpperCase()}`;
    elSumTitle.textContent = `${ordinal(summary.rank)} Place — ${summary.title}`;
  }

  elSumTotalTime.textContent = formatClock(summary.totalTimeSec);
  elSumAvgSplit.textContent = formatSplit(summary.avgPace500mSec);
  elSumAvgWatts.textContent = `${summary.avgWatts} W`;
  elSumPeakWatts.textContent = `${summary.peakWatts} W`;
  elSumAvgSpm.textContent = `${summary.avgSpm} s/m`;
  elSumAvgHr.textContent = summary.avgHr > 0 ? `${summary.avgHr} bpm` : '-- bpm';
  elSumPeakHr.textContent = summary.peakHr > 0 ? `${summary.peakHr} bpm` : '-- bpm';

  elSumSplitsBody.innerHTML =
    summary.splits.length > 0
      ? summary.splits
          .map(
            (s) => `<tr>
              <td>${s.distanceM}m</td>
              <td>${formatClock(s.timeSec)}</td>
              <td>${formatSplit(s.split500mSec)}</td>
              <td>${s.avgWatts} W</td>
              <td>${s.avgSpm} s/m</td>
              <td>${s.avgHr > 0 ? `${s.avgHr} bpm` : '--'}</td>
            </tr>`
          )
          .join('')
      : `<tr><td colspan="6">Distance rowed: ${Math.round(summary.totalDistanceM).toLocaleString()} m</td></tr>`;

  elSummaryModal.classList.remove('hidden');
}

function enterWater(): void {
  if (elChkCoxVoice.checked && !engine.audio.isEnabled()) {
    engine.audio.setEnabled(true);
    elHudAudioLabel.textContent = 'On';
  }
  const activeUser = userStore.getActiveUser();
  const cfg = engine.getConfig();
  const ghost = ghostStore.resolveGhost(
    cfg.ghostSelection,
    activeUser.id,
    cfg.mode,
    engine.getTargetDistanceM(cfg.mode)
  );
  engine.setActiveGhost(ghost);

  elLauncherModal.classList.add('hidden');
  elHistoryModal.classList.add('hidden');
  elSummaryModal.classList.add('hidden');
  elHudTop.classList.remove('hidden');
  elHudBottom.classList.remove('hidden');
  syncConnectionBadges();
  engine.startSession(false);
}

function openLauncher(): void {
  engine.pauseToMenu();
  elHudTop.classList.add('hidden');
  elHudBottom.classList.add('hidden');
  elTrainingTargetBanner.classList.add('hidden');
  elCoxBanner.classList.add('hidden');
  elSummaryModal.classList.add('hidden');
  elHistoryModal.classList.add('hidden');
  elLauncherModal.classList.remove('hidden');
  syncProfileSelectors();
  syncGhostSelector();
  syncConnectionBadges();
}

// ==================== EVENT WIRING ====================

function wireSegmentedControl(
  containerId: string,
  onChange: (value: string) => void
): void {
  const root = document.getElementById(containerId)!;
  root.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.seg-btn');
    if (!btn || !btn.dataset.val) return;
    root.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    onChange(btn.dataset.val);
  });
}

wireSegmentedControl('seg-mode', (val) => {
  const mode = val as GameMode;
  engine.updateConfig({ mode });
  const isComp = mode === 'regatta_2000' || mode === 'sprint_500';
  elCompetitionPanel.classList.toggle('hidden', !isComp);
  elTrainingPanel.classList.toggle('hidden', mode !== 'training');
});

wireSegmentedControl('seg-difficulty', (val) => {
  const difficulty = val as CompetitionDifficulty;
  const profile = COMPETITION_DIFFICULTIES[difficulty];
  elRngAiSplit.value = String(profile.targetSplitSec);
  elLblAiSplit.textContent = `${formatSplitShort(profile.targetSplitSec)} /500m`;
  engine.updateConfig({ difficulty, aiTargetSplitSec: profile.targetSplitSec });
});

wireSegmentedControl('seg-train-tier', (val) => {
  activeTrainingTier = val as TrainingTier;
  const firstInTier = getProgramsByTier(activeTrainingTier)[0];
  if (firstInTier) {
    engine.updateConfig({ trainingProgramId: firstInTier.id });
  }
  renderTrainingProgramList();
});

wireSegmentedControl('seg-scenery', (val) => {
  engine.updateConfig({ scenery: val as SceneryTheme });
});

wireSegmentedControl('seg-graphics', (val) => {
  engine.updateConfig({ graphics: val as GraphicsPreset });
});

wireSegmentedControl('seg-startup-delay', (val) => {
  const num = Number(val);
  const startupDelaySec: StartupDelaySec = num === 10 ? 10 : num === 30 ? 30 : 5;
  engine.updateConfig({ startupDelaySec });
  try {
    localStorage.setItem(STARTUP_DELAY_STORAGE_KEY, String(startupDelaySec));
  } catch {
    // Ignore storage errors
  }
});

wireSegmentedControl('seg-voice-pack', (val) => {
  const pack: CoxswainVoicePack = val === 'ryan' ? 'ryan' : 'sonia';
  engine.updateConfig({ coxswainVoicePack: pack });
  try {
    localStorage.setItem(VOICE_PACK_STORAGE_KEY, pack);
  } catch {
    // Ignore storage errors
  }
  engine.audio.previewVoice();
});

document.getElementById('btn-test-voice')!.addEventListener('click', () => {
  engine.audio.previewVoice();
});

elSelGhostRow.addEventListener('change', () => {
  engine.updateConfig({ ghostSelection: elSelGhostRow.value });
});

elBtnSkipCountdown.addEventListener('click', () => {
  engine.skipCountdownNow();
});

wireSegmentedControl('seg-history-period', (val) => {
  activeHistoryPeriod = val as HistoryPeriod;
  renderHistoryModal();
});

// Profile selection & creation
elSelUserProfile.addEventListener('change', () => {
  userStore.setActiveUser(elSelUserProfile.value);
  syncProfileSelectors();
});

elHistUserSelect.addEventListener('change', () => {
  userStore.setActiveUser(elHistUserSelect.value);
  syncProfileSelectors();
  renderHistoryModal();
});

elFormCreateUser.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = elInpNewUserName.value.trim();
  if (!name) return;
  const hr = Number(elInpNewUserHr.value) || 190;
  userStore.createUser(name, hr);
  elInpNewUserName.value = '';
  syncProfileSelectors();
  renderHistoryModal();
});

elBtnDeleteUser.addEventListener('click', () => {
  const active = userStore.getActiveUser();
  if (userStore.deleteUser(active.id)) {
    syncProfileSelectors();
    renderHistoryModal();
  }
});

document.getElementById('btn-open-history')!.addEventListener('click', openHistoryModal);
document.getElementById('btn-hud-history')!.addEventListener('click', openHistoryModal);
document.getElementById('btn-sum-history')!.addEventListener('click', () => {
  elSummaryModal.classList.add('hidden');
  openHistoryModal();
});
document.getElementById('btn-close-history')!.addEventListener('click', closeHistoryModal);
document.getElementById('btn-history-done')!.addEventListener('click', closeHistoryModal);

document.getElementById('btn-export-user-csv')!.addEventListener('click', () => {
  const csv = userStore.exportActiveUserCSV();
  const userSlug = userStore.getActiveUser().name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `scull3d-logbook-${userSlug}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});

// Save & End Row button on HUD
document.getElementById('btn-save-end')!.addEventListener('click', () => {
  const summary = engine.endAndCaptureSummary();
  if (summary) {
    lastSummary = summary;
    userStore.recordWorkoutFromSummary(summary, pm3.getTelemetry().calories);
    void cloudBackup.backupUserData(userStore.exportState());
    renderTrainingProgramList();
    showSummaryModal(summary);
  } else {
    openLauncher();
  }
});

// Sliders & checkboxes
elChkAdaptiveRes.addEventListener('change', () => {
  engine.updateConfig({ adaptiveResolution: elChkAdaptiveRes.checked });
});

elChkCoxVoice.addEventListener('change', () => {
  const on = elChkCoxVoice.checked;
  engine.updateConfig({ coxswainVoice: on });
  elHudVoiceLabel.textContent = on ? 'On' : 'Off';
});

elRngAiSplit.addEventListener('input', () => {
  const sec = Number(elRngAiSplit.value);
  elLblAiSplit.textContent = `${formatSplitShort(sec)} /500m`;
  engine.updateConfig({ aiTargetSplitSec: sec });
});

elRngMaxHr.addEventListener('input', () => {
  const bpm = Number(elRngMaxHr.value);
  elLblMaxHr.textContent = `${bpm} bpm`;
  engine.updateConfig({ maxHrBpm: bpm });
  userStore.updateActiveUserMaxHr(bpm);
});

// USB Connection buttons
async function handleConnectWebHID(): Promise<void> {
  const ok = await pm3.connectWebHID();
  syncConnectionBadges();
  if (!ok) elDiagDrawer.classList.remove('hidden');
}

async function handleConnectBridge(): Promise<void> {
  const ok = await pm3.connectWebSocketBridge('ws://localhost:8765');
  syncConnectionBadges();
  if (!ok) elDiagDrawer.classList.remove('hidden');
}

document.getElementById('btn-connect-hid')!.addEventListener('click', () => void handleConnectWebHID());
document.getElementById('btn-connect-bridge')!.addEventListener('click', () => void handleConnectBridge());
document.getElementById('btn-diag-webhid')!.addEventListener('click', () => void handleConnectWebHID());
document.getElementById('btn-diag-ws')!.addEventListener('click', () => void handleConnectBridge());
document.getElementById('btn-diag-reset')!.addEventListener('click', () => void pm3.resetPM3Workout());
document.getElementById('btn-clear-log')!.addEventListener('click', () => {
  elDiagLog.innerHTML = '';
});
document.getElementById('btn-copy-log')!.addEventListener('click', async () => {
  const btn = document.getElementById('btn-copy-log')!;
  const lines = Array.from(elDiagLog.querySelectorAll('.diag-entry')).map(
    (el) => el.textContent ?? ''
  );
  const header = `Scull3D v1.2.1 PM3 Diagnostics (${new Date().toISOString()})\nDevice: ${elDiagDeviceInfo.textContent}\nFirmware: ${elDiagFirmware.textContent}\nPoll Rate: ${elDiagPollHz.textContent}\n---`;
  const text = `${header}\n${lines.join('\n')}`;
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = 'Copied!';
    window.setTimeout(() => {
      btn.textContent = 'Copy Log';
    }, 1800);
  } catch {
    btn.textContent = 'Select & Ctrl+C';
    window.setTimeout(() => {
      btn.textContent = 'Copy Log';
    }, 2000);
  }
});

// Navigation & HUD actions
document.getElementById('btn-launch-race')!.addEventListener('click', enterWater);
document.getElementById('btn-menu')!.addEventListener('click', openLauncher);
document.getElementById('btn-camera')!.addEventListener('click', () => engine.cycleCamera());
document.getElementById('btn-audio')!.addEventListener('click', () => {
  const next = !engine.audio.isEnabled();
  engine.audio.setEnabled(next);
  elHudAudioLabel.textContent = next ? 'On' : 'Off';
});
document.getElementById('btn-voice')!.addEventListener('click', () => {
  const next = !engine.audio.isVoiceEnabled();
  engine.updateConfig({ coxswainVoice: next });
  elChkCoxVoice.checked = next;
  elHudVoiceLabel.textContent = next ? 'On' : 'Off';
});
document.getElementById('btn-diag')!.addEventListener('click', () => {
  elDiagDrawer.classList.toggle('hidden');
});
document.getElementById('btn-close-diag')!.addEventListener('click', () => {
  elDiagDrawer.classList.add('hidden');
});

// Post-race modal actions
document.getElementById('btn-row-again')!.addEventListener('click', enterWater);
document.getElementById('btn-sum-setup')!.addEventListener('click', openLauncher);
document.getElementById('btn-export-csv')!.addEventListener('click', () => {
  if (!lastSummary) return;
  const rows = [
    ['Split_m', 'Elapsed_s', 'Pace_500m_s', 'Avg_Watts', 'Avg_SPM', 'Avg_HR_BPM'].join(','),
    ...lastSummary.splits.map((s) =>
      [
        s.distanceM,
        s.timeSec.toFixed(2),
        s.split500mSec.toFixed(2),
        s.avgWatts,
        s.avgSpm,
        s.avgHr,
      ].join(',')
    ),
  ];
  const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const suffix = lastSummary.trainingProgramId
    ? getTrainingProgramById(lastSummary.trainingProgramId).code.toLowerCase()
    : lastSummary.mode;
  a.download = `scull3d-${suffix}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});

window.addEventListener('keydown', (e) => {
  // Ignore hotkeys while typing in input fields
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  if (e.code === 'KeyC') {
    engine.cycleCamera();
  } else if (e.code === 'KeyM') {
    const next = !engine.audio.isEnabled();
    engine.audio.setEnabled(next);
    elHudAudioLabel.textContent = next ? 'On' : 'Off';
  } else if (e.code === 'KeyV') {
    const next = !engine.audio.isVoiceEnabled();
    engine.updateConfig({ coxswainVoice: next });
    elChkCoxVoice.checked = next;
    elHudVoiceLabel.textContent = next ? 'On' : 'Off';
  } else if (e.code === 'KeyH') {
    if (elHistoryModal.classList.contains('hidden')) openHistoryModal();
    else closeHistoryModal();
  } else if (e.code === 'KeyD') {
    elDiagDrawer.classList.toggle('hidden');
  } else if (e.code === 'Escape') {
    if (!elHistoryModal.classList.contains('hidden')) {
      closeHistoryModal();
    } else if (!elDiagDrawer.classList.contains('hidden')) {
      elDiagDrawer.classList.add('hidden');
    } else if (elLauncherModal.classList.contains('hidden')) {
      openLauncher();
    }
  }
});

// ==================== GOOGLE DRIVE BACKUP & CRASH LOG UI ====================

const elCrashToast = document.getElementById('crash-recovery-toast')!;
const elCrashToastTitle = document.getElementById('crash-toast-title')!;
const elCrashToastMsg = document.getElementById('crash-toast-msg')!;
const elBackupStatusPill = document.getElementById('backup-status-pill')!;
const elInpGoogleClientId = document.getElementById('inp-google-client-id') as HTMLInputElement;
const elBtnChooseDriveDir = document.getElementById('btn-choose-drive-dir')!;
const elBtnOpenCrashDir = document.getElementById('btn-open-crash-dir')!;
const elCrashCountPill = document.getElementById('crash-count-pill')!;
const elCrashLatestSummary = document.getElementById('crash-latest-summary')!;
const elInpImportJson = document.getElementById('inp-import-json') as HTMLInputElement;

let latestShownCrash: CrashLogEntry | null = null;

function refreshBackupAndCrashUI(): void {
  const cfg = cloudBackup.getConfig();
  elInpGoogleClientId.value = cfg.googleClientId;
  elBackupStatusPill.textContent = cfg.lastBackupStatus;

  const isDesktop = Boolean(window.scull3dDesktop?.isElectron);
  elBtnChooseDriveDir.classList.toggle('hidden', !isDesktop);
  elBtnOpenCrashDir.classList.toggle('hidden', !isDesktop);

  const logs = crashLogger.getLogs();
  elCrashCountPill.textContent = `${logs.length} logged`;
  if (logs.length === 0) {
    elCrashLatestSummary.textContent =
      'No crashes logged. All runtime, USB HID, and WebGL faults are safely caught and saved locally & to Google Drive.';
  } else {
    const top = logs[0];
    const dest = top.savedToGoogleDrive ? 'Local + Google Drive' : 'Local Storage/Disk';
    elCrashLatestSummary.textContent = `Latest (${top.subsystem}): ${top.message} · Saved: ${dest}`;
  }
}

cloudBackup.onStatusChange(() => refreshBackupAndCrashUI());

crashLogger.onCrash((entry) => {
  latestShownCrash = entry;
  elCrashToastTitle.textContent = `Recovered Safely (${entry.subsystem.toUpperCase()})`;
  const where = entry.savedToGoogleDrive
    ? 'Crash log saved locally & backed up to Google Drive.'
    : 'Crash log saved locally.';
  elCrashToastMsg.textContent = `${entry.friendlyMessage} ${where}`;
  elCrashToast.classList.remove('hidden');
  refreshBackupAndCrashUI();
});

document.getElementById('btn-crash-dl')!.addEventListener('click', () => {
  crashLogger.downloadLatestCrashLog(latestShownCrash ?? undefined);
});
document.getElementById('btn-crash-dismiss')!.addEventListener('click', () => {
  elCrashToast.classList.add('hidden');
});

elInpGoogleClientId.addEventListener('change', () => {
  cloudBackup.setGoogleClientId(elInpGoogleClientId.value);
});

document.getElementById('btn-drive-signin')!.addEventListener('click', async () => {
  cloudBackup.setGoogleClientId(elInpGoogleClientId.value);
  const ok = await cloudBackup.connectGoogleDriveOAuth();
  if (ok) {
    await cloudBackup.backupUserData(userStore.exportState());
    await ghostStore.persistAll();
  }
  refreshBackupAndCrashUI();
});

elBtnChooseDriveDir.addEventListener('click', async () => {
  await cloudBackup.chooseDesktopGoogleDriveFolder();
  await cloudBackup.backupUserData(userStore.exportState());
  await ghostStore.persistAll();
  refreshBackupAndCrashUI();
});

document.getElementById('btn-backup-now')!.addEventListener('click', async () => {
  crashLogger.addBreadcrumb('Manual backup triggered');
  await cloudBackup.backupUserData(userStore.exportState());
  await ghostStore.persistAll();
  refreshBackupAndCrashUI();
});

document.getElementById('btn-restore-backup')!.addEventListener('click', async () => {
  const res = await cloudBackup.restoreUserData();
  const ghostsSynced = await ghostStore.syncFromCloud();
  await ghostStore.load();
  syncGhostSelector();
  if (res.state && userStore.importState(res.state)) {
    syncProfileSelectors();
    renderHistoryModal();
    elBackupStatusPill.textContent = ghostsSynced
      ? `Restored profiles & Ghosts from ${res.source}`
      : `Restored from ${res.source}`;
  } else if (ghostsSynced) {
    elBackupStatusPill.textContent = 'Restored binary Ghost archive (.s3dg)';
  } else {
    elBackupStatusPill.textContent = 'No backup found yet';
  }
});

document.getElementById('btn-export-json')!.addEventListener('click', () => {
  cloudBackup.downloadJsonBackup(userStore.exportState());
});

elInpImportJson.addEventListener('change', async () => {
  const file = elInpImportJson.files?.[0];
  if (!file) return;
  try {
    const txt = await file.text();
    const parsed = JSON.parse(txt) as { data?: ReturnType<typeof userStore.exportState> };
    const candidate = parsed.data ?? (parsed as unknown as ReturnType<typeof userStore.exportState>);
    if (userStore.importState(candidate)) {
      syncProfileSelectors();
      renderHistoryModal();
      void cloudBackup.backupUserData(userStore.exportState());
      elBackupStatusPill.textContent = `Imported ${file.name}`;
    } else {
      elBackupStatusPill.textContent = 'Invalid backup JSON file';
    }
  } catch (err) {
    await crashLogger.captureException(
      'storage',
      err,
      'That backup JSON file could not be read. Your existing profiles were not changed.',
      'warning'
    );
  } finally {
    elInpImportJson.value = '';
  }
});

document.getElementById('btn-dl-crash-log')!.addEventListener('click', () => {
  crashLogger.downloadLatestCrashLog();
});

elBtnOpenCrashDir.addEventListener('click', () => {
  void window.scull3dDesktop?.openCrashLogsFolder();
});

document.getElementById('btn-clear-crashes')!.addEventListener('click', () => {
  crashLogger.clearLogs();
  refreshBackupAndCrashUI();
});

// Auto-backup whenever new rower profile is created
elFormCreateUser.addEventListener('submit', () => {
  void cloudBackup.backupUserData(userStore.exportState());
});
document.getElementById('btn-open-history')!.addEventListener('click', refreshBackupAndCrashUI);
document.getElementById('btn-hud-history')!.addEventListener('click', refreshBackupAndCrashUI);

syncProfileSelectors();
syncGhostSelector();
syncConnectionBadges();
refreshBackupAndCrashUI();
crashLogger.addBreadcrumb('Scull3D v1.1 initialized cleanly');
