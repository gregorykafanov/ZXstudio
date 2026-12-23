import { CompileDiagnostic } from '../types/ide';
import { AutocompleteItem } from './autocompleteData';

export interface BasicStatementLoc {
  filePath: string;
  editorLine: number; // 1-indexed line in .bas file
  basicLineNumber: number; // 1..9999
  statementIndex: number; // 0-indexed (matches ZX48 SUBPPC at 0x1B29)
  statementCount: number; // non-empty statements or total parsed statements on this line
  colStart: number; // 0-indexed inclusive column in editorLine
  colEnd: number; // 0-indexed exclusive column in editorLine
}

export interface BasicSourceMap {
  statements: Map<string, BasicStatementLoc>; // `${basicLineNumber}:${statementIndex}`
  statementsByBasicLine: Map<number, BasicStatementLoc[]>;
  editorLineToBasicLine: Map<string, number>; // `${filePath}:${editorLine}` -> basicLineNumber
  basicLineToEditorLine: Map<number, number>; // basicLineNumber -> editorLine
}

export interface BasicBuildResult {
  success: boolean;
  bytes: Uint8Array;
  lineCount: number;
  diagnostics: CompileDiagnostic[];
  sourceMap: BasicSourceMap;
}

// Complete ZX Spectrum 48K ROM token table (0xA5..0xFF)
const ROM_TOKENS: readonly [number, string, string][] = [
  [0xa5, 'RND', 'RND — Случайное число [0, 1)'],
  [0xa6, 'INKEY$', 'INKEY$ — Текущая нажатая клавиша'],
  [0xa7, 'PI', 'PI — Число π (3.14159...)'],
  [0xa8, 'FN', 'FN name(...) — Вызов пользовательской функции'],
  [0xa9, 'POINT', 'POINT (x, y) — Проверка пикселя (0 или 1)'],
  [0xaa, 'SCREEN$', 'SCREEN$ (row, col) — Символ с экрана'],
  [0xab, 'ATTR', 'ATTR (row, col) — Атрибут знакоместа'],
  [0xac, 'AT', 'AT row, col — Позиция вывода PRINT / INPUT'],
  [0xad, 'TAB', 'TAB col — Горизонтальная табуляция PRINT'],
  [0xae, 'VAL$', 'VAL$ (expr$) — Вычисление строкового выражения'],
  [0xaf, 'CODE', 'CODE (s$) — ASCII-код первого символа строки'],
  [0xb0, 'VAL', 'VAL (s$) — Числовое значение выражения из строки'],
  [0xb1, 'LEN', 'LEN (s$) — Длина строки'],
  [0xb2, 'SIN', 'SIN (x) — Синус угла в радианах'],
  [0xb3, 'COS', 'COS (x) — Косинус угла в радианах'],
  [0xb4, 'TAN', 'TAN (x) — Тангенс угла в радианах'],
  [0xb5, 'ASN', 'ASN (x) — Арксинус'],
  [0xb6, 'ACS', 'ACS (x) — Арккосинус'],
  [0xb7, 'ATN', 'ATN (x) — Арктангенс'],
  [0xb8, 'LN', 'LN (x) — Натуральный логарифм'],
  [0xb9, 'EXP', 'EXP (x) — Экспонента e^x'],
  [0xba, 'INT', 'INT (x) — Целая часть числа'],
  [0xbb, 'SQR', 'SQR (x) — Квадратный корень'],
  [0xbc, 'SGN', 'SGN (x) — Знак числа (-1, 0, 1)'],
  [0xbd, 'ABS', 'ABS (x) — Модуль числа'],
  [0xbe, 'PEEK', 'PEEK addr — Чтение байта из памяти'],
  [0xbf, 'IN', 'IN port — Чтение байта из порта ввода/вывода'],
  [0xc0, 'USR', 'USR addr — Вызов машинного кода и возврат BC'],
  [0xc1, 'STR$', 'STR$ x — Преобразование числа в строку'],
  [0xc2, 'CHR$', 'CHR$ n — Символ по коду (0..255)'],
  [0xc3, 'NOT', 'NOT expr — Логическое НЕ'],
  [0xc4, 'BIN', 'BIN 10101010 — Двоичный литерал'],
  [0xc5, 'OR', 'OR — Логическое ИЛИ'],
  [0xc6, 'AND', 'AND — Логическое И'],
  [0xc7, '<=', 'Сравнение «меньше или равно»'],
  [0xc8, '>=', 'Сравнение «больше или равно»'],
  [0xc9, '<>', 'Сравнение «не равно»'],
  [0xca, 'LINE', 'LINE — Разделитель строки INPUT или OPEN #'],
  [0xcb, 'THEN', 'THEN — Ветвь условия IF ... THEN'],
  [0xcc, 'TO', 'TO — Диапазон цикла FOR / срез строки'],
  [0xcd, 'STEP', 'STEP n — Шаг цикла FOR'],
  [0xce, 'DEF FN', 'DEF FN f(x)=... — Объявление функции'],
  [0xcf, 'CAT', 'CAT — Каталог микродрайва'],
  [0xd0, 'FORMAT', 'FORMAT — Настройка потока/микродрайва'],
  [0xd1, 'MOVE', 'MOVE — Перемещение данных потока'],
  [0xd2, 'ERASE', 'ERASE — Удаление файла микродрайва'],
  [0xd3, 'OPEN #', 'OPEN #n, dev — Открытие потока'],
  [0xd4, 'CLOSE #', 'CLOSE #n — Закрытие потока'],
  [0xd5, 'MERGE', 'MERGE — Слияние программы с ленты'],
  [0xd6, 'VERIFY', 'VERIFY — Сверка программы на ленте'],
  [0xd7, 'BEEP', 'BEEP dur, pitch — Звуковой сигнал (сек, полутона)'],
  [0xd8, 'CIRCLE', 'CIRCLE x, y, r — Окружность'],
  [0xd9, 'INK', 'INK c — Цвет переднего плана (0..7 / 8 / 9)'],
  [0xda, 'PAPER', 'PAPER c — Цвет фона (0..7 / 8 / 9)'],
  [0xdb, 'FLASH', 'FLASH 0|1 — Мерцание'],
  [0xdc, 'BRIGHT', 'BRIGHT 0|1 — Повышенная яркость'],
  [0xdd, 'INVERSE', 'INVERSE 0|1 — Инверсный вывод'],
  [0xde, 'OVER', 'OVER 0|1 — Вывод наложением (XOR)'],
  [0xdf, 'OUT', 'OUT port, val — Запись байта в порт'],
  [0xe0, 'LPRINT', 'LPRINT — Печать на принтер'],
  [0xe1, 'LLIST', 'LLIST — Вывод листинга на принтер'],
  [0xe2, 'STOP', 'STOP — Остановка программы с кодом 9'],
  [0xe3, 'READ', 'READ var — Чтение значения из DATA'],
  [0xe4, 'DATA', 'DATA v1, v2 — Строка встроенных данных'],
  [0xe5, 'RESTORE', 'RESTORE [line] — Сброс указателя DATA'],
  [0xe6, 'NEW', 'NEW — Очистка программы и переменных'],
  [0xe7, 'BORDER', 'BORDER c — Цвет бордюра (0..7)'],
  [0xe8, 'CONTINUE', 'CONTINUE — Продолжение после STOP'],
  [0xe9, 'DIM', 'DIM a(n) — Объявление массива'],
  [0xea, 'REM', 'REM текст — Комментарий'],
  [0xeb, 'FOR', 'FOR i=a TO b [STEP s] — Начало цикла'],
  [0xec, 'GO TO', 'GO TO line — Переход к строке'],
  [0xed, 'GO SUB', 'GO SUB line — Вызов подпрограммы BASIC'],
  [0xee, 'INPUT', 'INPUT var — Ввод значения с клавиатуры'],
  [0xef, 'LOAD', 'LOAD "name" [CODE] — Загрузка с ленты'],
  [0xf0, 'LIST', 'LIST [line] — Вывод листинга на экран'],
  [0xf1, 'LET', 'LET var = expr — Присваивание переменной'],
  [0xf2, 'PAUSE', 'PAUSE frames — Пауза в кадрах (0 — до клавиши)'],
  [0xf3, 'NEXT', 'NEXT i — Конец тела цикла FOR'],
  [0xf4, 'POKE', 'POKE addr, byte — Запись байта в память'],
  [0xf5, 'PRINT', 'PRINT ... — Вывод текста/чисел на экран'],
  [0xf6, 'PLOT', 'PLOT x, y — Точка (0..255, 0..175)'],
  [0xf7, 'RUN', 'RUN [line] — Запуск программы BASIC'],
  [0xf8, 'SAVE', 'SAVE "name" ... — Сохранение на ленту'],
  [0xf9, 'RANDOMIZE', 'RANDOMIZE [seed | USR addr] — ГСЧ или вызов без печати'],
  [0xfa, 'IF', 'IF cond THEN ... — Условный оператор'],
  [0xfb, 'CLS', 'CLS — Очистка экрана'],
  [0xfc, 'DRAW', 'DRAW dx, dy [, arc] — Отрезок или дуга'],
  [0xfd, 'CLEAR', 'CLEAR [ramtop] — Очистка переменных / установка RAMTOP'],
  [0xfe, 'RETURN', 'RETURN — Возврат из подпрограммы GO SUB'],
  [0xff, 'COPY', 'COPY — Копия экрана на принтер'],
] as const;

