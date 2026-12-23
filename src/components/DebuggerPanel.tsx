import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Cpu,
  HardDrive,
  HelpCircle,
  Layers,
} from 'lucide-react';
import { CallFrame, CpuSnapshot } from '../types/ide';

interface DebuggerPanelProps {
  cpu: CpuSnapshot;
  prevCpu: CpuSnapshot | null;
  memory: Uint8Array;
  recentWrites: Map<number, number>;
  writeSeq: number;
  callStack: CallFrame[];
  entryPoint: number;
  onJumpToSource: (filePath: string, line: number) => void;
  currentInstructionText?: string;
  showLabels?: boolean;
}

type DebugTab = 'registers' | 'stack' | 'memory';

const hex2 = (v: number) => (v & 0xff).toString(16).toUpperCase().padStart(2, '0');
const hex4 = (v: number) => (v & 0xffff).toString(16).toUpperCase().padStart(4, '0');

const FLAG_DEFS = [
  { bit: 0x80, short: 'S', name: 'Sign (Знак)', desc: '1 — старший бит результата = 1 (отрицательное число)' },
  { bit: 0x40, short: 'Z', name: 'Zero (Ноль)', desc: '1 — результат операции равен нулю' },
  { bit: 0x10, short: 'H', name: 'Half-Carry', desc: '1 — перенос между младшим и старшим полубайтом (для DAA)' },
  { bit: 0x04, short: 'P/V', name: 'Parity / Overflow', desc: 'Чётность результата (логика) или переполнение (арифметика)' },
  { bit: 0x02, short: 'N', name: 'Subtract', desc: '1 — последняя операция была вычитанием' },
  { bit: 0x01, short: 'C', name: 'Carry (Перенос)', desc: '1 — возник перенос/заём за пределы 8/16 бит' },
];

