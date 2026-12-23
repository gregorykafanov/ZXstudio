// Cycle-accurate ZX Spectrum 48K Beeper Engine
// - Tracks exact T-state timestamps of every OUT (#FE) bit 4 transition
// - Continuous box-filter integration (supersampling) over each output sample (~79.365 T @ 44.1kHz)
// - 1-pole DC-blocker (~20 Hz) + 2-pole Butterworth low-pass filter (~7 kHz)
// - Lock-free MessagePort ring buffer inside an AudioWorkletNode (no ScriptProcessorNode)

export const ZX_CPU_CLOCK_HZ = 3_500_000;
export const ZX_FRAME_TSTATES = 69_888;
export const ZX_FRAME_RATE_HZ = ZX_CPU_CLOCK_HZ / ZX_FRAME_TSTATES; // ~50.080128 Hz

export const BEEPER_DC_BLOCKER_HZ = 20;
export const BEEPER_LOWPASS_HZ = 7_000;
export const BEEPER_OUTPUT_GAIN = 0.42;

export interface BeeperEvent {
  tState: number;
  level: number;
}

export interface BeeperFilterConfig {
  sampleRate: number;
  cpuClockHz?: number;
  dcBlockerHz?: number;
  lowpassHz?: number;
  gain?: number;
}

/**
 * Pure DSP synthesizer converting frame-relative T-state OUT (#FE) bit 4 events
 * into band-limited, DC-blocked PCM samples using exact box-filter integration.
 */
export class BeeperSynthesizer {
  readonly sampleRate: number;
  readonly cpuClockHz: number;
  readonly tStatesPerSample: number;
  private readonly invTStatesPerSample: number;
  private readonly gain: number;

  // Continuous box-filter integrator state (persists seamlessly across frames)
  private currentLevel = 0; // 0 or 1 (bit 4 of port #FE)
  private accIntegral = 0;
  private accDuration = 0;

  // DC-blocker state: y[n] = x[n] - x[n-1] + R * y[n-1]
  private readonly dcR: number;
  private dcPrevX = 0;
  private dcPrevY = 0;

  // 2-pole Butterworth biquad low-pass filter coefficients & state
  private readonly lpB0: number;
  private readonly lpB1: number;
  private readonly lpB2: number;
  private readonly lpA1: number;
  private readonly lpA2: number;
  private lpX1 = 0;
  private lpX2 = 0;
  private lpY1 = 0;
  private lpY2 = 0;

  // Zero-allocation growable event buffer for the current frame
  private eventTStates = new Float64Array(4096);
  private eventLevels = new Uint8Array(4096);
  private eventCount = 0;

  // Reusable scratch output buffer (copied/transferred when sent to AudioWorklet)
  private scratchOut = new Float32Array(2048);

  // Optional raw-integral hook (for unit tests or when AudioWorklet runs the DSP filters)
  private bypassFilters = false;

  constructor(config: BeeperFilterConfig & { bypassFilters?: boolean }) {
    this.sampleRate = config.sampleRate;
    this.cpuClockHz = config.cpuClockHz ?? ZX_CPU_CLOCK_HZ;
    this.tStatesPerSample = this.cpuClockHz / this.sampleRate;
    this.invTStatesPerSample = 1 / this.tStatesPerSample;
    this.gain = config.gain ?? BEEPER_OUTPUT_GAIN;
    this.bypassFilters = config.bypassFilters === true;

    const dcHz = config.dcBlockerHz ?? BEEPER_DC_BLOCKER_HZ;
    this.dcR = Math.exp((-2 * Math.PI * dcHz) / this.sampleRate);

    // RBJ Audio EQ Cookbook Butterworth low-pass (Q = 1/sqrt(2))
    const lpHz = Math.min(config.lowpassHz ?? BEEPER_LOWPASS_HZ, this.sampleRate * 0.45);
    const omega = (2 * Math.PI * lpHz) / this.sampleRate;
    const sinW = Math.sin(omega);
    const cosW = Math.cos(omega);
    const alpha = sinW / Math.SQRT2;
    const a0 = 1 + alpha;
    this.lpB0 = ((1 - cosW) * 0.5) / a0;
    this.lpB1 = (1 - cosW) / a0;
    this.lpB2 = ((1 - cosW) * 0.5) / a0;
    this.lpA1 = (-2 * cosW) / a0;
    this.lpA2 = (1 - alpha) / a0;
  }

