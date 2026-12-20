/**
 * Authentic Scull Audio & Emotive Neural British Coxswain Voice Engine (v1.3)
 *
 * - Layered procedural Web Audio API scull acoustics:
 *     * Continuous carbon-hull water glide + bow wave rush (auto-ducks smoothly when Cox speaks)
 *     * Oarlock gate click / feather tap
 *     * Dual-band blade catch splash & deep underwater drive pull scaled by Watts
 *     * Start horn, interval bell chime, finish horn + grandstand crowd cheer
 * - Studio-Quality Offline Neural Coxswain Voice Packs (100% offline MP3s — zero robotic SAPI!):
 *     * "sonia" — Energetic British Female Coxswain (en-GB-SoniaNeural, emotion-tuned prosody)
 *     * "ryan"  — Warm, Commanding British Male Coach (en-GB-RyanNeural, emotion-tuned prosody)
 *     * Uses HTMLAudioElement for 100% reliability on both Electron file:// and HTTPS web browsers.
 */

import type { CoxswainVoicePack } from './types';

export type CoxswainBannerCallback = (
  text: string,
  tone: 'neutral' | 'push' | 'encourage' | 'lead' | 'training'
) => void;

export type CoxswainClipId =
  | 'preview'
  | 'cd_30'
  | 'cd_10'
  | 'cd_5'
  | 'go_race'
  | 'go_ghost'
  | 'go_free'
  | 'go_train'
  | 'catch_1'
  | 'catch_2'
  | 'catch_3'
  | 'catch_4'
  | 'catch_5'
  | 'catch_6'
  | 'behind_1'
  | 'behind_2'
  | 'behind_3'
  | 'behind_4'
  | 'behind_5'
  | 'behind_6'
  | 'lead_1'
  | 'lead_2'
  | 'lead_3'
  | 'lead_4'
  | 'lead_5'
  | 'mile_1000'
  | 'mile_500_lead'
  | 'mile_500_chase'
  | 'mile_250'
  | 'train_warmup'
  | 'train_work_1'
  | 'train_work_2'
  | 'train_work_3'
  | 'train_sprint_1'
  | 'train_sprint_2'
  | 'train_rest'
  | 'train_cooldown'
  | 'finish_win'
  | 'finish_race'
  | 'finish_train';

interface VoiceLine {
  clipId: CoxswainClipId;
  text: string;
}

const LINES_CATCHING_UP: VoiceLine[] = [
  {
    clipId: 'catch_1',
    text: "Come on! They're closing right on your stern — don't give them an inch! Big legs, power ten right now!",
  },
  {
    clipId: 'catch_2',
    text: 'Rival surging in the next lane! Answer them! Crisp catch, smash those legs down!',
  },
  {
    clipId: 'catch_3',
    text: "Neck and neck! You've got more in the tank than they do — hold your length and press through!",
  },
  {
    clipId: 'catch_4',
    text: 'Hold them off! Keep that handle drawing flat and make them fight for every single metre!',
  },
  {
    clipId: 'catch_5',
    text: "They're trying to move on you — not today! Sharp blades in, drive hard through the heels!",
  },
  {
    clipId: 'catch_6',
    text: 'Right beside you! Stay fierce, stay tall, and push away on these next five strokes!',
  },
];

const LINES_FALLING_BEHIND: VoiceLine[] = [
  {
    clipId: 'behind_1',
    text: "Hey, stay composed — don't rush the slide! Deep catch, heavy drive, we're reeling them right back in!",
  },
  {
    clipId: 'behind_2',
    text: "Breathe cleanly on the recovery! You've got plenty of strength left — long, heavy strokes, come on!",
  },
  {
    clipId: 'behind_3',
    text: "Walk it back stroke by stroke! Hang off the handle, trust your legs — you've got this!",
  },
  {
    clipId: 'behind_4',
    text: 'Keep your head up! Tall through the back, lock into your rhythm, and start eating into that gap!',
  },
  {
    clipId: 'behind_5',
    text: 'Dig deep now! Every single stroke counts — smooth hands away, then explode off the footplate!',
  },
  {
    clipId: 'behind_6',
    text: "Relax the shoulders on the recovery — then unleash everything you've got through the middle!",
  },
];

