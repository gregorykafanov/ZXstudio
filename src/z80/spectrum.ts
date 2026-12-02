import { AssembledSegment, CallFrame, CpuSnapshot, SourceLocation } from '../types/ide';
import { MemoryBus, Z80Cpu } from './cpu';
import { ZX_ROM_FONT } from './zxFont';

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

// 69,888 T-states per 50Hz PAL ZX Spectrum frame
export const TSTATES_PER_FRAME = 69888;

export class SpectrumMachine implements MemoryBus {
  memory = new Uint8Array(65536);
  border = 0; // 0..7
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

  // Optional audio beeper callback
  private audioCtx: AudioContext | null = null;
  private audioMuted = true;
  private lastBeeperTime = 0;

  constructor() {
    this.cpu = new Z80Cpu(this, {
      onCall: (targetAddr, returnAddr, callerAddr, spAtCall, kind) => {
        const label =
          this.addressToLabel.get(targetAddr) ||
          (kind === 'INT' ? 'IM1_ISR ($0038)' : kind === 'RST' ? `RST $${targetAddr.toString(16).toUpperCase().padStart(2, '0')}` : `sub_${targetAddr.toString(16).toUpperCase().padStart(4, '0')}`);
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
    // Clear ROM area
    this.memory.fill(0, 0, 0x4000);

    // Copy authentic ZX Spectrum 8x8 font to 0x3D00..0x3FFF
    for (let i = 0; i < ZX_ROM_FONT.length; i++) {
      this.memory[0x3d00 + i] = ZX_ROM_FONT[i];
    }

    // Minimal RST vectors: RET (0xC9)
    for (const vec of [0x0000, 0x0008, 0x0010, 0x0018, 0x0020, 0x0028, 0x0030]) {
      this.memory[vec] = 0xc9;
    }

    // IM 1 interrupt vector at 0x0038: EI; RET
    this.memory[0x0038] = 0xfb; // EI
    this.memory[0x0039] = 0xc9; // RET

    // Minimal ROM CLS routine at 0x0DAF so CALL $0DAF works out of the box:
    // LD HL, $4000; LD DE, $4001; LD BC, $17FF; LD (HL), $00; LDIR
    // LD HL, $5800; LD DE, $5801; LD BC, $02FF; LD (HL), $38; LDIR; RET
    const clsStub = [
      0x21, 0x00, 0x40, // LD HL, $4000
      0x11, 0x01, 0x40, // LD DE, $4001
      0x01, 0xff, 0x17, // LD BC, $17FF
      0x36, 0x00,       // LD (HL), 0
      0xed, 0xb0,       // LDIR
      0x21, 0x00, 0x58, // LD HL, $5800
      0x11, 0x01, 0x58, // LD DE, $5801
      0x01, 0xff, 0x02, // LD BC, $02FF
      0x36, 0x38,       // LD (HL), $38 (white paper, black ink)
      0xed, 0xb0,       // LDIR
      0xc9,             // RET
    ];
    for (let i = 0; i < clsStub.length; i++) {
      this.memory[0x0daf + i] = clsStub[i];
    }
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
    this.cpu.reset(entryPoint, 0xff40);
  }

  loadProgram(
    segments: AssembledSegment[],
    entryPoint: number,
    addressToLabel: Map<number, string>,
    sourceMap: Map<number, SourceLocation>
  ): void {
    this.resetMachine(entryPoint);
    this.addressToLabel = addressToLabel;
    this.sourceMap = sourceMap;
    for (const seg of segments) {
      for (let i = 0; i < seg.bytes.length; i++) {
        const addr = (seg.org + i) & 0xffff;
        if (addr >= 0x4000) {
          this.memory[addr] = seg.bytes[i];
        }
      }
    }
    // Clear recentWrites after initial load so only runtime mutations flash
    this.recentWrites.clear();
    this.writeSeq = 1;
  }

  setDebugMaps(addressToLabel: Map<number, string>, sourceMap: Map<number, SourceLocation>): void {
    this.addressToLabel = addressToLabel;
    this.sourceMap = sourceMap;
  }

  read(addr: number): number {
    return this.memory[addr & 0xffff];
  }

  write(addr: number, val: number): void {
    const a = addr & 0xffff;
    if (a < 0x4000) return; // ROM is read-only
    this.memory[a] = val & 0xff;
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
      this.border = val & 0x07;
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

  // Returns true if the instruction at `addr` is CALL, CALL cc, RST, or repeating block (LDIR/LDDR/CPIR/CPDR)
  isCallOrStepOverTarget(addr: number): { isOver: boolean; nextAddr: number } {
    const op = this.read(addr);
    // CALL nn (0xCD)
    if (op === 0xcd) return { isOver: true, nextAddr: (addr + 3) & 0xffff };
    // CALL cc, nn
    if ((op & 0xc7) === 0xc4) return { isOver: true, nextAddr: (addr + 3) & 0xffff };
    // RST p
    if ((op & 0xc7) === 0xc7) return { isOver: true, nextAddr: (addr + 1) & 0xffff };
    // Repeating ED block ops (LDIR=B0, CPIR=B1, INIR=B2, OTIR=B3, LDDR=B8, CPDR=B9, INDR=BA, OTDR=BB)
    if (op === 0xed) {
      const op2 = this.read((addr + 1) & 0xffff);
      if (op2 >= 0xb0 && op2 <= 0xbb && (op2 & 0x04) === 0) {
        return { isOver: true, nextAddr: (addr + 2) & 0xffff };
      }
    }
    return { isOver: false, nextAddr: addr };
  }

  snapshot(): CpuSnapshot {
    return this.cpu.snapshot(this.border);
  }

  // Render 256x192 ZX Spectrum screen into an ImageData buffer
  renderScreen(imageData: ImageData, flashInvert: boolean): void {
    const data = imageData.data;
    const mem = this.memory;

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
        const flash = (attr & 0x80) !== 0 && flashInvert;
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