  reset(initialLevel = 0): void {
    this.currentLevel = initialLevel ? 1 : 0;
    this.accIntegral = 0;
    this.accDuration = 0;
    this.dcPrevX = 0;
    this.dcPrevY = 0;
    this.lpX1 = 0;
    this.lpX2 = 0;
    this.lpY1 = 0;
    this.lpY2 = 0;
    this.eventCount = 0;
  }

  clearEvents(): void {
    this.eventCount = 0;
  }

  get pendingEventCount(): number {
    return this.eventCount;
  }

  get level(): number {
    return this.currentLevel;
  }

  setLevelImmediate(level: number): void {
    this.currentLevel = level ? 1 : 0;
  }

  pushEvent(tState: number, level: number): void {
    const bit = level ? 1 : 0;
    const idx = this.eventCount;
    if (idx >= this.eventTStates.length) {
      const nextCap = this.eventTStates.length * 2;
      const nextT = new Float64Array(nextCap);
      const nextL = new Uint8Array(nextCap);
      nextT.set(this.eventTStates);
      nextL.set(this.eventLevels);
      this.eventTStates = nextT;
      this.eventLevels = nextL;
    }
    this.eventTStates[idx] = tState;
    this.eventLevels[idx] = bit;
    this.eventCount = idx + 1;
  }

  /**
   * Integrates all buffered events across [0, frameDurationTStates] and returns
   * a freshly allocated Float32Array ready to transfer to the AudioWorkletNode.
   */
  renderFrame(frameDurationTStates: number): Float32Array {
    if (frameDurationTStates <= 0) {
      this.eventCount = 0;
      return new Float32Array(0);
    }

    const maxSamples = Math.ceil((this.accDuration + frameDurationTStates) * this.invTStatesPerSample) + 2;
    if (this.scratchOut.length < maxSamples) {
      this.scratchOut = new Float32Array(maxSamples);
    }

    const out = this.scratchOut;
    let outLen = 0;
    let cursor = 0;
    let curLevel = this.currentLevel;
    const count = this.eventCount;
    const evT = this.eventTStates;
    const evL = this.eventLevels;
    const tPerSample = this.tStatesPerSample;
    const invTPerSample = this.invTStatesPerSample;

    let accInt = this.accIntegral;
    let accDur = this.accDuration;

    const integrateSpan = (dt: number, lvl: number) => {
      let rem = dt;
      while (rem > 0) {
        const needed = tPerSample - accDur;
        if (rem >= needed) {
          accInt += lvl * needed;
          const avg = accInt * invTPerSample; // Exact duty cycle in [0..1]
          out[outLen++] = this.processSample(avg);
          accInt = 0;
          accDur = 0;
          rem -= needed;
        } else {
          accInt += lvl * rem;
          accDur += rem;
          rem = 0;
        }
      }
    };

    for (let i = 0; i < count; i++) {
      let t = evT[i];
      if (t < cursor) t = cursor;
      if (t > frameDurationTStates) t = frameDurationTStates;

      const dt = t - cursor;
      if (dt > 0) {
        integrateSpan(dt, curLevel);
        cursor = t;
      }
      curLevel = evL[i];
    }

    if (cursor < frameDurationTStates) {
      integrateSpan(frameDurationTStates - cursor, curLevel);
    }

    this.currentLevel = curLevel;
    this.accIntegral = accInt;
    this.accDuration = accDur;
    this.eventCount = 0;

    return out.slice(0, outLen);
  }

