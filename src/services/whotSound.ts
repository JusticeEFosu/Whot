const MUTE_KEY = 'whot_sound_muted';

class WhotSoundEngine {
    private ctx: AudioContext | null = null;
    private muted: boolean = typeof localStorage !== 'undefined' && localStorage.getItem(MUTE_KEY) === 'true';

    private getCtx(): AudioContext | null {
        if (this.muted || typeof window === 'undefined') return null;
        if (!this.ctx) {
            const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            if (AudioCtx) this.ctx = new AudioCtx();
        }
        if (this.ctx?.state === 'suspended') {
            this.ctx.resume().catch(() => {});
        }
        return this.ctx;
    }

    isMuted(): boolean {
        return this.muted;
    }

    toggleMute(): boolean {
        this.muted = !this.muted;
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(MUTE_KEY, String(this.muted));
        }
        return this.muted;
    }

    playCardSnap() {
        const ctx = this.getCtx();
        if (!ctx) return;
        const now = ctx.currentTime;
        const bufferSize = Math.floor(ctx.sampleRate * 0.045);
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
            data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.28));
        }
        const src = ctx.createBufferSource();
        src.buffer = buffer;

        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1400;
        filter.Q.value = 1.2;

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.28, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.045);

        src.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        src.start(now);
    }

    playTurnChime() {
        if (!this.muted && typeof navigator !== 'undefined' && navigator.vibrate) {
            navigator.vibrate(20);
        }
        const ctx = this.getCtx();
        if (!ctx) return;
        const now = ctx.currentTime;
        [523.25, 659.25].forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.value = freq;
            gain.gain.setValueAtTime(0.001, now + idx * 0.08);
            gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.08 + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.2);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now + idx * 0.08);
            osc.stop(now + idx * 0.08 + 0.22);
        });
    }

    playWinFanfare() {
        if (!this.muted && typeof navigator !== 'undefined' && navigator.vibrate) {
            navigator.vibrate([30, 40, 50]);
        }
        const ctx = this.getCtx();
        if (!ctx) return;
        const now = ctx.currentTime;
        [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'triangle';
            osc.frequency.value = freq;
            gain.gain.setValueAtTime(0.001, now + idx * 0.09);
            gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.09 + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.35);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now + idx * 0.09);
            osc.stop(now + idx * 0.09 + 0.36);
        });
    }
}

export const whotSound = new WhotSoundEngine();
