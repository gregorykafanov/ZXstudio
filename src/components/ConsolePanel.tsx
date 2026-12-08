import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Info,
  Keyboard,
  Terminal,
  Trash2,
} from 'lucide-react';
import { CompileDiagnostic, ConsoleEntry } from '../types/ide';

interface ConsolePanelProps {
  logs: ConsoleEntry[];
  diagnostics: CompileDiagnostic[];
  symbols: Record<string, number>;
  onJumpToSource: (filePath: string, line: number) => void;
  onClearLogs: () => void;
  onInsertText?: (text: string) => void;
  onCopySelection?: () => Promise<boolean>;
  onPasteAtCursor?: () => Promise<'ok' | 'empty' | 'denied'>;
}

const DIGIT_KEYS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

const SYMBOL_KEYS: { label: string; value: string; title: string }[] = [
  { label: '+', value: '+', title: 'Плюс +' },
  { label: '-', value: '-', title: 'Минус -' },
  { label: '*', value: '*', title: 'Умножить *' },
  { label: '/', value: '/', title: 'Разделить /' },
  { label: '(', value: '(', title: 'Открывающая скобка (' },
  { label: ')', value: ')', title: 'Закрывающая скобка )' },
  { label: '#', value: '#', title: 'Шестнадцатеричный префикс #' },
  { label: '%', value: '%', title: 'Двоичный префикс %' },
  { label: ';', value: ';', title: 'Комментарий ;' },
  { label: ':', value: ':', title: 'Двоеточие :' },
  { label: ',', value: ',', title: 'Запятая ,' },
];

