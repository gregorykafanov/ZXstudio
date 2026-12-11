import { AssembledSegment, BootMode, CallFrame, CpuSnapshot, SourceLocation } from '../types/ide';
import { MemoryBus, Z80Cpu } from './cpu';
import { decodeZx48Rom } from './zx48rom';

// Standard ZX Spectrum 16-color palette (Normal 0..7, Bright 8..15)
export const ZX_PALETTE: [number, number, number][] = [
  [0x00, 0x00, 0x00], // 0: Black
  [0x00, 0x00, 0xd8], // 1: Blue
  [0xd8, 0x00, 0x00], // 2: Red
  [0xd8, 0x00, 0xd8], // 3: Magenta
  [0x00, 0xd8, 0x00], // 4: Green
  [0x00, 0xd8, 0xd8], // 5: Cyan
  [0xd8, 0xd8, 0x00], // 6: Yellow
  [0xd8, 0xd8, 0xd8], // 7: White
  [0x00, 0x00, 0x00], // 8: Bright Black
  [0x00, 0x00, 0xff], // 9: Bright Blue
  [0xff, 0x00, 0x00], // 10: Bright Red
  [0xff, 0x00, 0xff], // 11: Bright Magenta
  [0x00, 0xff, 0x00], // 12: Bright Green
  [0x00, 0xff, 0xff], // 13: Bright Cyan
  [0xff, 0xff, 0x00], // 14: Bright Yellow
  [0xff, 0xff, 0xff], // 15: Bright White
];

// 69,888 T-states per 50Hz PAL ZX Spectrum 48K frame
export const TSTATES_PER_FRAME = 69888;

// ZX Spectrum 48K ROM BASIC interpreter addresses
export const ZX_ROM_BASIC_STMT = 0x1b29; // STMT-L-1: PPC (0x5C45) & SUBPPC (0x5C47) hold current line & stmt
export const ZX_ROM_MAIN_4 = 0x1303; // Return point after BASIC program stops/completes
export const ZX_ROM_WAIT_KEY = 0x15d4; // WAIT-KEY after report message is printed

const ZX48_ROM_BYTES = decodeZx48Rom();

export class SpectrumMachine implements MemoryBus {
  memory = new Uint8Array(65536);
  border = 7; // 0..7
  beeperBit = 0;
  cpu: Z80Cpu;

  // 8 keyboard half-rows (bits 0..4 active low -> 0x1F = no keys pressed)
  keyRows = new Uint8Array(8).fill(0x1f);
  kempstonState = 0; // Bits: 0=Right, 1=Left, 2=Down, 3=Up, 4=Fire

  // Debugger metadata
  callStack: CallFrame[] = [];
  private nextFrameId = 1;
  private addressToLabel = new Map<number, string>();
  private sourceMap = new Map<number, SourceLocation>();

  // Memory write tracking for real-time dump highlighting (addr -> writeSeq)
  writeSeq = 1;
  recentWrites = new Map<number, number>();

  // Dirty-screen tracking for optional canvas redraw skipping
  screenDirty = true;
  screenHasFlash = false;
  basicProgramEnded = false;

  // Optional audio beeper callback
  private audioCtx: AudioContext | null = null;
  private audioMuted = true;
  private lastBeeperTime = 0;

  constructor() {
    this.cpu = new Z80Cpu(this, {
      onCall: (targetAddr, returnAddr, callerAddr, spAtCall, kind) => {
        const label =
          this.addressToLabel.get(targetAddr) ||
          (kind === 'INT' ? 'IM1_ISR (#0038)' : kind === 'RST' ? `RST #${targetAddr.toString(16).toUpperCase().padStart(2, '0')}` : `sub_${targetAddr.toString(16).toUpperCase().padStart(4, '0')}`);
        const callerLoc = this.sourceMap.get(callerAddr);
        this.callStack.push({
          id: this.nextFrameId++,
          targetAddr,
          targetLabel: label,
          returnAddr,
          callerAddr,
          callerLoc,
          spAtCall,
          kind,
        });
        if (this.callStack.length > 64) {
          this.callStack.shift();
        }
      },
      onRet: (spAfterPop) => {
        if (this.callStack.length > 0) {
          // Pop frames whose SP was at or below the returned SP
          while (
            this.callStack.length > 0 &&
            this.callStack[this.callStack.length - 1].spAtCall < spAfterPop
          ) {
            this.callStack.pop();
          }
        }
      },
    });
    this.initRom();
  }

