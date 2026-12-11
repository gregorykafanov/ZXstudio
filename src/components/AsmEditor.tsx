import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ListOrdered, Minus, Plus, X } from 'lucide-react';
import { Breakpoint, CompileDiagnostic } from '../types/ide';
import {
  AutocompleteItem,
  Z80_DIRECTIVES,
  Z80_INSTRUCTIONS,
  Z80_REGISTERS,
} from '../z80/autocompleteData';
import { BASIC_AUTOCOMPLETE_ITEMS, BASIC_KEYWORD_SET, renumberBasicSource } from '../z80/basic';

export interface ProjectSymbolInfo {
  name: string;
  kind: 'label' | 'constant';
  filePath: string;
  line: number;
  scope?: string;
}

interface LinkTarget {
  lineIdx: number; // 0-indexed in current file
  startCol: number; // char index in line
  endCol: number;
  targetFilePath: string;
  targetLine: number; // 1-indexed
  label: string;
}

interface AsmEditorProps {
  filePath: string;
  content: string;
  onChange: (newContent: string) => void;
  breakpoints: Breakpoint[];
  onToggleBreakpoint: (filePath: string, line: number) => void;
  activeDebugLine: number | null; // 1-indexed if paused on this file
  activeDebugRange?: {
    colStart: number;
    colEnd: number;
    label?: string;
  } | null;
  diagnostics: CompileDiagnostic[];
  allFilePaths: string[];
  projectSymbols: ProjectSymbolInfo[];
  jumpRequest?: { filePath: string; line: number; seq: number } | null;
  onJumpToSource?: (filePath: string, line: number) => void;
  codeFontWeight?: number;
  fastScroll?: boolean;
  keypadActionsRef?: React.MutableRefObject<AsmEditorKeypadActions | null>;
  historySessionId?: number;
  onHistoryStateChange?: (canUndo: boolean, canRedo: boolean) => void;
  onNotify?: (
    level: 'info' | 'success' | 'warning' | 'error',
    message: string,
    filePath?: string,
    line?: number
  ) => void;
}

export interface AsmEditorKeypadActions {
  insertText: (text: string) => void;
  copySelection: () => Promise<boolean>;
  pasteAtCursor: () => Promise<'ok' | 'empty' | 'denied'>;
  deleteTab: () => void;
  toggleCommentBlock: () => void;
  undo: () => void;
  redo: () => void;
}

interface HistoryEntry {
  content: string;
  start: number;
  end: number;
}

type HistoryEditKind = 'typing' | 'delete' | 'discrete';

interface FileHistory {
  past: HistoryEntry[];
  future: HistoryEntry[];
  lastGroupAt: number;
  lastGroupKind: HistoryEditKind | null;
}

const MAX_HISTORY_ENTRIES = 150;
const HISTORY_GROUP_MS = 650;

let lastCopiedFallback = '';

const STORAGE_KEY_FONT_SIZE = 'zxstudio_editor_font_size_v1';
const DEFAULT_FONT_SIZE = 14;
const MIN_FONT_SIZE = 11;
const MAX_FONT_SIZE = 28;

const STORAGE_KEY_AC_WIDTH = 'zxstudio_autocomplete_width_v1';
const DEFAULT_AC_WIDTH = 320;
const MIN_AC_WIDTH = 240;
const MAX_AC_WIDTH = 680;

const MNEMONIC_SET = new Set([
  ...Z80_INSTRUCTIONS.map((i) => i.label),
  'CPI', 'CPIR', 'CPD', 'CPDR', 'SLL', 'RLD', 'RRD', 'RETN',
  'INI', 'INIR', 'IND', 'INDR', 'OUTI', 'OTIR', 'OUTD', 'OTDR',
]);
const DIRECTIVE_SET = new Set([
  ...Z80_DIRECTIVES.map((d) => d.label),
  'DEFB', 'DEFW', 'DEFS', 'DEFM', 'DM',
]);
const REGISTER_SET = new Set([
  'A', 'B', 'C', 'D', 'E', 'H', 'L', 'F', 'I', 'R',
  'AF', "AF'", 'BC', 'DE', 'HL', 'IX', 'IY', 'SP', 'PC',
  'IXH', 'IXL', 'IYH', 'IYL',
  'NZ', 'Z', 'NC', 'PO', 'PE', 'P', 'M',
]);
const TOKEN_START_RE = /[;"'$#%0-9A-Za-z_.(),+\-*/&|^~:=<>]/;

function getEnterAutoIndent(beforeCursorOnLine: string, isPlainText: boolean): string {
  const indent = /^[ \t]*/.exec(beforeCursorOnLine)?.[0] ?? '';
  if (!isPlainText && /^[ \t]*[A-Za-z_.][A-Za-z0-9_.]*:\s*(?:;.*)?$/.test(beforeCursorOnLine)) {
    return indent + '    ';
  }
  return indent;
}

function renderHighlightedLine(line: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < line.length) {
    const ch = line[i];

    // Comment
    if (ch === ';') {
      nodes.push(
        <span key={key++} className="italic text-slate-500">
          {line.slice(i)}
        </span>
      );
      break;
    }

    // String literal
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < line.length && line[j] !== quote) j++;
      if (j < line.length) j++;
      nodes.push(
        <span key={key++} className="text-amber-300">
          {line.slice(i, j)}
        </span>
      );
      i = j;
      continue;
    }

    // Hex / Bin / Decimal numbers ($8000, #FE, %1010, 0x4000, 1234h)
    if (ch === '$' || ch === '#' || ch === '%' || /[0-9]/.test(ch)) {
      const slice = line.slice(i);
      const m =
        /^(?:\$[0-9A-Fa-f]+|#[0-9A-Fa-f]+|%[01_]+|0[xX][0-9A-Fa-f_]+|0[bB][01_]+|[0-9][0-9A-Fa-f]*[hH]\b|[01]+[bB]\b|[0-9]+|\$)/.exec(
          slice
        );
      if (m) {
        nodes.push(
          <span key={key++} className="text-emerald-300">
            {m[0]}
          </span>
        );
        i += m[0].length;
        continue;
      }
    }

    // Identifiers / Mnemonics / Registers / Labels
    if (/[A-Za-z_.]/.test(ch)) {
      const m = /^[A-Za-z_.][A-Za-z0-9_.']*/.exec(line.slice(i));
      if (m) {
        const word = m[0];
        const up = word.toUpperCase();
        const nextChar = line[i + word.length];

        if (nextChar === ':' || word.startsWith('.')) {
          nodes.push(
            <span key={key++} className="text-violet-300">
              {word}
            </span>
          );
        } else if (MNEMONIC_SET.has(up)) {
          nodes.push(
            <span key={key++} className="text-sky-400">
              {word}
            </span>
          );
        } else if (DIRECTIVE_SET.has(up)) {
          nodes.push(
            <span key={key++} className="text-rose-400">
              {word}
            </span>
          );
        } else if (REGISTER_SET.has(up)) {
          nodes.push(
            <span key={key++} className="text-orange-400">
              {word}
            </span>
          );
        } else {
          nodes.push(
            <span key={key++} className="text-slate-100">
              {word}
            </span>
          );
        }
        i += word.length;
        continue;
      }
    }

    // Punctuation / Operators / Whitespace
    if ('(),+-*/&|^~:=<>'.includes(ch)) {
      nodes.push(
        <span key={key++} className="text-slate-400">
          {ch}
        </span>
      );
      i++;
      continue;
    }

    // Batch plain whitespace/other
    let j = i + 1;
    while (j < line.length && !TOKEN_START_RE.test(line[j])) {
      j++;
    }
    nodes.push(<span key={key++}>{line.slice(i, j)}</span>);
    i = j;
  }

  return nodes.length > 0 ? nodes : [<span key={0}> </span>];
}