const LINES_TAKING_LEAD: VoiceLine[] = [
  {
    clipId: 'lead_1',
    text: 'Yes! Moving right through them! Bow ball in front — keep that pressure pouring on!',
  },
  {
    clipId: 'lead_2',
    text: "Brilliant surge! You've got clean water now — stay long, stay loose, and own this race!",
  },
  {
    clipId: 'lead_3',
    text: "Look at that boat speed! Keep those puddles spinning behind the stern — you're flying!",
  },
  {
    clipId: 'lead_4',
    text: "You're pulling away! What a move — hold this rhythm and don't look back!",
  },
  {
    clipId: 'lead_5',
    text: 'Outstanding! Clear water ahead — breathe, stay tall, and make every stroke a beauty!',
  },
];

const TRAIN_WORK_CLIPS: CoxswainClipId[] = ['train_work_1', 'train_work_2', 'train_work_3'];
const TRAIN_SPRINT_CLIPS: CoxswainClipId[] = ['train_sprint_1', 'train_sprint_2'];

export class RowingAudioEngine {
  private ctx: AudioContext | null = null;
  private sfxEnabled = false;
  private voiceEnabled = true;
  private voicePack: CoxswainVoicePack = 'sonia';
  private hullNoiseGain: GainNode | null = null;
  private hullFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Managed neural MP3 audio playback (works reliably on Electron file:// AND HTTPS web)
  private activeVoiceEl: HTMLAudioElement | null = null;
  private isVoicePlaying = false;
  private readonly audioCache = new Map<string, HTMLAudioElement>();

  private bannerCallback: CoxswainBannerCallback | null = null;
  private lastCalloutTime = 0;
  private lineCursor = 0;
  private trainCursor = 0;
  private announced1000m = false;
  private announced500m = false;
  private announced250m = false;
  private prevBestGapM = 0;
  private prevRank = 1;

  public setBannerCallback(cb: CoxswainBannerCallback): void {
    this.bannerCallback = cb;
  }

  public isEnabled(): boolean {
    return this.sfxEnabled;
  }

  public isVoiceEnabled(): boolean {
    return this.voiceEnabled;
  }

  public getVoicePack(): CoxswainVoicePack {
    return this.voicePack;
  }

  public setVoicePack(pack: CoxswainVoicePack): void {
    this.voicePack = pack;
  }

  public setEnabled(on: boolean): void {
    this.sfxEnabled = on;
    if (on) {
      this.ensureInitialized();
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
    } else {
      this.stopVoicePlayback();
      if (this.hullNoiseGain && this.ctx) {
        this.hullNoiseGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      }
    }
  }

  public setVoiceEnabled(on: boolean): void {
    this.voiceEnabled = on;
    if (!on) {
      this.stopVoicePlayback();
    }
  }

  public stopVoicePlayback(): void {
    if (this.activeVoiceEl) {
      try {
        this.activeVoiceEl.pause();
        this.activeVoiceEl.currentTime = 0;
      } catch {
        // Ignore audio element stop errors
      }
      this.activeVoiceEl = null;
    }
    this.isVoicePlaying = false;
  }

  public resetRaceCallouts(): void {
    this.lastCalloutTime = performance.now() - 8000;
    this.announced1000m = false;
    this.announced500m = false;
    this.announced250m = false;
    this.prevBestGapM = 0;
    this.prevRank = 1;
    this.stopVoicePlayback();
  }

  /**
   * Immediately play the selected British neural Coxswain preview line from the Setup screen.
   */
  public previewVoice(): void {
    this.stopVoicePlayback();
    this.playNeuralClip('preview');
  }

  /**
   * Pick an emotive neural voice clip ID for a structured training block transition.
   */
  public pickTrainingBlockClip(blockType: 'warmup' | 'work' | 'rest' | 'sprint' | 'cooldown'): CoxswainClipId {
    if (blockType === 'warmup') return 'train_warmup';
    if (blockType === 'rest') return 'train_rest';
    if (blockType === 'cooldown') return 'train_cooldown';
    if (blockType === 'sprint') {
      return TRAIN_SPRINT_CLIPS[this.trainCursor++ % TRAIN_SPRINT_CLIPS.length];
    }
    return TRAIN_WORK_CLIPS[this.trainCursor++ % TRAIN_WORK_CLIPS.length];
  }

  private playNeuralClip(clipId: CoxswainClipId): void {
    if (typeof Audio === 'undefined') return;
    const key = `${this.voicePack}/${clipId}`;
    const src = `./audio/coxswain/${this.voicePack}/${clipId}.mp3`;

    let el = this.audioCache.get(key);
    if (!el) {
      el = new Audio(src);
      el.preload = 'auto';
      this.audioCache.set(key, el);
    }

    this.stopVoicePlayback();
    this.activeVoiceEl = el;
    el.volume = 0.94;
    el.currentTime = 0;
    this.isVoicePlaying = true;

    const onDone = () => {
      if (this.activeVoiceEl === el) {
        this.isVoicePlaying = false;
        this.activeVoiceEl = null;
      }
    };
    el.onended = onDone;
    el.onerror = onDone;

    try {
      const playPromise = el.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          onDone();
        });
      }
    } catch {
      onDone();
    }
  }

  /**
   * Deliver an emotive Coxswain callout using our bundled British Neural Voice Pack
   * and surface the matching subtitle in the HUD radio strip.
   */
  public callout(
    text: string,
    tone: 'neutral' | 'push' | 'encourage' | 'lead' | 'training' = 'neutral',
    priority = false,
    clipId?: CoxswainClipId
  ): void {
    const now = performance.now();
    if (!priority && now - this.lastCalloutTime < 13500) {
      return;
    }
    if (!priority && this.isVoicePlaying) {
      return;
    }
    this.lastCalloutTime = now;

    if (this.bannerCallback) {
      this.bannerCallback(text, tone);
    }

    if (this.voiceEnabled && this.sfxEnabled && clipId) {
      this.playNeuralClip(clipId);
    }
  }

  /**
   * Evaluate live competition gaps every ~1s to deliver dynamic, emotive scull support.
   */
  public evaluateRaceSituation(
    raceTimeSec: number,
    playerDistM: number,
    targetDistM: number,
    playerRank: number,
    nearestRivalGapM: number, // positive = rival ahead of player, negative = rival behind player
    closestRivalName: string
  ): void {
    if (raceTimeSec < 5) return;
    const remaining = targetDistM - playerDistM;

    // 1. Distance milestones (high priority)
    if (targetDistM >= 1800 && remaining <= 1000 && remaining > 920 && !this.announced1000m) {
      this.announced1000m = true;
      this.callout(
        'Halfway! 1,000 metres gone, 1,000 to go — settle in and wind up the pressure!',
        'encourage',
        true,
        'mile_1000'
      );
      return;
    }
    if (targetDistM >= 1500 && remaining <= 500 && remaining > 440 && !this.announced500m) {
      this.announced500m = true;
      if (playerRank === 1) {
        this.callout(
          "Final 500 metres! You're in front — lift the rate and bring this victory home!",
          'push',
          true,
          'mile_500_lead'
        );
      } else {
        this.callout(
          `Final 500 metres! ${closestRivalName} is right in front of you — wind it up and hunt them down!`,
          'push',
          true,
          'mile_500_chase'
        );
      }
      return;
    }
    if (remaining <= 250 && remaining > 180 && !this.announced250m) {
      this.announced250m = true;
      this.callout(
        'Final 250 metres! Rate up, legs down, empty the tank all the way to the finish line!',
        'push',
        true,
        'mile_250'
      );
      return;
    }

    // 2. Overtaking into 1st place
    if (playerRank === 1 && this.prevRank > 1 && raceTimeSec > 10) {
      this.prevRank = playerRank;
      const line = LINES_TAKING_LEAD[this.lineCursor++ % LINES_TAKING_LEAD.length];
      this.callout(line.text, 'lead', false, line.clipId);
      return;
    }
    this.prevRank = playerRank;

    // 3. Rival rapidly catching up / tight battle within 4.5m
    const rivalClosingFast = nearestRivalGapM > this.prevBestGapM + 0.8;
    this.prevBestGapM = nearestRivalGapM;

    if (Math.abs(nearestRivalGapM) <= 4.5 && rivalClosingFast) {
      const line = LINES_CATCHING_UP[this.lineCursor++ % LINES_CATCHING_UP.length];
      this.callout(`${closestRivalName}: ${line.text}`, 'push', false, line.clipId);
      return;
    }

    // 4. Player falling behind (> 6.5m behind nearest leader)
    if (nearestRivalGapM > 6.5) {
      const line = LINES_FALLING_BEHIND[this.lineCursor++ % LINES_FALLING_BEHIND.length];
      this.callout(line.text, 'encourage', false, line.clipId);
    }
  }

  private ensureInitialized(): void {
    if (this.ctx) return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    // 2.5-second pink-weighted noise buffer for realistic water acoustics
    const len = Math.floor(ctx.sampleRate * 2.5);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0,
      b1 = 0,
      b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.04) * 0.45;
    }
    this.noiseBuffer = buffer;

    // Continuous hull glide water rush
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 390;
    filter.Q.value = 0.75;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start();

    this.hullFilter = filter;
    this.hullNoiseGain = gain;
  }

  public updateHullWater(speedMps: number): void {
    if (!this.sfxEnabled || !this.ctx || !this.hullNoiseGain || !this.hullFilter) return;
    const norm = Math.min(1, Math.max(0, speedMps / 5.4));
    const now = this.ctx.currentTime;
    // Gently duck water rush by 45% while the Coxswain is speaking so the human voice stays crystal clear
    const duck = this.isVoicePlaying ? 0.55 : 1.0;
    this.hullNoiseGain.gain.setTargetAtTime(norm * 0.16 * duck, now, 0.12);
    this.hullFilter.frequency.setTargetAtTime(260 + norm * 680, now, 0.1);
  }

  /**
   * Authentic two-layer scull catch: crisp oarlock gate click + deep blade splash & water pull.
   */
  public playOarSplash(intensity = 1.0): void {
    if (!this.sfxEnabled || !this.ctx || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const duck = this.isVoicePlaying ? 0.65 : 1.0;

    // 1. Subtle carbon oarlock gate click at catch
    const clickOsc = ctx.createOscillator();
    const clickGain = ctx.createGain();
    clickOsc.type = 'triangle';
    clickOsc.frequency.setValueAtTime(1150, now);
    clickOsc.frequency.exponentialRampToValueAtTime(340, now + 0.028);
    clickGain.gain.setValueAtTime(0.06 * duck, now);
    clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
    clickOsc.connect(clickGain);
    clickGain.connect(ctx.destination);
    clickOsc.start(now);
    clickOsc.stop(now + 0.035);

    // 2. High-frequency blade entry splash
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(840, now);
    filter.frequency.exponentialRampToValueAtTime(240, now + 0.34);
    filter.Q.value = 1.1;

    const gain = ctx.createGain();
    const peak = Math.min(0.32, 0.13 + intensity * 0.14) * duck;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now, Math.random() * 1.4, 0.4);

    // 3. Low-frequency underwater drive surge (gives weight to powerful strokes)
    const subSrc = ctx.createBufferSource();
    subSrc.buffer = this.noiseBuffer;
    const subFilter = ctx.createBiquadFilter();
    subFilter.type = 'lowpass';
    subFilter.frequency.setValueAtTime(190, now);
    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(
      Math.min(0.24, 0.08 + intensity * 0.11) * duck,
      now + 0.06
    );
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    subSrc.connect(subFilter);
    subFilter.connect(subGain);
    subGain.connect(ctx.destination);
    subSrc.start(now, Math.random() * 1.2, 0.58);
  }

  public playIntervalChime(): void {
    if (!this.sfxEnabled) return;
    this.ensureInitialized();
    if (!this.ctx) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const notes = [659.25, 880]; // E5 -> A5 pleasant training bell
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.12;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.14, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.36);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.38);
    });
  }

  public playCountdownTone(isGo: boolean): void {
    if (!this.sfxEnabled) return;
    this.ensureInitialized();
    if (!this.ctx) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = isGo ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isGo ? 880 : 520, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isGo ? 0.19 : 0.12, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isGo ? 0.48 : 0.18));

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + (isGo ? 0.5 : 0.2));
  }

  public playFinishHorn(): void {
    if (!this.sfxEnabled) return;
    this.ensureInitialized();
    if (!this.ctx) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    for (const freq of [392, 587.33]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 1150;

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.11, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.05);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 1.1);
    }

    // Subtle grandstand cheer swell
    if (this.noiseBuffer) {
      const crowd = ctx.createBufferSource();
      crowd.buffer = this.noiseBuffer;
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 1050;
      band.Q.value = 0.6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now + 0.1);
      g.gain.linearRampToValueAtTime(0.11, now + 0.55);
      g.gain.exponentialRampToValueAtTime(0.001, now + 2.2);
      crowd.connect(band);
      band.connect(g);
      g.connect(ctx.destination);
      crowd.start(now + 0.1, 0, 2.2);
    }
  }
}
