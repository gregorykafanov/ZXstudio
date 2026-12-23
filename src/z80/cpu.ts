import { CallFrame, CpuSnapshot } from '../types/ide';

export const FLAG_C = 0x01;
export const FLAG_N = 0x02;
export const FLAG_PV = 0x04;
export const FLAG_3 = 0x08;
export const FLAG_H = 0x10;
export const FLAG_5 = 0x20;
export const FLAG_Z = 0x40;
export const FLAG_S = 0x80;

const SZ_TABLE = new Uint8Array(256);
const SZP_TABLE = new Uint8Array(256);

for (let i = 0; i < 256; i++) {
  let bits = 0;
  let v = i;
  while (v) {
    bits += v & 1;
    v >>= 1;
  }
  const sz = (i & 0x80) | (i === 0 ? FLAG_Z : 0) | (i & (FLAG_3 | FLAG_5));
  SZ_TABLE[i] = sz;
  SZP_TABLE[i] = sz | (bits % 2 === 0 ? FLAG_PV : 0);
}

export interface MemoryBus {
  read(addr: number): number;
  write(addr: number, val: number): void;
  inPort(port: number): number;
  outPort(port: number, val: number, tState?: number): void;
}

export interface CallHooks {
  onCall?: (targetAddr: number, returnAddr: number, callerAddr: number, spAtCall: number, kind: 'CALL' | 'RST' | 'INT') => void;
  onRet?: (spAfterPop: number) => void;
}

export class Z80Cpu {
  // Main registers
  a = 0xff;
  f = 0xff;
  b = 0;
  c = 0;
  d = 0;
  e = 0;
  h = 0;
  l = 0;

  // Alternate registers
  a_ = 0;
  f_ = 0;
  b_ = 0;
  c_ = 0;
  d_ = 0;
  e_ = 0;
  h_ = 0;
  l_ = 0;

  // Index & pointer registers
  ix = 0;
  iy = 0;
  sp = 0xfff0;
  pc = 0x8000;
  i = 0x3f;
  r = 0;

  iff1 = false;
  iff2 = false;
  im = 1;
  halted = false;
  tStates = 0;

  private bus: MemoryBus;
  private hooks: CallHooks;

  constructor(bus: MemoryBus, hooks: CallHooks = {}) {
    this.bus = bus;
    this.hooks = hooks;
  }

  reset(pc = 0x8000, sp = 0xff40) {
    this.a = 0;
    this.f = 0;
    this.b = 0;
    this.c = 0;
    this.d = 0;
    this.e = 0;
    this.h = 0;
    this.l = 0;
    this.a_ = 0;
    this.f_ = 0;
    this.b_ = 0;
    this.c_ = 0;
    this.d_ = 0;
    this.e_ = 0;
    this.h_ = 0;
    this.l_ = 0;
    this.ix = 0;
    this.iy = 0;
    this.sp = sp & 0xffff;
    this.pc = pc & 0xffff;
    this.i = 0x3f;
    this.r = 0;
    this.iff1 = false;
    this.iff2 = false;
    this.im = 1;
    this.halted = false;
    this.tStates = 0;
  }

  snapshot(border = 7): CpuSnapshot {
    return {
      a: this.a,
      f: this.f,
      b: this.b,
      c: this.c,
      d: this.d,
      e: this.e,
      h: this.h,
      l: this.l,
      a_: this.a_,
      f_: this.f_,
      b_: this.b_,
      c_: this.c_,
      d_: this.d_,
      e_: this.e_,
      h_: this.h_,
      l_: this.l_,
      ix: this.ix,
      iy: this.iy,
      sp: this.sp,
      pc: this.pc,
      i: this.i,
      r: this.r,
      iff1: this.iff1,
      iff2: this.iff2,
      im: this.im,
      halted: this.halted,
      tStates: this.tStates,
      border,
    };
  }

  private rb(addr: number): number {
    return this.bus.read(addr & 0xffff) & 0xff;
  }

  private wb(addr: number, val: number): void {
    this.bus.write(addr & 0xffff, val & 0xff);
  }

  private rw(addr: number): number {
    return this.rb(addr) | (this.rb(addr + 1) << 8);
  }

  private ww(addr: number, val: number): void {
    this.wb(addr, val & 0xff);
    this.wb(addr + 1, (val >> 8) & 0xff);
  }