  private initRom(): void {
    this.memory.set(ZX48_ROM_BYTES, 0);
  }

  resetMachine(entryPoint = 0x8000): void {
    this.memory.fill(0, 0x4000, 0x10000);
    // Default white paper / black ink attributes like freshly booted Spectrum
    this.memory.fill(0x38, 0x5800, 0x5b00);
    this.initRom();
    this.border = 7;
    this.callStack = [];
    this.recentWrites.clear();
    this.writeSeq = 1;
    this.screenDirty = true;
    this.cpu.reset(entryPoint, 0xff40);
    this.cpu.iy = 0x5c3a; // Standard Spectrum IY pointer for ROM compatibility
  }

  bootRomToBasicReady(frames = 90): void {
    this.memory.fill(0, 0x4000, 0x10000);
    this.initRom();
    this.border = 7;
    this.callStack = [];
    this.cpu.reset(0x0000, 0xffff);

    for (let f = 0; f < frames; f++) {
      let cyc = 0;
      while (cyc < TSTATES_PER_FRAME) {
        if (this.cpu.halted) {
          cyc = TSTATES_PER_FRAME;
          this.cpu.tStates += 4;
          break;
        }
        cyc += this.cpu.step();
      }
      this.cpu.interrupt();
    }

    // Step out of the ROM IM1 ISR (#0038) so PC is cleanly at BASIC idle loop
    let guard = 0;
    while (this.callStack.some((f) => f.kind === 'INT') && guard++ < 1000) {
      this.cpu.step();
    }

    this.callStack = [];
    this.recentWrites.clear();
    this.writeSeq = 1;
    this.screenDirty = true;
  }

  loadProgram(
    segments: AssembledSegment[],
    entryPoint: number,
    addressToLabel: Map<number, string>,
    sourceMap: Map<number, SourceLocation>,
    bootMode: BootMode = 'rom'
  ): void {
    this.addressToLabel = addressToLabel;
    this.sourceMap = sourceMap;

    if (bootMode === 'rom') {
      this.bootRomToBasicReady(90);
      for (const seg of segments) {
        for (let i = 0; i < seg.bytes.length; i++) {
          const addr = (seg.org + i) & 0xffff;
          if (addr >= 0x4000) {
            this.memory[addr] = seg.bytes[i];
          }
        }
      }
      // Execute CALL entryPoint from BASIC Ready (push BASIC return address on stack)
      const retAddr = this.cpu.pc & 0xffff;
      this.cpu.sp = (this.cpu.sp - 1) & 0xffff;
      this.memory[this.cpu.sp] = (retAddr >> 8) & 0xff;
      this.cpu.sp = (this.cpu.sp - 1) & 0xffff;
      this.memory[this.cpu.sp] = retAddr & 0xff;
      this.cpu.pc = entryPoint & 0xffff;
      this.cpu.halted = false;
    } else {
      this.resetMachine(entryPoint);
      for (const seg of segments) {
        for (let i = 0; i < seg.bytes.length; i++) {
          const addr = (seg.org + i) & 0xffff;
          if (addr >= 0x4000) {
            this.memory[addr] = seg.bytes[i];
          }
        }
      }
    }

    // Clear recentWrites after initial load so only runtime mutations flash
    this.recentWrites.clear();
    this.writeSeq = 1;
    this.screenDirty = true;
  }