export const BASIC_TOKEN_BY_KEYWORD = new Map<string, number>();
export const BASIC_KEYWORD_SET = new Set<string>();

for (const [code, kw] of ROM_TOKENS) {
  if (kw === '<=' || kw === '>=' || kw === '<>') continue;
  BASIC_TOKEN_BY_KEYWORD.set(kw, code);
  BASIC_KEYWORD_SET.add(kw);
}
// Convenient aliases accepted in BASIC source
BASIC_TOKEN_BY_KEYWORD.set('GOTO', 0xec);
BASIC_TOKEN_BY_KEYWORD.set('GOSUB', 0xed);
BASIC_TOKEN_BY_KEYWORD.set('OPEN#', 0xd3);
BASIC_TOKEN_BY_KEYWORD.set('CLOSE#', 0xd4);
BASIC_KEYWORD_SET.add('GOTO');
BASIC_KEYWORD_SET.add('GOSUB');
BASIC_KEYWORD_SET.add('DEF');
BASIC_KEYWORD_SET.add('OPEN');
BASIC_KEYWORD_SET.add('CLOSE');

export const BASIC_AUTOCOMPLETE_ITEMS: AutocompleteItem[] = [
  ...ROM_TOKENS.filter(([, kw]) => kw !== '<=' && kw !== '>=' && kw !== '<>').map(
    ([, kw, detail]): AutocompleteItem => ({
      label: kw,
      kind: 'basic',
      detail,
    })
  ),
  { label: 'GOTO', kind: 'basic', detail: 'GOTO line — Синоним GO TO (переход к строке)' },
  { label: 'GOSUB', kind: 'basic', detail: 'GOSUB line — Синоним GO SUB (вызов подпрограммы)' },
];

