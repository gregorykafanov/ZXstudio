import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Info, Terminal, Trash2 } from 'lucide-react';
import { CompileDiagnostic, ConsoleEntry } from '../types/ide';

interface ConsolePanelProps {
  logs: ConsoleEntry[];
  diagnostics: CompileDiagnostic[];
  symbols: Record<string, number>;
  onJumpToSource: (filePath: string, line: number) => void;
  onClearLogs: () => void;
}

export const ConsolePanel: React.FC<ConsolePanelProps> = ({
  logs,
  diagnostics,
  symbols,
  onJumpToSource,
  onClearLogs,
}) => {
  const [tab, setTab] = useState<'log' | 'errors' | 'symbols'>('log');
  const [symbolFilter, setSymbolFilter] = useState('');

  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const symbolList = Object.entries(symbols)
    .filter(([name]) => !symbolFilter || name.toLowerCase().includes(symbolFilter.toLowerCase()))
    .sort((a, b) => a[1] - b[1]);

  return (
    <div className="flex h-full flex-col bg-[#0F131C]">
      <div className="flex items-center justify-between gap-2 border-b border-[#232A3B] px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
          <button
            type="button"
            onClick={() => setTab('log')}
            className={`flex items-center gap-1.5 rounded px-2 py-0.5 text-xs font-medium transition-colors whitespace-nowrap ${
              tab === 'log'
                ? 'bg-sky-500/20 text-sky-200'
                : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            <span>Консоль вывода</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('errors')}
            className={`flex items-center gap-1.5 rounded px-2 py-0.5 text-xs font-medium transition-colors whitespace-nowrap ${
              tab === 'errors'
                ? 'bg-sky-500/20 text-sky-200'
                : errorCount > 0
                  ? 'text-rose-400 hover:bg-rose-500/10'
                  : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
            }`}
          >
            <AlertCircle className="h-3.5 w-3.5" />
            <span>Ошибки ({errorCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('symbols')}
            className={`rounded px-2 py-0.5 text-xs font-medium transition-colors whitespace-nowrap ${
              tab === 'symbols'
                ? 'bg-sky-500/20 text-sky-200'
                : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
            }`}
          >
            Символы ({Object.keys(symbols).length})
          </button>
        </div>

        <div className="flex items-center gap-2">
          {tab === 'symbols' && (
            <input
              type="text"
              placeholder="Фильтр меток..."
              value={symbolFilter}
              onChange={(e) => setSymbolFilter(e.target.value)}
              className="w-36 rounded border border-[#232A3B] bg-[#0B0E14] px-2 py-0.5 text-[11px] text-slate-200 outline-none focus:border-sky-500"
            />
          )}
          <button
            type="button"
            onClick={onClearLogs}
            title="Очистить консоль"
            className="rounded p-1 text-slate-500 transition-colors hover:bg-white/[0.06] hover:text-slate-200"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-2 font-mono text-[12px] tabular-nums">
        {tab === 'log' && (
          <div className="space-y-1">
            {logs.length === 0 ? (
              <div className="text-slate-500">
                Нажмите «Build & Run», чтобы скомпилировать проект и запустить эмулятор.
              </div>
            ) : (
              logs.map((entry) => (
                <div key={entry.id} className="flex items-start gap-2 leading-snug">
                  <span className="shrink-0 text-slate-600">{entry.timestamp}</span>
                  {entry.level === 'error' ? (
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                  ) : entry.level === 'success' ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  ) : (
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                  )}
                  <span
                    className={
                      entry.level === 'error'
                        ? 'text-rose-300'
                        : entry.level === 'success'
                          ? 'text-emerald-300'
                          : entry.level === 'warning'
                            ? 'text-amber-300'
                            : 'text-slate-300'
                    }
                  >
                    {entry.message}
                  </span>
                  {entry.filePath && entry.line && (
                    <button
                      type="button"
                      onClick={() => onJumpToSource(entry.filePath!, entry.line!)}
                      className="shrink-0 text-sky-400 hover:underline"
                    >
                      {entry.filePath}:{entry.line}
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'errors' && (
          <div className="space-y-1">
            {diagnostics.length === 0 ? (
              <div className="text-emerald-400/90">Ошибок компиляции не обнаружено.</div>
            ) : (
              diagnostics.map((d, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onJumpToSource(d.filePath, d.line)}
                  className="flex w-full items-start gap-2 rounded px-1.5 py-1 text-left transition-colors hover:bg-rose-500/10"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                  <span className="shrink-0 text-sky-400">
                    {d.filePath}:{d.line}
                  </span>
                  <span className="text-rose-200">{d.message}</span>
                </button>
              ))
            )}
          </div>
        )}

        {tab === 'symbols' && (
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
            {symbolList.length === 0 ? (
              <div className="col-span-full text-slate-500">Нет собранных символов.</div>
            ) : (
              symbolList.map(([name, val]) => (
                <div
                  key={name}
                  className="flex items-center justify-between border-b border-white/[0.04] py-0.5 text-[11px]"
                >
                  <span className="truncate text-slate-300">{name}</span>
                  <span className="shrink-0 text-emerald-300">
                    #{val.toString(16).toUpperCase().padStart(4, '0')}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