  loadBasicProgram(
    basicBytes: Uint8Array,
    segments: AssembledSegment[],
    addressToLabel: Map<number, string>,
    sourceMap: Map<number, SourceLocation>
  ): void {
    this.addressToLabel = addressToLabel;
    this.sourceMap = sourceMap;
    this.bootRomToBasicReady(90);

    const w16 = (addr: number, val: number) => {
      this.memory[addr & 0xffff] = val & 0xff;
      this.memory[(addr + 1) & 0xffff] = (val >> 8) & 0xff;
    };

    const PROG = 0x5ccb;
    for (let i = 0; i < basicBytes.length; i++) {
      const addr = (PROG + i) & 0xffff;
      if (addr >= 0x4000) {
        this.memory[addr] = basicBytes[i];
      }
    }

    const VARS = (PROG + basicBytes.length) & 0xffff;
    this.memory[VARS] = 0x80; // End-of-VARS marker
    const ELINE = (VARS + 1) & 0xffff;

    // Place "RUN" + ENTER + 0x80 in E_LINE so ROM executes RUN cleanly
    this.memory[ELINE] = 0xf7; // RUN token
    this.memory[(ELINE + 1) & 0xffff] = 0x0d;
    this.memory[(ELINE + 2) & 0xffff] = 0x80;

    w16(0x5c53, PROG); // PROG
    w16(0x5c4b, VARS); // VARS
    w16(0x5c59, ELINE); // E_LINE
    w16(0x5c5b, (ELINE + 1) & 0xffff); // K_CUR
    w16(0x5c61, (ELINE + 3) & 0xffff); // WORKSP
    w16(0x5c63, (ELINE + 3) & 0xffff); // STKBOT
    w16(0x5c65, (ELINE + 3) & 0xffff); // STKEND
    this.memory[0x5c3a] = 0xff; // ERR_NR = OK

    // Load optional compiled ASM segments into RAM (e.g., for RANDOMIZE USR @label)
    for (const seg of segments) {
      for (let i = 0; i < seg.bytes.length; i++) {
        const addr = (seg.org + i) & 0xffff;
        if (addr >= 0x4000) {
          this.memory[addr] = seg.bytes[i];
        }
      }
    }

    // Set clean MAIN-4 error/return frame and start at ROM LINE-SCAN -> RUN (0x12B4)
    this.cpu.sp = 0xff54;
    w16(0xff54, ZX_ROM_MAIN_4);
    w16(0x5c3d, 0xff54); // ERR_SP
    this.cpu.pc = 0x12b4;
    this.cpu.halted = false;
    this.basicProgramEnded = false;

    this.recentWrites.clear();
    this.writeSeq = 1;
    this.screenDirty = true;
  }

  setDebugMaps(addressToLabel: Map<number, string>, sourceMap: Map<number, SourceLocation>): void {
    this.addressToLabel = addressToLabel;
    this.sourceMap = sourceMap;
  }

  isInUserAsm(pc = this.cpu.pc): boolean {
    if (this.sourceMap.has(pc)) return true;
    return this.callStack.some((f) => f.callerAddr >= 0x4000 && f.kind !== 'INT');
  }

  readBasicPosition(): {
    ppc: number;
    subppc: number;
    rawSubppc: number;
    errSp: number;
    errNr: number;
    ch: number;
    atStmtStart: boolean;
  } {
    const ppc = this.memory[0x5c45] | (this.memory[0x5c46] << 8);
    const rawSubppc = this.memory[0x5c47];
    const errSp = this.memory[0x5c3d] | (this.memory[0x5c3e] << 8);
    const errNr = this.memory[0x5c3a];
    const chadd = this.memory[0x5c5d] | (this.memory[0x5c5e] << 8);
    const ch = this.memory[chadd];
    const atStmtStart = this.cpu.pc === ZX_ROM_BASIC_STMT;
    const subppc = atStmtStart ? rawSubppc : Math.max(0, rawSubppc - 1);
    return { ppc, subppc, rawSubppc, errSp, errNr, ch, atStmtStart };
  }

