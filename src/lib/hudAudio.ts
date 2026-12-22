// Procedural Arknights: Endfield razor-sharp tactile UI sound engine (Web Audio API).
// Zero melodic sine "toeng toeng", zero downward pitch-drop "pop pop":
//   - Hover: ultra-brief 3.5ms razor-thin high-frequency micro-tick
//   - Click: single sharp 8ms titanium micro-switch / shutter blade snap ("TSK!")
//   - Switch: single sharp click + dry 28ms high-passed carbon slide (no second hit)
//   - Tick / Toggle: crisp dry mechanical detent / rocker switch snap
//   - Minigame: crisp 3D-pixel retro chiptune drop / merge / skill cues
// Zero external audio files; unlocks cleanly on the first user gesture.

const PENTATONIC = [587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98];

class HudAudioEngine {
	private ctx: AudioContext | null = null;
	private master: GainNode | null = null;
	private bladeBuf: AudioBuffer | null = null;
	private tickBuf: AudioBuffer | null = null;
	private slideBuf: AudioBuffer | null = null;
	private muted = false;
	private lastHover = 0;
	private unlocked = false;

	constructor() {
		try {
			this.muted = localStorage.getItem('hud-sfx') === 'off';
		} catch {
			this.muted = false;
		}
		if (typeof window !== 'undefined') {
			const unlock = () => {
				if (this.unlocked) return;
				this.unlocked = true;
				if (!this.muted) this.getContext();
			};
			window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
			window.addEventListener('keydown', unlock, { capture: true, passive: true });
		}
	}

	isMuted(): boolean {
		return this.muted;
	}

	setMuted(next: boolean): void {
		this.muted = next;
		try {
			localStorage.setItem('hud-sfx', next ? 'off' : 'on');
		} catch {
			// private storage
		}
		window.dispatchEvent(new CustomEvent('hud-sfx-change', { detail: !next }));
		if (!next) this.playBoot();
	}

	toggleMute(): boolean {
		this.setMuted(!this.muted);
		return !this.muted;
	}