  private processSample(avgDuty: number): number {
    if (this.bypassFilters) {
      return avgDuty;
    }

    // Map [0..1] to [-1..+1] so idle transitions center cleanly
    const x = avgDuty * 2 - 1;

    // 1) DC-blocker (high-pass ~20 Hz)
    const dcY = x - this.dcPrevX + this.dcR * this.dcPrevY;
    this.dcPrevX = x;
    this.dcPrevY = dcY;

    // 2) 2-pole Butterworth low-pass (~7 kHz) simulating ZX speaker / TV roll-off
    const lpY =
      this.lpB0 * dcY +
      this.lpB1 * this.lpX1 +
      this.lpB2 * this.lpX2 -
      this.lpA1 * this.lpY1 -
      this.lpA2 * this.lpY2;
    this.lpX2 = this.lpX1;
    this.lpX1 = dcY;
    this.lpY2 = this.lpY1;
    this.lpY1 = lpY;

    // Apply gentle master gain with soft safety clamp
    const scaled = lpY * this.gain;
    if (scaled > 1) return 1;
    if (scaled < -1) return -1;
    return scaled;
  }
}

/**
 * Self-contained AudioWorkletProcessor source code using a power-of-2 ring buffer
 * with pre-buffer priming, click-free underrun smoothing, DC-blocker (~20 Hz),
 * and 2-pole Butterworth low-pass filter (~7 kHz) running on the real-time audio thread.
 */