// Single-word tokens sorted longest-first for greedy matching
const SINGLE_WORD_TOKENS: [string, number][] = ROM_TOKENS.filter(
  ([, kw]) =>
    kw !== '<=' &&
    kw !== '>=' &&
    kw !== '<>' &&
    kw !== 'GO TO' &&
    kw !== 'GO SUB' &&
    kw !== 'DEF FN' &&
    kw !== 'OPEN #' &&
    kw !== 'CLOSE #'
)
  .map(([, kw, ]) => [kw, BASIC_TOKEN_BY_KEYWORD.get(kw)!] as [string, number])
  .concat([
    ['GOTO', 0xec],
    ['GOSUB', 0xed],
  ])
  .sort((a, b) => b[0].length - a[0].length);

function encodeZxNumber(value: number): [number, number, number, number, number] {
  if (Number.isInteger(value) && value >= 0 && value <= 65535) {
    return [0x00, 0x00, value & 0xff, (value >> 8) & 0xff, 0x00];
  }
  if (Number.isInteger(value) && value < 0 && value >= -65535) {
    const twos = (65536 + value) & 0xffff;
    return [0x00, 0xff, twos & 0xff, (twos >> 8) & 0xff, 0x00];
  }
  if (value === 0) {
    return [0, 0, 0, 0, 0];
  }

  const signBit = value < 0 ? 0x80 : 0x00;
  const absVal = Math.abs(value);
  // ZX Spectrum exponent: absVal = mantissa * 2^exp with mantissa in [0.5, 1)
  const exp = Math.floor(Math.log2(absVal)) + 1;
  const expByte = exp + 128;
  if (expByte < 1 || expByte > 255) {
    return [0, 0, 0, 0, 0];
  }
  const scaled = Math.round((absVal / Math.pow(2, exp)) * 0x100000000);
  const clamped = Math.min(0xffffffff, Math.max(0x80000000, scaled));
  const b1 = ((clamped >>> 24) & 0x7f) | signBit;
  const b2 = (clamped >>> 16) & 0xff;
  const b3 = (clamped >>> 8) & 0xff;
  const b4 = clamped & 0xff;
  return [expByte & 0xff, b1, b2, b3, b4];
}