  advanceBasicToFirstStatement(maxSteps = 45000): boolean {
    let steps = 0;
    let frameCycles = 0;
    while (steps++ < maxSteps) {
      const pc = this.cpu.pc;
      if (pc === ZX_ROM_BASIC_STMT) {
        const pos = this.readBasicPosition();
        if (pos.ppc >= 1 && pos.ppc <= 9999 && pos.ch !== 0x3a && pos.ch !== 0x0d) {
          return true;
        }
      }
      if (pc === ZX_ROM_MAIN_4) {
        this.basicProgramEnded = true;
        this.finishBasicReport();
        return false;
      }
      if (this.cpu.halted) {
        if (this.cpu.iff1) {
          this.cpu.interrupt();
          frameCycles = 0;
        } else {
          return false;
        }
      } else {
        frameCycles += this.cpu.step();
        if (frameCycles >= TSTATES_PER_FRAME) {
          this.cpu.interrupt();
          frameCycles -= TSTATES_PER_FRAME;
        }
      }
    }
    return false;
  }

  finishBasicReport(maxSteps = 60000): void {
    let steps = 0;
    let frameCycles = 0;
    while (steps++ < maxSteps) {
      if (this.cpu.pc === ZX_ROM_WAIT_KEY) break;
      if (this.cpu.halted) {
        if (this.cpu.iff1) {
          this.cpu.interrupt();
          frameCycles = 0;
          continue;
        }
        break;
      }
      frameCycles += this.cpu.step();
      if (frameCycles >= TSTATES_PER_FRAME) {
        this.cpu.interrupt();
        frameCycles -= TSTATES_PER_FRAME;
      }
    }
    let guard = 0;
    while (this.callStack.some((f) => f.kind === 'INT') && guard++ < 2000) {
      this.cpu.step();
    }
  }

  stepBasicDebug(
    action: 'into' | 'over' | 'out' | 'to-stmt',
    mode: 'statement' | 'line',
    bpAddrSet: Set<number>,
    bpBasicLines: Set<number>,
    suppressedBasicBpLine: number | null
  ): {
    reason: 'stmt' | 'asm' | 'bp-asm' | 'bp-basic' | 'ended' | 'halted' | 'limit';
    suppressedBasicBpLine: number | null;
    lastSubppc: number;
  } {
    const start = this.readBasicPosition();
    const startPc = this.cpu.pc;
    let curSuppressed = suppressedBasicBpLine;
    let lastSubppc = start.subppc;

    if (this.basicProgramEnded) {
      return { reason: 'ended', suppressedBasicBpLine: curSuppressed, lastSubppc };
    }

    const effectiveAction =
      action === 'out' && start.errSp >= 0xff54 ? 'over' : action;

    const maxFrames = 30;
    let frames = 0;
    let frameCycles = 0;
    let stepped = false;

    while (frames < maxFrames) {
      if (this.cpu.halted) {
        if (this.cpu.iff1) {
          this.cpu.interrupt();
          frameCycles = 0;
          frames += 1;
          stepped = true;
        } else {
          return { reason: 'halted', suppressedBasicBpLine: curSuppressed, lastSubppc };
        }
      } else {
        frameCycles += this.cpu.step();
        stepped = true;
        if (frameCycles >= TSTATES_PER_FRAME) {
          this.cpu.interrupt();
          frameCycles -= TSTATES_PER_FRAME;
          frames += 1;
        }
      }

      if (!stepped) continue;
      const pc = this.cpu.pc;

      if (pc === ZX_ROM_MAIN_4) {
        this.basicProgramEnded = true;
        this.finishBasicReport();
        return { reason: 'ended', suppressedBasicBpLine: null, lastSubppc: 0 };
      }

      if (bpAddrSet.has(pc)) {
        return { reason: 'bp-asm', suppressedBasicBpLine: curSuppressed, lastSubppc };
      }

      if (effectiveAction === 'into' && this.sourceMap.has(pc)) {
        return { reason: 'asm', suppressedBasicBpLine: curSuppressed, lastSubppc };
      }

      if (pc === ZX_ROM_BASIC_STMT) {
        const cur = this.readBasicPosition();
        if (cur.ppc >= 1 && cur.ppc <= 9999 && cur.ch !== 0x3a && cur.ch !== 0x0d) {
          if (
            curSuppressed !== null &&
            (cur.ppc !== curSuppressed || (cur.rawSubppc === 0 && lastSubppc > 0))
          ) {
            curSuppressed = null;
          }

          const enteredLineWithBp =
            effectiveAction !== 'to-stmt' &&
            bpBasicLines.has(cur.ppc) &&
            cur.ppc !== curSuppressed &&
            (cur.ppc !== start.ppc || (cur.rawSubppc === 0 && start.subppc > 0));

          lastSubppc = cur.rawSubppc;

          if (enteredLineWithBp) {
            return {
              reason: 'bp-basic',
              suppressedBasicBpLine: curSuppressed,
              lastSubppc,
            };
          }

          if (effectiveAction === 'to-stmt') {
            return { reason: 'stmt', suppressedBasicBpLine: curSuppressed, lastSubppc };
          }

          if (effectiveAction === 'into') {
            if (
              mode === 'statement' ||
              startPc !== ZX_ROM_BASIC_STMT ||
              cur.ppc !== start.ppc ||
              cur.rawSubppc <= start.subppc ||
              cur.errSp !== start.errSp
            ) {
              return { reason: 'stmt', suppressedBasicBpLine: curSuppressed, lastSubppc };
            }
          } else if (effectiveAction === 'over') {
            if (cur.errSp >= start.errSp) {
              if (
                mode === 'statement' ||
                startPc !== ZX_ROM_BASIC_STMT ||
                cur.ppc !== start.ppc ||
                cur.rawSubppc <= start.subppc ||
                cur.errSp > start.errSp
              ) {
                return { reason: 'stmt', suppressedBasicBpLine: curSuppressed, lastSubppc };
              }
            }
          } else if (effectiveAction === 'out') {
            if (cur.errSp > start.errSp) {
              return { reason: 'stmt', suppressedBasicBpLine: curSuppressed, lastSubppc };
            }
          }
        }
      }
    }

    return { reason: 'limit', suppressedBasicBpLine: curSuppressed, lastSubppc };
  }

