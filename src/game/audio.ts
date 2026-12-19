/**
 * Authentic Scull Audio & Dynamic Coxswain / Coach Voice Engine
 *
 * - Layered procedural Web Audio API scull acoustics (zero external audio files):
 *     * Continuous carbon-hull water glide + bow wave rush
 *     * Oarlock gate click / feather tap
 *     * Dual-band blade catch splash & deep underwater drive pull scaled by Watts
 *     * Start horn, interval bell chime, finish horn + grandstand crowd cheer
 * - Situational Coxswain / Coach Support (Web Speech API + live HUD subtitle callback):
 *     * Reacts dynamically when AI competitors catch up, when the player falls behind,
 *       when overtaking into the lead, at 500m / red-buoy 250m sprint marks, and across
 *       all 20 structured training programmes.
 */

export type CoxswainBannerCallback = (
  text: string,
  tone: 'neutral' | 'push' | 'encourage' | 'lead' | 'training'
) => void;

const LINES_CATCHING_UP = [
  'They are closing on your bow! Hold your length — legs down, power ten!',
  'Rival surging in the next lane! Crisp catch, answer them right now!',
  'Neck and neck! Keep the handle drawing flat and press through the middle!',
  'Don’t give them an inch! Sharp blades in, drive with the legs!',
];

const LINES_FALLING_BEHIND = [
  'Stay composed — don’t rush the slide! Deep catch, heavy drive, reel them back in!',
  'Breathe cleanly on the recovery. Long, heavy strokes — you’ve got this!',
  'Walk it back stroke by stroke! Hang off the handle and push through the heels!',
  'Stay tall through the back! Find your rhythm and close that gap!',
];

const LINES_TAKING_LEAD = [
  'Moving right through them! Bow ball in front — keep the pressure on!',
  'You’ve got clean water! Stay long, stay loose, and own this rhythm!',
  'Great surge! Keep the puddles spinning behind the stern!',
];

export class RowingAudioEngine {
  private ctx: AudioContext | null = null;
  private sfxEnabled = false;
  private voiceEnabled = true;
  private hullNoiseGain: GainNode | null = null;
  private hullFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private bannerCallback: CoxswainBannerCallback | null = null;
  private lastCalloutTime = 0;
  private lineCursor = 0;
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

  public setEnabled(on: boolean): void {
    this.sfxEnabled = on;
    if (on) {
      this.ensureInitialized();
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
    } else if (this.hullNoiseGain && this.ctx) {
      this.hullNoiseGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
    }
  }

  public setVoiceEnabled(on: boolean): void {
    this.voiceEnabled = on;
    if (!on && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  public resetRaceCallouts(): void {
    this.lastCalloutTime = performance.now() - 8000;
    this.announced500m = false;
    this.announced250m = false;
    this.prevBestGapM = 0;
    this.prevRank = 1;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  /**
   * Speak a short, punchy coxswain callout (if Voice enabled) and always surface it
   * in the HUD coxswain radio strip.
   */
  public callout(
    text: string,
    tone: 'neutral' | 'push' | 'encourage' | 'lead' | 'training' = 'neutral',
    priority = false
  ): void {
    const now = performance.now();
    if (!priority && now - this.lastCalloutTime < 13500) {
      return;
    }
    this.lastCalloutTime = now;

    if (this.bannerCallback) {
      this.bannerCallback(text, tone);
    }

    if (
      this.voiceEnabled &&
      this.sfxEnabled &&
      typeof window !== 'undefined' &&
      'speechSynthesis' in window
    ) {
      try {
        if (priority) window.speechSynthesis.cancel();
        const utt = new SpeechSynthesisUtterance(text);
        utt.rate = 1.07;
        utt.pitch = 1.0;
        utt.volume = 0.88;
        window.speechSynthesis.speak(utt);
      } catch {
        // Gracefully ignore speech synthesis errors on restricted platforms
      }
    }
  }

  /**
   * Evaluate live competition gaps every ~1s to deliver dynamic scull support & encouragement.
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
    if (targetDistM >= 1500 && remaining <= 500 && remaining > 440 && !this.announced500m) {
      this.announced500m = true;
      const msg =
        playerRank === 1
          ? 'Final 500 meters! Hold your lead — lift the rate and finish strong!'
          : `Final 500 meters! ${closestRivalName} is right there — wind it up and hunt them down!`;
      this.callout(msg, 'push', true);
      return;
    }
    if (remaining <= 250 && remaining > 180 && !this.announced250m) {
      this.announced250m = true;
      this.callout(
        'Red buoys! Final 250 meters — rate up, legs down, empty the tank to the line!',
        'push',
        true
      );
      return;
    }

    // 2. Overtaking into 1st place
    if (playerRank === 1 && this.prevRank > 1 && raceTimeSec > 10) {
      this.prevRank = playerRank;
      const line = LINES_TAKING_LEAD[this.lineCursor++ % LINES_TAKING_LEAD.length];
      this.callout(line, 'lead', false);
      return;
    }
    this.prevRank = playerRank;

    // 3. AI competitor rapidly catching up / tight battle within 4.5m
    const rivalClosingFast = nearestRivalGapM > this.prevBestGapM + 0.8;
    this.prevBestGapM = nearestRivalGapM;

    if (Math.abs(nearestRivalGapM) <= 4.5 && rivalClosingFast) {
      const line = LINES_CATCHING_UP[this.lineCursor++ % LINES_CATCHING_UP.length];
      this.callout(`${closestRivalName}: ${line}`, 'push', false);
      return;
    }

    // 4. Player falling behind (> 6.5m behind nearest leader)
    if (nearestRivalGapM > 6.5) {
      const line = LINES_FALLING_BEHIND[this.lineCursor++ % LINES_FALLING_BEHIND.length];
      this.callout(line, 'encourage', false);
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
    this.hullNoiseGain.gain.setTargetAtTime(norm * 0.16, now, 0.1);
    this.hullFilter.frequency.setTargetAtTime(260 + norm * 680, now, 0.1);
  }

  /**
   * Authentic two-layer scull catch: crisp oarlock gate click + deep blade splash & water pull.
   */
  public playOarSplash(intensity = 1.0): void {
    if (!this.sfxEnabled || !this.ctx || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // 1. Subtle carbon oarlock gate click at catch
    const clickOsc = ctx.createOscillator();
    const clickGain = ctx.createGain();
    clickOsc.type = 'triangle';
    clickOsc.frequency.setValueAtTime(1150, now);
    clickOsc.frequency.exponentialRampToValueAtTime(340, now + 0.028);
    clickGain.gain.setValueAtTime(0.06, now);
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
    const peak = Math.min(0.32, 0.13 + intensity * 0.14);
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
    subGain.gain.linearRampToValueAtTime(Math.min(0.24, 0.08 + intensity * 0.11), now + 0.06);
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