function charToZxByte(ch: string): number {
  if (ch === '£') return 0x60;
  if (ch === '©') return 0x7f;
  const code = ch.charCodeAt(0);
  if (code >= 0x20 && code <= 0x7e) return code;
  return 0x3f; // '?'
}

function isIdentChar(ch: string | undefined): boolean {
  return !!ch && /[A-Za-z0-9_$]/.test(ch);
}

export function compileBasicSource(
  source: string,
  symbols: Record<string, number>,
  filePath = 'basic.bas',
  options?: { asmEnabled?: boolean }
): BasicBuildResult {
  const asmEnabled = options?.asmEnabled ?? true;
  const diagnostics: CompileDiagnostic[] = [];
  const rawLines = source.split(/\r?\n/);

  // Build case-insensitive symbol lookup map
  const symbolLookup = new Map<string, number>();
  for (const [k, v] of Object.entries(symbols)) {
    symbolLookup.set(k.toUpperCase(), v & 0xffff);
  }

  interface RawStmtSpan {
    colStart: number;
    colEnd: number;
  }

  interface EncodedBasicLine {
    lineNumber: number;
    editorLine: number;
    body: number[];
    stmtSpans: RawStmtSpan[];
  }

  const parsedLines: EncodedBasicLine[] = [];
  const seenLineNumbers = new Set<number>();

  for (let lineIdx = 0; lineIdx < rawLines.length; lineIdx++) {
    const editorLine = lineIdx + 1;
    const raw = rawLines[lineIdx];
    const trimmed = raw.trim();
    if (!trimmed) continue;

    const numMatch = /^\s*([0-9]+)(?:\s+(.*)|\s*$)/.exec(raw);
    if (!numMatch) {
      diagnostics.push({
        severity: 'error',
        filePath,
        line: editorLine,
        message: 'Строка BASIC должна начинаться с номера строки (1–9999).',
      });
      continue;
    }

    const lineNumber = Number.parseInt(numMatch[1], 10);
    if (!Number.isInteger(lineNumber) || lineNumber < 1 || lineNumber > 9999) {
      diagnostics.push({
        severity: 'error',
        filePath,
        line: editorLine,
        message: `Недопустимый номер строки BASIC: ${numMatch[1]} (допустимо 1–9999).`,
      });
      continue;
    }

    if (seenLineNumbers.has(lineNumber)) {
      diagnostics.push({
        severity: 'error',
        filePath,
        line: editorLine,
        message: `Дублирующийся номер строки BASIC: ${lineNumber}.`,
      });
      continue;
    }
    seenLineNumbers.add(lineNumber);

    const text = numMatch[2] ?? '';
    const textStartCol = raw.length - text.length;
    const body: number[] = [];
    const stmtSpans: RawStmtSpan[] = [];
    let curStmtStart: number | null = null;
    let curStmtEnd = textStartCol;
    const markToken = (startIdx: number, endIdx: number) => {
      if (curStmtStart === null) {
        curStmtStart = textStartCol + startIdx;
      }
      curStmtEnd = textStartCol + endIdx;
    };

    let i = 0;
    let expectBinaryDigits = false;

    while (i < text.length) {
      const ch = text[i];

      // Whitespace
      if (ch === ' ' || ch === '\t') {
        body.push(0x20);
        i++;
        continue;
      }

      // String literal "..."
      if (ch === '"') {
        expectBinaryDigits = false;
        const tokStart = i;
        body.push(0x22);
        i++;
        let closed = false;
        while (i < text.length) {
          if (text[i] === '"') {
            body.push(0x22);
            i++;
            closed = true;
            break;
          }
          body.push(charToZxByte(text[i]));
          i++;
        }
        markToken(tokStart, i);
        if (!closed) {
          diagnostics.push({
            severity: 'error',
            filePath,
            line: editorLine,
            message: `Незакрытая строковая константа в строке BASIC ${lineNumber}.`,
          });
        }
        continue;
      }

      // ASM label / constant substitution: @label_name
      if (ch === '@') {
        expectBinaryDigits = false;
        const symMatch = /^@([A-Za-z_.][A-Za-z0-9_.]*)/.exec(text.slice(i));
        if (!symMatch) {
          diagnostics.push({
            severity: 'error',
            filePath,
            line: editorLine,
            message: 'Ожидалось имя ASM-метки после символа @.',
          });
          markToken(i, i + 1);
          i++;
          continue;
        }
        const symName = symMatch[1];
        const addr = symbolLookup.get(symName.toUpperCase());
        if (addr === undefined) {
          diagnostics.push({
            severity: 'error',
            filePath,
            line: editorLine,
            message: asmEnabled
              ? `Неизвестная ASM-метка или константа: @${symName}`
              : `Метка @${symName} недоступна: файл main.asm исключён из сборки.`,
          });
        } else {
          const decStr = String(addr);
          for (let d = 0; d < decStr.length; d++) {
            body.push(decStr.charCodeAt(d));
          }
          body.push(0x0e, ...encodeZxNumber(addr));
        }
        markToken(i, i + symMatch[0].length);
        i += symMatch[0].length;
        continue;
      }

      // Binary literal immediately following BIN token
      if (expectBinaryDigits && (ch === '0' || ch === '1')) {
        const binMatch = /^[01]+/.exec(text.slice(i));
        if (binMatch) {
          const bits = binMatch[0];
          const val = Number.parseInt(bits, 2);
          for (let k = 0; k < bits.length; k++) {
            body.push(bits.charCodeAt(k));
          }
          body.push(0x0e, ...encodeZxNumber(val));
          markToken(i, i + bits.length);
          i += bits.length;
          expectBinaryDigits = false;
          continue;
        }
      }
      expectBinaryDigits = false;

      // Numeric literal (not immediately glued to an identifier)
      if (
        (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1] || ''))) &&
        !isIdentChar(text[i - 1])
      ) {
        const numLitMatch = /^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/.exec(
          text.slice(i)
        );
        if (numLitMatch) {
          const lit = numLitMatch[0];
          const numVal = Number.parseFloat(lit);
          if (!Number.isFinite(numVal)) {
            diagnostics.push({
              severity: 'error',
              filePath,
              line: editorLine,
              message: `Некорректное число "${lit}" в строке BASIC ${lineNumber}.`,
            });
          } else {
            for (let k = 0; k < lit.length; k++) {
              body.push(lit[k] === 'e' ? 0x45 : lit.charCodeAt(k));
            }
            body.push(0x0e, ...encodeZxNumber(numVal));
          }
          markToken(i, i + lit.length);
          i += lit.length;
          continue;
        }
      }

      // Multi-char relational operators
      const twoChar = text.slice(i, i + 2);
      if (twoChar === '<=' || twoChar === '>=' || twoChar === '<>') {
        body.push(twoChar === '<=' ? 0xc7 : twoChar === '>=' ? 0xc8 : 0xc9);
        markToken(i, i + 2);
        i += 2;
        continue;
      }

      // Multi-word keywords at word boundary
      if (!isIdentChar(text[i - 1])) {
        const sliceUpper = text.slice(i);
        const multiPatterns: [RegExp, number][] = [
          [/^GO\s+TO(?![A-Za-z0-9_$])/i, 0xec],
          [/^GO\s+SUB(?![A-Za-z0-9_$])/i, 0xed],
          [/^DEF\s+FN(?![A-Za-z0-9_$])/i, 0xce],
          [/^OPEN\s*#/i, 0xd3],
          [/^CLOSE\s*#/i, 0xd4],
        ];

        let matchedMulti = false;
        for (const [re, tokenCode] of multiPatterns) {
          const mm = re.exec(sliceUpper);
          if (mm) {
            body.push(tokenCode);
            markToken(i, i + mm[0].length);
            i += mm[0].length;
            matchedMulti = true;
            break;
          }
        }
        if (matchedMulti) continue;

        // Single-word keywords (case-insensitive)
        const sliceRest = text.slice(i);
        const upperRest = sliceRest.toUpperCase();
        let matchedWord = false;
        for (const [kw, tokenCode] of SINGLE_WORD_TOKENS) {
          if (upperRest.startsWith(kw)) {
            const afterChar = sliceRest[kw.length];
            if (!isIdentChar(afterChar)) {
              body.push(tokenCode);
              markToken(i, i + kw.length);
              i += kw.length;
              matchedWord = true;
              if (tokenCode === 0xea) {
                // REM: emit remainder of line literally without tokenization
                const remTailStart = i;
                while (i < text.length) {
                  body.push(charToZxByte(text[i]));
                  i++;
                }
                if (i > remTailStart) {
                  markToken(remTailStart, i);
                }
              } else if (tokenCode === 0xcb) {
                // THEN starts a new BASIC statement (SUBPPC increments)
                stmtSpans.push({
                  colStart: curStmtStart ?? textStartCol + i - kw.length,
                  colEnd: curStmtEnd,
                });
                curStmtStart = null;
                curStmtEnd = textStartCol + i;
              } else if (tokenCode === 0xc4) {
                expectBinaryDigits = true;
              }
              break;
            }
          }
        }
        if (matchedWord) continue;
      }

      // Statement separator ':'
      if (ch === ':') {
        body.push(0x3a);
        stmtSpans.push({
          colStart: curStmtStart ?? textStartCol + i,
          colEnd: curStmtStart !== null ? curStmtEnd : textStartCol + i + 1,
        });
        curStmtStart = null;
        curStmtEnd = textStartCol + i + 1;
        i++;
        continue;
      }

      // Plain character (variable name, math op, punctuation)
      body.push(charToZxByte(ch));
      markToken(i, i + 1);
      i++;
    }

    if (curStmtStart !== null) {
      stmtSpans.push({ colStart: curStmtStart, colEnd: curStmtEnd });
    } else if (stmtSpans.length === 0) {
      stmtSpans.push({ colStart: 0, colEnd: raw.length });
    }

    parsedLines.push({ lineNumber, editorLine, body, stmtSpans });
  }

  parsedLines.sort((a, b) => a.lineNumber - b.lineNumber);

  const sourceMap: BasicSourceMap = {
    statements: new Map(),
    statementsByBasicLine: new Map(),
    editorLineToBasicLine: new Map(),
    basicLineToEditorLine: new Map(),
  };

  const output: number[] = [];
  for (const line of parsedLines) {
    const lenWithCr = line.body.length + 1;
    output.push(
      (line.lineNumber >> 8) & 0xff,
      line.lineNumber & 0xff,
      lenWithCr & 0xff,
      (lenWithCr >> 8) & 0xff,
      ...line.body,
      0x0d
    );

    sourceMap.editorLineToBasicLine.set(`${filePath}:${line.editorLine}`, line.lineNumber);
    sourceMap.basicLineToEditorLine.set(line.lineNumber, line.editorLine);

    const list: BasicStatementLoc[] = [];
    const total = line.stmtSpans.length;
    for (let sIdx = 0; sIdx < total; sIdx++) {
      const span = line.stmtSpans[sIdx];
      const loc: BasicStatementLoc = {
        filePath,
        editorLine: line.editorLine,
        basicLineNumber: line.lineNumber,
        statementIndex: sIdx,
        statementCount: total,
        colStart: span.colStart,
        colEnd: span.colEnd,
      };
      sourceMap.statements.set(`${line.lineNumber}:${sIdx}`, loc);
      list.push(loc);
    }
    sourceMap.statementsByBasicLine.set(line.lineNumber, list);
  }

  return {
    success: !diagnostics.some((d) => d.severity === 'error'),
    bytes: new Uint8Array(output),
    lineCount: parsedLines.length,
    diagnostics,
    sourceMap,
  };
}