	getContext(): AudioContext | null {
		if (typeof window === 'undefined') return null;
		const AC =
			window.AudioContext ||
			(window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
		if (!AC) return null;
		if (!this.ctx) {
			this.ctx = new AC();
			this.buildBus(this.ctx);
		}
		if (this.ctx.state === 'suspended') {
			this.ctx.resume().catch(() => {});
		}
		return this.ctx;
	}

	private buildBus(ctx: AudioContext): void {
		const comp = ctx.createDynamicsCompressor();
		comp.threshold.value = -10;
		comp.knee.value = 4;
		comp.ratio.value = 8;
		comp.attack.value = 0.0003;
		comp.release.value = 0.025;

		const master = ctx.createGain();
		master.gain.value = 0.92;
		master.connect(comp);
		comp.connect(ctx.destination);
		this.master = master;

		// Deterministic PRNG so every switch click has consistent razor-sharp timbre
		let seed = 0x5eed1234;
		const rand = () => {
			seed = (seed * 1664525 + 1013904223) >>> 0;
			return (seed / 0xffffffff) * 2 - 1;
		};

		// 1. Razor-sharp 9ms titanium micro-switch blade snap (hard leading edge spike + tight cutoff)
		const bLen = Math.floor(ctx.sampleRate * 0.009);
		const bBuf = ctx.createBuffer(1, bLen, ctx.sampleRate);
		const bData = bBuf.getChannelData(0);
		for (let i = 0; i < bLen; i++) {
			const t = i / bLen;
			const edge = i === 0 ? 1.0 : i === 1 ? -0.85 : i === 2 ? 0.55 : i === 3 ? -0.35 : 0;
			const body = rand() * Math.exp(-t * 14.0);
			bData[i] = Math.max(-1, Math.min(1, edge * 0.85 + body * 0.95));
		}
		this.bladeBuf = bBuf;

		// 2. Ultra-tight 5ms precision detent tick (zero ring, crisp cut)
		const tLen = Math.floor(ctx.sampleRate * 0.005);
		const tBuf = ctx.createBuffer(1, tLen, ctx.sampleRate);
		const tData = tBuf.getChannelData(0);
		for (let i = 0; i < tLen; i++) {
			const t = i / tLen;
			const edge = i === 0 ? 0.9 : i === 1 ? -0.7 : 0;
			tData[i] = Math.max(-1, Math.min(1, edge * 0.75 + rand() * Math.exp(-t * 18.0)));
		}
		this.tickBuf = tBuf;

		// 3. Dry 42ms matte-carbon mechanical slide
		const sLen = Math.floor(ctx.sampleRate * 0.042);
		const sBuf = ctx.createBuffer(1, sLen, ctx.sampleRate);
		const sData = sBuf.getChannelData(0);
		for (let i = 0; i < sLen; i++) {
			const t = i / sLen;
			const env = Math.sin(Math.PI * t) * Math.exp(-t * 3.0);
			sData[i] = rand() * env;
		}
		this.slideBuf = sBuf;
	}

	private run(fn: (ctx: AudioContext, out: AudioNode) => void, requireRunning = false): void {
		if (this.muted) return;
		const ctx = this.getContext();
		if (!ctx || !this.master) return;
		if (requireRunning && ctx.state !== 'running') return;
		if (ctx.state === 'suspended') {
			ctx.resume().catch(() => {});
		}
		fn(ctx, this.master);
	}

	private snap(
		ctx: AudioContext,
		out: AudioNode,
		kind: 'blade' | 'tick' | 'slide',
		freq: number,
		q: number,
		dur: number,
		gainVal: number,
		delay = 0,
		filterType: BiquadFilterType = 'bandpass',
		freqEnd?: number,
	) {
		const buf =
			kind === 'blade' ? this.bladeBuf : kind === 'tick' ? this.tickBuf : this.slideBuf;
		if (!buf) return;
		const t0 = ctx.currentTime + delay;
		const src = ctx.createBufferSource();
		src.buffer = buf;
		const filter = ctx.createBiquadFilter();
		filter.type = filterType;
		filter.frequency.setValueAtTime(freq, t0);
		if (freqEnd && freqEnd !== freq) {
			filter.frequency.exponentialRampToValueAtTime(freqEnd, t0 + dur);
		}
		filter.Q.setValueAtTime(q, t0);
		const g = ctx.createGain();
		g.gain.setValueAtTime(gainVal, t0);
		g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
		src.connect(filter);
		filter.connect(g);
		g.connect(out);
		src.start(t0);
		src.stop(t0 + dur + 0.004);
	}

	/** Retro crisp pixel-synth blip ONLY for the 3D Pixel Minigame (never used on UI buttons). */
	private pixelBlip(
		ctx: AudioContext,
		out: AudioNode,
		freq: number,
		dur: number,
		gainVal: number,
		delay = 0,
		type: OscillatorType = 'square',
	) {
		const t0 = ctx.currentTime + delay;
		const osc = ctx.createOscillator();
		const lpf = ctx.createBiquadFilter();
		lpf.type = 'lowpass';
		lpf.frequency.value = 3400;
		const g = ctx.createGain();
		osc.type = type;
		osc.frequency.setValueAtTime(Math.max(110, freq), t0);
		g.gain.setValueAtTime(0.0001, t0);
		g.gain.linearRampToValueAtTime(gainVal, t0 + 0.002);
		g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
		osc.connect(lpf);
		lpf.connect(g);
		g.connect(out);
		osc.start(t0);
		osc.stop(t0 + dur + 0.006);
	}

	/** Whisper-light 3.5ms crisp edge hover tick (ZERO tonal ring). */
	playHover(pitchScale = 1): void {
		const now = performance.now();
		if (now - this.lastHover < 55) return;
		this.lastHover = now;
		const d = Math.max(0.9, Math.min(1.12, pitchScale));
		this.run((ctx, out) => {
			this.snap(ctx, out, 'tick', 7400 * d, 0.9, 0.0038, 0.024, 0, 'highpass');
		}, true);
	}

	/** Single razor-sharp Endfield blade/shutter UI click (dry, instantaneous, ZERO "toeng" / "pop"). */
	playClick(): void {
		this.run((ctx, out) => {
			// Crisp high metallic edge cut
			this.snap(ctx, out, 'blade', 4400, 0.85, 0.0065, 0.17, 0, 'highpass');
			// Tight dry mechanical switch body (mid-band noise ONLY — zero sine ring!)
			this.snap(ctx, out, 'blade', 1350, 1.35, 0.0085, 0.14, 0, 'bandpass');
		});
	}

	/** Razor-sharp panel switch: crisp blade click + brief dry high-pass carbon slide. */
	playSwitch(dir: 'forward' | 'back' | 'neutral' = 'neutral'): void {
		this.run((ctx, out) => {
			const f0 = dir === 'back' ? 5800 : 3200;
			const f1 = dir === 'back' ? 2800 : 6800;
			this.snap(ctx, out, 'blade', 4600, 0.85, 0.0065, 0.155, 0, 'highpass');
			this.snap(ctx, out, 'blade', 1420, 1.4, 0.008, 0.12, 0, 'bandpass');
			this.snap(ctx, out, 'slide', f0, 1.5, 0.032, 0.034, 0.003, 'bandpass', f1);
		});
	}

	/** Ultra-crisp precision detent tick for tabs, zoom (+/-), and filters. */
	playTick(up = true): void {
		this.run((ctx, out) => {
			this.snap(ctx, out, 'tick', up ? 5600 : 3900, 1.0, 0.0048, 0.13, 0, 'highpass');
			this.snap(ctx, out, 'tick', up ? 2100 : 1550, 1.6, 0.0055, 0.085, 0, 'bandpass');
		});
	}

	/** Crisp dual-notch tactical lock when placing a map pin. */
	playPinDrop(): void {
		this.run((ctx, out) => {
			this.snap(ctx, out, 'blade', 4800, 0.9, 0.006, 0.14, 0, 'highpass');
			this.snap(ctx, out, 'tick', 6800, 1.1, 0.0045, 0.095, 0.018, 'highpass');
		});
	}

	/** Crisp 3D-pixel drop cue in Closure's Minigame. */
	playDrop(): void {
		this.run((ctx, out) => {
			this.snap(ctx, out, 'tick', 3600, 1.1, 0.005, 0.075, 0, 'highpass');
			this.pixelBlip(ctx, out, 392, 0.026, 0.026, 0, 'triangle');
		});
	}

	/** Retro-crisp ascending merge cue for the 3D Pixel Pet Minigame. */
	playMerge(tier: number): void {
		this.run((ctx, out) => {
			const f = PENTATONIC[Math.min(Math.max(0, tier), PENTATONIC.length - 1)];
			this.pixelBlip(ctx, out, f, 0.055, 0.036, 0, 'square');
			this.pixelBlip(ctx, out, f * 1.5, 0.07, 0.028, 0.045, 'square');
		});
	}

	/** Retro skill activation sweep for the 3D Pixel Pet Minigame. */
	playSkill(): void {
		this.run((ctx, out) => {
			this.snap(ctx, out, 'slide', 2200, 1.4, 0.042, 0.055, 0, 'bandpass', 6400);
			this.pixelBlip(ctx, out, 784, 0.04, 0.028, 0, 'square');
			this.pixelBlip(ctx, out, 1174.66, 0.055, 0.026, 0.035, 'square');
		});
	}

	/** Descending retro game-over cue in Minigame. */
	playGameOver(): void {
		this.run((ctx, out) => {
			this.pixelBlip(ctx, out, 440, 0.08, 0.036, 0, 'square');
			this.pixelBlip(ctx, out, 330, 0.1, 0.032, 0.085, 'square');
			this.pixelBlip(ctx, out, 220, 0.14, 0.03, 0.18, 'triangle');
		});
	}

	/** Crisp mechanical rocker switch snap for OPS <-> LAB toggle. */
	playToggle(toLight: boolean): void {
		this.run((ctx, out) => {
			this.snap(ctx, out, 'blade', toLight ? 5000 : 3400, 0.85, 0.0075, 0.18, 0, 'highpass');
			this.snap(ctx, out, 'blade', toLight ? 1650 : 1080, 1.3, 0.0095, 0.15, 0, 'bandpass');
		});
	}

	/** Crisp twin-shutter confirm when unmuting HUD SFX. */
	playBoot(): void {
		this.run((ctx, out) => {
			this.snap(ctx, out, 'tick', 5400, 0.9, 0.005, 0.12, 0, 'highpass');
			this.snap(ctx, out, 'blade', 4400, 0.85, 0.007, 0.15, 0.028, 'highpass');
		});
	}
}

export const hudAudio = new HudAudioEngine();
