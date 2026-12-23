import { AssembledSegment, AssemblyResult, CompileDiagnostic, SourceLocation } from '../types/ide';

interface ParsedLine {
  filePath: string;
  line: number; // 1-indexed
  raw: string;
  label?: string;
  mnemonic?: string;
  operandsRaw: string;
  operands: string[];
}

const REG8: Record<string, number> = {
  B: 0,
  C: 1,
  D: 2,
  E: 3,
  H: 4,
  L: 5,
  '(HL)': 6,
  A: 7,
};

const REG16_DD: Record<string, number> = {
  BC: 0,
  DE: 1,
  HL: 2,
  SP: 3,
};

const REG16_QQ: Record<string, number> = {
  BC: 0,
  DE: 1,
  HL: 2,
  AF: 3,
};

const CONDITIONS: Record<string, number> = {
  NZ: 0,
  Z: 1,
  NC: 2,
  C: 3,
  PO: 4,
  PE: 5,
  P: 6,
  M: 7,
};

const JR_CONDITIONS: Record<string, number> = {
  NZ: 0x20,
  Z: 0x28,
  NC: 0x30,
  C: 0x38,
};

const ALU_OP: Record<string, number> = {
  ADD: 0,
  ADC: 1,
  SUB: 2,
  SBC: 3,
  AND: 4,
  XOR: 5,
  OR: 6,
  CP: 7,
};

const ROT_OP: Record<string, number> = {
  RLC: 0,
  RRC: 1,
  RL: 2,
  RR: 3,
  SLA: 4,
  SRA: 5,
  SLL: 6,
  SRL: 7,
};

const NON_LABEL_MNEMONICS = new Set([
  'ORG', 'EQU', 'DB', 'DEFB', 'DM', 'DEFM', 'DW', 'DEFW', 'DS', 'DEFS', 'ALIGN', 'END', 'INCLUDE',
  'LD', 'PUSH', 'POP', 'EX', 'EXX', 'LDI', 'LDIR', 'LDD', 'LDDR', 'CPI', 'CPIR', 'CPD', 'CPDR',
  'ADD', 'ADC', 'SUB', 'SBC', 'AND', 'OR', 'XOR', 'CP', 'INC', 'DEC',
  'DAA', 'CPL', 'NEG', 'CCF', 'SCF', 'NOP', 'HALT', 'DI', 'EI', 'IM',
  'RLCA', 'RLA', 'RRCA', 'RRA', 'RLC', 'RL', 'RRC', 'RR', 'SLA', 'SRA', 'SLL', 'SRL', 'RLD', 'RRD',
  'BIT', 'SET', 'RES', 'JP', 'JR', 'DJNZ', 'CALL', 'RET', 'RETI', 'RETN', 'RST',
  'IN', 'INI', 'INIR', 'IND', 'INDR', 'OUT', 'OUTI', 'OTIR', 'OUTD', 'OTDR',
]);

const SHADOW_REG_PRIME_NAMES = new Set(['AF', 'BC', 'DE', 'HL']);

function isShadowRegApostrophe(str: string, quoteIdx: number): boolean {
  const after = quoteIdx + 1 < str.length ? str[quoteIdx + 1] : '';
  if (after && !/[\s,;)]/.test(after)) return false;
  let start = quoteIdx;
  while (start > 0 && /[A-Za-z0-9_]/.test(str[start - 1])) start--;
  const prevTok = str.slice(start, quoteIdx).toUpperCase();
  return SHADOW_REG_PRIME_NAMES.has(prevTok);
}

function stripComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      if (inSingle || !isShadowRegApostrophe(line, i)) {
        inSingle = !inSingle;
      }
    } else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === ';' && !inSingle && !inDouble) {
      return line.slice(0, i);
    }
  }
  return line;
}

function splitOperands(raw: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  let depth = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "'" && !inDouble) {
      if (inSingle || !isShadowRegApostrophe(raw, i)) {
        inSingle = !inSingle;
      }
    } else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        result.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim().length > 0) {
    result.push(cur.trim());
  }
  return result;
}