export interface BasicRenumberResult {
  success: boolean;
  source: string;
  renumberedCount: number;
  updatedRefsCount: number;
  warnings: string[];
  error?: string;
}

export function renumberBasicSource(
  source: string,
  startLine = 10,
  step = 10
): BasicRenumberResult {
  if (!Number.isInteger(startLine) || startLine < 1 || startLine > 9999) {
    return {
      success: false,
      source,
      renumberedCount: 0,
      updatedRefsCount: 0,
      warnings: [],
      error: 'Начальный номер строки должен быть целым числом от 1 до 9999.',
    };
  }
  if (!Number.isInteger(step) || step < 1 || step > 9999) {
    return {
      success: false,
      source,
      renumberedCount: 0,
      updatedRefsCount: 0,
      warnings: [],
      error: 'Шаг нумерации должен быть целым числом от 1 до 9999.',
    };
  }

  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const rawLines = source.split(/\r?\n/);

  type ParsedLine =
    | { kind: 'blank'; raw: string }
    | { kind: 'numbered'; editorLine: number; indent: string; oldNum: number; rest: string };

  const parsed: ParsedLine[] = [];
  const seenOld = new Set<number>();
  let numberedCount = 0;

  for (let idx = 0; idx < rawLines.length; idx++) {
    const editorLine = idx + 1;
    const raw = rawLines[idx];
    if (!raw.trim()) {
      parsed.push({ kind: 'blank', raw });
      continue;
    }

    const match = /^(\s*)([0-9]+)(.*)$/.exec(raw);
    if (!match) {
      return {
        success: false,
        source,
        renumberedCount: 0,
        updatedRefsCount: 0,
        warnings: [],
        error: `Строка ${editorLine} не начинается с номера строки BASIC (1–9999).`,
      };
    }

    const oldNum = Number.parseInt(match[2], 10);
    if (!Number.isInteger(oldNum) || oldNum < 1 || oldNum > 9999) {
      return {
        success: false,
        source,
        renumberedCount: 0,
        updatedRefsCount: 0,
        warnings: [],
        error: `Недопустимый номер строки ${match[2]} в строке ${editorLine} (допустимо 1–9999).`,
      };
    }

    if (seenOld.has(oldNum)) {
      return {
        success: false,
        source,
        renumberedCount: 0,
        updatedRefsCount: 0,
        warnings: [],
        error: `Дублирующийся номер строки ${oldNum} (строка ${editorLine}). Устраните дубликат перед перенумерацией.`,
      };
    }
    seenOld.add(oldNum);
    numberedCount++;
    parsed.push({
      kind: 'numbered',
      editorLine,
      indent: match[1],
      oldNum,
      rest: match[3],
    });
  }

  if (numberedCount === 0) {
    return {
      success: true,
      source,
      renumberedCount: 0,
      updatedRefsCount: 0,
      warnings: [],
    };
  }

  const maxNew = startLine + (numberedCount - 1) * step;
  if (maxNew > 9999) {
    return {
      success: false,
      source,
      renumberedCount: 0,
      updatedRefsCount: 0,
      warnings: [],
      error: `Последняя строка получит номер ${maxNew}, что больше максимума BASIC (9999). Уменьшите шаг или начальный номер.`,
    };
  }

  const lineMap = new Map<number, number>();
  let seqIdx = 0;
  for (const item of parsed) {
    if (item.kind === 'numbered') {
      lineMap.set(item.oldNum, startLine + seqIdx * step);
      seqIdx++;
    }
  }

  const warnings: string[] = [];
  let updatedRefsCount = 0;

  const rewriteLineBody = (text: string, newLineNum: number): string => {
    let out = '';
    let i = 0;
    let expectBinaryDigits = false;
    let currentStmtCmd: string | null = null;
    let expectJumpTarget: { keyword: string; required: boolean } | null = null;

    while (i < text.length) {
      const ch = text[i];

      if (ch === ' ' || ch === '\t') {
        out += ch;
        i++;
        continue;
      }

      if (expectJumpTarget) {
        const pending = expectJumpTarget;
        if (ch === ':') {
          if (pending.required) {
            warnings.push(`Строка ${newLineNum}: после ${pending.keyword} не указан номер строки.`);
          }
          expectJumpTarget = null;
          currentStmtCmd = null;
          out += ':';
          i++;
          continue;
        }

        if (ch === '#') {
          // e.g. LIST #2
          expectJumpTarget = null;
          out += '#';
          i++;
          continue;
        }

        if (/[0-9]/.test(ch)) {
          const intMatch = /^([0-9]+)(.*)/.exec(text.slice(i));
          if (intMatch) {
            const digits = intMatch[1];
            const after = intMatch[2];
            const afterTrimmed = after.trimStart();
            const isStandaloneTarget =
              afterTrimmed.length === 0 ||
              afterTrimmed.startsWith(':') ||
              /^REM(?![A-Za-z0-9_$])/i.test(afterTrimmed);

            if (isStandaloneTarget) {
              const oldTarget = Number.parseInt(digits, 10);
              const mapped = lineMap.get(oldTarget);
              if (mapped !== undefined) {
                out += String(mapped);
                if (mapped !== oldTarget) {
                  updatedRefsCount++;
                }
              } else {
                warnings.push(
                  `Строка ${newLineNum}: переход ${pending.keyword} ${oldTarget} указывает на несуществующую строку.`
                );
                out += digits;
              }
              i += digits.length;
              expectJumpTarget = null;
              continue;
            }
          }
          // Non-standalone (e.g. GOTO 10+x or float)
          warnings.push(
            `Строка ${newLineNum}: вычисляемый переход (${pending.keyword}) не перенумерован автоматически.`
          );
          expectJumpTarget = null;
        } else {
          if (pending.keyword !== 'THEN') {
            warnings.push(
              `Строка ${newLineNum}: вычисляемый переход (${pending.keyword}) не перенумерован автоматически.`
            );
          }
          expectJumpTarget = null;
        }
      }

      // String literal "..."
      if (ch === '"') {
        expectBinaryDigits = false;
        out += ch;
        i++;
        while (i < text.length) {
          out += text[i];
          if (text[i] === '"') {
            i++;
            break;
          }
          i++;
        }
        continue;
      }

      // @label substitution
      if (ch === '@') {
        expectBinaryDigits = false;
        const symMatch = /^@([A-Za-z_.][A-Za-z0-9_.]*)/.exec(text.slice(i));
        if (symMatch) {
          out += symMatch[0];
          i += symMatch[0].length;
          continue;
        }
        out += ch;
        i++;
        continue;
      }

      if (expectBinaryDigits && (ch === '0' || ch === '1')) {
        const binMatch = /^[01]+/.exec(text.slice(i));
        if (binMatch) {
          out += binMatch[0];
          i += binMatch[0].length;
          expectBinaryDigits = false;
          continue;
        }
      }
      expectBinaryDigits = false;

      if (ch === ':') {
        currentStmtCmd = null;
        out += ':';
        i++;
        continue;
      }

      // Keywords at word boundary
      if (!isIdentChar(text[i - 1])) {
        const slice = text.slice(i);
        const multiJump =
          /^(GO\s+TO)(?![A-Za-z0-9_$])/i.exec(slice) ??
          /^(GO\s+SUB)(?![A-Za-z0-9_$])/i.exec(slice);
        if (multiJump) {
          const matchedText = multiJump[1];
          const normalized = matchedText.replace(/\s+/g, ' ').toUpperCase();
          out += matchedText;
          i += matchedText.length;
          currentStmtCmd = normalized;
          expectJumpTarget = { keyword: normalized, required: true };
          continue;
        }

        const otherMulti =
          /^(DEF\s+FN)(?![A-Za-z0-9_$])/i.exec(slice) ??
          /^(OPEN\s*#)/i.exec(slice) ??
          /^(CLOSE\s*#)/i.exec(slice);
        if (otherMulti) {
          out += otherMulti[1];
          i += otherMulti[1].length;
          continue;
        }

        const upperRest = slice.toUpperCase();
        let matchedKw: string | null = null;
        let matchedToken = 0;
        for (const [kw, tokenCode] of SINGLE_WORD_TOKENS) {
          if (upperRest.startsWith(kw) && !isIdentChar(slice[kw.length])) {
            matchedKw = kw;
            matchedToken = tokenCode;
            break;
          }
        }

        if (matchedKw) {
          const originalSlice = slice.slice(0, matchedKw.length);
          out += originalSlice;
          i += matchedKw.length;

          if (matchedToken === 0xea) {
            // REM: preserve remainder untouched
            out += text.slice(i);
            break;
          }
          if (matchedToken === 0xcb) {
            // THEN
            currentStmtCmd = null;
            expectJumpTarget = { keyword: 'THEN', required: false };
          } else if (matchedKw === 'GOTO' || matchedKw === 'GOSUB') {
            currentStmtCmd = matchedKw;
            expectJumpTarget = { keyword: matchedKw, required: true };
          } else if (
            matchedKw === 'RUN' ||
            matchedKw === 'RESTORE' ||
            matchedKw === 'LIST' ||
            matchedKw === 'LLIST'
          ) {
            currentStmtCmd = matchedKw;
            expectJumpTarget = { keyword: matchedKw, required: false };
          } else if (matchedKw === 'LINE' && currentStmtCmd === 'SAVE') {
            expectJumpTarget = { keyword: 'SAVE ... LINE', required: true };
          } else {
            if (!currentStmtCmd) currentStmtCmd = matchedKw;
            if (matchedToken === 0xc4) expectBinaryDigits = true;
          }
          continue;
        }
      }

      // Numeric literal (so numbers aren't split)
      if (
        (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1] || ''))) &&
        !isIdentChar(text[i - 1])
      ) {
        const numLitMatch = /^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/.exec(
          text.slice(i)
        );
        if (numLitMatch) {
          out += numLitMatch[0];
          i += numLitMatch[0].length;
          continue;
        }
      }

      out += ch;
      i++;
    }

    if (expectJumpTarget?.required) {
      warnings.push(
        `Строка ${newLineNum}: после ${expectJumpTarget.keyword} не указан номер строки.`
      );
    }

    return out;
  };

  const outLines: string[] = [];
  for (const item of parsed) {
    if (item.kind === 'blank') {
      outLines.push(item.raw);
      continue;
    }
    const newNum = lineMap.get(item.oldNum)!;
    const rewrittenBody = rewriteLineBody(item.rest, newNum);
    outLines.push(`${item.indent}${newNum}${rewrittenBody}`);
  }

  return {
    success: true,
    source: outLines.join(eol),
    renumberedCount: numberedCount,
    updatedRefsCount,
    warnings,
  };
}