  private fetch8(): number {
    const v = this.rb(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    return v;
  }

  private fetchSigned8(): number {
    const v = this.fetch8();
    return v > 127 ? v - 256 : v;
  }

  private fetch16(): number {
    const lo = this.fetch8();
    const hi = this.fetch8();
    return lo | (hi << 8);
  }

  private push16(val: number): void {
    this.sp = (this.sp - 1) & 0xffff;
    this.wb(this.sp, (val >> 8) & 0xff);
    this.sp = (this.sp - 1) & 0xffff;
    this.wb(this.sp, val & 0xff);
  }

  private pop16(): number {
    const lo = this.rb(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    const hi = this.rb(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    return lo | (hi << 8);
  }

  private incR() {
    this.r = (this.r & 0x80) | ((this.r + 1) & 0x7f);
  }

  // Register accessors by Z80 3-bit code: B=0, C=1, D=2, E=3, H=4, L=5, (HL)=6, A=7
  private getR(idx: number): number {
    switch (idx) {
      case 0: return this.b;
      case 1: return this.c;
      case 2: return this.d;
      case 3: return this.e;
      case 4: return this.h;
      case 5: return this.l;
      case 6: return this.rb((this.h << 8) | this.l);
      case 7: return this.a;
      default: return 0;
    }
  }

  private setR(idx: number, val: number): void {
    const v = val & 0xff;
    switch (idx) {
      case 0: this.b = v; break;
      case 1: this.c = v; break;
      case 2: this.d = v; break;
      case 3: this.e = v; break;
      case 4: this.h = v; break;
      case 5: this.l = v; break;
      case 6: this.wb((this.h << 8) | this.l, v); break;
      case 7: this.a = v; break;
    }
  }

  private getDD(idx: number): number {
    switch (idx) {
      case 0: return (this.b << 8) | this.c;
      case 1: return (this.d << 8) | this.e;
      case 2: return (this.h << 8) | this.l;
      case 3: return this.sp;
      default: return 0;
    }
  }

  private setDD(idx: number, val: number): void {
    const v = val & 0xffff;
    switch (idx) {
      case 0: this.b = (v >> 8) & 0xff; this.c = v & 0xff; break;
      case 1: this.d = (v >> 8) & 0xff; this.e = v & 0xff; break;
      case 2: this.h = (v >> 8) & 0xff; this.l = v & 0xff; break;
      case 3: this.sp = v; break;
    }
  }

  private getQQ(idx: number): number {
    switch (idx) {
      case 0: return (this.b << 8) | this.c;
      case 1: return (this.d << 8) | this.e;
      case 2: return (this.h << 8) | this.l;
      case 3: return (this.a << 8) | this.f;
      default: return 0;
    }
  }

  private setQQ(idx: number, val: number): void {
    const v = val & 0xffff;
    switch (idx) {
      case 0: this.b = (v >> 8) & 0xff; this.c = v & 0xff; break;
      case 1: this.d = (v >> 8) & 0xff; this.e = v & 0xff; break;
      case 2: this.h = (v >> 8) & 0xff; this.l = v & 0xff; break;
      case 3: this.a = (v >> 8) & 0xff; this.f = v & 0xff; break;
    }
  }

  private checkCond(cc: number): boolean {
    switch (cc) {
      case 0: return (this.f & FLAG_Z) === 0; // NZ
      case 1: return (this.f & FLAG_Z) !== 0; // Z
      case 2: return (this.f & FLAG_C) === 0; // NC
      case 3: return (this.f & FLAG_C) !== 0; // C
      case 4: return (this.f & FLAG_PV) === 0; // PO
      case 5: return (this.f & FLAG_PV) !== 0; // PE
      case 6: return (this.f & FLAG_S) === 0; // P
      case 7: return (this.f & FLAG_S) !== 0; // M
      default: return false;
    }
  }

  // ALU helpers
  private add8(val: number, carry: number): void {
    const a = this.a;
    const sum = a + val + carry;
    const res = sum & 0xff;
    const cbits = a ^ val ^ sum;
    this.f =
      SZ_TABLE[res] |
      (cbits & FLAG_H) |
      (((cbits >> 6) ^ (cbits >> 5)) & FLAG_PV) |
      ((sum >> 8) & FLAG_C);
    // Overflow exact: ((a ^ res) & (val ^ res) & 0x80) >> 5
    this.f =
      SZ_TABLE[res] |
      (cbits & FLAG_H) |
      (((a ^ val ^ 0x80) & (a ^ res) & 0x80) >> 5) |
      ((sum > 0xff) ? FLAG_C : 0);
    this.a = res;
  }

  private sub8(val: number, borrow: number, store = true): void {
    const a = this.a;
    const diff = a - val - borrow;
    const res = diff & 0xff;
    const cbits = a ^ val ^ diff;
    this.f =
      SZ_TABLE[res] |
      FLAG_N |
      (cbits & FLAG_H) |
      (((a ^ val) & (a ^ res) & 0x80) >> 5) |
      (diff < 0 ? FLAG_C : 0);
    if (store) this.a = res;
  }

  private cp8(val: number): void {
    const a = this.a;
    const diff = a - val;
    const res = diff & 0xff;
    const cbits = a ^ val ^ diff;
    this.f =
      (res & 0x80) |
      (res === 0 ? FLAG_Z : 0) |
      (val & (FLAG_3 | FLAG_5)) |
      FLAG_N |
      (cbits & FLAG_H) |
      (((a ^ val) & (a ^ res) & 0x80) >> 5) |
      (diff < 0 ? FLAG_C : 0);
  }

  private and8(val: number): void {
    this.a = (this.a & val) & 0xff;
    this.f = SZP_TABLE[this.a] | FLAG_H;
  }

  private xor8(val: number): void {
    this.a = (this.a ^ val) & 0xff;
    this.f = SZP_TABLE[this.a];
  }

  private or8(val: number): void {
    this.a = (this.a | val) & 0xff;
    this.f = SZP_TABLE[this.a];
  }

  private inc8(val: number): number {
    const res = (val + 1) & 0xff;
    this.f =
      (this.f & FLAG_C) |
      SZ_TABLE[res] |
      ((res & 0x0f) === 0 ? FLAG_H : 0) |
      (val === 0x7f ? FLAG_PV : 0);
    return res;
  }

  private dec8(val: number): number {
    const res = (val - 1) & 0xff;
    this.f =
      (this.f & FLAG_C) |
      SZ_TABLE[res] |
      FLAG_N |
      ((val & 0x0f) === 0 ? FLAG_H : 0) |
      (val === 0x80 ? FLAG_PV : 0);
    return res;
  }

  private add16(dst: number, src: number): number {
    const sum = dst + src;
    const res = sum & 0xffff;
    this.f =
      (this.f & (FLAG_S | FLAG_Z | FLAG_PV)) |
      (((dst ^ src ^ sum) >> 8) & FLAG_H) |
      ((res >> 8) & (FLAG_3 | FLAG_5)) |
      (sum > 0xffff ? FLAG_C : 0);
    return res;
  }

  private adc16(dst: number, src: number): number {
    const c = this.f & FLAG_C;
    const sum = dst + src + c;
    const res = sum & 0xffff;
    this.f =
      ((res >> 8) & (FLAG_S | FLAG_3 | FLAG_5)) |
      (res === 0 ? FLAG_Z : 0) |
      (((dst ^ src ^ sum) >> 8) & FLAG_H) |
      ((((dst ^ src ^ 0x8000) & (dst ^ res)) & 0x8000) >> 13) |
      (sum > 0xffff ? FLAG_C : 0);
    return res;
  }

  private sbc16(dst: number, src: number): number {
    const c = this.f & FLAG_C;
    const diff = dst - src - c;
    const res = diff & 0xffff;
    this.f =
      FLAG_N |
      ((res >> 8) & (FLAG_S | FLAG_3 | FLAG_5)) |
      (res === 0 ? FLAG_Z : 0) |
      (((dst ^ src ^ diff) >> 8) & FLAG_H) |
      ((((dst ^ src) & (dst ^ res)) & 0x8000) >> 13) |
      (diff < 0 ? FLAG_C : 0);
    return res;
  }

  private daa(): void {
    let a = this.a;
    let corr = 0;
    let c = (this.f & FLAG_C) !== 0;
    const n = (this.f & FLAG_N) !== 0;
    const h = (this.f & FLAG_H) !== 0;
    if (h || (a & 0x0f) > 9) corr |= 0x06;
    if (c || a > 0x99) {
      corr |= 0x60;
      c = true;
    }
    const newA = (n ? a - corr : a + corr) & 0xff;
    const newH = ((a ^ newA) & 0x10) !== 0;
    this.a = newA;
    this.f = SZP_TABLE[newA] | (n ? FLAG_N : 0) | (newH ? FLAG_H : 0) | (c ? FLAG_C : 0);
  }

  private execAluOp(op: number, val: number): void {
    switch (op) {
      case 0: this.add8(val, 0); break;
      case 1: this.add8(val, this.f & FLAG_C); break;
      case 2: this.sub8(val, 0, true); break;
      case 3: this.sub8(val, this.f & FLAG_C, true); break;
      case 4: this.and8(val); break;
      case 5: this.xor8(val); break;
      case 6: this.or8(val); break;
      case 7: this.cp8(val); break;
    }
  }

  private execRotShift(op: number, val: number): number {
    let res = val & 0xff;
    let carry = 0;
    const oldC = this.f & FLAG_C;
    switch (op) {
      case 0: // RLC
        carry = (res >> 7) & 1;
        res = ((res << 1) | carry) & 0xff;
        break;
      case 1: // RRC
        carry = res & 1;
        res = ((res >> 1) | (carry << 7)) & 0xff;
        break;
      case 2: // RL
        carry = (res >> 7) & 1;
        res = ((res << 1) | oldC) & 0xff;
        break;
      case 3: // RR
        carry = res & 1;
        res = ((res >> 1) | (oldC << 7)) & 0xff;
        break;
      case 4: // SLA
        carry = (res >> 7) & 1;
        res = (res << 1) & 0xff;
        break;
      case 5: // SRA
        carry = res & 1;
        res = ((res >> 1) | (res & 0x80)) & 0xff;
        break;
      case 6: // SLL (undocumented)
        carry = (res >> 7) & 1;
        res = ((res << 1) | 1) & 0xff;
        break;
      case 7: // SRL
        carry = res & 1;
        res = (res >> 1) & 0xff;
        break;
    }
    this.f = SZP_TABLE[res] | carry;
    return res;
  }

  interrupt(): boolean {
    if (!this.iff1) return false;
    this.halted = false;
    this.iff1 = false;
    this.iff2 = false;
    this.incR();
    const callerAddr = this.pc;
    if (this.im === 2) {
      const vecAddr = (this.i << 8) | 0xff;
      const target = this.rw(vecAddr);
      this.push16(this.pc);
      this.hooks.onCall?.(target, this.pc, callerAddr, this.sp, 'INT');
      this.pc = target;
      this.tStates += 19;
    } else {
      this.push16(this.pc);
      this.hooks.onCall?.(0x0038, this.pc, callerAddr, this.sp, 'INT');
      this.pc = 0x0038;
      this.tStates += 13;
    }
    return true;
  }

  step(): number {
    if (this.halted) {
      this.incR();
      this.tStates += 4;
      return 4;
    }

    const startT = this.tStates;
    const instrAddr = this.pc;
    const op = this.fetch8();
    this.incR();

    const x = (op >> 6) & 3;
    const y = (op >> 3) & 7;
    const z = op & 7;
    const p = (y >> 1) & 3;
    const q = y & 1;

    if (op === 0xcb) {
      this.execCB();
    } else if (op === 0xed) {
      this.execED();
    } else if (op === 0xdd) {
      this.execIndex(true, instrAddr);
    } else if (op === 0xfd) {
      this.execIndex(false, instrAddr);
    } else if (x === 0) {
      if (z === 0) {
        switch (y) {
          case 0: this.tStates += 4; break; // NOP
          case 1: { // EX AF, AF'
            const ta = this.a; const tf = this.f;
            this.a = this.a_; this.f = this.f_;
            this.a_ = ta; this.f_ = tf;
            this.tStates += 4;
            break;
          }
          case 2: { // DJNZ d
            const d = this.fetchSigned8();
            this.b = (this.b - 1) & 0xff;
            if (this.b !== 0) {
              this.pc = (this.pc + d) & 0xffff;
              this.tStates += 13;
            } else {
              this.tStates += 8;
            }
            break;
          }
          case 3: { // JR d
            const d = this.fetchSigned8();
            this.pc = (this.pc + d) & 0xffff;
            this.tStates += 12;
            break;
          }
          default: { // JR cc, d (y=4..7 -> cc=0..3)
            const d = this.fetchSigned8();
            if (this.checkCond(y - 4)) {
              this.pc = (this.pc + d) & 0xffff;
              this.tStates += 12;
            } else {
              this.tStates += 7;
            }
            break;
          }
        }
      } else if (z === 1) {
        if (q === 0) {
          this.setDD(p, this.fetch16());
          this.tStates += 10;
        } else {
          const hl = (this.h << 8) | this.l;
          const res = this.add16(hl, this.getDD(p));
          this.h = (res >> 8) & 0xff;
          this.l = res & 0xff;
          this.tStates += 11;
        }
      } else if (z === 2) {
        switch (y) {
          case 0: this.wb((this.b << 8) | this.c, this.a); this.tStates += 7; break;
          case 1: this.a = this.rb((this.b << 8) | this.c); this.tStates += 7; break;
          case 2: this.wb((this.d << 8) | this.e, this.a); this.tStates += 7; break;
          case 3: this.a = this.rb((this.d << 8) | this.e); this.tStates += 7; break;
          case 4: {
            const addr = this.fetch16();
            this.ww(addr, (this.h << 8) | this.l);
            this.tStates += 16;
            break;
          }
          case 5: {
            const addr = this.fetch16();
            const val = this.rw(addr);
            this.h = (val >> 8) & 0xff;
            this.l = val & 0xff;
            this.tStates += 16;
            break;
          }
          case 6: {
            const addr = this.fetch16();
            this.wb(addr, this.a);
            this.tStates += 13;
            break;
          }
          case 7: {
            const addr = this.fetch16();
            this.a = this.rb(addr);
            this.tStates += 13;
            break;
          }
        }
      } else if (z === 3) {
        const val = this.getDD(p);
        this.setDD(p, q === 0 ? val + 1 : val - 1);
        this.tStates += 6;
      } else if (z === 4) {
        this.setR(y, this.inc8(this.getR(y)));
        this.tStates += y === 6 ? 11 : 4;
      } else if (z === 5) {
        this.setR(y, this.dec8(this.getR(y)));
        this.tStates += y === 6 ? 11 : 4;
      } else if (z === 6) {
        this.setR(y, this.fetch8());
        this.tStates += y === 6 ? 10 : 7;
      } else if (z === 7) {
        switch (y) {
          case 0: { // RLCA
            const c = (this.a >> 7) & 1;
            this.a = ((this.a << 1) | c) & 0xff;
            this.f = (this.f & (FLAG_S | FLAG_Z | FLAG_PV)) | (this.a & (FLAG_3 | FLAG_5)) | c;
            break;
          }
          case 1: { // RRCA
            const c = this.a & 1;
            this.a = ((this.a >> 1) | (c << 7)) & 0xff;
            this.f = (this.f & (FLAG_S | FLAG_Z | FLAG_PV)) | (this.a & (FLAG_3 | FLAG_5)) | c;
            break;
          }
          case 2: { // RLA
            const c = (this.a >> 7) & 1;
            this.a = ((this.a << 1) | (this.f & FLAG_C)) & 0xff;
            this.f = (this.f & (FLAG_S | FLAG_Z | FLAG_PV)) | (this.a & (FLAG_3 | FLAG_5)) | c;
            break;
          }
          case 3: { // RRA
            const c = this.a & 1;
            this.a = ((this.a >> 1) | ((this.f & FLAG_C) << 7)) & 0xff;
            this.f = (this.f & (FLAG_S | FLAG_Z | FLAG_PV)) | (this.a & (FLAG_3 | FLAG_5)) | c;
            break;
          }
          case 4: this.daa(); break;
          case 5: // CPL
            this.a = (~this.a) & 0xff;
            this.f = (this.f & (FLAG_S | FLAG_Z | FLAG_PV | FLAG_C)) | (this.a & (FLAG_3 | FLAG_5)) | FLAG_H | FLAG_N;
            break;
          case 6: // SCF
            this.f = (this.f & (FLAG_S | FLAG_Z | FLAG_PV)) | (this.a & (FLAG_3 | FLAG_5)) | FLAG_C;
            break;
          case 7: { // CCF
            const oldC = this.f & FLAG_C;
            this.f = (this.f & (FLAG_S | FLAG_Z | FLAG_PV)) | (this.a & (FLAG_3 | FLAG_5)) | (oldC ? FLAG_H : 0) | (oldC ^ 1);
            break;
          }
        }
        this.tStates += 4;
      }
    } else if (x === 1) {
      if (y === 6 && z === 6) {
        this.halted = true;
        this.tStates += 4;
      } else {
        this.setR(y, this.getR(z));
        this.tStates += (y === 6 || z === 6) ? 7 : 4;
      }
    } else if (x === 2) {
      this.execAluOp(y, this.getR(z));
      this.tStates += z === 6 ? 7 : 4;
    } else {
      // x === 3
      if (z === 0) {
        if (this.checkCond(y)) {
          this.pc = this.pop16();
          this.hooks.onRet?.(this.sp);
          this.tStates += 11;
        } else {
          this.tStates += 5;
        }
      } else if (z === 1) {
        if (q === 0) {
          this.setQQ(p, this.pop16());
          this.tStates += 10;
        } else {
          switch (p) {
            case 0: // RET
              this.pc = this.pop16();
              this.hooks.onRet?.(this.sp);
              this.tStates += 10;
              break;
            case 1: { // EXX
              let t = this.b; this.b = this.b_; this.b_ = t;
              t = this.c; this.c = this.c_; this.c_ = t;
              t = this.d; this.d = this.d_; this.d_ = t;
              t = this.e; this.e = this.e_; this.e_ = t;
              t = this.h; this.h = this.h_; this.h_ = t;
              t = this.l; this.l = this.l_; this.l_ = t;
              this.tStates += 4;
              break;
            }
            case 2: // JP (HL)
              this.pc = (this.h << 8) | this.l;
              this.tStates += 4;
              break;
            case 3: // LD SP, HL
              this.sp = (this.h << 8) | this.l;
              this.tStates += 6;
              break;
          }
        }
      } else if (z === 2) {
        const addr = this.fetch16();
        if (this.checkCond(y)) this.pc = addr;
        this.tStates += 10;
      } else if (z === 3) {
        switch (y) {
          case 0: this.pc = this.fetch16(); this.tStates += 10; break; // JP nn
          case 2: { // OUT (n), A
            const port = this.fetch8();
            this.bus.outPort((this.a << 8) | port, this.a, this.tStates + 10);
            this.tStates += 11;
            break;
          }
          case 3: { // IN A, (n)
            const port = this.fetch8();
            this.a = this.bus.inPort((this.a << 8) | port) & 0xff;
            this.tStates += 11;
            break;
          }
          case 4: { // EX (SP), HL
            const spVal = this.rw(this.sp);
            this.ww(this.sp, (this.h << 8) | this.l);
            this.h = (spVal >> 8) & 0xff;
            this.l = spVal & 0xff;
            this.tStates += 19;
            break;
          }
          case 5: { // EX DE, HL
            const td = this.d; const te = this.e;
            this.d = this.h; this.e = this.l;
            this.h = td; this.l = te;
            this.tStates += 4;
            break;
          }
          case 6: this.iff1 = false; this.iff2 = false; this.tStates += 4; break; // DI
          case 7: this.iff1 = true; this.iff2 = true; this.tStates += 4; break; // EI
        }
      } else if (z === 4) {
        const addr = this.fetch16();
        if (this.checkCond(y)) {
          const retAddr = this.pc;
          this.push16(retAddr);
          this.hooks.onCall?.(addr, retAddr, instrAddr, this.sp, 'CALL');
          this.pc = addr;
          this.tStates += 17;
        } else {
          this.tStates += 10;
        }
      } else if (z === 5) {
        if (q === 0) {
          this.push16(this.getQQ(p));
          this.tStates += 11;
        } else if (p === 0) {
          const addr = this.fetch16();
          const retAddr = this.pc;
          this.push16(retAddr);
          this.hooks.onCall?.(addr, retAddr, instrAddr, this.sp, 'CALL');
          this.pc = addr;
          this.tStates += 17;
        }
      } else if (z === 6) {
        this.execAluOp(y, this.fetch8());
        this.tStates += 7;
      } else if (z === 7) {
        const target = y * 8;
        const retAddr = this.pc;
        this.push16(retAddr);
        this.hooks.onCall?.(target, retAddr, instrAddr, this.sp, 'RST');
        this.pc = target;
        this.tStates += 11;
      }
    }

    return this.tStates - startT;
  }

  private execCB(): void {
    const op = this.fetch8();
    this.incR();
    const x = (op >> 6) & 3;
    const y = (op >> 3) & 7;
    const z = op & 7;
    const val = this.getR(z);

    if (x === 0) {
      this.setR(z, this.execRotShift(y, val));
      this.tStates += z === 6 ? 15 : 8;
    } else if (x === 1) {
      const bitSet = (val & (1 << y)) !== 0;
      this.f =
        (this.f & FLAG_C) |
        FLAG_H |
        (bitSet ? 0 : FLAG_Z | FLAG_PV) |
        (y === 7 && bitSet ? FLAG_S : 0) |
        (val & (FLAG_3 | FLAG_5));
      this.tStates += z === 6 ? 12 : 8;
    } else if (x === 2) {
      this.setR(z, val & ~(1 << y));
      this.tStates += z === 6 ? 15 : 8;
    } else {
      this.setR(z, val | (1 << y));
      this.tStates += z === 6 ? 15 : 8;
    }
  }

  private execED(): void {
    const op = this.fetch8();
    this.incR();
    const x = (op >> 6) & 3;
    const y = (op >> 3) & 7;
    const z = op & 7;
    const p = (y >> 1) & 3;
    const q = y & 1;

    if (x === 1) {
      if (z === 0) {
        const val = this.bus.inPort((this.b << 8) | this.c) & 0xff;
        if (y !== 6) this.setR(y, val);
        this.f = (this.f & FLAG_C) | SZP_TABLE[val];
        this.tStates += 12;
      } else if (z === 1) {
        const val = y === 6 ? 0 : this.getR(y);
        this.bus.outPort((this.b << 8) | this.c, val, this.tStates + 11);
        this.tStates += 12;
      } else if (z === 2) {
        const hl = (this.h << 8) | this.l;
        const res = q === 0 ? this.sbc16(hl, this.getDD(p)) : this.adc16(hl, this.getDD(p));
        this.h = (res >> 8) & 0xff;
        this.l = res & 0xff;
        this.tStates += 15;
      } else if (z === 3) {
        const addr = this.fetch16();
        if (q === 0) {
          this.ww(addr, this.getDD(p));
        } else {
          this.setDD(p, this.rw(addr));
        }
        this.tStates += 20;
      } else if (z === 4) {
        // NEG
        const old = this.a;
        this.a = 0;
        this.sub8(old, 0, true);
        this.tStates += 8;
      } else if (z === 5) {
        // RETN / RETI
        this.iff1 = this.iff2;
        this.pc = this.pop16();
        this.hooks.onRet?.(this.sp);
        this.tStates += 14;
      } else if (z === 6) {
        const modes = [0, 0, 1, 2, 0, 0, 1, 2];
        this.im = modes[y];
        this.tStates += 8;
      } else if (z === 7) {
        switch (y) {
          case 0: this.i = this.a; this.tStates += 9; break;
          case 1: this.r = this.a; this.tStates += 9; break;
          case 2:
            this.a = this.i;
            this.f = (this.f & FLAG_C) | SZ_TABLE[this.a] | (this.iff2 ? FLAG_PV : 0);
            this.tStates += 9;
            break;
          case 3:
            this.a = this.r;
            this.f = (this.f & FLAG_C) | SZ_TABLE[this.a] | (this.iff2 ? FLAG_PV : 0);
            this.tStates += 9;
            break;
          case 4: { // RRD
            const hl = (this.h << 8) | this.l;
            const m = this.rb(hl);
            const newM = ((this.a & 0x0f) << 4) | (m >> 4);
            this.a = (this.a & 0xf0) | (m & 0x0f);
            this.wb(hl, newM);
            this.f = (this.f & FLAG_C) | SZP_TABLE[this.a];
            this.tStates += 18;
            break;
          }
          case 5: { // RLD
            const hl = (this.h << 8) | this.l;
            const m = this.rb(hl);
            const newM = ((m & 0x0f) << 4) | (this.a & 0x0f);
            this.a = (this.a & 0xf0) | (m >> 4);
            this.wb(hl, newM);
            this.f = (this.f & FLAG_C) | SZP_TABLE[this.a];
            this.tStates += 18;
            break;
          }
          default: this.tStates += 8; break;
        }
      }
    } else if (x === 2 && y >= 4) {
      // Block instructions
      const stepDir = (y & 1) === 0 ? 1 : -1;
      const repeat = y >= 6;
      const hl = (this.h << 8) | this.l;
      const de = (this.d << 8) | this.e;
      let bc = (this.b << 8) | this.c;

      if (z === 0) {
        // LDI / LDD / LDIR / LDDR
        const val = this.rb(hl);
        this.wb(de, val);
        const nhl = (hl + stepDir) & 0xffff;
        const nde = (de + stepDir) & 0xffff;
        bc = (bc - 1) & 0xffff;
        this.h = (nhl >> 8) & 0xff; this.l = nhl & 0xff;
        this.d = (nde >> 8) & 0xff; this.e = nde & 0xff;
        this.b = (bc >> 8) & 0xff; this.c = bc & 0xff;
        const n = (this.a + val) & 0xff;
        this.f = (this.f & (FLAG_S | FLAG_Z | FLAG_C)) | (n & FLAG_3) | ((n & 0x02) ? FLAG_5 : 0) | (bc !== 0 ? FLAG_PV : 0);
        if (repeat && bc !== 0) {
          this.pc = (this.pc - 2) & 0xffff;
          this.tStates += 21;
        } else {
          this.tStates += 16;
        }
      } else if (z === 1) {
        // CPI / CPD / CPIR / CPDR
        const val = this.rb(hl);
        const diff = (this.a - val) & 0xff;
        const nhl = (hl + stepDir) & 0xffff;
        bc = (bc - 1) & 0xffff;
        this.h = (nhl >> 8) & 0xff; this.l = nhl & 0xff;
        this.b = (bc >> 8) & 0xff; this.c = bc & 0xff;
        const half = ((this.a ^ val ^ diff) & FLAG_H);
        this.f =
          (this.f & FLAG_C) |
          FLAG_N |
          half |
          (diff & FLAG_S) |
          (diff === 0 ? FLAG_Z : 0) |
          (bc !== 0 ? FLAG_PV : 0);
        if (repeat && bc !== 0 && diff !== 0) {
          this.pc = (this.pc - 2) & 0xffff;
          this.tStates += 21;
        } else {
          this.tStates += 16;
        }
      } else if (z === 2) {
        // INI / IND / INIR / INDR
        const val = this.bus.inPort((this.b << 8) | this.c) & 0xff;
        this.wb(hl, val);
        const nhl = (hl + stepDir) & 0xffff;
        this.h = (nhl >> 8) & 0xff; this.l = nhl & 0xff;
        this.b = (this.b - 1) & 0xff;
        this.f = (this.f & FLAG_C) | FLAG_N | (this.b === 0 ? FLAG_Z : 0);
        if (repeat && this.b !== 0) {
          this.pc = (this.pc - 2) & 0xffff;
          this.tStates += 21;
        } else {
          this.tStates += 16;
        }
      } else if (z === 3) {
        // OUTI / OUTD / OTIR / OTDR
        const val = this.rb(hl);
        this.b = (this.b - 1) & 0xff;
        this.bus.outPort((this.b << 8) | this.c, val, this.tStates + 12);
        const nhl = (hl + stepDir) & 0xffff;
        this.h = (nhl >> 8) & 0xff; this.l = nhl & 0xff;
        this.f = (this.f & FLAG_C) | FLAG_N | (this.b === 0 ? FLAG_Z : 0);
        if (repeat && this.b !== 0) {
          this.pc = (this.pc - 2) & 0xffff;
          this.tStates += 21;
        } else {
          this.tStates += 16;
        }
      }
    } else {
      this.tStates += 8;
    }
  }

  private execIndex(isIX: boolean, instrAddr: number): void {
    const getIdx = () => (isIX ? this.ix : this.iy);
    const setIdx = (v: number) => {
      if (isIX) this.ix = v & 0xffff;
      else this.iy = v & 0xffff;
    };
    const getIdxH = () => (getIdx() >> 8) & 0xff;
    const setIdxH = (v: number) => setIdx((getIdx() & 0x00ff) | ((v & 0xff) << 8));
    const getIdxL = () => getIdx() & 0xff;
    const setIdxL = (v: number) => setIdx((getIdx() & 0xff00) | (v & 0xff));

    const op = this.fetch8();
    this.incR();

    if (op === 0xcb) {
      const disp = this.fetchSigned8();
      const subOp = this.fetch8();
      const addr = (getIdx() + disp) & 0xffff;
      const x = (subOp >> 6) & 3;
      const y = (subOp >> 3) & 7;
      const z = subOp & 7;
      let val = this.rb(addr);
      if (x === 0) {
        val = this.execRotShift(y, val);
        this.wb(addr, val);
        if (z !== 6) this.setR(z, val);
        this.tStates += 23;
      } else if (x === 1) {
        const bitSet = (val & (1 << y)) !== 0;
        this.f = (this.f & FLAG_C) | FLAG_H | (bitSet ? 0 : FLAG_Z | FLAG_PV) | (y === 7 && bitSet ? FLAG_S : 0);
        this.tStates += 20;
      } else if (x === 2) {
        val = val & ~(1 << y);
        this.wb(addr, val);
        if (z !== 6) this.setR(z, val);
        this.tStates += 23;
      } else {
        val = val | (1 << y);
        this.wb(addr, val);
        if (z !== 6) this.setR(z, val);
        this.tStates += 23;
      }
      return;
    }

    // Standard IX/IY instructions
    switch (op) {
      case 0x09: setIdx(this.add16(getIdx(), (this.b << 8) | this.c)); this.tStates += 15; break;
      case 0x19: setIdx(this.add16(getIdx(), (this.d << 8) | this.e)); this.tStates += 15; break;
      case 0x29: setIdx(this.add16(getIdx(), getIdx())); this.tStates += 15; break;
      case 0x39: setIdx(this.add16(getIdx(), this.sp)); this.tStates += 15; break;
      case 0x21: setIdx(this.fetch16()); this.tStates += 14; break;
      case 0x22: this.ww(this.fetch16(), getIdx()); this.tStates += 20; break;
      case 0x23: setIdx(getIdx() + 1); this.tStates += 10; break;
      case 0x24: setIdxH(this.inc8(getIdxH())); this.tStates += 8; break;
      case 0x25: setIdxH(this.dec8(getIdxH())); this.tStates += 8; break;
      case 0x26: setIdxH(this.fetch8()); this.tStates += 11; break;
      case 0x2a: setIdx(this.rw(this.fetch16())); this.tStates += 20; break;
      case 0x2b: setIdx(getIdx() - 1); this.tStates += 10; break;
      case 0x2c: setIdxL(this.inc8(getIdxL())); this.tStates += 8; break;
      case 0x2d: setIdxL(this.dec8(getIdxL())); this.tStates += 8; break;
      case 0x2e: setIdxL(this.fetch8()); this.tStates += 11; break;
      case 0x34: {
        const addr = (getIdx() + this.fetchSigned8()) & 0xffff;
        this.wb(addr, this.inc8(this.rb(addr)));
        this.tStates += 23;
        break;
      }
      case 0x35: {
        const addr = (getIdx() + this.fetchSigned8()) & 0xffff;
        this.wb(addr, this.dec8(this.rb(addr)));
        this.tStates += 23;
        break;
      }
      case 0x36: {
        const addr = (getIdx() + this.fetchSigned8()) & 0xffff;
        this.wb(addr, this.fetch8());
        this.tStates += 19;
        break;
      }
      case 0xe1: setIdx(this.pop16()); this.tStates += 14; break;
      case 0xe3: {
        const spVal = this.rw(this.sp);
        this.ww(this.sp, getIdx());
        setIdx(spVal);
        this.tStates += 23;
        break;
      }
      case 0xe5: this.push16(getIdx()); this.tStates += 15; break;
      case 0xe9: this.pc = getIdx(); this.tStates += 8; break;
      case 0xf9: this.sp = getIdx(); this.tStates += 10; break;
      default: {
        const x = (op >> 6) & 3;
        const y = (op >> 3) & 7;
        const z = op & 7;
        const getRIdx = (idx: number) => {
          if (idx === 4) return getIdxH();
          if (idx === 5) return getIdxL();
          return this.getR(idx);
        };
        const setRIdx = (idx: number, v: number) => {
          if (idx === 4) setIdxH(v);
          else if (idx === 5) setIdxL(v);
          else this.setR(idx, v);
        };

        if (x === 1 && y === 6 && z !== 6) {
          // LD (IX+d), r
          const addr = (getIdx() + this.fetchSigned8()) & 0xffff;
          this.wb(addr, this.getR(z));
          this.tStates += 19;
        } else if (x === 1 && z === 6 && y !== 6) {
          // LD r, (IX+d)
          const addr = (getIdx() + this.fetchSigned8()) & 0xffff;
          this.setR(y, this.rb(addr));
          this.tStates += 19;
        } else if (x === 1 && !(y === 6 && z === 6)) {
          setRIdx(y, getRIdx(z));
          this.tStates += 8;
        } else if (x === 2 && z === 6) {
          const addr = (getIdx() + this.fetchSigned8()) & 0xffff;
          this.execAluOp(y, this.rb(addr));
          this.tStates += 19;
        } else if (x === 2) {
          this.execAluOp(y, getRIdx(z));
          this.tStates += 8;
        } else {
          // Re-execute as normal opcode if unprefixed
          this.pc = (instrAddr + 1) & 0xffff;
          this.tStates += 4;
        }
        break;
      }
    }
  }
}

export type { CallFrame };