  read(addr: number): number {
    return this.memory[addr & 0xffff];
  }

  write(addr: number, val: number): void {
    const a = addr & 0xffff;
    if (a < 0x4000) return; // ROM is read-only
    const byte = val & 0xff;
    if (a < 0x5b00 && this.memory[a] !== byte) {
      this.screenDirty = true;
    }
    this.memory[a] = byte;
    this.recentWrites.set(a, this.writeSeq++);
    if (this.recentWrites.size > 512) {
      // prune oldest entries periodically
      const cutoff = this.writeSeq - 256;
      for (const [k, seq] of this.recentWrites) {
        if (seq < cutoff) this.recentWrites.delete(k);
      }
    }
  }

  inPort(port: number): number {
    const lo = port & 0xff;
    const hi = (port >> 8) & 0xff;

    // Kempston Joystick (port 0x1F)
    if (lo === 0x1f) {
      return this.kempstonState & 0x1f;
    }

    // ULA Keyboard & Ear (even ports, primarily 0xFE)
    if ((lo & 0x01) === 0) {
      let result = 0xbf; // bits 0..4 = 1 (no key), bit 6 = ear
      for (let row = 0; row < 8; row++) {
        if ((hi & (1 << row)) === 0) {
          result &= (this.keyRows[row] | 0xe0);
        }
      }
      return result;
    }

    return 0xff;
  }

  outPort(port: number, val: number): void {
    const lo = port & 0xff;
    if ((lo & 0x01) === 0) {
      const nextBorder = val & 0x07;
      if (nextBorder !== this.border) {
        this.border = nextBorder;
        this.screenDirty = true;
      }
      const newBeep = (val >> 4) & 1;
      if (newBeep !== this.beeperBit) {
        this.beeperBit = newBeep;
        this.triggerBeeperPulse(newBeep);
      }
    }
  }

  setAudioMuted(muted: boolean): void {
    this.audioMuted = muted;
  }