const BASIC_TOKEN_START_RE = /[:"'@0-9A-Za-z_.(),+\-*/=<>#;]/;

function renderHighlightedBasicLine(line: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  // Highlight leading BASIC line number (1..9999)
  const leadingLineNo = /^(\s*)([0-9]+)/.exec(line);
  if (leadingLineNo) {
    if (leadingLineNo[1]) {
      nodes.push(<span key={key++}>{leadingLineNo[1]}</span>);
    }
    nodes.push(
      <span key={key++} className="text-cyan-300 font-semibold">
        {leadingLineNo[2]}
      </span>
    );
    i = leadingLineNo[0].length;
  }

  while (i < line.length) {
    const ch = line[i];

    // String literal
    if (ch === '"') {
      let j = i + 1;
      while (j < line.length && line[j] !== '"') j++;
      if (j < line.length) j++;
      nodes.push(
        <span key={key++} className="text-amber-300">
          {line.slice(i, j)}
        </span>
      );
      i = j;
      continue;
    }

    // ASM label / constant reference (@label)
    if (ch === '@') {
      const m = /^@[A-Za-z_.][A-Za-z0-9_.]*/.exec(line.slice(i));
      if (m) {
        nodes.push(
          <span key={key++} className="text-violet-300">
            {m[0]}
          </span>
        );
        i += m[0].length;
        continue;
      }
      nodes.push(
        <span key={key++} className="text-violet-300">
          @
        </span>
      );
      i++;
      continue;
    }

    // Numeric literal
    if (/[0-9]/.test(ch)) {
      const m = /^(?:[0-9]+(?:\.[0-9]*)?(?:[eE][+-]?[0-9]+)?)/.exec(line.slice(i));
      if (m) {
        nodes.push(
          <span key={key++} className="text-emerald-300">
            {m[0]}
          </span>
        );
        i += m[0].length;
        continue;
      }
    }

    // Identifiers & Sinclair BASIC keywords (including $ suffix like INKEY$, STR$, CHR$)
    if (/[A-Za-z]/.test(ch)) {
      const m = /^[A-Za-z][A-Za-z0-9_]*\$?/.exec(line.slice(i));
      if (m) {
        const word = m[0];
        const up = word.toUpperCase();
        if (up === 'REM') {
          nodes.push(
            <span key={key++} className="text-fuchsia-400">
              {word}
            </span>
          );
          if (i + word.length < line.length) {
            nodes.push(
              <span key={key++} className="italic text-slate-500">
                {line.slice(i + word.length)}
              </span>
            );
          }
          break;
        }
        if (BASIC_KEYWORD_SET.has(up)) {
          nodes.push(
            <span key={key++} className="text-fuchsia-400">
              {word}
            </span>
          );
        } else {
          nodes.push(
            <span key={key++} className="text-slate-100">
              {word}
            </span>
          );
        }
        i += word.length;
        continue;
      }
    }

    // Operators & punctuation
    if (':,;#()+-*/=<>'.includes(ch)) {
      nodes.push(
        <span key={key++} className="text-slate-400">
          {ch}
        </span>
      );
      i++;
      continue;
    }

    let j = i + 1;
    while (j < line.length && !BASIC_TOKEN_START_RE.test(line[j])) {
      j++;
    }
    nodes.push(<span key={key++}>{line.slice(i, j)}</span>);
    i = j;
  }

  return nodes.length > 0 ? nodes : [<span key={0}> </span>];
}

export const AsmEditor: React.FC<AsmEditorProps> = ({
  filePath,
  content,
  onChange,
  breakpoints,
  onToggleBreakpoint,
  activeDebugLine,
  activeDebugRange,
  diagnostics,
  allFilePaths,
  projectSymbols,
  jumpRequest,
  onJumpToSource,
  codeFontWeight = 400,
  fastScroll = false,
  keypadActionsRef,
  historySessionId = 0,
  onHistoryStateChange,
  onNotify,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const gutterContentRef = useRef<HTMLDivElement>(null);
  const rowBgContentRef = useRef<HTMLDivElement>(null);
  const highlightContentRef = useRef<HTMLDivElement>(null);
  const editorSurfaceRef = useRef<HTMLDivElement>(null);
  const charMeasureRef = useRef<HTMLSpanElement>(null);
  const scrollPosRef = useRef<{ top: number; left: number }>({ top: 0, left: 0 });
  const lastSelectionRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
  const lineCacheRef = useRef<Map<string, React.ReactNode[]>>(new Map());
  const historyByFileRef = useRef<Map<string, FileHistory>>(new Map());

  const [fontSize, setFontSize] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(STORAGE_KEY_FONT_SIZE));
      if (!Number.isNaN(saved) && saved >= MIN_FONT_SIZE && saved <= MAX_FONT_SIZE) {
        return Math.round(saved);
      }
    } catch {
      // ignore
    }
    return DEFAULT_FONT_SIZE;
  });

  const lineHeight = Math.round(fontSize * 1.6);
  const fallbackCharWidth = fontSize * 0.6;
  const [measuredCharWidth, setMeasuredCharWidth] = useState<number | null>(null);
  const gutterWidth = Math.max(56, Math.round(fontSize * 3.9));
  const gutterFontSize = Math.max(10, Math.min(15, Math.round(fontSize * 0.8)));

  useLayoutEffect(() => {
    if (charMeasureRef.current) {
      const w = charMeasureRef.current.getBoundingClientRect().width;
      if (w > 0) setMeasuredCharWidth(w / 10);
    }
  }, [fontSize, codeFontWeight]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_FONT_SIZE, String(fontSize));
    } catch {
      // ignore
    }
  }, [fontSize]);

  const zoomIn = useCallback(() => {
    setFontSize((s) => Math.min(MAX_FONT_SIZE, s + 1));
  }, []);

  const zoomOut = useCallback(() => {
    setFontSize((s) => Math.max(MIN_FONT_SIZE, s - 1));
  }, []);

  const zoomReset = useCallback(() => {
    setFontSize(DEFAULT_FONT_SIZE);
  }, []);

  useEffect(() => {
    const el = editorSurfaceRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        if (e.deltaY < 0) zoomIn();
        else if (e.deltaY > 0) zoomOut();
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomIn, zoomOut]);

  const [cursorLine, setCursorLine] = useState(1);
  const [cursorCol, setCursorCol] = useState(1);
  const [scrollTop, setScrollTop] = useState(0);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [modKeyHeld, setModKeyHeld] = useState(false);
  const [hoverLink, setHoverLink] = useState<LinkTarget | null>(null);

  const acPopupRef = useRef<HTMLDivElement>(null);
  const acListRef = useRef<HTMLDivElement>(null);
  const acItemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const isResizingAcRef = useRef(false);
  const acMetaRef = useRef<{ open: boolean; pos: number; count: number }>({
    open: false,
    pos: 0,
    count: 0,
  });

  // Autocomplete state
  const [acOpen, setAcOpen] = useState(false);
  const [acItems, setAcItems] = useState<AutocompleteItem[]>([]);
  const [acIndex, setAcIndex] = useState(0);
  const [acRange, setAcRange] = useState<{ start: number; end: number }>({ start: 0, end: 0 });
  const [acWidth, setAcWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(STORAGE_KEY_AC_WIDTH));
      if (!Number.isNaN(saved) && saved >= MIN_AC_WIDTH && saved <= MAX_AC_WIDTH) {
        return Math.round(saved);
      }
    } catch {
      // ignore
    }
    return DEFAULT_AC_WIDTH;
  });
  const acWidthRef = useRef(acWidth);
  acWidthRef.current = acWidth;

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_AC_WIDTH, String(acWidth));
    } catch {
      // ignore
    }
  }, [acWidth]);

  const [acPos, setAcPos] = useState<{ top: number; left: number; maxHeight: number }>({
    top: 0,
    left: 0,
    maxHeight: 244,
  });

  acMetaRef.current = { open: acOpen, pos: acRange.end, count: acItems.length };

  const lines = useMemo(() => content.split(/\r?\n/), [content]);

  const { isPlainTextFile, isBasicFile } = useMemo(() => {
    const fileName = filePath.split('/').pop() || filePath;
    return {
      isPlainTextFile: /\.(txt|md)(?:$|\.)/i.test(fileName),
      isBasicFile: /\.bas$/i.test(fileName),
    };
  }, [filePath]);

  // BASIC line renumber popover state
  const [renumberOpen, setRenumberOpen] = useState(false);
  const [renumberStart, setRenumberStart] = useState('10');
  const [renumberStep, setRenumberStep] = useState('10');
  const [renumberError, setRenumberError] = useState<string | null>(null);
  const renumberPopoverRef = useRef<HTMLDivElement>(null);
  const renumberStartInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setRenumberOpen(false);
    setRenumberError(null);
  }, [filePath]);

  useEffect(() => {
    if (!renumberOpen) return;
    const raf = requestAnimationFrame(() => {
      renumberStartInputRef.current?.focus();
      renumberStartInputRef.current?.select();
    });
    const onPointerDown = (e: PointerEvent) => {
      if (
        renumberPopoverRef.current &&
        !renumberPopoverRef.current.contains(e.target as Node)
      ) {
        setRenumberOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setRenumberOpen(false);
        textareaRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [renumberOpen]);

  const emitHistoryState = useCallback(
    (targetPath: string) => {
      const hist = historyByFileRef.current.get(targetPath);
      onHistoryStateChange?.(Boolean(hist && hist.past.length > 0), Boolean(hist && hist.future.length > 0));
    },
    [onHistoryStateChange]
  );

  useEffect(() => {
    historyByFileRef.current.clear();
    emitHistoryState(filePath);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historySessionId]);

  useEffect(() => {
    setAcOpen(false);
    setHoverLink(null);
    lastSelectionRef.current = { start: 0, end: 0 };
    emitHistoryState(filePath);
  }, [filePath, emitHistoryState]);

  const bpLines = useMemo(() => {
    const set = new Set<number>();
    for (const bp of breakpoints) {
      if (bp.filePath === filePath && bp.enabled) set.add(bp.line);
    }
    return set;
  }, [breakpoints, filePath]);

  const diagByLine = useMemo(() => {
    const map = new Map<number, CompileDiagnostic>();
    for (const d of diagnostics) {
      if (d.filePath === filePath && !map.has(d.line)) {
        map.set(d.line, d);
      }
    }
    return map;
  }, [diagnostics, filePath]);

  const applyScrollTransforms = useCallback((top: number, left: number) => {
    if (gutterContentRef.current) {
      gutterContentRef.current.style.transform = `translate3d(0, ${-top}px, 0)`;
    }
    if (rowBgContentRef.current) {
      rowBgContentRef.current.style.transform = `translate3d(0, ${-top}px, 0)`;
    }
    if (highlightContentRef.current) {
      highlightContentRef.current.style.transform = `translate3d(${-left}px, ${-top}px, 0)`;
    }
  }, []);

  const computePopupPosition = useCallback(
    (ta: HTMLTextAreaElement, pos: number, itemCount: number) => {
      const before = ta.value.slice(0, pos);
      const split = before.split('\n');
      const lineIdx = split.length - 1;
      const lineBefore = split[split.length - 1];
      let visualCol = 0;
      for (let i = 0; i < lineBefore.length; i++) {
        visualCol += lineBefore[i] === '\t' ? 4 - (visualCol % 4) : 1;
      }

      const charW = charMeasureRef.current
        ? charMeasureRef.current.getBoundingClientRect().width / 10 || fallbackCharWidth
        : fallbackCharWidth;

      const rect = ta.getBoundingClientRect();
      const caretTop = rect.top + 12 + lineIdx * lineHeight - ta.scrollTop;
      const caretBottom = caretTop + lineHeight;
      const caretLeft = rect.left + 12 + visualCol * charW - ta.scrollLeft;

      const vv = window.visualViewport;
      const vpW = vv ? vv.width : window.innerWidth;
      const vpH = vv ? vv.height : window.innerHeight;
      const vpLeft = vv ? vv.offsetLeft : 0;
      const vpTop = vv ? vv.offsetTop : 0;
      const margin = 8;
      const maxHeight = Math.max(120, Math.floor(vpH - margin * 2));

      const popupRect = acPopupRef.current?.getBoundingClientRect();
      const popupW = Math.min(
        popupRect && popupRect.width > 0 ? popupRect.width : acWidthRef.current,
        vpW - margin * 2
      );
      const estH = Math.min(Math.max(1, itemCount) * 30 + 34, 244);
      const popupH = Math.min(popupRect && popupRect.height > 0 ? popupRect.height : estH, maxHeight);

      const spaceBelowEditor = rect.bottom - caretBottom;
      const spaceAboveEditor = caretTop - rect.top;
      const spaceBelowVp = vpTop + vpH - margin - caretBottom;
      const spaceAboveVp = caretTop - (vpTop + margin);

      let top: number;
      if (spaceBelowEditor >= popupH + 2 && spaceBelowVp >= popupH + 2) {
        top = caretBottom + 2;
      } else if (spaceAboveEditor >= popupH + 2 && spaceAboveVp >= popupH + 2) {
        top = caretTop - popupH - 2;
      } else if (spaceBelowVp >= popupH + 2 && spaceBelowVp >= spaceAboveVp) {
        top = caretBottom + 2;
      } else if (spaceAboveVp >= popupH + 2) {
        top = caretTop - popupH - 2;
      } else if (spaceAboveVp > spaceBelowVp) {
        top = Math.max(vpTop + margin, caretTop - popupH - 2);
      } else {
        top = Math.min(caretBottom + 2, vpTop + vpH - popupH - margin);
      }
      top = Math.max(vpTop + margin, Math.min(top, vpTop + vpH - popupH - margin));

      const left = Math.max(
        vpLeft + margin,
        Math.min(caretLeft, vpLeft + vpW - popupW - margin)
      );

      return { top: Math.round(top), left: Math.round(left), maxHeight };
    },
    [fallbackCharWidth, lineHeight]
  );

  // Sync scroll across gutter, highlight layer, and textarea via exact transform offsets
  const handleScroll = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    const top = ta.scrollTop;
    const left = ta.scrollLeft;
    scrollPosRef.current = { top, left };
    if (fastScroll) {
      applyScrollTransforms(top, left);
    } else {
      setScrollTop(top);
      setScrollLeft(left);
    }
    if (acMetaRef.current.open) {
      const next = computePopupPosition(ta, acMetaRef.current.pos, acMetaRef.current.count);
      setAcPos((prev) =>
        Math.abs(prev.top - next.top) > 0.5 ||
        Math.abs(prev.left - next.left) > 0.5 ||
        prev.maxHeight !== next.maxHeight
          ? next
          : prev
      );
    }
  }, [fastScroll, applyScrollTransforms, computePopupPosition]);

  useEffect(() => {
    if (!fastScroll) {
      setScrollTop(scrollPosRef.current.top);
      setScrollLeft(scrollPosRef.current.left);
    }
    handleScroll();
  }, [fastScroll, filePath, fontSize, content, handleScroll]);

  const memoizedRenderedLines = useMemo(() => {
    if (!fastScroll) return null;
    const cache = lineCacheRef.current;
    if (cache.size > 3000) cache.clear();
    return lines.map((line, idx) => {
      if (isPlainTextFile) {
        return (
          <div
            key={idx}
            style={{ height: `${lineHeight}px`, lineHeight: `${lineHeight}px` }}
          >
            <span className="text-slate-100">{line.length > 0 ? line : ' '}</span>
          </div>
        );
      }
      const cacheKey = `${isBasicFile ? 'B:' : 'A:'}${line}`;
      let cached = cache.get(cacheKey);
      if (!cached) {
        cached = isBasicFile ? renderHighlightedBasicLine(line) : renderHighlightedLine(line);
        cache.set(cacheKey, cached);
      }
      return (
        <div
          key={idx}
          style={{ height: `${lineHeight}px`, lineHeight: `${lineHeight}px` }}
        >
          {cached}
        </div>
      );
    });
  }, [fastScroll, lines, isPlainTextFile, isBasicFile, lineHeight]);

  // Scroll active debug line or jump request into view
  useEffect(() => {
    const targetLine =
      jumpRequest && jumpRequest.filePath === filePath
        ? jumpRequest.line
        : activeDebugLine;
    if (!targetLine || !textareaRef.current) return;
    const ta = textareaRef.current;
    const targetY = (targetLine - 1) * lineHeight;
    const viewTop = ta.scrollTop;
    const viewBottom = viewTop + ta.clientHeight;
    if (targetY < viewTop + 40 || targetY > viewBottom - 60) {
      ta.scrollTop = Math.max(0, targetY - ta.clientHeight / 3);
      handleScroll();
    }
  }, [activeDebugLine, jumpRequest, filePath, lineHeight, handleScroll]);

  // Track Command (Mac) / Ctrl (Win/Linux) key state for go-to-definition cursor & underline
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey) setModKeyHeld(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (!e.metaKey && !e.ctrlKey) {
        setModKeyHeld(false);
        setHoverLink(null);
      }
    };
    const onBlur = () => {
      setModKeyHeld(false);
      setHoverLink(null);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const getCharWidth = useCallback(() => {
    if (charMeasureRef.current) {
      const w = charMeasureRef.current.getBoundingClientRect().width;
      if (w > 0) return w / 10;
    }
    return fallbackCharWidth;
  }, [fallbackCharWidth]);

  const ensureCaretVisible = useCallback(
    (el: HTMLTextAreaElement, caretPos: number) => {
      const before = el.value.slice(0, caretPos);
      const lineStart = before.lastIndexOf('\n') + 1;
      const lineBefore = before.slice(lineStart);
      const newLineIdx = before.split('\n').length - 1;

      const lineTop = 12 + newLineIdx * lineHeight;
      const lineBottom = lineTop + lineHeight + 12;
      if (lineTop - 12 < el.scrollTop) {
        el.scrollTop = Math.max(0, lineTop - 12);
      } else if (lineBottom > el.scrollTop + el.clientHeight) {
        el.scrollTop = lineBottom - el.clientHeight;
      }

      let visualCol = 0;
      for (let i = 0; i < lineBefore.length; i++) {
        visualCol += lineBefore[i] === '\t' ? 4 - (visualCol % 4) : 1;
      }
      const charW = getCharWidth();
      const caretX = 12 + visualCol * charW;
      const pad = Math.max(24, charW * 3);

      if (caretX <= el.clientWidth - pad) {
        if (el.scrollLeft > 0) {
          el.scrollLeft = 0;
        }
      } else if (caretX - pad < el.scrollLeft) {
        el.scrollLeft = Math.max(0, caretX - pad);
      } else if (caretX + pad > el.scrollLeft + el.clientWidth) {
        el.scrollLeft = caretX + pad - el.clientWidth;
      }
    },
    [lineHeight, getCharWidth]
  );

  const resolveLinkAtPoint = (clientX: number, clientY: number): LinkTarget | null => {
    if (isPlainTextFile) return null;
    const ta = textareaRef.current;
    if (!ta) return null;
    const rect = ta.getBoundingClientRect();
    const relX = clientX - rect.left - 12 + ta.scrollLeft;
    const relY = clientY - rect.top - 12 + ta.scrollTop;
    if (relX < 0 || relY < 0) return null;

    const lineIdx = Math.floor(relY / lineHeight);
    if (lineIdx < 0 || lineIdx >= lines.length) return null;

    const line = lines[lineIdx];
    const visualCol = Math.floor(relX / getCharWidth());

    // Convert visual column (with tabSize=4) to char index in line
    let vCol = 0;
    let charIdx = -1;
    for (let i = 0; i < line.length; i++) {
      const step = line[i] === '\t' ? 4 - (vCol % 4) : 1;
      if (visualCol >= vCol && visualCol < vCol + step) {
        charIdx = i;
        break;
      }
      vCol += step;
    }
    if (charIdx < 0 || charIdx >= line.length) return null;

    // Ignore comments (; in ASM, REM in BASIC)
    if (isBasicFile) {
      const remM = /\bREM\b/i.exec(line);
      if (remM && charIdx >= remM.index) return null;
    } else {
      const commentStart = line.indexOf(';');
      if (commentStart !== -1 && charIdx >= commentStart) return null;
    }

    // 1. Check INCLUDE "path" (ASM only)
    const incM = !isBasicFile ? /\bINCLUDE\s+["']([^"']+)["']/i.exec(line) : null;
    if (incM && incM.index !== undefined) {
      const incPath = incM[1];
      const pathStart = line.indexOf(incPath, incM.index);
      const pathEnd = pathStart + incPath.length;
      if (charIdx >= pathStart && charIdx <= pathEnd) {
        const curDir = filePath.includes('/') ? filePath.slice(0, filePath.lastIndexOf('/')) : '';
        const relCandidate = curDir ? `${curDir}/${incPath}` : incPath;
        const found =
          allFilePaths.find((p) => p.toLowerCase() === relCandidate.toLowerCase()) ||
          allFilePaths.find((p) => p.toLowerCase() === incPath.toLowerCase());
        if (found) {
          return {
            lineIdx,
            startCol: pathStart,
            endCol: pathEnd,
            targetFilePath: found,
            targetLine: 1,
            label: found,
          };
        }
      }
    }

    // 2. Check identifier under cursor
    if (!/[A-Za-z0-9_.]/.test(line[charIdx])) return null;
    let startCol = charIdx;
    while (startCol > 0 && /[A-Za-z0-9_.]/.test(line[startCol - 1])) startCol--;
    let endCol = charIdx + 1;
    while (endCol < line.length && /[A-Za-z0-9_.]/.test(line[endCol])) endCol++;
    const token = line.slice(startCol, endCol);
    if (!/^[A-Za-z_.][A-Za-z0-9_.]*$/.test(token)) return null;

    // Local label (.wait, .loop)
    if (token.startsWith('.')) {
      let curScope = '';
      for (let r = lineIdx; r >= 0; r--) {
        const clean = lines[r].split(';')[0].trim();
        const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*:/.exec(clean);
        if (m) {
          curScope = m[1];
          break;
        }
      }
      const sym = projectSymbols.find(
        (s) =>
          s.filePath === filePath &&
          s.name.toUpperCase() === token.toUpperCase() &&
          (s.scope ?? '') === curScope
      );
      if (sym) {
        return {
          lineIdx,
          startCol,
          endCol,
          targetFilePath: sym.filePath,
          targetLine: sym.line,
          label: `${sym.filePath}:${sym.line}`,
        };
      }
      return null;
    }

    // Global label or EQU constant across all files
    const sym = projectSymbols.find(
      (s) => !s.name.startsWith('.') && s.name.toUpperCase() === token.toUpperCase()
    );
    if (sym) {
      return {
        lineIdx,
        startCol,
        endCol,
        targetFilePath: sym.filePath,
        targetLine: sym.line,
        label: `${sym.filePath}:${sym.line}`,
      };
    }

    return null;
  };

  const updateCursorMeta = useCallback((ta: HTMLTextAreaElement) => {
    const pos = ta.selectionStart ?? 0;
    const end = ta.selectionEnd ?? pos;
    lastSelectionRef.current = { start: pos, end };
    const before = ta.value.slice(0, pos);
    const split = before.split('\n');
    setCursorLine(split.length);
    setCursorCol(split[split.length - 1].length + 1);
  }, []);

  const recordHistory = useCallback(
    (
      prevContent: string,
      prevStart: number,
      prevEnd: number,
      kind: HistoryEditKind,
      breakGroupAfter = false
    ) => {
      let hist = historyByFileRef.current.get(filePath);
      if (!hist) {
        hist = { past: [], future: [], lastGroupAt: 0, lastGroupKind: null };
        historyByFileRef.current.set(filePath, hist);
      }

      const now = Date.now();
      const canCoalesce =
        kind !== 'discrete' &&
        hist.lastGroupKind === kind &&
        now - hist.lastGroupAt <= HISTORY_GROUP_MS &&
        hist.past.length > 0;

      hist.future = [];

      if (!canCoalesce) {
        hist.past.push({
          content: prevContent,
          start: prevStart,
          end: prevEnd,
        });
        if (hist.past.length > MAX_HISTORY_ENTRIES) {
          hist.past.shift();
        }
      }

      hist.lastGroupAt = now;
      hist.lastGroupKind = breakGroupAfter ? 'discrete' : kind;
      emitHistoryState(filePath);
    },
    [filePath, emitHistoryState]
  );

  const performUndo = useCallback(() => {
    const hist = historyByFileRef.current.get(filePath);
    if (!hist || hist.past.length === 0) return;
    const ta = textareaRef.current;
    const wasFocused = ta ? document.activeElement === ta : false;
    const curStart = ta && wasFocused ? (ta.selectionStart ?? 0) : lastSelectionRef.current.start;
    const curEnd = ta && wasFocused ? (ta.selectionEnd ?? curStart) : lastSelectionRef.current.end;

    const prevEntry = hist.past.pop()!;
    hist.future.push({
      content,
      start: curStart,
      end: curEnd,
    });
    if (hist.future.length > MAX_HISTORY_ENTRIES) {
      hist.future.shift();
    }
    hist.lastGroupAt = 0;
    hist.lastGroupKind = null;

    lastSelectionRef.current = { start: prevEntry.start, end: prevEntry.end };
    onChange(prevEntry.content);
    setAcOpen(false);
    emitHistoryState(filePath);

    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      if (wasFocused) {
        el.focus({ preventScroll: true });
      }
      el.setSelectionRange(prevEntry.start, prevEntry.end);
      updateCursorMeta(el);
      handleScroll();
    });
  }, [filePath, content, onChange, emitHistoryState, updateCursorMeta, handleScroll]);

  const performRedo = useCallback(() => {
    const hist = historyByFileRef.current.get(filePath);
    if (!hist || hist.future.length === 0) return;
    const ta = textareaRef.current;
    const wasFocused = ta ? document.activeElement === ta : false;
    const curStart = ta && wasFocused ? (ta.selectionStart ?? 0) : lastSelectionRef.current.start;
    const curEnd = ta && wasFocused ? (ta.selectionEnd ?? curStart) : lastSelectionRef.current.end;

    const nextEntry = hist.future.pop()!;
    hist.past.push({
      content,
      start: curStart,
      end: curEnd,
    });
    if (hist.past.length > MAX_HISTORY_ENTRIES) {
      hist.past.shift();
    }
    hist.lastGroupAt = 0;
    hist.lastGroupKind = null;

    lastSelectionRef.current = { start: nextEntry.start, end: nextEntry.end };
    onChange(nextEntry.content);
    setAcOpen(false);
    emitHistoryState(filePath);

    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      if (wasFocused) {
        el.focus({ preventScroll: true });
      }
      el.setSelectionRange(nextEntry.start, nextEntry.end);
      updateCursorMeta(el);
      handleScroll();
    });
  }, [filePath, content, onChange, emitHistoryState, updateCursorMeta, handleScroll]);

  const insertTextAtCursor = useCallback(
    (rawText: string) => {
      const ta = textareaRef.current;
      if (!ta) return;
      const wasFocused = document.activeElement === ta;
      const value = ta.value;
      const rawStart = wasFocused ? (ta.selectionStart ?? 0) : lastSelectionRef.current.start;
      const rawEnd = wasFocused ? (ta.selectionEnd ?? rawStart) : lastSelectionRef.current.end;
      const start = Math.max(0, Math.min(value.length, rawStart));
      const end = Math.max(start, Math.min(value.length, rawEnd));
      const text = rawText === '\t' ? '    ' : rawText;
      const nextVal = value.slice(0, start) + text + value.slice(end);
      const nextCaret = start + text.length;

      recordHistory(value, start, end, 'discrete');
      lastSelectionRef.current = { start: nextCaret, end: nextCaret };
      onChange(nextVal);
      setAcOpen(false);

      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        if (wasFocused) {
          el.focus({ preventScroll: true });
        }
        el.setSelectionRange(nextCaret, nextCaret);
        ensureCaretVisible(el, nextCaret);
        updateCursorMeta(el);
        handleScroll();
      });
    },
    [onChange, recordHistory, ensureCaretVisible, updateCursorMeta, handleScroll]
  );

  const copySelection = useCallback(async (): Promise<boolean> => {
    const ta = textareaRef.current;
    if (!ta) return false;
    const wasFocused = document.activeElement === ta;
    const rawStart = wasFocused ? (ta.selectionStart ?? 0) : lastSelectionRef.current.start;
    const rawEnd = wasFocused ? (ta.selectionEnd ?? rawStart) : lastSelectionRef.current.end;
    const start = Math.max(0, Math.min(ta.value.length, Math.min(rawStart, rawEnd)));
    const end = Math.max(start, Math.min(ta.value.length, Math.max(rawStart, rawEnd)));
    if (start === end) return false;

    const selected = ta.value.slice(start, end);
    lastCopiedFallback = selected;

    let ok = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(selected);
        ok = true;
      }
    } catch {
      ok = false;
    }

    if (!ok) {
      try {
        const tmp = document.createElement('textarea');
        tmp.value = selected;
        tmp.setAttribute('readonly', '');
        tmp.style.position = 'fixed';
        tmp.style.left = '-9999px';
        tmp.style.top = '0';
        document.body.appendChild(tmp);
        tmp.select();
        ok = document.execCommand('copy');
        document.body.removeChild(tmp);
      } catch {
        ok = false;
      } finally {
        if (wasFocused && textareaRef.current) {
          textareaRef.current.focus({ preventScroll: true });
          textareaRef.current.setSelectionRange(start, end);
        }
      }
    }

    return ok || selected.length > 0;
  }, []);

  const pasteAtCursor = useCallback(async (): Promise<'ok' | 'empty' | 'denied'> => {
    const ta = textareaRef.current;
    if (!ta) return 'empty';
    const wasFocused = document.activeElement === ta;
    const rawStart = wasFocused ? (ta.selectionStart ?? 0) : lastSelectionRef.current.start;
    const rawEnd = wasFocused ? (ta.selectionEnd ?? rawStart) : lastSelectionRef.current.end;
    const start = Math.max(0, Math.min(ta.value.length, Math.min(rawStart, rawEnd)));
    const end = Math.max(start, Math.min(ta.value.length, Math.max(rawStart, rawEnd)));

    let pasted: string | null = null;
    let denied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
        pasted = await navigator.clipboard.readText();
      } else {
        denied = true;
      }
    } catch {
      denied = true;
    }

    if ((pasted === null || pasted === '') && denied && lastCopiedFallback) {
      pasted = lastCopiedFallback;
    }

    if (pasted === null) {
      return denied ? 'denied' : 'empty';
    }
    if (pasted.length === 0) {
      return 'empty';
    }

    const latestValue = textareaRef.current ? textareaRef.current.value : ta.value;
    const safeStart = Math.max(0, Math.min(latestValue.length, start));
    const safeEnd = Math.max(safeStart, Math.min(latestValue.length, end));
    const nextVal = latestValue.slice(0, safeStart) + pasted + latestValue.slice(safeEnd);
    const nextCaret = safeStart + pasted.length;

    recordHistory(latestValue, safeStart, safeEnd, 'discrete');
    lastSelectionRef.current = { start: nextCaret, end: nextCaret };
    onChange(nextVal);
    setAcOpen(false);

    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      if (wasFocused) {
        el.focus({ preventScroll: true });
      }
      el.setSelectionRange(nextCaret, nextCaret);
      updateCursorMeta(el);
      handleScroll();
    });

    return 'ok';
  }, [onChange, recordHistory, updateCursorMeta, handleScroll]);

  const deleteTab = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    const wasFocused = document.activeElement === ta;
    const value = ta.value;
    const rawStart = wasFocused ? (ta.selectionStart ?? 0) : lastSelectionRef.current.start;
    const rawEnd = wasFocused ? (ta.selectionEnd ?? rawStart) : lastSelectionRef.current.end;
    const selStart = Math.max(0, Math.min(value.length, Math.min(rawStart, rawEnd)));
    const selEnd = Math.max(selStart, Math.min(value.length, Math.max(rawStart, rawEnd)));

    // If single caret is right after inline tab/spaces (with code before it on the line), remove those spaces
    if (selStart === selEnd && selStart > 0) {
      const lineStart = value.lastIndexOf('\n', selStart - 1) + 1;
      const beforeCaretOnLine = value.slice(lineStart, selStart);
      const trailingMatch = /(\t| {1,4})$/.exec(beforeCaretOnLine);
      if (
        trailingMatch &&
        /\S/.test(beforeCaretOnLine.slice(0, beforeCaretOnLine.length - trailingMatch[0].length))
      ) {
        const removeLen = trailingMatch[0].length;
        const nextVal = value.slice(0, selStart - removeLen) + value.slice(selStart);
        const nextCaret = selStart - removeLen;
        recordHistory(value, selStart, selEnd, 'discrete');
        lastSelectionRef.current = { start: nextCaret, end: nextCaret };
        onChange(nextVal);
        setAcOpen(false);
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (!el) return;
          if (wasFocused) el.focus({ preventScroll: true });
          el.setSelectionRange(nextCaret, nextCaret);
          updateCursorMeta(el);
          handleScroll();
        });
        return;
      }
    }

    // Outdent all selected lines (or current line)
    const allLines = value.split('\n');
    const lineStarts: number[] = [];
    let offset = 0;
    for (const ln of allLines) {
      lineStarts.push(offset);
      offset += ln.length + 1;
    }

    const findLineIdx = (pos: number) => {
      for (let i = lineStarts.length - 1; i >= 0; i--) {
        if (pos >= lineStarts[i]) return i;
      }
      return 0;
    };

    const startLineIdx = findLineIdx(selStart);
    let endLineIdx = findLineIdx(selEnd);
    if (selEnd > selStart && value[selEnd - 1] === '\n' && endLineIdx > startLineIdx) {
      endLineIdx -= 1;
    }

    let changed = false;
    const removedCounts = new Map<number, number>();
    for (let i = startLineIdx; i <= endLineIdx; i++) {
      const orig = allLines[i];
      let removeCount = 0;
      if (orig.startsWith('\t')) {
        removeCount = 1;
      } else {
        const m = /^( {1,4})/.exec(orig);
        if (m) removeCount = m[1].length;
      }
      if (removeCount > 0) {
        allLines[i] = orig.slice(removeCount);
        removedCounts.set(i, removeCount);
        changed = true;
      } else {
        removedCounts.set(i, 0);
      }
    }

    if (!changed) return;

    let totalRemoved = 0;
    for (let i = startLineIdx; i <= endLineIdx; i++) {
      totalRemoved += removedCounts.get(i) ?? 0;
    }
    const firstRemoved = removedCounts.get(startLineIdx) ?? 0;
    const newStart = Math.max(lineStarts[startLineIdx], selStart - firstRemoved);
    const newEnd =
      selStart === selEnd
        ? newStart
        : Math.max(newStart, selEnd - totalRemoved);

    const nextVal = allLines.join('\n');
    recordHistory(value, selStart, selEnd, 'discrete');
    lastSelectionRef.current = { start: newStart, end: newEnd };
    onChange(nextVal);
    setAcOpen(false);

    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      if (wasFocused) el.focus({ preventScroll: true });
      el.setSelectionRange(newStart, newEnd);
      updateCursorMeta(el);
      handleScroll();
    });
  }, [onChange, recordHistory, updateCursorMeta, handleScroll]);

  const toggleLineComments = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    const wasFocused = document.activeElement === ta;
    const value = ta.value;
    const rawStart = wasFocused ? (ta.selectionStart ?? 0) : lastSelectionRef.current.start;
    const rawEnd = wasFocused ? (ta.selectionEnd ?? rawStart) : lastSelectionRef.current.end;
    const selStart = Math.max(0, Math.min(value.length, Math.min(rawStart, rawEnd)));
    const selEnd = Math.max(selStart, Math.min(value.length, Math.max(rawStart, rawEnd)));

    const allLines = value.split('\n');
    const lineStarts: number[] = [];
    let offset = 0;
    for (const ln of allLines) {
      lineStarts.push(offset);
      offset += ln.length + 1;
    }

    const findLineIdx = (pos: number) => {
      for (let i = lineStarts.length - 1; i >= 0; i--) {
        if (pos >= lineStarts[i]) return i;
      }
      return 0;
    };

    const startLineIdx = findLineIdx(selStart);
    let endLineIdx = findLineIdx(selEnd);
    if (selEnd > selStart && value[selEnd - 1] === '\n' && endLineIdx > startLineIdx) {
      endLineIdx -= 1;
    }

    const slice = allLines.slice(startLineIdx, endLineIdx + 1);
    const nonEmpty = slice.filter((l) => l.trim().length > 0);
    const shouldUncomment =
      nonEmpty.length > 0 && nonEmpty.every((l) => /^\s*;/.test(l));

    const deltas = new Map<number, number>();

    if (shouldUncomment) {
      for (let i = startLineIdx; i <= endLineIdx; i++) {
        const orig = allLines[i];
        const next = orig.replace(/^(\s*); ?/, '$1');
        allLines[i] = next;
        deltas.set(i, next.length - orig.length);
      }
    } else {
      const minIndent =
        nonEmpty.length > 0
          ? Math.min(...nonEmpty.map((l) => (/^\s*/.exec(l)?.[0].length ?? 0)))
          : 0;

      for (let i = startLineIdx; i <= endLineIdx; i++) {
        const orig = allLines[i];
        if (orig.trim().length === 0 && startLineIdx !== endLineIdx) {
          deltas.set(i, 0);
          continue;
        }
        const pad = Math.min(minIndent, orig.length);
        const next = orig.slice(0, pad) + '; ' + orig.slice(pad);
        allLines[i] = next;
        deltas.set(i, 2);
      }
    }

    let totalDeltaBeforeEnd = 0;
    for (let i = startLineIdx; i <= endLineIdx; i++) {
      totalDeltaBeforeEnd += deltas.get(i) ?? 0;
    }
    const firstDelta = deltas.get(startLineIdx) ?? 0;
    const newStart = Math.max(lineStarts[startLineIdx], selStart + firstDelta);
    const newEnd =
      selStart === selEnd
        ? newStart
        : Math.max(newStart, selEnd + totalDeltaBeforeEnd);

    const nextContent = allLines.join('\n');
    recordHistory(value, selStart, selEnd, 'discrete');
    lastSelectionRef.current = { start: newStart, end: newEnd };
    onChange(nextContent);
    setAcOpen(false);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      if (wasFocused) el.focus({ preventScroll: true });
      el.setSelectionRange(newStart, newEnd);
      updateCursorMeta(el);
      handleScroll();
    });
  }, [onChange, recordHistory, updateCursorMeta, handleScroll]);

  useEffect(() => {
    if (!keypadActionsRef) return;
    keypadActionsRef.current = {
      insertText: insertTextAtCursor,
      copySelection,
      pasteAtCursor,
      deleteTab,
      toggleCommentBlock: toggleLineComments,
      undo: performUndo,
      redo: performRedo,
    };
    return () => {
      keypadActionsRef.current = null;
    };
  }, [
    keypadActionsRef,
    insertTextAtCursor,
    copySelection,
    pasteAtCursor,
    deleteTab,
    toggleLineComments,
    performUndo,
    performRedo,
  ]);

  const triggerAutocomplete = (ta: HTMLTextAreaElement, force = false) => {
    if (isPlainTextFile) {
      setAcOpen(false);
      return;
    }
    const pos = ta.selectionStart;
    const text = ta.value;
    const lineStart = text.lastIndexOf('\n', pos - 1) + 1;
    const linePrefix = text.slice(lineStart, pos);

    if (isBasicFile) {
      // Do not autocomplete inside BASIC REM comments or inside unclosed "..." strings
      if (/(?:^|[\s:0-9])REM(?:\s|$)/i.test(linePrefix)) {
        setAcOpen(false);
        return;
      }
      const quoteCount = (linePrefix.match(/"/g) || []).length;
      if (quoteCount % 2 === 1) {
        setAcOpen(false);
        return;
      }

      const globalSymbolItems: AutocompleteItem[] = projectSymbols
        .filter((s) => !s.name.startsWith('.'))
        .map((s) => ({
          label: `@${s.name}`,
          insertText: `@${s.name}`,
          kind: s.kind,
          detail: `${s.kind === 'constant' ? 'Константа' : 'Метка'} (${s.filePath})`,
        }));

      // Dedicated @label completion (triggers immediately on "@" too)
      const atMatch = /@([A-Za-z_.][A-Za-z0-9_.]*)?$/.exec(linePrefix);
      if (atMatch) {
        const prefix = atMatch[1] ?? '';
        const up = prefix.toUpperCase();
        const start = pos - atMatch[0].length;
        const seen = new Set<string>();
        const matches = globalSymbolItems.filter((item) => {
          const symName = item.label.slice(1).toUpperCase();
          if (seen.has(symName)) return false;
          seen.add(symName);
          if (!up) return true;
          return symName.startsWith(up) || symName.includes(up);
        });
        matches.sort((a, b) => {
          const aUp = a.label.slice(1).toUpperCase();
          const bUp = b.label.slice(1).toUpperCase();
          const aStarts = aUp.startsWith(up) ? 0 : 1;
          const bStarts = bUp.startsWith(up) ? 0 : 1;
          if (aStarts !== bStarts) return aStarts - bStarts;
          return a.label.length - b.label.length;
        });

        if (
          matches.length === 0 ||
          (matches.length === 1 && matches[0].label.slice(1).toUpperCase() === up && !force)
        ) {
          setAcOpen(false);
          return;
        }
        const nextItems = matches.slice(0, 12);
        setAcRange({ start, end: pos });
        setAcItems(nextItems);
        setAcIndex(0);
        setAcPos(computePopupPosition(ta, pos, nextItems.length));
        setAcOpen(true);
        return;
      }

      // Word prefix in BASIC: BASIC commands + ASM labels (NO Z80 opcodes/directives/registers)
      const wordMatch = /([A-Za-z_][A-Za-z0-9_$]*)$/.exec(linePrefix);
      if (!wordMatch && !force) {
        setAcOpen(false);
        return;
      }
      const prefix = wordMatch ? wordMatch[1] : '';
      if (prefix.length < 1 && !force) {
        setAcOpen(false);
        return;
      }

      const start = pos - prefix.length;
      const up = prefix.toUpperCase();
      const pool = [...BASIC_AUTOCOMPLETE_ITEMS, ...globalSymbolItems];
      const seen = new Set<string>();
      const matches = pool.filter((item) => {
        const k = `${item.kind}:${item.label.toUpperCase()}`;
        if (seen.has(k)) return false;
        seen.add(k);
        if (!up) return true;
        const raw = item.label.startsWith('@') ? item.label.slice(1).toUpperCase() : item.label.toUpperCase();
        return raw.startsWith(up) || raw.includes(up);
      });

      matches.sort((a, b) => {
        const aRaw = a.label.startsWith('@') ? a.label.slice(1).toUpperCase() : a.label.toUpperCase();
        const bRaw = b.label.startsWith('@') ? b.label.slice(1).toUpperCase() : b.label.toUpperCase();
        const aStarts = aRaw.startsWith(up) ? 0 : 1;
        const bStarts = bRaw.startsWith(up) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return a.label.length - b.label.length;
      });

      if (matches.length === 0 || (matches.length === 1 && matches[0].label.toUpperCase() === up && !force)) {
        setAcOpen(false);
        return;
      }

      const nextItems = matches.slice(0, 10);
      setAcRange({ start, end: pos });
      setAcItems(nextItems);
      setAcIndex(0);
      setAcPos(computePopupPosition(ta, pos, nextItems.length));
      setAcOpen(true);
      return;
    }

    // ASM mode: do not show autocomplete inside comments
    if (linePrefix.includes(';')) {
      setAcOpen(false);
      return;
    }

    // Check INCLUDE "..."
    const incMatch = /\bINCLUDE\s+["']([^"']*)$/i.exec(linePrefix);
    if (incMatch) {
      const typed = incMatch[1].toLowerCase();
      const start = pos - incMatch[1].length;
      const fileItems: AutocompleteItem[] = allFilePaths
        .filter((p) => p !== filePath && p.toLowerCase().includes(typed))
        .map((p) => ({
          label: p,
          kind: 'file',
          detail: 'Подключить файл проекта',
        }));
      if (fileItems.length > 0) {
        const nextItems = fileItems.slice(0, 10);
        setAcRange({ start, end: pos });
        setAcItems(nextItems);
        setAcIndex(0);
        setAcPos(computePopupPosition(ta, pos, nextItems.length));
        setAcOpen(true);
        return;
      }
    }

    // Word prefix
    const wordMatch = /([A-Za-z_.][A-Za-z0-9_.]*)$/.exec(linePrefix);
    if (!wordMatch && !force) {
      setAcOpen(false);
      return;
    }

    const prefix = wordMatch ? wordMatch[1] : '';
    if (prefix.length < 1 && !force) {
      setAcOpen(false);
      return;
    }

    const start = pos - prefix.length;
    const up = prefix.toUpperCase();

    const symbolItems: AutocompleteItem[] = projectSymbols.map((s) => ({
      label: s.name,
      kind: s.kind,
      detail: `${s.kind === 'constant' ? 'Константа' : 'Метка'} (${s.filePath})`,
    }));

    const pool = [...Z80_INSTRUCTIONS, ...Z80_DIRECTIVES, ...Z80_REGISTERS, ...symbolItems];
    const seen = new Set<string>();
    const matches = pool.filter((item) => {
      const k = `${item.kind}:${item.label.toUpperCase()}`;
      if (seen.has(k)) return false;
      seen.add(k);
      if (!up) return true;
      return item.label.toUpperCase().startsWith(up) || item.label.toUpperCase().includes(up);
    });

    // Prioritize exact prefix matches first
    matches.sort((a, b) => {
      const aStarts = a.label.toUpperCase().startsWith(up) ? 0 : 1;
      const bStarts = b.label.toUpperCase().startsWith(up) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      return a.label.length - b.label.length;
    });

    if (matches.length === 0 || (matches.length === 1 && matches[0].label.toUpperCase() === up && !force)) {
      setAcOpen(false);
      return;
    }

    const nextItems = matches.slice(0, 10);
    setAcRange({ start, end: pos });
    setAcItems(nextItems);
    setAcIndex(0);
    setAcPos(computePopupPosition(ta, pos, nextItems.length));
    setAcOpen(true);
  };

  useLayoutEffect(() => {
    if (!acOpen || acItems.length === 0) return;
    const syncPos = () => {
      const ta = textareaRef.current;
      if (!ta) return;
      const next = computePopupPosition(ta, acRange.end, acItems.length);
      setAcPos((prev) =>
        Math.abs(prev.top - next.top) > 0.5 ||
        Math.abs(prev.left - next.left) > 0.5 ||
        prev.maxHeight !== next.maxHeight
          ? next
          : prev
      );
    };
    syncPos();
    window.addEventListener('resize', syncPos);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncPos);
    vv?.addEventListener('scroll', syncPos);
    return () => {
      window.removeEventListener('resize', syncPos);
      vv?.removeEventListener('resize', syncPos);
      vv?.removeEventListener('scroll', syncPos);
    };
  }, [acOpen, acItems.length, acRange.end, acWidth, computePopupPosition]);

  useLayoutEffect(() => {
    if (!acOpen || acItems.length === 0) return;
    const listEl = acListRef.current;
    const itemEl = acItemRefs.current[acIndex];
    if (!listEl || !itemEl) return;

    if (acIndex === 0) {
      listEl.scrollTop = 0;
      return;
    }
    if (acIndex === acItems.length - 1) {
      listEl.scrollTop = Math.max(0, listEl.scrollHeight - listEl.clientHeight);
      return;
    }

    const listRect = listEl.getBoundingClientRect();
    const itemRect = itemEl.getBoundingClientRect();
    if (itemRect.top < listRect.top) {
      listEl.scrollTop += itemRect.top - listRect.top;
    } else if (itemRect.bottom > listRect.bottom) {
      listEl.scrollTop += itemRect.bottom - listRect.bottom;
    }
  }, [acOpen, acIndex, acItems]);

  const acceptAutocomplete = (item: AutocompleteItem) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const insert = item.insertText ?? item.label;
    const nextVal = content.slice(0, acRange.start) + insert + content.slice(acRange.end);
    recordHistory(content, acRange.end, acRange.end, 'discrete');
    onChange(nextVal);
    setAcOpen(false);
    const newCaret = acRange.start + insert.length;
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(newCaret, newCaret);
        updateCursorMeta(textareaRef.current);
      }
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget;

    // Undo / Redo (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl/Cmd+Y)
    if ((e.metaKey || e.ctrlKey) && !e.altKey) {
      const lowerKey = e.key.toLowerCase();
      if (e.code === 'KeyZ' || lowerKey === 'z') {
        e.preventDefault();
        if (e.shiftKey) performRedo();
        else performUndo();
        return;
      }
      if (e.code === 'KeyY' || lowerKey === 'y') {
        e.preventDefault();
        performRedo();
        return;
      }
    }

    // Command+/ (Mac) or Ctrl+/ (Win/Linux) toggles ; comments
    if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.code === 'Slash' || e.key === '/')) {
      e.preventDefault();
      toggleLineComments();
      return;
    }

    // Command/Ctrl + (+ / - / 0) for code zoom
    if ((e.metaKey || e.ctrlKey) && !e.altKey) {
      if (e.key === '+' || e.key === '=' || e.code === 'Equal' || e.code === 'NumpadAdd') {
        e.preventDefault();
        zoomIn();
        return;
      }
      if (e.key === '-' || e.key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        zoomOut();
        return;
      }
      if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') {
        e.preventDefault();
        zoomReset();
        return;
      }
    }

    // Ctrl+Space opens autocomplete manually
    if ((e.ctrlKey || e.metaKey) && e.code === 'Space') {
      e.preventDefault();
      triggerAutocomplete(ta, true);
      return;
    }

    if (acOpen && acItems.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setAcIndex((prev) => (prev + 1) % acItems.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setAcIndex((prev) => (prev - 1 + acItems.length) % acItems.length);
        return;
      }
      if (e.key === 'Tab' || e.key === 'Enter') {
        e.preventDefault();
        acceptAutocomplete(acItems[acIndex]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setAcOpen(false);
        return;
      }
    }

    // Preserve leading indentation on Enter, and indent after labels (label:, label.:, .local:)
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const value = ta.value;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const beforeCursorOnLine = value.slice(lineStart, start);
      const indent = getEnterAutoIndent(beforeCursorOnLine, isPlainTextFile || isBasicFile);
      const insertion = '\n' + indent;
      const nextVal = value.slice(0, start) + insertion + value.slice(end);
      const nextCaret = start + insertion.length;

      recordHistory(value, start, end, 'discrete');
      onChange(nextVal);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.setSelectionRange(nextCaret, nextCaret);
        ensureCaretVisible(el, nextCaret);
        updateCursorMeta(el);
        handleScroll();
      });
      return;
    }

    // Tab indentation / Shift+Tab outdent when autocomplete is closed
    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) {
        deleteTab();
        return;
      }
      const value = ta.value;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const spaces = '    ';
      const nextVal = value.slice(0, start) + spaces + value.slice(end);
      recordHistory(value, start, end, 'discrete');
      onChange(nextVal);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.setSelectionRange(start + spaces.length, start + spaces.length);
          updateCursorMeta(el);
          handleScroll();
        }
      });
    }
  };

  const kindBadge: Record<AutocompleteItem['kind'], { text: string; cls: string }> = {
    instruction: { text: 'OP', cls: 'text-sky-400' },
    directive: { text: 'DIR', cls: 'text-rose-400' },
    register: { text: 'REG', cls: 'text-orange-400' },
    label: { text: 'LBL', cls: 'text-violet-300' },
    constant: { text: 'EQU', cls: 'text-emerald-300' },
    file: { text: 'FILE', cls: 'text-amber-300' },
    basic: { text: 'BAS', cls: 'text-fuchsia-400' },
  };

  return (
    <div className="relative flex h-full flex-col bg-[#0B0E14]">
      <div ref={editorSurfaceRef} className="relative flex flex-1 overflow-hidden">
        {/* Line number & breakpoint gutter */}
        <div
          ref={gutterRef}
          style={{ width: `${gutterWidth}px` }}
          className="relative shrink-0 overflow-hidden border-r border-[#232A3B] bg-[#0F131C] select-none"
        >
          <div
            ref={gutterContentRef}
            className="py-3"
            style={{
              transform: `translate3d(0, ${-(fastScroll ? scrollPosRef.current.top : scrollTop)}px, 0)`,
            }}
          >
            {lines.map((_, idx) => {
              const lineNum = idx + 1;
              const hasBp = bpLines.has(lineNum);
              const isExec = activeDebugLine === lineNum;
              const diag = diagByLine.get(lineNum);

              return (
                <div
                  key={lineNum}
                  onClick={() => onToggleBreakpoint(filePath, lineNum)}
                  title={
                    diag
                      ? `Ошибка: ${diag.message}`
                      : hasBp
                        ? `Убрать точку останова (строка ${lineNum})`
                        : `Поставить точку останова (строка ${lineNum})`
                  }
                  className={`group flex cursor-pointer items-center justify-between px-2 font-mono tabular-nums transition-colors ${
                    isExec
                      ? 'bg-sky-500/20 text-sky-200'
                      : diag
                        ? 'bg-rose-500/15 text-rose-300'
                        : 'text-slate-500 hover:bg-white/[0.04] hover:text-slate-300'
                  }`}
                  style={{
                    height: `${lineHeight}px`,
                    lineHeight: `${lineHeight}px`,
                    fontSize: `${gutterFontSize}px`,
                  }}
                >
                  <span className="flex w-3.5 items-center justify-center">
                    {hasBp && isExec ? (
                      <span
                        className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-rose-500/20 font-bold text-rose-500 ring-1 ring-rose-500/60 leading-none"
                        style={{ fontSize: `${Math.max(8, gutterFontSize - 2)}px` }}
                      >
                        ▶
                      </span>
                    ) : hasBp ? (
                      <span className="h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-rose-500/30" />
                    ) : isExec ? (
                      <span className="font-bold text-sky-400">▶</span>
                    ) : (
                      <span className="h-2 w-2 rounded-full bg-rose-500/0 transition-colors group-hover:bg-rose-500/40" />
                    )}
                  </span>
                  <span>{lineNum}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Code surface: synchronized highlight layer + editable textarea */}
        <div className="asm-editor-surface relative flex-1 overflow-hidden">
          {/* Active line & error row background */}
          <div
            className="pointer-events-none absolute inset-0 overflow-hidden"
          >
            <div
              ref={rowBgContentRef}
              className="py-3"
              style={{
                transform: `translate3d(0, ${-(fastScroll ? scrollPosRef.current.top : scrollTop)}px, 0)`,
              }}
            >
              {lines.map((_, idx) => {
                const lineNum = idx + 1;
                const isExec = activeDebugLine === lineNum;
                const diag = diagByLine.get(lineNum);
                const isCur = cursorLine === lineNum;
                if (!isExec && !diag && !isCur) {
                  return <div key={lineNum} style={{ height: `${lineHeight}px` }} />;
                }
                return (
                  <div
                    key={lineNum}
                    className={
                      isExec
                        ? 'bg-sky-500/15 border-y border-sky-400/25'
                        : diag
                          ? 'bg-rose-500/10'
                          : 'bg-white/[0.025]'
                    }
                    style={{ height: `${lineHeight}px` }}
                  />
                );
              })}
            </div>
          </div>

          {/* Hidden monospace character width probe */}
          <span
            ref={charMeasureRef}
            aria-hidden="true"
            className="code-highlight-layer pointer-events-none invisible absolute"
            style={{ fontSize: `${fontSize}px`, fontWeight: codeFontWeight }}
          >
            0000000000
          </span>

          {/* Highlighted <pre> overlay */}
          <div
            ref={highlightRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden"
          >
            <div
              ref={highlightContentRef}
              className="code-highlight-layer relative whitespace-pre"
              style={{
                padding: '12px',
                fontSize: `${fontSize}px`,
                lineHeight: `${lineHeight}px`,
                fontWeight: codeFontWeight,
                tabSize: 4,
                transform: `translate3d(${-(fastScroll ? scrollPosRef.current.left : scrollLeft)}px, ${-(fastScroll ? scrollPosRef.current.top : scrollTop)}px, 0)`,
              }}
            >
              {activeDebugLine !== null &&
                activeDebugRange &&
                activeDebugRange.colEnd > activeDebugRange.colStart && (() => {
                  const targetLineText = lines[activeDebugLine - 1] ?? '';
                  const toVisualCol = (col: number) => {
                    const clamped = Math.max(0, Math.min(targetLineText.length, col));
                    let v = 0;
                    for (let k = 0; k < clamped; k++) {
                      v += targetLineText[k] === '\t' ? 4 - (v % 4) : 1;
                    }
                    return v;
                  };
                  const vStart = toVisualCol(activeDebugRange.colStart);
                  const vEnd = toVisualCol(activeDebugRange.colEnd);
                  const cw = measuredCharWidth ?? fallbackCharWidth;
                  return (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute rounded-[2px] bg-fuchsia-500/25 shadow-[inset_0_-2px_0_0_rgba(232,121,249,0.9)]"
                      style={{
                        top: `${12 + (activeDebugLine - 1) * lineHeight}px`,
                        left: `${12 + vStart * cw}px`,
                        width: `${Math.max(cw, (vEnd - vStart) * cw)}px`,
                        height: `${lineHeight}px`,
                      }}
                    />
                  );
                })()}
              {fastScroll && memoizedRenderedLines
                ? hoverLink
                  ? memoizedRenderedLines.map((rendered, idx) => {
                      if (idx !== hoverLink.lineIdx) return rendered;
                      const line = lines[idx] ?? '';
                      const before = line.slice(0, hoverLink.startCol);
                      const mid = line.slice(hoverLink.startCol, hoverLink.endCol);
                      const after = line.slice(hoverLink.endCol);
                      const hl = isBasicFile ? renderHighlightedBasicLine : renderHighlightedLine;
                      return (
                        <div
                          key={idx}
                          style={{ height: `${lineHeight}px`, lineHeight: `${lineHeight}px` }}
                        >
                          {before && hl(before)}
                          <span className="underline decoration-sky-400 decoration-2 underline-offset-2 text-sky-300">
                            {mid}
                          </span>
                          {after && hl(after)}
                        </div>
                      );
                    })
                  : memoizedRenderedLines
                : lines.map((line, idx) => {
                    if (isPlainTextFile) {
                      return (
                        <div
                          key={idx}
                          style={{ height: `${lineHeight}px`, lineHeight: `${lineHeight}px` }}
                        >
                          <span className="text-slate-100">{line.length > 0 ? line : ' '}</span>
                        </div>
                      );
                    }
                    const hl = isBasicFile ? renderHighlightedBasicLine : renderHighlightedLine;
                    if (hoverLink && hoverLink.lineIdx === idx) {
                      const before = line.slice(0, hoverLink.startCol);
                      const mid = line.slice(hoverLink.startCol, hoverLink.endCol);
                      const after = line.slice(hoverLink.endCol);
                      return (
                        <div
                          key={idx}
                          style={{ height: `${lineHeight}px`, lineHeight: `${lineHeight}px` }}
                        >
                          {before && hl(before)}
                          <span className="underline decoration-sky-400 decoration-2 underline-offset-2 text-sky-300">
                            {mid}
                          </span>
                          {after && hl(after)}
                        </div>
                      );
                    }
                    return (
                      <div
                        key={idx}
                        style={{ height: `${lineHeight}px`, lineHeight: `${lineHeight}px` }}
                      >
                        {hl(line)}
                      </div>
                    );
                  })}
            </div>
          </div>

          {/* Editable transparent <textarea> */}
          <textarea
            ref={textareaRef}
            value={content}
            onChange={(e) => {
              const nativeEv = e.nativeEvent as InputEvent | undefined;
              const inputType = nativeEv?.inputType;
              const ta = e.target;
              let nextValue = ta.value;
              const pos = ta.selectionStart ?? nextValue.length;

              // Android/IME soft-keyboard Enter fallback when keydown returns Unidentified
              if (
                inputType !== 'insertFromPaste' &&
                nextValue.length === content.length + 1 &&
                pos > 0 &&
                nextValue[pos - 1] === '\n' &&
                nextValue === content.slice(0, pos - 1) + '\n' + content.slice(pos - 1)
              ) {
                const prevLineStart = nextValue.lastIndexOf('\n', pos - 2) + 1;
                const prevLine = nextValue.slice(prevLineStart, pos - 1);
                const autoIndent = getEnterAutoIndent(prevLine, isPlainTextFile || isBasicFile);
                if (autoIndent.length > 0) {
                  nextValue = nextValue.slice(0, pos) + autoIndent + nextValue.slice(pos);
                  const nextCaret = pos + autoIndent.length;
                  recordHistory(content, lastSelectionRef.current.start, lastSelectionRef.current.end, 'discrete');
                  lastSelectionRef.current = { start: nextCaret, end: nextCaret };
                  onChange(nextValue);
                  requestAnimationFrame(() => {
                    const el = textareaRef.current;
                    if (!el) return;
                    el.setSelectionRange(nextCaret, nextCaret);
                    ensureCaretVisible(el, nextCaret);
                    updateCursorMeta(el);
                    handleScroll();
                  });
                  return;
                }
                requestAnimationFrame(() => {
                  const el = textareaRef.current;
                  if (!el) return;
                  ensureCaretVisible(el, pos);
                  handleScroll();
                });
              }

              const prevSel = lastSelectionRef.current;
              const isPasteOrDrop =
                inputType === 'insertFromPaste' || inputType === 'insertFromDrop';
              const isDelete =
                (inputType ? inputType.startsWith('delete') : false) ||
                nextValue.length < content.length;
              const deltaLen = nextValue.length - content.length;
              if (isPasteOrDrop) {
                recordHistory(content, prevSel.start, prevSel.end, 'discrete');
              } else if (isDelete) {
                const simpleDelete = content.length - nextValue.length <= 2;
                recordHistory(content, prevSel.start, prevSel.end, simpleDelete ? 'delete' : 'discrete');
              } else if (deltaLen === 1) {
                const insertedCh = pos > 0 ? nextValue[pos - 1] : '';
                const isBoundary = insertedCh === '\n' || insertedCh === ' ' || insertedCh === '\t';
                recordHistory(content, prevSel.start, prevSel.end, 'typing', isBoundary);
              } else if (nextValue !== content) {
                recordHistory(content, prevSel.start, prevSel.end, 'discrete');
              }

              onChange(nextValue);
              updateCursorMeta(ta);
              triggerAutocomplete(ta, false);
              handleScroll();
            }}
            onMouseMove={(e) => {
              if (e.metaKey || e.ctrlKey) {
                setModKeyHeld(true);
                setHoverLink(resolveLinkAtPoint(e.clientX, e.clientY));
              } else if (hoverLink) {
                setHoverLink(null);
              }
            }}
            onMouseLeave={() => setHoverLink(null)}
            onMouseDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && onJumpToSource) {
                const target = resolveLinkAtPoint(e.clientX, e.clientY);
                if (target) {
                  e.preventDefault();
                  setAcOpen(false);
                  setHoverLink(null);
                  onJumpToSource(target.targetFilePath, target.targetLine);
                }
              }
            }}
            onClick={(e) => {
              updateCursorMeta(e.currentTarget);
              handleScroll();
              setAcOpen(false);
            }}
            onFocus={(e) => {
              updateCursorMeta(e.currentTarget);
            }}
            onSelect={(e) => {
              updateCursorMeta(e.currentTarget);
            }}
            onKeyUp={(e) => {
              updateCursorMeta(e.currentTarget);
              handleScroll();
            }}
            onKeyDown={handleKeyDown}
            onScroll={handleScroll}
            onBlur={() => {
              // Delay closing slightly so clicks on popup items register
              setTimeout(() => {
                if (!isResizingAcRef.current) {
                  setAcOpen(false);
                }
              }, 150);
            }}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            wrap="off"
            className={`code-input relative z-10 m-0 box-border h-full w-full resize-none overflow-auto border-0 bg-transparent text-transparent caret-sky-400 outline-none whitespace-pre ${
              modKeyHeld && hoverLink ? 'cursor-pointer' : ''
            }`}
            style={{
              padding: '12px',
              fontSize: `${fontSize}px`,
              lineHeight: `${lineHeight}px`,
              fontWeight: codeFontWeight,
              tabSize: 4,
            }}
          />

          {/* Autocomplete Popup */}
          {acOpen && acItems.length > 0 && (
            <div
              ref={acPopupRef}
              className="fixed z-50 flex max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-md border border-[#2C354A] bg-[#141925] shadow-xl"
              style={{
                top: `${acPos.top}px`,
                left: `${acPos.left}px`,
                width: `${acWidth}px`,
                maxHeight: `${acPos.maxHeight}px`,
              }}
            >
              <div ref={acListRef} className="min-h-0 flex-1 max-h-52 overflow-y-auto py-1">
                {acItems.map((item, idx) => {
                  const selected = idx === acIndex;
                  const badge = kindBadge[item.kind];
                  return (
                    <button
                      key={`${item.kind}-${item.label}`}
                      ref={(el) => {
                        acItemRefs.current[idx] = el;
                      }}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        acceptAutocomplete(item);
                      }}
                      className={`flex w-full items-center justify-between gap-3 px-2.5 py-1.5 text-left text-xs transition-colors ${
                        selected ? 'bg-sky-500/20 text-slate-100' : 'text-slate-300 hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="flex max-w-[52%] shrink-0 items-center gap-2">
                        <span className={`w-7 shrink-0 font-mono text-[10px] font-semibold ${badge.cls}`}>
                          {badge.text}
                        </span>
                        <span className="truncate font-mono font-medium">{item.label}</span>
                      </div>
                      <span className="min-w-0 truncate text-right text-[11px] text-slate-400">
                        {item.detail}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#232A3B] bg-[#0F131C] pl-2.5 pr-1 py-1 text-[10px] text-slate-500">
                <span className="truncate">Tab / Enter — вставить · Esc — закрыть</span>
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onDoubleClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setAcWidth(DEFAULT_AC_WIDTH);
                  }}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    isResizingAcRef.current = true;
                    const startX = e.clientX;
                    const startW =
                      acPopupRef.current?.getBoundingClientRect().width ?? acWidthRef.current;

                    const onMove = (ev: PointerEvent) => {
                      const nextW = Math.min(
                        MAX_AC_WIDTH,
                        Math.max(MIN_AC_WIDTH, Math.round(startW + (ev.clientX - startX)))
                      );
                      setAcWidth(nextW);
                    };

                    const onUp = () => {
                      window.removeEventListener('pointermove', onMove);
                      window.removeEventListener('pointerup', onUp);
                      window.removeEventListener('pointercancel', onUp);
                      isResizingAcRef.current = false;
                      const ta = textareaRef.current;
                      if (ta && document.activeElement !== ta) {
                        ta.focus({ preventScroll: true });
                        ta.setSelectionRange(
                          lastSelectionRef.current.start,
                          lastSelectionRef.current.end
                        );
                      }
                    };

                    window.addEventListener('pointermove', onMove);
                    window.addEventListener('pointerup', onUp);
                    window.addEventListener('pointercancel', onUp);
                  }}
                  aria-label="Изменить ширину окна подсказки"
                  title="Потяните, чтобы изменить ширину (двойной клик — сбросить)"
                  className="flex h-4 w-5 shrink-0 cursor-ew-resize items-end justify-end rounded p-0.5 text-slate-400 transition-colors hover:text-sky-300 touch-none select-none"
                >
                  <svg
                    viewBox="0 0 12 12"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    aria-hidden="true"
                    className="h-3 w-3"
                  >
                    <path d="M10.5 3.5L3.5 10.5" />
                    <path d="M10.5 7.5L7.5 10.5" />
                  </svg>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Clean subtle editor status bar (cursor + code zoom controls) */}
      <div className="flex items-center justify-between gap-2 border-t border-[#232A3B] bg-[#0F131C] px-3 py-1 text-[11px] text-slate-400 font-mono tabular-nums">
        <div className="flex min-w-0 items-center gap-3">
          <span className="shrink-0">
            Ln {cursorLine}, Col {cursorCol}
          </span>
          {activeDebugLine !== null && (
            <span className="shrink-0 text-sky-400">
              Paused at ln {activeDebugLine}
              {activeDebugRange?.label ? ` · ${activeDebugRange.label}` : ''}
            </span>
          )}
          {hoverLink && (
            <span className="truncate text-sky-300">→ {hoverLink.label}</span>
          )}
        </div>

        <div ref={renumberPopoverRef} className="relative flex shrink-0 items-center gap-0.5">
          {isBasicFile && (
            <>
              <button
                type="button"
                onClick={() => {
                  setRenumberError(null);
                  setRenumberOpen((v) => !v);
                }}
                aria-expanded={renumberOpen}
                aria-label="Перенумеровать строки BASIC"
                title="Перенумеровать строки BASIC (10, 20… или 1, 2…)"
                className={`flex h-5 items-center gap-1 rounded px-1.5 text-[11px] font-sans transition-colors whitespace-nowrap cursor-pointer ${
                  renumberOpen
                    ? 'bg-fuchsia-500/20 text-fuchsia-200'
                    : 'text-slate-300 hover:bg-white/[0.08] hover:text-fuchsia-300'
                }`}
              >
                <ListOrdered className="h-3.5 w-3.5 text-fuchsia-400" />
                <span>Нумерация</span>
              </button>
              <div className="mx-1 h-3.5 w-px bg-[#232A3B]" />

              {renumberOpen && (() => {
                const startVal = Number.parseInt(renumberStart, 10);
                const stepVal = Number.parseInt(renumberStep, 10);
                const validNums =
                  Number.isInteger(startVal) &&
                  startVal >= 1 &&
                  startVal <= 9999 &&
                  Number.isInteger(stepVal) &&
                  stepVal >= 1 &&
                  stepVal <= 9999;

                const applyRenumber = () => {
                  const s = Number.parseInt(renumberStart, 10);
                  const st = Number.parseInt(renumberStep, 10);
                  const res = renumberBasicSource(content, s, st);
                  if (!res.success) {
                    setRenumberError(res.error || 'Не удалось перенумеровать строки.');
                    return;
                  }
                  if (res.renumberedCount === 0) {
                    setRenumberOpen(false);
                    onNotify?.('info', 'В файле нет строк BASIC для перенумерации.', filePath);
                    return;
                  }
                  if (res.source !== content) {
                    recordHistory(
                      content,
                      lastSelectionRef.current.start,
                      lastSelectionRef.current.end,
                      'discrete'
                    );
                    onChange(res.source);
                    onNotify?.(
                      'success',
                      `Перенумерация BASIC: строк ${res.renumberedCount}, обновлено переходов ${res.updatedRefsCount} (старт ${s}, шаг ${st}).`,
                      filePath
                    );
                  } else {
                    onNotify?.(
                      'info',
                      `Нумерация уже соответствует шагу ${st} со строки ${s}.`,
                      filePath
                    );
                  }
                  for (const w of res.warnings) {
                    onNotify?.('warning', w, filePath);
                  }
                  setRenumberError(null);
                  setRenumberOpen(false);
                  requestAnimationFrame(() => {
                    textareaRef.current?.focus();
                  });
                };

                return (
                  <div
                    role="dialog"
                    aria-label="Перенумерация строк BASIC"
                    className="absolute bottom-full right-0 mb-1.5 z-50 w-64 rounded-md border border-[#2C354A] bg-[#141925] p-3 font-sans text-xs text-slate-200 shadow-2xl"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100">Перенумерация BASIC</span>
                      <button
                        type="button"
                        onClick={() => setRenumberOpen(false)}
                        aria-label="Закрыть"
                        className="rounded p-0.5 text-slate-400 hover:bg-white/[0.08] hover:text-slate-100 cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="mb-2.5 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setRenumberStart('1');
                          setRenumberStep('1');
                          setRenumberError(null);
                        }}
                        className={`flex-1 rounded border border-[#232A3B] px-2 py-1 text-[11px] font-mono transition-colors cursor-pointer ${
                          renumberStart === '1' && renumberStep === '1'
                            ? 'bg-fuchsia-500/20 text-fuchsia-200 border-fuchsia-500/40'
                            : 'bg-[#0B0E14] text-slate-300 hover:text-slate-100'
                        }`}
                      >
                        1, 2, 3…
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenumberStart('10');
                          setRenumberStep('10');
                          setRenumberError(null);
                        }}
                        className={`flex-1 rounded border border-[#232A3B] px-2 py-1 text-[11px] font-mono transition-colors cursor-pointer ${
                          renumberStart === '10' && renumberStep === '10'
                            ? 'bg-fuchsia-500/20 text-fuchsia-200 border-fuchsia-500/40'
                            : 'bg-[#0B0E14] text-slate-300 hover:text-slate-100'
                        }`}
                      >
                        10, 20, 30…
                      </button>
                    </div>

                    <div className="mb-2 grid grid-cols-2 gap-2">
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-slate-400">Начать с</span>
                        <input
                          ref={renumberStartInputRef}
                          type="number"
                          min={1}
                          max={9999}
                          value={renumberStart}
                          onChange={(e) => {
                            setRenumberStart(e.target.value);
                            setRenumberError(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              applyRenumber();
                            }
                          }}
                          className="w-full rounded border border-[#2C354A] bg-[#0B0E14] px-2 py-1 font-mono text-xs text-slate-100 outline-none focus:border-fuchsia-400"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-[11px] text-slate-400">Шаг</span>
                        <input
                          type="number"
                          min={1}
                          max={9999}
                          value={renumberStep}
                          onChange={(e) => {
                            setRenumberStep(e.target.value);
                            setRenumberError(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              applyRenumber();
                            }
                          }}
                          className="w-full rounded border border-[#2C354A] bg-[#0B0E14] px-2 py-1 font-mono text-xs text-slate-100 outline-none focus:border-fuchsia-400"
                        />
                      </label>
                    </div>

                    {validNums && (
                      <div className="mb-2 text-[11px] text-slate-400 font-mono">
                        Пример: {startVal}, {startVal + stepVal}, {startVal + stepVal * 2}…
                      </div>
                    )}

                    {renumberError && (
                      <div className="mb-2 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-[11px] leading-snug text-rose-300">
                        {renumberError}
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setRenumberOpen(false)}
                        className="rounded border border-[#232A3B] bg-[#0B0E14] px-2.5 py-1 text-[11px] text-slate-300 transition-colors hover:text-slate-100 cursor-pointer"
                      >
                        Отмена
                      </button>
                      <button
                        type="button"
                        onClick={applyRenumber}
                        className="rounded bg-sky-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 transition-colors hover:bg-sky-400 cursor-pointer"
                      >
                        Применить
                      </button>
                    </div>
                  </div>
                );
              })()}
            </>
          )}

          <button
            type="button"
            onClick={zoomOut}
            disabled={fontSize <= MIN_FONT_SIZE}
            title="Уменьшить шрифт (⌘ / Ctrl + -)"
            aria-label="Уменьшить масштаб кода"
            className="flex h-5 w-5 items-center justify-center rounded text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-slate-100 disabled:pointer-events-none disabled:opacity-35"
          >
            <Minus className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={zoomReset}
            title={`Сбросить размер шрифта (${DEFAULT_FONT_SIZE}px, ⌘ / Ctrl + 0)`}
            aria-label="Сбросить масштаб кода"
            className="rounded px-1.5 py-0.5 text-[11px] text-slate-300 transition-colors hover:bg-white/[0.08] hover:text-sky-300 whitespace-nowrap"
          >
            {fontSize}px
          </button>
          <button
            type="button"
            onClick={zoomIn}
            disabled={fontSize >= MAX_FONT_SIZE}
            title="Увеличить шрифт (⌘ / Ctrl + +)"
            aria-label="Увеличить масштаб кода"
            className="flex h-5 w-5 items-center justify-center rounded text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-slate-100 disabled:pointer-events-none disabled:opacity-35"
          >
            <Plus className="h-3 w-3" />
          </button>
        </div>
      </div>
    </div>
  );
};