const WORKLET_PROCESSOR_SOURCE = `
class ZXBeeperProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    // Power-of-2 ring buffer (~340-370 ms capacity at 48kHz/44.1kHz)
    this.capacity = 16384;
    this.mask = this.capacity - 1;
    this.ring = new Float32Array(this.capacity);
    this.readIdx = 0;
    this.writeIdx = 0;
    this.available = 0;

    // Buffer thresholds (generous ~100 ms cushion prevents stutter under UI/GC load)
    this.targetSamples = Math.max(2048, Math.round(sampleRate * (opts.targetMs || 100) / 1000));
    this.primeSamples = Math.max(1024, Math.round(sampleRate * (opts.primeMs || 60) / 1000));
    this.reprimeSamples = Math.max(512, Math.round(sampleRate * (opts.reprimeMs || 35) / 1000));
    this.priming = true;
    this.activePrimeTarget = this.primeSamples;
    this.muted = false;

    // DC-blocker (~20 Hz)
    const dcHz = opts.dcBlockerHz || 20;
    this.dcR = Math.exp((-2 * Math.PI * dcHz) / sampleRate);
    this.dcPrevX = 0;
    this.dcPrevY = 0;

    // 2-pole Butterworth biquad low-pass (~7 kHz)
    const lpHz = Math.min(opts.lowpassHz || 7000, sampleRate * 0.45);
    const omega = (2 * Math.PI * lpHz) / sampleRate;
    const sinW = Math.sin(omega);
    const cosW = Math.cos(omega);
    const alpha = sinW / Math.SQRT2;
    const a0 = 1 + alpha;
    this.lpB0 = ((1 - cosW) * 0.5) / a0;
    this.lpB1 = (1 - cosW) / a0;
    this.lpB2 = ((1 - cosW) * 0.5) / a0;
    this.lpA1 = (-2 * cosW) / a0;
    this.lpA2 = (1 - alpha) / a0;
    this.lpX1 = 0;
    this.lpX2 = 0;
    this.lpY1 = 0;
    this.lpY2 = 0;

    this.gain = typeof opts.gain === 'number' ? opts.gain : 0.42;
    this.lastRawDuty = 0;
    this.lastSample = 0;
    this.underruns = 0;
    this.totalReceived = 0;
    this.reportCountdown = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'samples' && msg.data) {
        const chunk = msg.data;
        const len = chunk.length;
        this.totalReceived += len;
        // Drop oldest samples if buffer overflows (keeps latency bounded)
        const overflow = this.available + len - this.capacity;
        if (overflow > 0) {
          this.readIdx = (this.readIdx + overflow) & this.mask;
          this.available -= overflow;
        }
        for (let i = 0; i < len; i++) {
          this.ring[this.writeIdx] = chunk[i];
          this.writeIdx = (this.writeIdx + 1) & this.mask;
        }
        this.available += len;
        if (this.priming && this.available >= this.activePrimeTarget) {
          this.priming = false;
        }
      } else if (msg.type === 'clear') {
        this.readIdx = 0;
        this.writeIdx = 0;
        this.available = 0;
        this.priming = true;
        this.activePrimeTarget = this.primeSamples;
        if (typeof msg.totalSent === 'number') {
          this.totalReceived = msg.totalSent;
        }
      } else if (msg.type === 'mute') {
        this.muted = !!msg.value;
        if (this.muted) {
          this.readIdx = 0;
          this.writeIdx = 0;
          this.available = 0;
          this.priming = true;
          this.activePrimeTarget = this.primeSamples;
          if (typeof msg.totalSent === 'number') {
            this.totalReceived = msg.totalSent;
          }
        }
      }
    };
  }

  filterDuty(avgDuty) {
    const x = avgDuty * 2 - 1;
    const dcY = x - this.dcPrevX + this.dcR * this.dcPrevY;
    this.dcPrevX = x;
    this.dcPrevY = dcY;

    const lpY =
      this.lpB0 * dcY +
      this.lpB1 * this.lpX1 +
      this.lpB2 * this.lpX2 -
      this.lpA1 * this.lpY1 -
      this.lpA2 * this.lpY2;
    this.lpX2 = this.lpX1;
    this.lpX1 = dcY;
    this.lpY2 = this.lpY1;
    this.lpY1 = lpY;

    const scaled = lpY * this.gain;
    if (scaled > 1) return 1;
    if (scaled < -1) return -1;
    return scaled;
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const ch0 = output[0];
    const len = ch0.length;

    let last = this.lastSample;
    if (this.muted || this.priming) {
      // Keep DC/LP filter smoothly decaying toward silence to prevent clicks
      for (let i = 0; i < len; i++) {
        last *= 0.992;
        if (last < 0.00001 && last > -0.00001) last = 0;
        ch0[i] = last;
      }
    } else {
      for (let i = 0; i < len; i++) {
        if (this.available > 0) {
          const duty = this.ring[this.readIdx];
          this.readIdx = (this.readIdx + 1) & this.mask;
          this.available--;
          this.lastRawDuty = duty;
          const s = this.filterDuty(duty);
          last = s;
          ch0[i] = s;
        } else {
          // Underrun: hold smoothed fade instead of hard drop to zero, then re-prime briefly
          this.underruns++;
          this.priming = true;
          this.activePrimeTarget = this.reprimeSamples;
          last *= 0.992;
          if (last < 0.00001 && last > -0.00001) last = 0;
          ch0[i] = last;
        }
      }
    }
    this.lastSample = last;

    // Mirror mono beeper output to stereo channels
    for (let c = 1; c < output.length; c++) {
      output[c].set(ch0);
    }

    // Report ring buffer occupancy back to main thread (~5-6 ms)
    this.reportCountdown -= len;
    if (this.reportCountdown <= 0) {
      this.reportCountdown = 256;
      this.port.postMessage({
        type: 'status',
        available: this.available,
        totalReceived: this.totalReceived,
        priming: this.priming,
        underruns: this.underruns,
      });
    }

    return true;
  }
}

registerProcessor('zx-beeper-processor', ZXBeeperProcessor);
`;

const TARGET_BUFFER_MS = 100; // ~5 PAL frames cushion (smooth under React/GC pauses)
const PRIME_BUFFER_MS = 60; // ~3 PAL frames before initial playback starts
const REPRIME_BUFFER_MS = 35; // Brief re-prime after an unexpected underrun
const MAX_BUFFER_MS = 180; // Upper cap to keep latency responsive