export const ConsolePanel: React.FC<ConsolePanelProps> = ({
  logs,
  diagnostics,
  symbols,
  onJumpToSource,
  onClearLogs,
  onInsertText,
  onCopySelection,
  onPasteAtCursor,
}) => {
  const [tab, setTab] = useState<'log' | 'errors' | 'symbols'>('log');
  const [symbolFilter, setSymbolFilter] = useState('');
  const [showKeypad, setShowKeypad] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<'copied' | 'empty' | null>(null);
  const [pasteFeedback, setPasteFeedback] = useState<'pasted' | 'denied' | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const triggerCopyFeedback = (state: 'copied' | 'empty') => {
    setCopyFeedback(state);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setCopyFeedback(null);
    }, 1200);
  };

  const triggerPasteFeedback = (state: 'pasted' | 'denied') => {
    setPasteFeedback(state);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setPasteFeedback(null);
    }, 1400);
  };

  const handleCopyClick = async () => {
    if (!onCopySelection) return;
    const ok = await onCopySelection();
    triggerCopyFeedback(ok ? 'copied' : 'empty');
  };

  const handlePasteClick = async () => {
    if (!onPasteAtCursor) return;
    const res = await onPasteAtCursor();
    if (res === 'ok') triggerPasteFeedback('pasted');
    else if (res === 'denied') triggerPasteFeedback('denied');
  };

  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const symbolList = Object.entries(symbols)
    .filter(([name]) => !symbolFilter || name.toLowerCase().includes(symbolFilter.toLowerCase()))
    .sort((a, b) => a[1] - b[1]);

  const handleSelectConsoleTab = (nextTab: 'log' | 'errors' | 'symbols') => {
    setShowKeypad(false);
    setTab(nextTab);
  };

  return (
    <div className="flex h-full flex-col bg-[#0F131C]">
      <div className="flex items-center justify-between gap-2 border-b border-[#232A3B] px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
          <button
            type="button"
            onClick={() => handleSelectConsoleTab('log')}
            className={`flex items-center gap-1.5 rounded px-2 py-0.5 text-xs font-medium transition-colors whitespace-nowrap ${
              !showKeypad && tab === 'log'
                ? 'bg-sky-500/20 text-sky-200'
                : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            <span>Консоль вывода</span>
          </button>
          <button
            type="button"
            onClick={() => handleSelectConsoleTab('errors')}
            className={`flex items-center gap-1.5 rounded px-2 py-0.5 text-xs font-medium transition-colors whitespace-nowrap ${
              !showKeypad && tab === 'errors'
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
            onClick={() => handleSelectConsoleTab('symbols')}
            className={`rounded px-2 py-0.5 text-xs font-medium transition-colors whitespace-nowrap ${
              !showKeypad && tab === 'symbols'
                ? 'bg-sky-500/20 text-sky-200'
                : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
            }`}
          >
            Символы ({Object.keys(symbols).length})
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!showKeypad && tab === 'symbols' && (
            <input
              type="text"
              placeholder="Фильтр меток..."
              value={symbolFilter}
              onChange={(e) => setSymbolFilter(e.target.value)}
              className="w-36 rounded border border-[#232A3B] bg-[#0B0E14] px-2 py-0.5 text-[11px] text-slate-200 outline-none focus:border-sky-500"
            />
          )}
          {onInsertText && (
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setShowKeypad((prev) => !prev)}
              aria-pressed={showKeypad}
              aria-label={showKeypad ? 'Вернуться к консоли вывода' : 'Открыть панель символов'}
              title={showKeypad ? 'Вернуться к консоли вывода' : 'Быстрая клавиатура символов'}
              className={`rounded p-1 transition-colors cursor-pointer ${
                showKeypad
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
              }`}
            >
              <Keyboard className="h-3.5 w-3.5" />
            </button>
          )}
          {!showKeypad && (
            <button
              type="button"
              onClick={onClearLogs}
              title="Очистить консоль"
              className="rounded p-1 text-slate-500 transition-colors hover:bg-white/[0.06] hover:text-slate-200"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-1.5 font-mono text-[12px] tabular-nums">
        {showKeypad && onInsertText ? (
          <div className="mx-auto flex h-full w-full max-w-[560px] flex-col justify-center gap-1.5 select-none">
            {/* Row 1: Digits 0..9 */}
            <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-10">
              {DIGIT_KEYS.map((digit) => (
                <button
                  key={digit}
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onInsertText(digit)}
                  aria-label={`Вставить цифру ${digit}`}
                  className="flex h-9 items-center justify-center rounded-md border border-[#2C354A] bg-[#0B0E14] text-sm font-semibold text-slate-100 transition-colors hover:border-sky-500/50 hover:text-sky-200 active:bg-sky-500/20 cursor-pointer"
                >
                  {digit}
                </button>
              ))}
            </div>

            {/* Row 2: Arithmetic & ASM punctuation */}
            <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-11">
              {SYMBOL_KEYS.map((keyItem) => (
                <button
                  key={keyItem.label}
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onInsertText(keyItem.value)}
                  title={keyItem.title}
                  aria-label={keyItem.title}
                  className="flex h-9 items-center justify-center rounded-md border border-[#2C354A] bg-[#0B0E14] text-sm font-semibold text-slate-100 transition-colors hover:border-sky-500/50 hover:text-sky-200 active:bg-sky-500/20 cursor-pointer"
                >
                  {keyItem.label}
                </button>
              ))}
            </div>

            {/* Row 3: Tab, Copy, Paste */}
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onInsertText('\t')}
                title="Табуляция (4 пробела)"
                aria-label="Табуляция (4 пробела)"
                className="flex h-9 items-center justify-center rounded-md border border-[#2C354A] bg-[#0B0E14] text-xs font-semibold text-slate-100 transition-colors hover:border-sky-500/50 hover:text-sky-200 active:bg-sky-500/20 cursor-pointer"
              >
                Tab
              </button>

              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleCopyClick}
                title="Копировать выделенный текст в буфер"
                aria-label="Копировать выделенный текст"
                className={`flex h-9 items-center justify-center gap-1.5 rounded-md border border-[#2C354A] bg-[#0B0E14] text-xs font-semibold transition-colors hover:border-sky-500/50 active:bg-sky-500/20 cursor-pointer ${
                  copyFeedback === 'copied'
                    ? 'text-emerald-300'
                    : copyFeedback === 'empty'
                      ? 'text-amber-300'
                      : 'text-slate-100 hover:text-sky-200'
                }`}
              >
                {copyFeedback === 'copied' ? (
                  <Check className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <Copy className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                )}
                <span>
                  {copyFeedback === 'copied'
                    ? 'Copied'
                    : copyFeedback === 'empty'
                      ? 'Нет выд.'
                      : 'Copy'}
                </span>
              </button>

              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={handlePasteClick}
                title="Вставить из буфера обмена в позицию курсора"
                aria-label="Вставить из буфера обмена"
                className={`flex h-9 items-center justify-center gap-1.5 rounded-md border border-[#2C354A] bg-[#0B0E14] text-xs font-semibold transition-colors hover:border-sky-500/50 active:bg-sky-500/20 cursor-pointer ${
                  pasteFeedback === 'pasted'
                    ? 'text-emerald-300'
                    : pasteFeedback === 'denied'
                      ? 'text-amber-300'
                      : 'text-slate-100 hover:text-sky-200'
                }`}
              >
                {pasteFeedback === 'pasted' ? (
                  <Check className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ClipboardPaste className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                )}
                <span>
                  {pasteFeedback === 'pasted'
                    ? 'Pasted'
                    : pasteFeedback === 'denied'
                      ? 'Нет прав'
                      : 'Paste'}
                </span>
              </button>
            </div>
          </div>
        ) : (
          <>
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
          </>
        )}
      </div>
    </div>
  );
};