function normalizePath(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

function resolveIncludePath(currentFile: string, includeTarget: string, filesMap: Map<string, string>): string | null {
  const clean = includeTarget.replace(/^["']|["']$/g, '').trim();
  const dir = currentFile.includes('/') ? currentFile.slice(0, currentFile.lastIndexOf('/')) : '';
  const candidateRel = normalizePath(dir ? `${dir}/${clean}` : clean);
  if (filesMap.has(candidateRel)) return candidateRel;
  const candidateRoot = normalizePath(clean);
  if (filesMap.has(candidateRoot)) return candidateRoot;
  // Case-insensitive fallback
  const lowerRoot = candidateRoot.toLowerCase();
  for (const k of filesMap.keys()) {
    if (k.toLowerCase() === lowerRoot) return k;
  }
  return null;
}

// Expression tokenizer & recursive-descent evaluator
interface ExprEvalResult {
  ok: boolean;
  value: number;
  unresolved?: boolean;
  error?: string;
}

function evalExpression(
  exprRaw: string,
  symbols: Record<string, number>,
  pc: number,
  currentScope: string
): ExprEvalResult {
  const expr = exprRaw.trim();
  if (!expr) return { ok: false, value: 0, error: 'Пустое выражение' };

  type Tok =
    | { t: 'num'; v: number }
    | { t: 'id'; v: string }
    | { t: 'op'; v: string };

  const toks: Tok[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Character literal 'A'
    if (ch === "'") {
      if (i + 2 < expr.length && expr[i + 2] === "'") {
        toks.push({ t: 'num', v: expr.charCodeAt(i + 1) });
        i += 3;
        continue;
      }
      return { ok: false, value: 0, error: `Некорректный символьный литерал в "${expr}"` };
    }

    // $ PC or $HEX
    if (ch === '$') {
      const rest = expr.slice(i + 1);
      const m = /^[0-9A-Fa-f]+/.exec(rest);
      if (m && (i + 1 + m[0].length >= expr.length || !/[A-Za-z0-9_]/.test(expr[i + 1 + m[0].length]))) {
        toks.push({ t: 'num', v: parseInt(m[0], 16) });
        i += 1 + m[0].length;
      } else {
        toks.push({ t: 'num', v: pc });
        i += 1;
      }
      continue;
    }

    // #HEX
    if (ch === '#') {
      const m = /^[0-9A-Fa-f]+/.exec(expr.slice(i + 1));
      if (!m) return { ok: false, value: 0, error: `Ожидалось hex-число после # в "${expr}"` };
      toks.push({ t: 'num', v: parseInt(m[0], 16) });
      i += 1 + m[0].length;
      continue;
    }

    // %BIN
    if (ch === '%') {
      const m = /^[01_]+/.exec(expr.slice(i + 1));
      if (m) {
        toks.push({ t: 'num', v: parseInt(m[0].replace(/_/g, ''), 2) });
        i += 1 + m[0].length;
        continue;
      }
      // modulo operator
      toks.push({ t: 'op', v: '%' });
      i++;
      continue;
    }

    // Numbers: 0x..., 0b..., 1234h, 1010b, decimal
    if (/[0-9]/.test(ch)) {
      const m0x = /^0[xX][0-9A-Fa-f_]+/.exec(expr.slice(i));
      if (m0x) {
        toks.push({ t: 'num', v: parseInt(m0x[0].slice(2).replace(/_/g, ''), 16) });
        i += m0x[0].length;
        continue;
      }
      const m0b = /^0[bB][01_]+/.exec(expr.slice(i));
      if (m0b) {
        toks.push({ t: 'num', v: parseInt(m0b[0].slice(2).replace(/_/g, ''), 2) });
        i += m0b[0].length;
        continue;
      }
      const mHexSuffix = /^[0-9][0-9A-Fa-f]*[hH]\b/.exec(expr.slice(i));
      if (mHexSuffix) {
        toks.push({ t: 'num', v: parseInt(mHexSuffix[0].slice(0, -1), 16) });
        i += mHexSuffix[0].length;
        continue;
      }
      const mBinSuffix = /^[01]+[bB]\b/.exec(expr.slice(i));
      if (mBinSuffix) {
        toks.push({ t: 'num', v: parseInt(mBinSuffix[0].slice(0, -1), 2) });
        i += mBinSuffix[0].length;
        continue;
      }
      const mDec = /^[0-9]+/.exec(expr.slice(i));
      if (mDec) {
        toks.push({ t: 'num', v: parseInt(mDec[0], 10) });
        i += mDec[0].length;
        continue;
      }
    }

    // Identifiers (including .local labels)
    if (/[A-Za-z_.]/.test(ch)) {
      const mId = /^[A-Za-z_.][A-Za-z0-9_.]*/.exec(expr.slice(i));
      if (mId) {
        const up = mId[0].toUpperCase();
        if (up === 'LOW' || up === 'HIGH') {
          toks.push({ t: 'op', v: up });
        } else {
          toks.push({ t: 'id', v: mId[0] });
        }
        i += mId[0].length;
        continue;
      }
    }

    // Multi-char ops
    if (expr.slice(i, i + 2) === '<<' || expr.slice(i, i + 2) === '>>') {
      toks.push({ t: 'op', v: expr.slice(i, i + 2) });
      i += 2;
      continue;
    }

    if ('+-*/&|^~()'.includes(ch)) {
      toks.push({ t: 'op', v: ch });
      i++;
      continue;
    }

    return { ok: false, value: 0, error: `Неожиданный символ "${ch}" в выражении "${expr}"` };
  }

  let pos = 0;
  let unresolved = false;

  const peek = () => toks[pos];
  const consume = () => toks[pos++];

  const parseBitOr = (): number => {
    let left = parseBitXor();
    while (peek()?.t === 'op' && peek()?.v === '|') {
      consume();
      left = left | parseBitXor();
    }
    return left;
  };

  const parseBitXor = (): number => {
    let left = parseBitAnd();
    while (peek()?.t === 'op' && peek()?.v === '^') {
      consume();
      left = left ^ parseBitAnd();
    }
    return left;
  };

  const parseBitAnd = (): number => {
    let left = parseShift();
    while (peek()?.t === 'op' && peek()?.v === '&') {
      consume();
      left = left & parseShift();
    }
    return left;
  };

  const parseShift = (): number => {
    let left = parseAddSub();
    while (peek()?.t === 'op' && (peek()?.v === '<<' || peek()?.v === '>>')) {
      const op = consume().v;
      const right = parseAddSub();
      left = op === '<<' ? left << right : left >> right;
    }
    return left;
  };

  const parseAddSub = (): number => {
    let left = parseMulDiv();
    while (peek()?.t === 'op' && (peek()?.v === '+' || peek()?.v === '-')) {
      const op = consume().v;
      const right = parseMulDiv();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseMulDiv = (): number => {
    let left = parseUnary();
    while (peek()?.t === 'op' && (peek()?.v === '*' || peek()?.v === '/' || peek()?.v === '%')) {
      const op = consume().v;
      const right = parseUnary();
      if (op === '*') left = left * right;
      else if (op === '/') left = right === 0 ? 0 : Math.trunc(left / right);
      else left = right === 0 ? 0 : left % right;
    }
    return left;
  };

  const parseUnary = (): number => {
    const tk = peek();
    if (tk?.t === 'op') {
      if (tk.v === '+') {
        consume();
        return parseUnary();
      }
      if (tk.v === '-') {
        consume();
        return -parseUnary();
      }
      if (tk.v === '~') {
        consume();
        return ~parseUnary();
      }
      if (tk.v === 'LOW') {
        consume();
        return parseUnary() & 0xff;
      }
      if (tk.v === 'HIGH') {
        consume();
        return (parseUnary() >> 8) & 0xff;
      }
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    const tk = consume();
    if (!tk) throw new Error(`Неожиданный конец выражения "${expr}"`);
    if (tk.t === 'num') return tk.v;
    if (tk.t === 'id') {
      const key = tk.v.startsWith('.') && currentScope ? `${currentScope}${tk.v}` : tk.v;
      const upKey = key.toUpperCase();
      if (upKey in symbols) return symbols[upKey];
      if (tk.v.toUpperCase() in symbols) return symbols[tk.v.toUpperCase()];
      unresolved = true;
      return 0;
    }
    if (tk.t === 'op' && tk.v === '(') {
      const val = parseBitOr();
      const close = consume();
      if (!close || close.t !== 'op' || close.v !== ')') {
        throw new Error(`Пропущена закрывающая скобка в "${expr}"`);
      }
      return val;
    }
    throw new Error(`Синтаксическая ошибка в выражении "${expr}"`);
  };

  try {
    const value = parseBitOr();
    if (pos < toks.length) {
      return { ok: false, value: 0, error: `Лишние токены в выражении "${expr}"` };
    }
    return { ok: true, value, unresolved };
  } catch (err) {
    return { ok: false, value: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

function parseLine(filePath: string, lineNum: number, raw: string): ParsedLine | null {
  const clean = stripComment(raw).trim();
  if (!clean) return null;

  let rest = clean;
  let label: string | undefined;

  // Check for "LABEL:" or "LABEL EQU ..." / "LABEL = ..."
  const colonMatch = /^([A-Za-z_.][A-Za-z0-9_.]*)\s*:(.*)$/.exec(rest);
  if (colonMatch) {
    label = colonMatch[1];
    rest = colonMatch[2].trim();
  } else {
    const equMatch = /^([A-Za-z_.][A-Za-z0-9_.]*)\s+(EQU|=)\s+(.*)$/i.exec(rest);
    if (equMatch) {
      return {
        filePath,
        line: lineNum,
        raw,
        label: equMatch[1],
        mnemonic: 'EQU',
        operandsRaw: equMatch[3].trim(),
        operands: [equMatch[3].trim()],
      };
    }
    const eqShort = /^([A-Za-z_.][A-Za-z0-9_.]*)\s*=\s*(.*)$/.exec(rest);
    if (eqShort) {
      return {
        filePath,
        line: lineNum,
        raw,
        label: eqShort[1],
        mnemonic: 'EQU',
        operandsRaw: eqShort[2].trim(),
        operands: [eqShort[2].trim()],
      };
    }

    // Check if first token is a label without colon (not a mnemonic)
    const firstSpace = rest.search(/\s/);
    const firstTok = (firstSpace === -1 ? rest : rest.slice(0, firstSpace)).toUpperCase();
    if (!NON_LABEL_MNEMONICS.has(firstTok) && /^[A-Za-z_.][A-Za-z0-9_.]*$/.test(firstTok)) {
      label = firstSpace === -1 ? rest : rest.slice(0, firstSpace);
      rest = firstSpace === -1 ? '' : rest.slice(firstSpace).trim();
    }
  }

  if (!rest) {
    return {
      filePath,
      line: lineNum,
      raw,
      label,
      mnemonic: undefined,
      operandsRaw: '',
      operands: [],
    };
  }

  const spaceIdx = rest.search(/\s/);
  const mnemonic = (spaceIdx === -1 ? rest : rest.slice(0, spaceIdx)).toUpperCase();
  const operandsRaw = spaceIdx === -1 ? '' : rest.slice(spaceIdx).trim();
  const operands = splitOperands(operandsRaw);

  return {
    filePath,
    line: lineNum,
    raw,
    label,
    mnemonic,
    operandsRaw,
    operands,
  };
}

function parseIndexOffset(
  op: string,
  symbols: Record<string, number>,
  pc: number,
  scope: string
): { reg: 'IX' | 'IY'; disp: number; ok: boolean; unresolved?: boolean; error?: string } | null {
  const m = /^\(\s*(IX|IY)\s*(.*)\s*\)$/i.exec(op.trim());
  if (!m) return null;
  const reg = m[1].toUpperCase() as 'IX' | 'IY';
  const offsetExpr = m[2].trim();
  if (!offsetExpr) {
    return { reg, disp: 0, ok: true };
  }
  const ev = evalExpression(offsetExpr, symbols, pc, scope);
  if (!ev.ok) return { reg, disp: 0, ok: false, error: ev.error };
  return { reg, disp: ev.value & 0xff, ok: true, unresolved: ev.unresolved };
}

function isParenExpr(op: string): string | null {
  const t = op.trim();
  if (!t.startsWith('(') || !t.endsWith(')')) return null;
  // Ensure outer parens match each other
  let depth = 0;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '(') depth++;
    else if (t[i] === ')') {
      depth--;
      if (depth === 0 && i < t.length - 1) return null;
    }
  }
  return t.slice(1, -1).trim();
}

function parseDataBytes(operandsRaw: string, symbols: Record<string, number>, pc: number, scope: string, pass: 1 | 2): { bytes: number[]; error?: string } {
  const parts = splitOperands(operandsRaw);
  const bytes: number[] = [];
  for (const part of parts) {
    const t = part.trim();
    if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'") && t.length > 3)) {
      const inner = t.slice(1, -1);
      for (let i = 0; i < inner.length; i++) {
        bytes.push(inner.charCodeAt(i) & 0xff);
      }
    } else {
      const ev = evalExpression(t, symbols, pc + bytes.length, scope);
      if (pass === 2 && !ev.ok) return { bytes, error: ev.error };
      if (pass === 2 && ev.unresolved) return { bytes, error: `Неизвестный символ в "${t}"` };
      bytes.push(ev.value & 0xff);
    }
  }
  return { bytes };
}

function encodeInstruction(
  pl: ParsedLine,
  pc: number,
  symbols: Record<string, number>,
  scope: string,
  pass: 1 | 2
): { bytes: number[]; error?: string } {
  const m = pl.mnemonic!;
  const ops = pl.operands;
  const upOps = ops.map((o) => o.trim().toUpperCase());

  const evalVal = (expr: string): { v: number; err?: string } => {
    const r = evalExpression(expr, symbols, pc, scope);
    if (!r.ok) return { v: 0, err: r.error };
    if (pass === 2 && r.unresolved) return { v: 0, err: `Неизвестный символ или метка в "${expr}"` };
    return { v: r.value };
  };

  const u8 = (n: number) => n & 0xff;
  const u16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];

  // Zero-operand instructions
  const ZERO_OP: Record<string, number[]> = {
    NOP: [0x00],
    RLCA: [0x07],
    RRCA: [0x0f],
    RLA: [0x17],
    RRA: [0x1f],
    DAA: [0x27],
    CPL: [0x2f],
    SCF: [0x37],
    CCF: [0x3f],
    HALT: [0x76],
    EXX: [0xd9],
    DI: [0xf3],
    EI: [0xfb],
    NEG: [0xed, 0x44],
    RETN: [0xed, 0x45],
    RETI: [0xed, 0x4d],
    RRD: [0xed, 0x67],
    RLD: [0xed, 0x6f],
    LDI: [0xed, 0xa0],
    CPI: [0xed, 0xa1],
    INI: [0xed, 0xa2],
    OUTI: [0xed, 0xa3],
    LDD: [0xed, 0xa8],
    CPD: [0xed, 0xa9],
    IND: [0xed, 0xaa],
    OUTD: [0xed, 0xab],
    LDIR: [0xed, 0xb0],
    CPIR: [0xed, 0xb1],
    INIR: [0xed, 0xb2],
    OTIR: [0xed, 0xb3],
    LDDR: [0xed, 0xb8],
    CPDR: [0xed, 0xb9],
    INDR: [0xed, 0xba],
    OTDR: [0xed, 0xbb],
  };

  if (m in ZERO_OP && ops.length === 0) {
    return { bytes: ZERO_OP[m] };
  }

  // IM 0/1/2
  if (m === 'IM' && ops.length === 1) {
    const { v, err } = evalVal(ops[0]);
    if (err) return { bytes: [], error: err };
    if (v === 0) return { bytes: [0xed, 0x46] };
    if (v === 1) return { bytes: [0xed, 0x56] };
    if (v === 2) return { bytes: [0xed, 0x5e] };
    return { bytes: [], error: `Недопустимый режим прерывания IM ${v}` };
  }

  // RST
  if (m === 'RST' && ops.length === 1) {
    const { v, err } = evalVal(ops[0]);
    if (err) return { bytes: [], error: err };
    if ([0x00, 0x08, 0x10, 0x18, 0x20, 0x28, 0x30, 0x38].includes(v)) {
      return { bytes: [0xc7 | v] };
    }
    return { bytes: [], error: `Недопустимый вектор RST #${v.toString(16)}` };
  }

  // RET [cc]
  if (m === 'RET') {
    if (ops.length === 0) return { bytes: [0xc9] };
    if (ops.length === 1 && upOps[0] in CONDITIONS) {
      return { bytes: [0xc0 | (CONDITIONS[upOps[0]] << 3)] };
    }
    return { bytes: [], error: `Неверный операнд RET: ${pl.operandsRaw}` };
  }

  // PUSH / POP
  if ((m === 'PUSH' || m === 'POP') && ops.length === 1) {
    const base = m === 'PUSH' ? 0xc5 : 0xc1;
    if (upOps[0] in REG16_QQ) return { bytes: [base | (REG16_QQ[upOps[0]] << 4)] };
    if (upOps[0] === 'IX') return { bytes: [0xdd, base | 0x20] };
    if (upOps[0] === 'IY') return { bytes: [0xfd, base | 0x20] };
    return { bytes: [], error: `Неверный регистр для ${m}: ${ops[0]}` };
  }

  // EX
  if (m === 'EX' && ops.length === 2) {
    if (upOps[0] === 'DE' && upOps[1] === 'HL') return { bytes: [0xeb] };
    if (
      (upOps[0] === 'AF' && (upOps[1] === "AF'" || upOps[1] === 'AF')) ||
      (upOps[0] === "AF'" && upOps[1] === 'AF')
    ) {
      return { bytes: [0x08] };
    }
    if (upOps[0] === '(SP)') {
      if (upOps[1] === 'HL') return { bytes: [0xe3] };
      if (upOps[1] === 'IX') return { bytes: [0xdd, 0xe3] };
      if (upOps[1] === 'IY') return { bytes: [0xfd, 0xe3] };
    }
    return { bytes: [], error: `Неверные операнды для EX: ${pl.operandsRaw}` };
  }

  // DJNZ e
  if (m === 'DJNZ' && ops.length === 1) {
    const { v, err } = evalVal(ops[0]);
    if (err) return { bytes: [], error: err };
    const rel = pass === 1 ? 0 : v - (pc + 2);
    if (pass === 2 && (rel < -128 || rel > 127)) {
      return { bytes: [], error: `Переход DJNZ слишком далеко (${rel} байт)` };
    }
    return { bytes: [0x10, u8(rel)] };
  }

  // JR [cc,] e
  if (m === 'JR') {
    if (ops.length === 1) {
      const { v, err } = evalVal(ops[0]);
      if (err) return { bytes: [], error: err };
      const rel = pass === 1 ? 0 : v - (pc + 2);
      if (pass === 2 && (rel < -128 || rel > 127)) {
        return { bytes: [], error: `Переход JR слишком далеко (${rel} байт)` };
      }
      return { bytes: [0x18, u8(rel)] };
    }
    if (ops.length === 2 && upOps[0] in JR_CONDITIONS) {
      const { v, err } = evalVal(ops[1]);
      if (err) return { bytes: [], error: err };
      const rel = pass === 1 ? 0 : v - (pc + 2);
      if (pass === 2 && (rel < -128 || rel > 127)) {
        return { bytes: [], error: `Переход JR ${upOps[0]} слишком далеко (${rel} байт)` };
      }
      return { bytes: [JR_CONDITIONS[upOps[0]], u8(rel)] };
    }
    return { bytes: [], error: `Неверные операнды JR: ${pl.operandsRaw}` };
  }

  // JP
  if (m === 'JP') {
    if (ops.length === 1) {
      if (upOps[0] === '(HL)' || upOps[0] === 'HL') return { bytes: [0xe9] };
      if (upOps[0] === '(IX)' || upOps[0] === 'IX') return { bytes: [0xdd, 0xe9] };
      if (upOps[0] === '(IY)' || upOps[0] === 'IY') return { bytes: [0xfd, 0xe9] };
      const { v, err } = evalVal(ops[0]);
      if (err) return { bytes: [], error: err };
      return { bytes: [0xc3, ...u16(v)] };
    }
    if (ops.length === 2 && upOps[0] in CONDITIONS) {
      const { v, err } = evalVal(ops[1]);
      if (err) return { bytes: [], error: err };
      return { bytes: [0xc2 | (CONDITIONS[upOps[0]] << 3), ...u16(v)] };
    }
    return { bytes: [], error: `Неверные операнды JP: ${pl.operandsRaw}` };
  }

  // CALL
  if (m === 'CALL') {
    if (ops.length === 1) {
      const { v, err } = evalVal(ops[0]);
      if (err) return { bytes: [], error: err };
      return { bytes: [0xcd, ...u16(v)] };
    }
    if (ops.length === 2 && upOps[0] in CONDITIONS) {
      const { v, err } = evalVal(ops[1]);
      if (err) return { bytes: [], error: err };
      return { bytes: [0xc4 | (CONDITIONS[upOps[0]] << 3), ...u16(v)] };
    }
    return { bytes: [], error: `Неверные операнды CALL: ${pl.operandsRaw}` };
  }

  // INC / DEC
  if ((m === 'INC' || m === 'DEC') && ops.length === 1) {
    const op = ops[0];
    const up = upOps[0];
    if (up in REG8) {
      const base = m === 'INC' ? 0x04 : 0x05;
      return { bytes: [base | (REG8[up] << 3)] };
    }
    if (up in REG16_DD) {
      const base = m === 'INC' ? 0x03 : 0x0b;
      return { bytes: [base | (REG16_DD[up] << 4)] };
    }
    if (up === 'IX') return { bytes: [0xdd, m === 'INC' ? 0x23 : 0x2b] };
    if (up === 'IY') return { bytes: [0xfd, m === 'INC' ? 0x23 : 0x2b] };
    if (up === 'IXH' || up === 'HX') return { bytes: [0xdd, m === 'INC' ? 0x24 : 0x25] };
    if (up === 'IXL' || up === 'LX') return { bytes: [0xdd, m === 'INC' ? 0x2c : 0x2d] };
    if (up === 'IYH' || up === 'HY') return { bytes: [0xfd, m === 'INC' ? 0x24 : 0x25] };
    if (up === 'IYL' || up === 'LY') return { bytes: [0xfd, m === 'INC' ? 0x2c : 0x2d] };
    const idx = parseIndexOffset(op, symbols, pc, scope);
    if (idx) {
      if (!idx.ok) return { bytes: [], error: idx.error };
      return { bytes: [idx.reg === 'IX' ? 0xdd : 0xfd, m === 'INC' ? 0x34 : 0x35, idx.disp] };
    }
    return { bytes: [], error: `Неверный операнд для ${m}: ${op}` };
  }

  // 8-bit & 16-bit ALU: ADD, ADC, SUB, SBC, AND, XOR, OR, CP
  if (m in ALU_OP) {
    // Allow 1-operand (SUB B) or 2-operand (ADD A, B / SUB A, B)
    if (ops.length === 2 && (upOps[0] === 'HL' || upOps[0] === 'IX' || upOps[0] === 'IY')) {
      const dst = upOps[0];
      const src = upOps[1];
      if (dst === 'HL') {
        if (m === 'ADD' && src in REG16_DD) return { bytes: [0x09 | (REG16_DD[src] << 4)] };
        if (m === 'ADC' && src in REG16_DD) return { bytes: [0xed, 0x4a | (REG16_DD[src] << 4)] };
        if (m === 'SBC' && src in REG16_DD) return { bytes: [0xed, 0x42 | (REG16_DD[src] << 4)] };
      } else if (m === 'ADD') {
        const prefix = dst === 'IX' ? 0xdd : 0xfd;
        const map: Record<string, number> = { BC: 0, DE: 1, [dst]: 2, SP: 3 };
        if (src in map) return { bytes: [prefix, 0x09 | (map[src] << 4)] };
      }
      return { bytes: [], error: `Недопустимая 16-битная операция ${pl.raw}` };
    }

    let operand = ops[0];
    if (ops.length === 2) {
      if (upOps[0] !== 'A') return { bytes: [], error: `Первый операнд для ${m} должен быть A` };
      operand = ops[1];
    } else if (ops.length !== 1) {
      return { bytes: [], error: `Неверное число операндов для ${m}` };
    }

    const opUp = operand.trim().toUpperCase();
    const aluIdx = ALU_OP[m];
    if (opUp in REG8) {
      return { bytes: [0x80 | (aluIdx << 3) | REG8[opUp]] };
    }
    const idx = parseIndexOffset(operand, symbols, pc, scope);
    if (idx) {
      if (!idx.ok) return { bytes: [], error: idx.error };
      return { bytes: [idx.reg === 'IX' ? 0xdd : 0xfd, 0x80 | (aluIdx << 3) | 6, idx.disp] };
    }
    // Immediate n
    const { v, err } = evalVal(operand);
    if (err) return { bytes: [], error: err };
    return { bytes: [0xc6 | (aluIdx << 3), u8(v)] };
  }

  // Rotate / Shift CB-prefix: RLC, RRC, RL, RR, SLA, SRA, SLL, SRL
  if (m in ROT_OP && ops.length === 1) {
    const rot = ROT_OP[m];
    const up = upOps[0];
    if (up in REG8) {
      return { bytes: [0xcb, (rot << 3) | REG8[up]] };
    }
    const idx = parseIndexOffset(ops[0], symbols, pc, scope);
    if (idx) {
      if (!idx.ok) return { bytes: [], error: idx.error };
      return { bytes: [idx.reg === 'IX' ? 0xdd : 0xfd, 0xcb, idx.disp, (rot << 3) | 6] };
    }
    return { bytes: [], error: `Неверный операнд для ${m}: ${ops[0]}` };
  }

  // BIT, RES, SET
  if ((m === 'BIT' || m === 'RES' || m === 'SET') && ops.length === 2) {
    const { v: bit, err } = evalVal(ops[0]);
    if (err) return { bytes: [], error: err };
    if (bit < 0 || bit > 7) return { bytes: [], error: `Номер бита должен быть 0..7 (${bit})` };
    const base = m === 'BIT' ? 0x40 : m === 'RES' ? 0x80 : 0xc0;
    const up = upOps[1];
    if (up in REG8) {
      return { bytes: [0xcb, base | (bit << 3) | REG8[up]] };
    }
    const idx = parseIndexOffset(ops[1], symbols, pc, scope);
    if (idx) {
      if (!idx.ok) return { bytes: [], error: idx.error };
      return { bytes: [idx.reg === 'IX' ? 0xdd : 0xfd, 0xcb, idx.disp, base | (bit << 3) | 6] };
    }
    return { bytes: [], error: `Неверный операнд для ${m}: ${ops[1]}` };
  }

  // IN / OUT
  if (m === 'IN' && ops.length === 2) {
    if (upOps[0] === 'A' && isParenExpr(ops[1]) !== null && upOps[1] !== '(C)') {
      const inner = isParenExpr(ops[1])!;
      const { v, err } = evalVal(inner);
      if (err) return { bytes: [], error: err };
      return { bytes: [0xdb, u8(v)] };
    }
    if (upOps[1] === '(C)' && upOps[0] in REG8 && upOps[0] !== '(HL)') {
      return { bytes: [0xed, 0x40 | (REG8[upOps[0]] << 3)] };
    }
    return { bytes: [], error: `Неверные операнды IN: ${pl.operandsRaw}` };
  }

  if (m === 'OUT' && ops.length === 2) {
    if (upOps[0] !== '(C)' && isParenExpr(ops[0]) !== null && upOps[1] === 'A') {
      const inner = isParenExpr(ops[0])!;
      const { v, err } = evalVal(inner);
      if (err) return { bytes: [], error: err };
      return { bytes: [0xd3, u8(v)] };
    }
    if (upOps[0] === '(C)' && upOps[1] in REG8 && upOps[1] !== '(HL)') {
      return { bytes: [0xed, 0x41 | (REG8[upOps[1]] << 3)] };
    }
    return { bytes: [], error: `Неверные операнды OUT: ${pl.operandsRaw}` };
  }

  // LD (the big one!)
  if (m === 'LD' && ops.length === 2) {
    const dst = ops[0].trim();
    const src = ops[1].trim();
    const dUp = upOps[0];
    const sUp = upOps[1];

    // Special I/R
    if (dUp === 'A' && sUp === 'I') return { bytes: [0xed, 0x57] };
    if (dUp === 'A' && sUp === 'R') return { bytes: [0xed, 0x5f] };
    if (dUp === 'I' && sUp === 'A') return { bytes: [0xed, 0x47] };
    if (dUp === 'R' && sUp === 'A') return { bytes: [0xed, 0x4f] };

    // LD SP, HL / IX / IY
    if (dUp === 'SP') {
      if (sUp === 'HL') return { bytes: [0xf9] };
      if (sUp === 'IX') return { bytes: [0xdd, 0xf9] };
      if (sUp === 'IY') return { bytes: [0xfd, 0xf9] };
    }

    // LD r, r' (8-bit reg to reg, excluding (HL),(HL))
    if (dUp in REG8 && sUp in REG8 && !(dUp === '(HL)' && sUp === '(HL)')) {
      return { bytes: [0x40 | (REG8[dUp] << 3) | REG8[sUp]] };
    }

    // LD r, (IX/IY+d)
    if (dUp in REG8 && dUp !== '(HL)') {
      const idx = parseIndexOffset(src, symbols, pc, scope);
      if (idx) {
        if (!idx.ok) return { bytes: [], error: idx.error };
        return { bytes: [idx.reg === 'IX' ? 0xdd : 0xfd, 0x46 | (REG8[dUp] << 3), idx.disp] };
      }
    }

    // LD (IX/IY+d), r or n
    const dstIdx = parseIndexOffset(dst, symbols, pc, scope);
    if (dstIdx) {
      if (!dstIdx.ok) return { bytes: [], error: dstIdx.error };
      const pfx = dstIdx.reg === 'IX' ? 0xdd : 0xfd;
      if (sUp in REG8 && sUp !== '(HL)') {
        return { bytes: [pfx, 0x70 | REG8[sUp], dstIdx.disp] };
      }
      const { v, err } = evalVal(src);
      if (err) return { bytes: [], error: err };
      return { bytes: [pfx, 0x36, dstIdx.disp, u8(v)] };
    }

    // LD A, (BC)/(DE)/(nn) and LD (BC)/(DE)/(nn), A
    if (dUp === 'A') {
      if (sUp === '(BC)') return { bytes: [0x0a] };
      if (sUp === '(DE)') return { bytes: [0x1a] };
      const inner = isParenExpr(src);
      if (inner !== null) {
        const { v, err } = evalVal(inner);
        if (err) return { bytes: [], error: err };
        return { bytes: [0x3a, ...u16(v)] };
      }
    }
    if (sUp === 'A') {
      if (dUp === '(BC)') return { bytes: [0x02] };
      if (dUp === '(DE)') return { bytes: [0x12] };
      const inner = isParenExpr(dst);
      if (inner !== null && dUp !== '(HL)') {
        const { v, err } = evalVal(inner);
        if (err) return { bytes: [], error: err };
        return { bytes: [0x32, ...u16(v)] };
      }
    }

    // LD r, n (8-bit immediate)
    if (dUp in REG8) {
      const { v, err } = evalVal(src);
      if (err) return { bytes: [], error: err };
      return { bytes: [0x06 | (REG8[dUp] << 3), u8(v)] };
    }

    // Undocumented IXH/IXL/IYH/IYL loads
    const ixRegs: Record<string, { pfx: number; code: number }> = {
      IXH: { pfx: 0xdd, code: 4 }, HX: { pfx: 0xdd, code: 4 },
      IXL: { pfx: 0xdd, code: 5 }, LX: { pfx: 0xdd, code: 5 },
      IYH: { pfx: 0xfd, code: 4 }, HY: { pfx: 0xfd, code: 4 },
      IYL: { pfx: 0xfd, code: 5 }, LY: { pfx: 0xfd, code: 5 },
    };
    if (dUp in ixRegs) {
      const { pfx, code } = ixRegs[dUp];
      if (sUp in REG8 && sUp !== 'H' && sUp !== 'L' && sUp !== '(HL)') {
        return { bytes: [pfx, 0x40 | (code << 3) | REG8[sUp]] };
      }
      const { v, err } = evalVal(src);
      if (err) return { bytes: [], error: err };
      return { bytes: [pfx, 0x06 | (code << 3), u8(v)] };
    }

    // 16-bit loads: LD HL, (nn) / LD (nn), HL / LD dd, (nn) / LD (nn), dd / LD dd, nn
    const srcInner = isParenExpr(src);
    const dstInner = isParenExpr(dst);

    if (srcInner !== null) {
      const { v, err } = evalVal(srcInner);
      if (err) return { bytes: [], error: err };
      if (dUp === 'HL') return { bytes: [0x2a, ...u16(v)] };
      if (dUp === 'IX') return { bytes: [0xdd, 0x2a, ...u16(v)] };
      if (dUp === 'IY') return { bytes: [0xfd, 0x2a, ...u16(v)] };
      if (dUp in REG16_DD) return { bytes: [0xed, 0x4b | (REG16_DD[dUp] << 4), ...u16(v)] };
    }

    if (dstInner !== null) {
      const { v, err } = evalVal(dstInner);
      if (err) return { bytes: [], error: err };
      if (sUp === 'HL') return { bytes: [0x22, ...u16(v)] };
      if (sUp === 'IX') return { bytes: [0xdd, 0x22, ...u16(v)] };
      if (sUp === 'IY') return { bytes: [0xfd, 0x22, ...u16(v)] };
      if (sUp in REG16_DD) return { bytes: [0xed, 0x43 | (REG16_DD[sUp] << 4), ...u16(v)] };
    }

    if (dUp in REG16_DD) {
      const { v, err } = evalVal(src);
      if (err) return { bytes: [], error: err };
      return { bytes: [0x01 | (REG16_DD[dUp] << 4), ...u16(v)] };
    }

    if (dUp === 'IX' || dUp === 'IY') {
      const { v, err } = evalVal(src);
      if (err) return { bytes: [], error: err };
      return { bytes: [dUp === 'IX' ? 0xdd : 0xfd, 0x21, ...u16(v)] };
    }

    return { bytes: [], error: `Неподдерживаемая инструкция LD ${dst}, ${src}` };
  }

  return { bytes: [], error: `Неизвестная инструкция или неверные операнды: ${pl.raw.trim()}` };
}

export function assembleProject(
  filesMap: Map<string, string>,
  entryFilePath = 'main.asm'
): AssemblyResult {
  const diagnostics: CompileDiagnostic[] = [];
  const parsedLines: ParsedLine[] = [];
  const includeStack: string[] = [];

  function expandFile(filePath: string, fromFile?: string, fromLine?: number) {
    if (includeStack.includes(filePath)) {
      diagnostics.push({
        severity: 'error',
        filePath: fromFile ?? filePath,
        line: fromLine ?? 1,
        message: `Циклический INCLUDE обнаружен: ${filePath}`,
      });
      return;
    }
    const content = filesMap.get(filePath);
    if (content === undefined) {
      diagnostics.push({
        severity: 'error',
        filePath: fromFile ?? filePath,
        line: fromLine ?? 1,
        message: `Файл не найден: ${filePath}`,
      });
      return;
    }

    includeStack.push(filePath);
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const parsed = parseLine(filePath, i + 1, lines[i]);
      if (!parsed) continue;
      if (parsed.mnemonic === 'INCLUDE') {
        if (parsed.operands.length !== 1) {
          diagnostics.push({
            severity: 'error',
            filePath,
            line: i + 1,
            message: `INCLUDE требует путь в кавычках, например: INCLUDE "lib/constants.asm"`,
          });
          continue;
        }
        const resolved = resolveIncludePath(filePath, parsed.operands[0], filesMap);
        if (!resolved) {
          diagnostics.push({
            severity: 'error',
            filePath,
            line: i + 1,
            message: `Не найден подключаемый файл: ${parsed.operands[0]}`,
          });
          continue;
        }
        expandFile(resolved, filePath, i + 1);
      } else {
        parsedLines.push(parsed);
      }
    }
    includeStack.pop();
  }

  if (!filesMap.has(entryFilePath)) {
    diagnostics.push({
      severity: 'error',
      filePath: entryFilePath,
      line: 1,
      message: `Главный файл сборки "${entryFilePath}" не найден в проекте.`,
    });
    return {
      success: false,
      segments: [],
      entryPoint: 0x8000,
      totalBytes: 0,
      symbols: {},
      addressToLabel: new Map(),
      sourceMap: new Map(),
      lineToAddress: new Map(),
      diagnostics,
    };
  }

  expandFile(entryFilePath);

  if (diagnostics.some((d) => d.severity === 'error')) {
    return {
      success: false,
      segments: [],
      entryPoint: 0x8000,
      totalBytes: 0,
      symbols: {},
      addressToLabel: new Map(),
      sourceMap: new Map(),
      lineToAddress: new Map(),
      diagnostics,
    };
  }

  const symbols: Record<string, number> = {};
  const addressToLabel = new Map<number, string>();

  // PASS 1: collect symbol & label addresses
  let pc = 0x8000;
  let scope = '';
  let firstOrg: number | null = null;
  let explicitEndAddr: number | null = null;

  for (const pl of parsedLines) {
    if (pl.label) {
      const isLocal = pl.label.startsWith('.');
      const fullName = isLocal && scope ? `${scope}${pl.label}` : pl.label;
      if (!isLocal && pl.mnemonic !== 'EQU') {
        scope = pl.label;
      }

      if (pl.mnemonic === 'EQU') {
        const ev = evalExpression(pl.operandsRaw, symbols, pc, scope);
        if (!ev.ok) {
          diagnostics.push({
            severity: 'error',
            filePath: pl.filePath,
            line: pl.line,
            message: ev.error || `Ошибка в EQU`,
          });
        } else {
          symbols[fullName.toUpperCase()] = ev.value & 0xffff;
        }
        continue;
      } else {
        const key = fullName.toUpperCase();
        if (key in symbols) {
          diagnostics.push({
            severity: 'error',
            filePath: pl.filePath,
            line: pl.line,
            message: `Повторное объявление метки "${fullName}"`,
          });
        } else {
          symbols[key] = pc & 0xffff;
          if (!addressToLabel.has(pc & 0xffff) || !isLocal) {
            addressToLabel.set(pc & 0xffff, fullName);
          }
        }
      }
    }

    if (!pl.mnemonic) continue;
    const m = pl.mnemonic;

    if (m === 'ORG') {
      const ev = evalExpression(pl.operandsRaw, symbols, pc, scope);
      if (!ev.ok || ev.unresolved) {
        diagnostics.push({
          severity: 'error',
          filePath: pl.filePath,
          line: pl.line,
          message: ev.error || `Недопустимый адрес ORG "${pl.operandsRaw}"`,
        });
      } else {
        pc = ev.value & 0xffff;
        if (firstOrg === null) firstOrg = pc;
      }
      continue;
    }

    if (m === 'END') {
      if (pl.operandsRaw) {
        const ev = evalExpression(pl.operandsRaw, symbols, pc, scope);
        if (ev.ok && !ev.unresolved) explicitEndAddr = ev.value & 0xffff;
      }
      break;
    }

    if (m === 'ALIGN') {
      const ev = evalExpression(pl.operandsRaw || '2', symbols, pc, scope);
      const align = Math.max(1, ev.value || 1);
      const rem = pc % align;
      if (rem !== 0) pc += align - rem;
      continue;
    }

    if (m === 'DB' || m === 'DEFB' || m === 'DM' || m === 'DEFM') {
      const res = parseDataBytes(pl.operandsRaw, symbols, pc, scope, 1);
      pc = (pc + res.bytes.length) & 0xffff;
      continue;
    }

    if (m === 'DW' || m === 'DEFW') {
      pc = (pc + pl.operands.length * 2) & 0xffff;
      continue;
    }

    if (m === 'DS' || m === 'DEFS') {
      const ev = evalExpression(pl.operands[0] || '0', symbols, pc, scope);
      if (!ev.ok || ev.unresolved) {
        diagnostics.push({
          severity: 'error',
          filePath: pl.filePath,
          line: pl.line,
          message: ev.error || `Неверный размер в ${m}`,
        });
      } else {
        pc = (pc + Math.max(0, ev.value)) & 0xffff;
      }
      continue;
    }

    const enc = encodeInstruction(pl, pc, symbols, scope, 1);
    if (enc.error) {
      diagnostics.push({
        severity: 'error',
        filePath: pl.filePath,
        line: pl.line,
        message: enc.error,
      });
    } else {
      pc = (pc + enc.bytes.length) & 0xffff;
    }
  }

  if (diagnostics.some((d) => d.severity === 'error')) {
    return {
      success: false,
      segments: [],
      entryPoint: firstOrg ?? 0x8000,
      totalBytes: 0,
      symbols,
      addressToLabel,
      sourceMap: new Map(),
      lineToAddress: new Map(),
      diagnostics,
    };
  }

  // PASS 2: emit machine code & build source maps
  const segments: AssembledSegment[] = [];
  let curOrg = firstOrg ?? 0x8000;
  let curBytes: number[] = [];
  const sourceMap = new Map<number, SourceLocation>();
  const lineToAddress = new Map<string, number>();

  const flushSegment = () => {
    if (curBytes.length > 0) {
      segments.push({ org: curOrg, bytes: new Uint8Array(curBytes) });
      curBytes = [];
    }
  };

  pc = 0x8000;
  scope = '';

  for (const pl of parsedLines) {
    if (pl.label && pl.mnemonic !== 'EQU') {
      if (!pl.label.startsWith('.')) scope = pl.label;
      const key = `${pl.filePath}:${pl.line}`;
      if (!lineToAddress.has(key)) {
        lineToAddress.set(key, pc & 0xffff);
      }
    }

    if (!pl.mnemonic || pl.mnemonic === 'EQU') continue;
    const m = pl.mnemonic;

    if (m === 'ORG') {
      flushSegment();
      const ev = evalExpression(pl.operandsRaw, symbols, pc, scope);
      pc = ev.value & 0xffff;
      curOrg = pc;
      continue;
    }

    if (m === 'END') {
      if (pl.operandsRaw) {
        const ev = evalExpression(pl.operandsRaw, symbols, pc, scope);
        if (ev.ok && !ev.unresolved) explicitEndAddr = ev.value & 0xffff;
      }
      break;
    }

    if (m === 'ALIGN') {
      const ev = evalExpression(pl.operandsRaw || '2', symbols, pc, scope);
      const align = Math.max(1, ev.value || 1);
      const rem = pc % align;
      if (rem !== 0) {
        const pad = align - rem;
        for (let k = 0; k < pad; k++) curBytes.push(0);
        pc = (pc + pad) & 0xffff;
      }
      continue;
    }

    if (m === 'DB' || m === 'DEFB' || m === 'DM' || m === 'DEFM') {
      const res = parseDataBytes(pl.operandsRaw, symbols, pc, scope, 2);
      if (res.error) {
        diagnostics.push({ severity: 'error', filePath: pl.filePath, line: pl.line, message: res.error });
        continue;
      }
      const key = `${pl.filePath}:${pl.line}`;
      if (!lineToAddress.has(key)) lineToAddress.set(key, pc);
      for (const b of res.bytes) curBytes.push(b);
      pc = (pc + res.bytes.length) & 0xffff;
      continue;
    }

    if (m === 'DW' || m === 'DEFW') {
      const key = `${pl.filePath}:${pl.line}`;
      if (!lineToAddress.has(key)) lineToAddress.set(key, pc);
      for (const op of pl.operands) {
        const ev = evalExpression(op, symbols, pc, scope);
        if (!ev.ok || ev.unresolved) {
          diagnostics.push({
            severity: 'error',
            filePath: pl.filePath,
            line: pl.line,
            message: ev.error || `Неизвестный символ в DW "${op}"`,
          });
        } else {
          curBytes.push(ev.value & 0xff, (ev.value >> 8) & 0xff);
          pc = (pc + 2) & 0xffff;
        }
      }
      continue;
    }

    if (m === 'DS' || m === 'DEFS') {
      const evCount = evalExpression(pl.operands[0] || '0', symbols, pc, scope);
      const evFill = pl.operands[1] ? evalExpression(pl.operands[1], symbols, pc, scope) : { ok: true, value: 0 };
      const count = Math.max(0, evCount.value);
      const fill = evFill.value & 0xff;
      for (let k = 0; k < count; k++) curBytes.push(fill);
      pc = (pc + count) & 0xffff;
      continue;
    }

    const enc = encodeInstruction(pl, pc, symbols, scope, 2);
    if (enc.error) {
      diagnostics.push({
        severity: 'error',
        filePath: pl.filePath,
        line: pl.line,
        message: enc.error,
      });
    } else {
      const loc: SourceLocation = { filePath: pl.filePath, line: pl.line };
      sourceMap.set(pc & 0xffff, loc);
      lineToAddress.set(`${pl.filePath}:${pl.line}`, pc & 0xffff);
      for (const b of enc.bytes) curBytes.push(b);
      pc = (pc + enc.bytes.length) & 0xffff;
    }
  }

  flushSegment();

  const totalBytes = segments.reduce((acc, s) => acc + s.bytes.length, 0);
  const entryPoint = explicitEndAddr ?? firstOrg ?? 0x8000;

  return {
    success: !diagnostics.some((d) => d.severity === 'error'),
    segments,
    entryPoint,
    totalBytes,
    symbols,
    addressToLabel,
    sourceMap,
    lineToAddress,
    diagnostics,
  };
}