  private triggerBeeperPulse(bit: number): void {
    if (this.audioMuted || typeof window === 'undefined') return;
    try {
      if (!this.audioCtx) {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return;
        this.audioCtx = new Ctx();
      }
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume();
      }
      const now = this.audioCtx.currentTime;
      if (now - this.lastBeeperTime < 0.002) return;
      this.lastBeeperTime = now;
      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(bit ? 520 : 340, now);
      gain.gain.setValueAtTime(0.03, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);
      osc.connect(gain);
      gain.connect(this.audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.02);
    } catch {
      // Ignore audio errors when autoplay blocked
    }
  }

  // Returns true if the instruction at `addr` is a repeating ED block op (LDIR/LDDR/CPIR/CPDR/INIR/OTIR/INDR/OTDR)
  isRepeatingBlockOp(addr: number): boolean {
    if (this.read(addr) !== 0xed) return false;
    const op2 = this.read((addr + 1) & 0xffff);
    return op2 >= 0xb0 && op2 <= 0xbb && (op2 & 0x04) === 0;
  }

  // Returns true if the instruction at `addr` is CALL, CALL cc, RST, or repeating block (LDIR/LDDR/CPIR/CPDR)
  isCallOrStepOverTarget(addr: number): { isOver: boolean; nextAddr: number; isBlockRepeat: boolean } {
    const op = this.read(addr);
    // CALL nn (0xCD)
    if (op === 0xcd) return { isOver: true, nextAddr: (addr + 3) & 0xffff, isBlockRepeat: false };
    // CALL cc, nn
    if ((op & 0xc7) === 0xc4) return { isOver: true, nextAddr: (addr + 3) & 0xffff, isBlockRepeat: false };
    // RST p
    if ((op & 0xc7) === 0xc7) return { isOver: true, nextAddr: (addr + 1) & 0xffff, isBlockRepeat: false };
    // Repeating ED block ops (LDIR=B0, CPIR=B1, INIR=B2, OTIR=B3, LDDR=B8, CPDR=B9, INDR=BA, OTDR=BB)
    if (this.isRepeatingBlockOp(addr)) {
      return { isOver: true, nextAddr: (addr + 2) & 0xffff, isBlockRepeat: true };
    }
    return { isOver: false, nextAddr: addr, isBlockRepeat: false };
  }

  snapshot(): CpuSnapshot {
    return this.cpu.snapshot(this.border);
  }

  // Render 256x192 ZX Spectrum screen into an ImageData buffer
  renderScreen(imageData: ImageData, flashInvert: boolean): void {
    const data = imageData.data;
    const mem = this.memory;
    let hasFlash = false;

    for (let y = 0; y < 192; y++) {
      // ZX Spectrum pixel address formula:
      // 010 [y7 y6] [y2 y1 y0] [y5 y4 y3] [x4..x0]
      const pixelRowAddr =
        0x4000 |
        ((y & 0xc0) << 5) |
        ((y & 0x07) << 8) |
        ((y & 0x38) << 2);
      const attrRowAddr = 0x5800 + ((y >> 3) << 5);

      for (let col = 0; col < 32; col++) {
        const byte = mem[pixelRowAddr + col];
        const attr = mem[attrRowAddr + col];
        const bright = (attr & 0x40) ? 8 : 0;
        const isFlashAttr = (attr & 0x80) !== 0;
        if (isFlashAttr) hasFlash = true;
        const flash = isFlashAttr && flashInvert;
        const inkIdx = (attr & 0x07) + bright;
        const paperIdx = ((attr >> 3) & 0x07) + bright;

        const fg = ZX_PALETTE[flash ? paperIdx : inkIdx];
        const bg = ZX_PALETTE[flash ? inkIdx : paperIdx];

        const basePx = (y * 256 + col * 8) * 4;
        for (let bit = 0; bit < 8; bit++) {
          const isSet = (byte & (0x80 >> bit)) !== 0;
          const rgb = isSet ? fg : bg;
          const off = basePx + bit * 4;
          data[off] = rgb[0];
          data[off + 1] = rgb[1];
          data[off + 2] = rgb[2];
          data[off + 3] = 255;
        }
      }
    }

    this.screenHasFlash = hasFlash;
    this.screenDirty = false;
  }

  // Keyboard mapping: browser KeyboardEvent.code -> [row, bit]
  setKey(code: string, pressed: boolean): void {
    const map: Record<string, [number, number][]> = {
      // Row 0: CAPS SHIFT (0), Z (1), X (2), C (3), V (4)
      ShiftLeft: [[0, 0]],
      ShiftRight: [[0, 0]],
      KeyZ: [[0, 1]],
      KeyX: [[0, 2]],
      KeyC: [[0, 3]],
      KeyV: [[0, 4]],
      // Row 1: A (0), S (1), D (2), F (3), G (4)
      KeyA: [[1, 0]],
      KeyS: [[1, 1]],
      KeyD: [[1, 2]],
      KeyF: [[1, 3]],
      KeyG: [[1, 4]],
      // Row 2: Q (0), W (1), E (2), R (3), T (4)
      KeyQ: [[2, 0]],
      KeyW: [[2, 1]],
      KeyE: [[2, 2]],
      KeyR: [[2, 3]],
      KeyT: [[2, 4]],
      // Row 3: 1 (0), 2 (1), 3 (2), 4 (3), 5 (4)
      Digit1: [[3, 0]],
      Digit2: [[3, 1]],
      Digit3: [[3, 2]],
      Digit4: [[3, 3]],
      Digit5: [[3, 4]],
      // Row 4: 0 (0), 9 (1), 8 (2), 7 (3), 6 (4)
      Digit0: [[4, 0]],
      Digit9: [[4, 1]],
      Digit8: [[4, 2]],
      Digit7: [[4, 3]],
      Digit6: [[4, 4]],
      // Row 5: P (0), O (1), I (2), U (3), Y (4)
      KeyP: [[5, 0]],
      KeyO: [[5, 1]],
      KeyI: [[5, 2]],
      KeyU: [[5, 3]],
      KeyY: [[5, 4]],
      // Row 6: ENTER (0), L (1), K (2), J (3), H (4)
      Enter: [[6, 0]],
      KeyL: [[6, 1]],
      KeyK: [[6, 2]],
      KeyJ: [[6, 3]],
      KeyH: [[6, 4]],
      // Row 7: SPACE (0), SYM SHIFT (1), M (2), N (3), B (4)
      Space: [[7, 0]],
      AltLeft: [[7, 1]],
      AltRight: [[7, 1]],
      ControlLeft: [[7, 1]],
      KeyM: [[7, 2]],
      KeyN: [[7, 3]],
      KeyB: [[7, 4]],
      // Backspace -> CAPS SHIFT + 0
      Backspace: [[0, 0], [4, 0]],
      // Arrow keys -> CAPS + 5/6/7/8 + Kempston
      ArrowLeft: [[0, 0], [3, 4]],
      ArrowDown: [[0, 0], [4, 4]],
      ArrowUp: [[0, 0], [4, 3]],
      ArrowRight: [[0, 0], [4, 2]],
    };

    // Update Kempston too
    if (code === 'ArrowRight') this.kempstonState = pressed ? (this.kempstonState | 0x01) : (this.kempstonState & ~0x01);
    if (code === 'ArrowLeft') this.kempstonState = pressed ? (this.kempstonState | 0x02) : (this.kempstonState & ~0x02);
    if (code === 'ArrowDown') this.kempstonState = pressed ? (this.kempstonState | 0x04) : (this.kempstonState & ~0x04);
    if (code === 'ArrowUp') this.kempstonState = pressed ? (this.kempstonState | 0x08) : (this.kempstonState & ~0x08);
    if (code === 'Space') this.kempstonState = pressed ? (this.kempstonState | 0x10) : (this.kempstonState & ~0x10);

    const targets = map[code];
    if (!targets) return;
    for (const [row, bit] of targets) {
      if (pressed) {
        this.keyRows[row] &= ~(1 << bit);
      } else {
        this.keyRows[row] |= (1 << bit);
      }
    }
  }
}