/**
 * Browser Web Audio host managing AudioContext + AudioWorkletNode + clock-locked queue estimation.
 * Strictly uses AudioWorkletNode (no deprecated ScriptProcessorNode).
 */
export class BeeperAudioEngine {
  private audioCtx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private workletReady = false;
  private initPromise: Promise<boolean> | null = null;
  private workletBlobUrl: string | null = null;

  private synth: BeeperSynthesizer;
  private muted = true;
  private running = false;

  // Worklet ring-buffer telemetry for race-free audio-clock-locked emulation pacing
  private lastReportedAvailable = 0;
  private lastReportedTotalReceived = 0;
  private lastReportedPriming = true;
  private lastReportCtxTime = 0;
  private totalSentSamples = 0;

  // Fallback logical sampleRate before AudioContext is created
  private currentSampleRate = 48_000;

  constructor() {
    // Worklet runs DC-blocker and 7kHz Butterworth LPF on the real-time audio thread
    this.synth = new BeeperSynthesizer({
      sampleRate: this.currentSampleRate,
      bypassFilters: true,
    });
  }

  get isMuted(): boolean {
    return this.muted;
  }

  get isAudioClockActive(): boolean {
    return (
      !this.muted &&
      this.running &&
      this.workletReady &&
      this.audioCtx !== null &&
      this.audioCtx.state === 'running'
    );
  }

  get sampleRate(): number {
    return this.audioCtx?.sampleRate ?? this.currentSampleRate;
  }

  get targetBufferedSamples(): number {
    return Math.round((this.sampleRate * TARGET_BUFFER_MS) / 1000);
  }

  get maxBufferedSamples(): number {
    return Math.round((this.sampleRate * MAX_BUFFER_MS) / 1000);
  }

  get samplesPerPalFrame(): number {
    return (ZX_FRAME_TSTATES * this.sampleRate) / ZX_CPU_CLOCK_HZ;
  }

  /**
   * Estimates the number of unconsumed samples currently waiting inside the AudioWorklet ring buffer,
   * anchored to AudioContext.currentTime with exact in-flight accounting.
   */
  getEstimatedQueuedSamples(): number {
    if (!this.audioCtx || !this.workletReady || this.audioCtx.state !== 'running') {
      return 0;
    }
    const inFlight = Math.max(0, this.totalSentSamples - this.lastReportedTotalReceived);
    // While priming, the worklet is NOT draining samples yet — don't subtract elapsed time
    if (this.lastReportedPriming) {
      return this.lastReportedAvailable + inFlight;
    }
    const elapsedSec = Math.max(0, this.audioCtx.currentTime - this.lastReportCtxTime);
    const consumedEst = elapsedSec * this.audioCtx.sampleRate;
    const est = this.lastReportedAvailable + inFlight - consumedEst;
    return est > 0 ? est : 0;
  }

  /**
   * Must be called inside a user gesture handler (click/keydown) to satisfy Chrome/Safari autoplay policies.
   */
  ensureStarted(): void {
    if (typeof window === 'undefined') return;
    if (!this.audioCtx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      try {
        this.audioCtx = new Ctx({ latencyHint: 'playback' });
        this.currentSampleRate = this.audioCtx.sampleRate;
        const prevLevel = this.synth.level;
        this.synth = new BeeperSynthesizer({
          sampleRate: this.currentSampleRate,
          bypassFilters: true,
        });
        this.synth.setLevelImmediate(prevLevel);
      } catch {
        return;
      }
    }

    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }

    if (!this.workletReady && !this.initPromise && this.audioCtx.audioWorklet) {
      this.initPromise = this.loadWorklet(this.audioCtx);
    }
  }

  private async loadWorklet(ctx: AudioContext): Promise<boolean> {
    try {
      const blob = new Blob([WORKLET_PROCESSOR_SOURCE], {
        type: 'application/javascript',
      });
      this.workletBlobUrl = URL.createObjectURL(blob);
      await ctx.audioWorklet.addModule(this.workletBlobUrl);

      const node = new AudioWorkletNode(ctx, 'zx-beeper-processor', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: {
          targetMs: TARGET_BUFFER_MS,
          primeMs: PRIME_BUFFER_MS,
          reprimeMs: REPRIME_BUFFER_MS,
          dcBlockerHz: BEEPER_DC_BLOCKER_HZ,
          lowpassHz: BEEPER_LOWPASS_HZ,
          gain: BEEPER_OUTPUT_GAIN,
        },
      });

      node.port.onmessage = (event) => {
        const msg = event.data;
        if (!msg || msg.type !== 'status') return;
        this.lastReportedAvailable = msg.available;
        this.lastReportedPriming = Boolean(msg.priming);
        if (typeof msg.totalReceived === 'number') {
          this.lastReportedTotalReceived = msg.totalReceived;
        }
        this.lastReportCtxTime = ctx.currentTime;
      };

      node.connect(ctx.destination);
      node.port.postMessage({
        type: 'mute',
        value: this.muted,
        totalSent: this.totalSentSamples,
      });

      this.workletNode = node;
      this.workletReady = true;
      this.lastReportedAvailable = 0;
      this.lastReportedPriming = true;
      this.lastReportedTotalReceived = this.totalSentSamples;
      this.lastReportCtxTime = ctx.currentTime;
      return true;
    } catch {
      return false;
    } finally {
      if (this.workletBlobUrl) {
        URL.revokeObjectURL(this.workletBlobUrl);
        this.workletBlobUrl = null;
      }
      this.initPromise = null;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (!muted) {
      this.ensureStarted();
    }
    this.synth.clearEvents();
    this.lastReportedAvailable = 0;
    this.lastReportedPriming = true;
    this.lastReportedTotalReceived = this.totalSentSamples;
    if (this.audioCtx) {
      this.lastReportCtxTime = this.audioCtx.currentTime;
    }
    if (this.workletNode) {
      this.workletNode.port.postMessage({
        type: 'mute',
        value: muted,
        totalSent: this.totalSentSamples,
      });
    }
  }

  setRunning(running: boolean): void {
    if (this.running === running) return;
    this.running = running;
    if (!running) {
      this.clearBuffer();
    } else if (!this.muted) {
      this.ensureStarted();
    }
  }

  clearBuffer(): void {
    this.synth.clearEvents();
    this.lastReportedAvailable = 0;
    this.lastReportedPriming = true;
    this.lastReportedTotalReceived = this.totalSentSamples;
    if (this.audioCtx) {
      this.lastReportCtxTime = this.audioCtx.currentTime;
    }
    if (this.workletNode) {
      this.workletNode.port.postMessage({
        type: 'clear',
        totalSent: this.totalSentSamples,
      });
    }
  }

  reset(initialLevel = 0): void {
    this.synth.reset(initialLevel);
    this.clearBuffer();
  }

  /**
   * Records a bit-4 transition at the exact T-state relative to the start of the current frame.
   */
  recordEvent(relativeTState: number, level: number): void {
    if (this.muted || !this.workletReady || !this.running) {
      // Still keep current level synced for when user unmutes mid-playback
      this.synth.setLevelImmediate(level);
      return;
    }
    this.synth.pushEvent(relativeTState, level);
  }

  /**
   * Integrates all buffered events for the finished frame and transfers the PCM chunk
   * directly into the AudioWorklet ring buffer.
   */
  flushFrame(frameDurationTStates: number): void {
    if (this.muted || !this.workletNode || !this.workletReady || !this.running) {
      this.synth.clearEvents();
      return;
    }
    if (this.audioCtx && this.audioCtx.state !== 'running') {
      this.synth.clearEvents();
      return;
    }

    const pcm = this.synth.renderFrame(frameDurationTStates);
    if (pcm.length === 0) return;

    this.totalSentSamples += pcm.length;
    this.workletNode.port.postMessage({ type: 'samples', data: pcm }, [pcm.buffer]);
  }
}
