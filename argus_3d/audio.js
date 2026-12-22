/**
 * ARGUS 3D Factory Floor — Gentle Web Audio Synthesizer
 * Produces subtle low-pass filtered factory ambience and warm, non-screechy
 * alert cues when machines fault or actions are approved.
 */
(function (global) {
  'use strict';

  const ARGUS = (global.ARGUS = global.ARGUS || {});

  class FactoryAudio {
    constructor() {
      this.ctx = null;
      this.masterGain = null;
      this.ambientGain = null;
      this.muted = false;
      this.unlocked = false;
      this.lastAlertAt = 0;
      this.activeFaultLevel = 'nominal';
      this._pulseTimer = null;
      this.proxGain = null;
      this.proxOsc = null;
      this.proxFilter = null;
      this.proxSubOsc = null;

      this._onGesture = this._onGesture.bind(this);
      global.addEventListener('pointerdown', this._onGesture, { passive: true });
      global.addEventListener('keydown', this._onGesture, { passive: true });
    }

    _onGesture() {
      if (!this.unlocked) {
        this._initContext();
      } else if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    }

    _initContext() {
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return;

      try {
        this.ctx = new AudioCtx();
        this.unlocked = true;

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 1;
        this.masterGain.connect(this.ctx.destination);

        // Warm low-pass filtered factory floor hum + soft air rumble (never loud or harsh)
        this.ambientGain = this.ctx.createGain();
        this.ambientGain.gain.value = 0.028;

        const lowpass = this.ctx.createBiquadFilter();
        lowpass.type = 'lowpass';
        lowpass.frequency.value = 185;
        lowpass.Q.value = 0.7;

        // Soft brown-noise buffer for subtle ventilation/floor air
        const bufferSize = this.ctx.sampleRate * 2;
        const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
        const data = noiseBuffer.getChannelData(0);
        let lastOut = 0;
        for (let i = 0; i < bufferSize; i++) {
          const white = Math.random() * 2 - 1;
          lastOut = (lastOut + 0.03 * white) / 1.03;
          data[i] = lastOut * 2.4;
        }
        const noiseSrc = this.ctx.createBufferSource();
        noiseSrc.buffer = noiseBuffer;
        noiseSrc.loop = true;

        // Warm 68 Hz motor hum
        const humOsc = this.ctx.createOscillator();
        humOsc.type = 'sine';
        humOsc.frequency.value = 68;
        const humGain = this.ctx.createGain();
        humGain.gain.value = 0.35;

        noiseSrc.connect(lowpass);
        humOsc.connect(humGain);
        humGain.connect(lowpass);
        lowpass.connect(this.ambientGain);
        this.ambientGain.connect(this.masterGain);

        noiseSrc.start();
        humOsc.start();

        // Spatial proximity layer: warm machine thrum when approaching active bays
        this.proxGain = this.ctx.createGain();
        this.proxGain.gain.value = 0;
        this.proxFilter = this.ctx.createBiquadFilter();
        this.proxFilter.type = 'lowpass';
        this.proxFilter.frequency.value = 210;
        this.proxFilter.Q.value = 0.8;

        this.proxOsc = this.ctx.createOscillator();
        this.proxOsc.type = 'triangle';
        this.proxOsc.frequency.value = 92;

        this.proxSubOsc = this.ctx.createOscillator();
        this.proxSubOsc.type = 'sine';
        this.proxSubOsc.frequency.value = 46;

        const subGain = this.ctx.createGain();
        subGain.gain.value = 0.5;
        this.proxOsc.connect(this.proxFilter);
        this.proxSubOsc.connect(subGain);
        subGain.connect(this.proxFilter);
        this.proxFilter.connect(this.proxGain);
        this.proxGain.connect(this.masterGain);

        this.proxOsc.start();
        this.proxSubOsc.start();

        // Periodic gentle pulse when a fault remains active
        if (!this._pulseTimer) {
          this._pulseTimer = setInterval(() => this._ambientFaultPulse(), 2800);
        }
      } catch (_) {
        // Ignore browsers blocking audio
      }
    }

    setMuted(mute) {
      this.muted = !!mute;
      if (this.ctx && this.masterGain) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 1, now, 0.04);
      }
      return this.muted;
    }

    toggleMute() {
      return this.setMuted(!this.muted);
    }

    setFloorState(worstSeverity) {
      this.activeFaultLevel = worstSeverity || 'nominal';
      if (!this.ctx || !this.ambientGain) return;
      const now = this.ctx.currentTime;
      const targetGain = worstSeverity === 'critical' || worstSeverity === 'high' ? 0.045 : 0.028;
      this.ambientGain.gain.setTargetAtTime(targetGain, now, 0.25);
    }

    _playWarmTone(freq, delaySec, durationSec, gainVal) {
      if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime + delaySec;

      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(520, now); // keeps tone mellow & non-screechy

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(gainVal, now + 0.045);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);

      osc.start(now);
      osc.stop(now + durationSec + 0.02);
    }

    playAlert(severity) {
      const nowMs = Date.now();
      if (nowMs - this.lastAlertAt < 450) return;
      this.lastAlertAt = nowMs;

      if (!this.unlocked) return;
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }

      if (severity === 'critical') {
        this._playWarmTone(230, 0, 0.24, 0.075);
        this._playWarmTone(178, 0.19, 0.34, 0.075);
      } else if (severity === 'high') {
        this._playWarmTone(260, 0, 0.2, 0.06);
        this._playWarmTone(215, 0.16, 0.26, 0.055);
      } else {
        this._playWarmTone(295, 0, 0.22, 0.045);
      }
    }

    playConfirm() {
      if (!this.unlocked || this.muted) return;
      this._playWarmTone(310, 0, 0.14, 0.04);
      this._playWarmTone(415, 0.1, 0.22, 0.04);
    }

    playEStop(pressed) {
      if (!this.unlocked || this.muted) return;
      if (pressed) {
        this._playWarmTone(145, 0, 0.22, 0.08);
        this._playWarmTone(110, 0.08, 0.3, 0.07);
      } else {
        this._playWarmTone(240, 0, 0.14, 0.04);
        this._playWarmTone(320, 0.1, 0.18, 0.04);
      }
    }

    updateProximity(machineId, distance, spinFactor) {
      if (!this.ctx || !this.proxGain || this.muted || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const maxDist = 11.5;
      if (!machineId || distance > maxDist || (spinFactor || 0) <= 0.05) {
        this.proxGain.gain.setTargetAtTime(0, now, 0.18);
        return;
      }

      const proximity = Math.max(0, Math.min(1, 1 - (distance - 2.0) / (maxDist - 2.0)));
      const targetGain = proximity * proximity * 0.026 * Math.min(1, spinFactor);
      const pitchMap = {
        conveyor: [84, 42, 195],
        robot_arm: [112, 56, 230],
        cnc: [138, 69, 275],
        press: [76, 38, 175],
        packaging: [96, 48, 210],
        compressor: [64, 32, 165],
        oven: [72, 36, 155],
        cabinet: [120, 60, 185],
        cooling: [104, 52, 235],
      };
      const [f1, f2, cut] = pitchMap[machineId] || [90, 45, 200];
      this.proxOsc.frequency.setTargetAtTime(f1, now, 0.12);
      this.proxSubOsc.frequency.setTargetAtTime(f2, now, 0.12);
      this.proxFilter.frequency.setTargetAtTime(cut, now, 0.12);
      this.proxGain.gain.setTargetAtTime(targetGain, now, 0.15);
    }

    _ambientFaultPulse() {
      if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
      if (this.activeFaultLevel === 'critical') {
        this._playWarmTone(196, 0, 0.28, 0.032);
      } else if (this.activeFaultLevel === 'high') {
        this._playWarmTone(220, 0, 0.22, 0.024);
      }
    }
  }

  ARGUS.FactoryAudio = FactoryAudio;
})(window);