export const DebuggerPanel: React.FC<DebuggerPanelProps> = ({
  cpu,
  prevCpu,
  memory,
  recentWrites,
  writeSeq,
  callStack,
  entryPoint,
  onJumpToSource,
  currentInstructionText,
  showLabels = true,
}) => {
  const [activeTab, setActiveTab] = useState<DebugTab>('registers');
  const [memBase, setMemBase] = useState<number>(0x4000);
  const [memInput, setMemInput] = useState<string>('4000');
  const [showMemHelp, setShowMemHelp] = useState<boolean>(false);

  const regPairs = useMemo(() => {
    const af = (cpu.a << 8) | cpu.f;
    const bc = (cpu.b << 8) | cpu.c;
    const de = (cpu.d << 8) | cpu.e;
    const hl = (cpu.h << 8) | cpu.l;
    const pAf = prevCpu ? (prevCpu.a << 8) | prevCpu.f : af;
    const pBc = prevCpu ? (prevCpu.b << 8) | prevCpu.c : bc;
    const pDe = prevCpu ? (prevCpu.d << 8) | prevCpu.e : de;
    const pHl = prevCpu ? (prevCpu.h << 8) | prevCpu.l : hl;

    return [
      { name: 'AF', val: af, hi: 'A', hiVal: cpu.a, lo: 'F', loVal: cpu.f, changed: af !== pAf, hint: 'Аккумулятор и флаги' },
      { name: 'BC', val: bc, hi: 'B', hiVal: cpu.b, lo: 'C', loVal: cpu.c, changed: bc !== pBc, hint: 'Счётчик циклов (DJNZ/LDIR)' },
      { name: 'DE', val: de, hi: 'D', hiVal: cpu.d, lo: 'E', loVal: cpu.e, changed: de !== pDe, hint: 'Адрес назначения / данные' },
      { name: 'HL', val: hl, hi: 'H', hiVal: cpu.h, lo: 'L', loVal: cpu.l, changed: hl !== pHl, hint: 'Главный указатель памяти' },
    ];
  }, [cpu, prevCpu]);

  const ptrRegs = useMemo(() => {
    return [
      { name: 'PC', val: cpu.pc, changed: prevCpu ? cpu.pc !== prevCpu.pc : false, accent: 'text-sky-300', hint: 'Текущая инструкция' },
      { name: 'SP', val: cpu.sp, changed: prevCpu ? cpu.sp !== prevCpu.sp : false, accent: 'text-amber-300', hint: 'Вершина стека' },
      { name: 'IX', val: cpu.ix, changed: prevCpu ? cpu.ix !== prevCpu.ix : false, accent: 'text-slate-100', hint: 'Индексный регистр X' },
      { name: 'IY', val: cpu.iy, changed: prevCpu ? cpu.iy !== prevCpu.iy : false, accent: 'text-slate-100', hint: 'Индексный регистр Y' },
    ];
  }, [cpu, prevCpu]);

  const altRegs = useMemo(() => {
    return [
      { name: "AF'", val: (cpu.a_ << 8) | cpu.f_ },
      { name: "BC'", val: (cpu.b_ << 8) | cpu.c_ },
      { name: "DE'", val: (cpu.d_ << 8) | cpu.e_ },
      { name: "HL'", val: (cpu.h_ << 8) | cpu.l_ },
    ];
  }, [cpu]);

  const stackWords = useMemo(() => {
    const words: { addr: number; val: number }[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (cpu.sp + i * 2) & 0xffff;
      const val = memory[a] | (memory[(a + 1) & 0xffff] << 8);
      words.push({ addr: a, val });
    }
    return words;
  }, [cpu.sp, memory]);

  const jumpMemory = (addr: number) => {
    const aligned = addr & 0xfff8;
    setMemBase(aligned);
    setMemInput(hex4(aligned));
  };

  const handleMemSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = memInput.trim().replace(/^(\$|#|0x)/i, '');
    const parsed = parseInt(cleaned, 16);
    if (!Number.isNaN(parsed)) {
      jumpMemory(parsed & 0xffff);
    }
  };

  const hlAddr = (cpu.h << 8) | cpu.l;

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-[#0F131C]">
      {/* Debugger Sub-Navigation Tabs */}
      <div className="flex items-center justify-between border-b border-[#232A3B] px-3 py-1.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('registers')}
            title="Регистры и флаги"
            aria-label="Регистры и флаги"
            className={`flex items-center gap-1.5 rounded py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showLabels ? 'px-2.5' : 'px-2'
            } ${
              activeTab === 'registers'
                ? 'bg-sky-500/20 text-sky-200'
                : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
            }`}
          >
            <Cpu className="h-3.5 w-3.5" />
            {showLabels && <span>Регистры и флаги</span>}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('stack')}
            title={`Стек вызовов (${callStack.length})`}
            aria-label={`Стек вызовов (${callStack.length})`}
            className={`flex items-center gap-1.5 rounded py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showLabels ? 'px-2.5' : 'px-2'
            } ${
              activeTab === 'stack'
                ? 'bg-sky-500/20 text-sky-200'
                : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            {showLabels && <span>Стек вызовов ({callStack.length})</span>}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('memory')}
            title="Дамп памяти"
            aria-label="Дамп памяти"
            className={`flex items-center gap-1.5 rounded py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showLabels ? 'px-2.5' : 'px-2'
            } ${
              activeTab === 'memory'
                ? 'bg-sky-500/20 text-sky-200'
                : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
            }`}
          >
            <HardDrive className="h-3.5 w-3.5" />
            {showLabels && <span>Дамп памяти</span>}
          </button>
        </div>

        {currentInstructionText && (
          <span className="hidden xl:inline truncate max-w-[200px] font-mono text-[11px] text-slate-400">
            {currentInstructionText}
          </span>
        )}
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto p-3">
        {activeTab === 'registers' && (
          <div className="space-y-3">
            {/* Flags Strip */}
            <div className="rounded-md border border-[#232A3B] bg-[#0B0E14] p-2.5">
              <div className="mb-2 flex items-center justify-between text-[11px] text-slate-400">
                <span className="font-medium text-slate-300">Флаги процессора (F = #{hex2(cpu.f)})</span>
                <span className="font-mono tabular-nums">
                  {cpu.iff1 ? 'EI (Прерывания вкл)' : 'DI (Прерывания выкл)'} · IM {cpu.im}
                </span>
              </div>
              <div className="grid grid-cols-6 gap-1.5">
                {FLAG_DEFS.map((fl) => {
                  const active = (cpu.f & fl.bit) !== 0;
                  const changed = prevCpu ? ((cpu.f & fl.bit) !== (prevCpu.f & fl.bit)) : false;
                  return (
                    <div
                      key={fl.short}
                      title={`${fl.name}: ${fl.desc}`}
                      className={`flex flex-col items-center rounded border px-1.5 py-1.5 transition-colors ${
                        active
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                          : 'border-[#232A3B] bg-[#121620] text-slate-500'
                      } ${changed ? 'ring-1 ring-amber-400/70' : ''}`}
                    >
                      <span className="text-[11px] font-semibold">{fl.short}</span>
                      <span className="font-mono text-xs font-bold tabular-nums">{active ? '1' : '0'}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Primary 16-bit / 8-bit Register Pairs */}
            <div className="grid grid-cols-2 gap-2">
              {regPairs.map((r) => (
                <div
                  key={r.name}
                  title={r.hint}
                  className={`rounded-md border px-2.5 py-2 transition-colors ${
                    r.changed
                      ? 'border-amber-400/50 bg-amber-500/10'
                      : 'border-[#232A3B] bg-[#0B0E14]'
                  }`}
                >
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs font-semibold text-slate-300">{r.name}</span>
                    <span className="font-mono text-sm font-semibold text-slate-100 tabular-nums">
                      #{hex4(r.val)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-slate-400 tabular-nums">
                    <span>
                      {r.hi}: <span className="text-slate-200">#{hex2(r.hiVal)}</span>
                    </span>
                    <span>
                      {r.lo}: <span className="text-slate-200">#{hex2(r.loVal)}</span>
                    </span>
                    <span className="text-slate-500">{r.val}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Pointers & Index Registers */}
            <div className="grid grid-cols-4 gap-2">
              {ptrRegs.map((r) => (
                <div
                  key={r.name}
                  title={r.hint}
                  className={`rounded-md border px-2 py-1.5 transition-colors ${
                    r.changed
                      ? 'border-amber-400/50 bg-amber-500/10'
                      : 'border-[#232A3B] bg-[#0B0E14]'
                  }`}
                >
                  <div className="text-[11px] text-slate-400">{r.name}</div>
                  <div className={`font-mono text-xs font-semibold tabular-nums ${r.accent}`}>
                    #{hex4(r.val)}
                  </div>
                </div>
              ))}
            </div>

            {/* Alternate Shadow Bank & I/R */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#232A3B] bg-[#0B0E14] px-2.5 py-2 font-mono text-[11px] text-slate-400 tabular-nums">
              {altRegs.map((r) => (
                <span key={r.name}>
                  {r.name} <span className="text-slate-200">#{hex4(r.val)}</span>
                </span>
              ))}
              <span>
                I <span className="text-slate-200">#{hex2(cpu.i)}</span>
              </span>
              <span>
                R <span className="text-slate-200">#{hex2(cpu.r)}</span>
              </span>
            </div>
          </div>
        )}

        {activeTab === 'stack' && (
          <div className="space-y-3">
            <div className="rounded-md border border-[#232A3B] bg-[#0B0E14] p-2.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">
                  Цепочка вызовов (Call Stack)
                </span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  Глубина: {callStack.length}
                </span>
              </div>

              {callStack.length === 0 ? (
                <div className="py-4 text-center text-xs text-slate-500">
                  Стек вызовов пуст (выполнение в корневом контексте). Вызовы{' '}
                  <span className="font-mono text-sky-400">CALL</span> и{' '}
                  <span className="font-mono text-sky-400">RST</span> появятся здесь.
                </div>
              ) : (
                <div className="space-y-1">
                  {[...callStack].reverse().map((frame, idx) => (
                    <div
                      key={frame.id}
                      className={`flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-xs ${
                        idx === 0
                          ? 'border-sky-500/40 bg-sky-500/10'
                          : 'border-[#232A3B] bg-[#121620]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                            #{callStack.length - 1 - idx}
                          </span>
                          <span className="font-mono font-semibold text-sky-300 truncate">
                            {frame.targetLabel}
                          </span>
                          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                            (#{hex4(frame.targetAddr)})
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-400 font-mono tabular-nums">
                          <span>{frame.kind}</span>
                          <span>·</span>
                          <span>RET → #{hex4(frame.returnAddr)}</span>
                        </div>
                      </div>

                      {frame.callerLoc && (
                        <button
                          type="button"
                          onClick={() =>
                            onJumpToSource(frame.callerLoc!.filePath, frame.callerLoc!.line)
                          }
                          className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[11px] text-sky-400 hover:bg-sky-500/15"
                        >
                          <span>
                            {frame.callerLoc.filePath}:{frame.callerLoc.line}
                          </span>
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Hardware Stack Words at SP */}
            <div className="rounded-md border border-[#232A3B] bg-[#0B0E14] p-2.5">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-300">Вершина стека в RAM (SP)</span>
                <span className="font-mono text-amber-300 tabular-nums">SP = #{hex4(cpu.sp)}</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 font-mono text-[11px] tabular-nums">
                {stackWords.map((w, i) => (
                  <div
                    key={w.addr}
                    className={`flex items-center justify-between rounded border px-2 py-1 ${
                      i === 0
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                        : 'border-[#232A3B] bg-[#121620] text-slate-300'
                    }`}
                  >
                    <span className="text-slate-500">#{hex4(w.addr)}</span>
                    <span className="font-semibold">#{hex4(w.val)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'memory' && (
          <div className="space-y-2.5">
            {/* Memory Dump Controls + "Зачем нужен?" helper */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <form onSubmit={handleMemSubmit} className="flex items-center gap-1">
                <span className="font-mono text-xs text-slate-400">#</span>
                <input
                  type="text"
                  value={memInput}
                  onChange={(e) => setMemInput(e.target.value)}
                  maxLength={6}
                  className="w-16 rounded border border-[#232A3B] bg-[#0B0E14] px-2 py-1 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
                  aria-label="Адрес памяти в HEX"
                />
                <button
                  type="submit"
                  className="rounded border border-[#232A3B] bg-[#161B26] px-2 py-1 text-xs text-slate-200 hover:bg-[#1E2534]"
                >
                  Перейти
                </button>
                <button
                  type="button"
                  onClick={() => jumpMemory((memBase - 128) & 0xffff)}
                  title="Предыдущие 128 байт"
                  className="rounded border border-[#232A3B] bg-[#161B26] p-1 text-slate-300 hover:bg-[#1E2534]"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => jumpMemory((memBase + 128) & 0xffff)}
                  title="Следующие 128 байт"
                  className="rounded border border-[#232A3B] bg-[#161B26] p-1 text-slate-300 hover:bg-[#1E2534]"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </form>

              <button
                type="button"
                onClick={() => setShowMemHelp((v) => !v)}
                className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                  showMemHelp
                    ? 'bg-sky-500/20 text-sky-300'
                    : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
                }`}
              >
                <HelpCircle className="h-3.5 w-3.5" />
                <span>Зачем нужен дамп?</span>
              </button>
            </div>

            {showMemHelp && (
              <div className="rounded-md border border-[#232A3B] bg-[#0B0E14] p-2.5 text-[11px] leading-relaxed text-slate-300">
                <p className="font-semibold text-slate-100 mb-1">
                  Дамп памяти ZX Spectrum 48K (48 КБ ОЗУ #4000–#FFFF и 16 КБ ПЗУ #0000–#3FFF):
                </p>
                <ul className="space-y-0.5 text-slate-400">
                  <li>
                    <span className="font-mono text-sky-300">#4000–#57FF</span> — пиксели экрана (VRAM): видно, какие байты рисуют графику.
                  </li>
                  <li>
                    <span className="font-mono text-sky-300">#5800–#5AFF</span> — цветовые атрибуты (32×24 клетки: чернила, бумага, яркость).
                  </li>
                  <li>
                    <span className="font-mono text-sky-300">#{hex4(entryPoint)}</span> — машинный код вашей программы и таблицы спрайтов.
                  </li>
                  <li>
                    Цвета ячеек: <span className="text-sky-300">PC</span> (текущая инструкция),{' '}
                    <span className="text-amber-300">SP</span> (стек),{' '}
                    <span className="text-violet-300">HL</span> (указатель),{' '}
                    <span className="text-emerald-300">зелёный</span> (свежая запись в память).
                  </li>
                </ul>
              </div>
            )}

            {/* Quick region presets */}
            <div className="flex flex-wrap items-center gap-1">
              {[
                { label: 'VRAM #4000', addr: 0x4000 },
                { label: 'Атрибуты #5800', addr: 0x5800 },
                { label: `Код #${hex4(entryPoint)}`, addr: entryPoint },
                { label: 'PC', addr: cpu.pc },
                { label: 'SP', addr: cpu.sp },
                { label: 'HL', addr: hlAddr },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => jumpMemory(preset.addr)}
                  className="rounded border border-[#232A3B] bg-[#141925] px-2 py-0.5 font-mono text-[11px] text-slate-300 transition-colors hover:border-sky-500/50 hover:text-sky-200 whitespace-nowrap"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {/* 16 rows x 8 bytes Hex + ASCII table */}
            <div className="overflow-x-auto rounded-md border border-[#232A3B] bg-[#0B0E14] p-2 font-mono text-[11px] tabular-nums">
              {Array.from({ length: 16 }).map((_, rowIdx) => {
                const rowAddr = (memBase + rowIdx * 8) & 0xffff;
                return (
                  <div
                    key={rowAddr}
                    className="flex items-center gap-2 py-0.5 leading-tight hover:bg-white/[0.02]"
                  >
                    <span className="w-12 shrink-0 text-slate-500">#{hex4(rowAddr)}</span>
                    <div className="flex items-center gap-1">
                      {Array.from({ length: 8 }).map((__, colIdx) => {
                        const a = (rowAddr + colIdx) & 0xffff;
                        const val = memory[a];
                        const isPc = a === cpu.pc;
                        const isSp = a === cpu.sp;
                        const isHl = a === hlAddr;
                        const wSeq = recentWrites.get(a);
                        const isRecentWrite = wSeq !== undefined && writeSeq - wSeq <= 32;

                        let cellCls = 'text-slate-300';
                        if (isPc) cellCls = 'bg-sky-500/30 text-sky-200 font-semibold rounded';
                        else if (isSp) cellCls = 'bg-amber-500/30 text-amber-200 font-semibold rounded';
                        else if (isRecentWrite) cellCls = 'bg-emerald-500/25 text-emerald-200 rounded';
                        else if (isHl) cellCls = 'bg-violet-500/25 text-violet-200 rounded';
                        else if (val === 0) cellCls = 'text-slate-600';

                        return (
                          <span
                            key={colIdx}
                            title={`#${hex4(a)} = #${hex2(val)} (${val})`}
                            className={`w-5 text-center ${cellCls}`}
                          >
                            {hex2(val)}
                          </span>
                        );
                      })}
                    </div>
                    <span className="ml-1 border-l border-[#232A3B] pl-2 text-slate-400">
                      {Array.from({ length: 8 })
                        .map((__, colIdx) => {
                          const b = memory[(rowAddr + colIdx) & 0xffff];
                          return b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
                        })
                        .join('')}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
