import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  IndentDecrease,
  Info,
  Keyboard,
  MessageSquareCode,
  Terminal,
  Trash2,
} from 'lucide-react';
import {
  CompileDiagnostic,
  ConsoleEntry,
  DEFAULT_VIRTUAL_KEYPAD_SETTINGS,
  VirtualKeypadSettings,
} from '../types/ide';

interface ConsolePanelProps {
  logs: ConsoleEntry[];
  diagnostics: CompileDiagnostic[];
  symbols: Record<string, number>;
  onJumpToSource: (filePath: string, line: number) => void;
  onClearLogs: () => void;
  onInsertText?: (text: string) => void;
  onCopySelection?: () => Promise<boolean>;
  onPasteAtCursor?: () => Promise<'ok' | 'empty' | 'denied'>;
  onDeleteTab?: () => void;
  onToggleCommentBlock?: () => void;
  keypadSettings?: VirtualKeypadSettings;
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
  onDeleteTab,
  onToggleCommentBlock,
  keypadSettings = DEFAULT_VIRTUAL_KEYPAD_SETTINGS,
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
          (() => {
            const { floatKeys, buttonWidth, buttonHeight, fontSize, keyGap } = keypadSettings;
            const widthScale = buttonWidth / DEFAULT_VIRTUAL_KEYPAD_SETTINGS.buttonWidth;
            const fontScale = fontSize / DEFAULT_VIRTUAL_KEYPAD_SETTINGS.fontSize;
            const actionScale = Math.max(widthScale, fontScale);
            const actionFontSize = Math.max(9, Math.round(fontSize * (12 / 14)));
            const iconSize = fontSize;
            const digitPadX = Math.max(4, Math.round(10 * widthScale));
            const floatTabPadX = Math.max(6, Math.round(14 * widthScale));
            const floatActionPadX = Math.max(6, Math.round(12 * widthScale));
            const gridMaxWidth = Math.round(560 * widthScale);
            const iconStyle = { width: `${iconSize}px`, height: `${iconSize}px` };

            return floatKeys ? (
              <div
                className="flex w-full flex-wrap items-start content-start pt-0.5 select-none"
                style={{ gap: `${keyGap}px` }}
              >
                {DIGIT_KEYS.map((digit) => (
                  <button
                    key={digit}
                    type="button"
                    tabIndex={-1}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onInsertText(digit)}
                    aria-label={`Вставить цифру ${digit}`}
                    style={{
                      height: `${buttonHeight}px`,
                      minWidth: `${buttonWidth}px`,
                      paddingInline: `${digitPadX}px`,
                      fontSize: `${fontSize}px`,
                    }}
                    className="flex items-center justify-center rounded-md border border-[#2C354A] bg-[#0B0E14] font-semibold text-slate-100 transition-colors hover:border-sky-500/50 hover:text-sky-200 active:bg-sky-500/20 cursor-pointer"
                  >
                    {digit}
                  </button>
                ))}

                {SYMBOL_KEYS.map((keyItem) => (
                  <button
                    key={keyItem.label}
                    type="button"
                    tabIndex={-1}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onInsertText(keyItem.value)}
                    title={keyItem.title}
                    aria-label={keyItem.title}
                    style={{
                      height: `${buttonHeight}px`,
                      minWidth: `${buttonWidth}px`,
                      paddingInline: `${digitPadX}px`,
                      fontSize: `${fontSize}px`,
                    }}
                    className="flex items-center justify-center rounded-md border border-[#2C354A] bg-[#0B0E14] font-semibold text-slate-100 transition-colors hover:border-sky-500/50 hover:text-sky-200 active:bg-sky-500/20 cursor-pointer"
                  >
                    {keyItem.label}
                  </button>
                ))}

                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onInsertText('\t')}
                  title="Табуляция (4 пробела)"
                  aria-label="Табуляция (4 пробела)"
                  style={{
                    height: `${buttonHeight}px`,
                    minWidth:
                      buttonWidth === DEFAULT_VIRTUAL_KEYPAD_SETTINGS.buttonWidth
                        ? undefined
                        : `${Math.round(52 * widthScale)}px`,
                    paddingInline: `${floatTabPadX}px`,
                    fontSize: `${actionFontSize}px`,
                  }}
                  className="flex items-center justify-center rounded-md border border-[#2C354A] bg-[#0B0E14] font-semibold text-slate-100 transition-colors hover:border-sky-500/50 hover:text-sky-200 active:bg-sky-500/20 cursor-pointer whitespace-nowrap"
                >
                  Tab
                </button>

                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onDeleteTab?.()}
                  title="Удалить табуляцию / уменьшить отступ"
                  aria-label="Удалить табуляцию / уменьшить отступ"
                  style={{
                    height: `${buttonHeight}px`,
                    minWidth:
                      buttonWidth === DEFAULT_VIRTUAL_KEYPAD_SETTINGS.buttonWidth
                        ? undefined
                        : `${Math.round(76 * widthScale)}px`,
                    paddingInline: `${floatActionPadX}px`,
                    fontSize: `${actionFontSize}px`,
                  }}
                  className="flex items-center justify-center gap-1.5 rounded-md border border-[#2C354A] bg-[#0B0E14] font-semibold text-slate-100 transition-colors hover:border-sky-500/50 hover:text-sky-200 active:bg-sky-500/20 cursor-pointer whitespace-nowrap"
                >
                  <IndentDecrease className="shrink-0 text-sky-400" style={iconStyle} />
                  <span>Del Tab</span>
                </button>

                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onToggleCommentBlock?.()}
                  title="Закомментировать / раскомментировать выделенный блок или строку (; )"
                  aria-label="Закомментировать или раскомментировать блок"
                  style={{
                    height: `${buttonHeight}px`,
                    minWidth:
                      buttonWidth === DEFAULT_VIRTUAL_KEYPAD_SETTINGS.buttonWidth
                        ? undefined
                        : `${Math.round(118 * widthScale)}px`,
                    paddingInline: `${floatActionPadX}px`,
                    fontSize: `${actionFontSize}px`,
                  }}
                  className="flex items-center justify-center gap-1.5 rounded-md border border-[#2C354A] bg-[#0B0E14] font-semibold text-slate-100 transition-colors hover:border-sky-500/50 hover:text-sky-200 active:bg-sky-500/20 cursor-pointer whitespace-nowrap"
                >
                  <MessageSquareCode className="shrink-0 text-sky-400" style={iconStyle} />
                  <span>Comment Block</span>
                </button>

                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleCopyClick}
                  title="Копировать выделенный текст в буфер"
                  aria-label="Копировать выделенный текст"
                  style={{
                    height: `${buttonHeight}px`,
                    minWidth:
                      buttonWidth === DEFAULT_VIRTUAL_KEYPAD_SETTINGS.buttonWidth
                        ? undefined
                        : `${Math.round(66 * widthScale)}px`,
                    paddingInline: `${floatActionPadX}px`,
                    fontSize: `${actionFontSize}px`,
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-md border border-[#2C354A] bg-[#0B0E14] font-semibold transition-colors hover:border-sky-500/50 active:bg-sky-500/20 cursor-pointer whitespace-nowrap ${
                    copyFeedback === 'copied'
                      ? 'text-emerald-300'
                      : copyFeedback === 'empty'
                        ? 'text-amber-300'
                        : 'text-slate-100 hover:text-sky-200'
                  }`}
                >
                  {copyFeedback === 'copied' ? (
                    <Check className="shrink-0" style={iconStyle} />
                  ) : (
                    <Copy className="shrink-0 text-sky-400" style={iconStyle} />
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
                  style={{
                    height: `${buttonHeight}px`,
                    minWidth:
                      buttonWidth === DEFAULT_VIRTUAL_KEYPAD_SETTINGS.buttonWidth
                        ? undefined
                        : `${Math.round(68 * widthScale)}px`,
                    paddingInline: `${floatActionPadX}px`,
                    fontSize: `${actionFontSize}px`,
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-md border border-[#2C354A] bg-[#0B0E14] font-semibold transition-colors hover:border-sky-500/50 active:bg-sky-500/20 cursor-pointer whitespace-nowrap ${
                    pasteFeedback === 'pasted'
                      ? 'text-emerald-300'
                      : pasteFeedback === 'denied'
                        ? 'text-amber-300'
                        : 'text-slate-100 hover:text-sky-200'
                  }`}
                >
                  {pasteFeedback === 'pasted' ? (
                    <Check className="shrink-0" style={iconStyle} />
                  ) : (
                    <ClipboardPaste className="shrink-0 text-sky-400" style={iconStyle} />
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
            ) : (
              <div
                className="mx-auto flex w-full flex-col justify-start pt-0.5 select-none"
                style={{ maxWidth: `${gridMaxWidth}px`, gap: `${keyGap}px` }}
              >
                {/* Row 1: Digits 0..9 */}
                <div
                  className="grid grid-cols-5 sm:grid-cols-10"
                  style={{ gap: `${keyGap}px` }}
                >
                  {DIGIT_KEYS.map((digit) => (
                    <button
                      key={digit}
                      type="button"
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onInsertText(digit)}
                      aria-label={`Вставить цифру ${digit}`}
                      style={{ height: `${buttonHeight}px`, fontSize: `${fontSize}px` }}
                      className="flex items-center justify-center rounded-md border border-[#2C354A] bg-[#0B0E14] font-semibold text-slate-100 transition-colors hover:border-sky-500/50 hover:text-sky-200 active:bg-sky-500/20 cursor-pointer"
                    >
                      {digit}
                    </button>
                  ))}
                </div>

                {/* Row 2: Arithmetic & ASM punctuation */}
                <div
                  className="grid grid-cols-6 sm:grid-cols-11"
                  style={{ gap: `${keyGap}px` }}
                >
                  {SYMBOL_KEYS.map((keyItem) => (
                    <button
                      key={keyItem.label}
                      type="button"
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onInsertText(keyItem.value)}
                      title={keyItem.title}
                      aria-label={keyItem.title}
                      style={{ height: `${buttonHeight}px`, fontSize: `${fontSize}px` }}
                      className="flex items-center justify-center rounded-md border border-[#2C354A] bg-[#0B0E14] font-semibold text-slate-100 transition-colors hover:border-sky-500/50 hover:text-sky-200 active:bg-sky-500/20 cursor-pointer"
                    >
                      {keyItem.label}
                    </button>
                  ))}
                </div>

                {/* Row 3: Tab, Del Tab, Comment Block, Copy, Paste */}
                <div className="flex flex-wrap" style={{ gap: `${keyGap}px` }}>
                  <button
                    type="button"
                    tabIndex={-1}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onInsertText('\t')}
                    title="Табуляция (4 пробела)"
                    aria-label="Табуляция (4 пробела)"
                    style={{
                      height: `${buttonHeight}px`,
                      minWidth: `${Math.round(56 * actionScale)}px`,
                      paddingInline: `${Math.max(4, Math.round(8 * widthScale))}px`,
                      fontSize: `${actionFontSize}px`,
                    }}
                    className="flex flex-1 items-center justify-center rounded-md border border-[#2C354A] bg-[#0B0E14] font-semibold text-slate-100 transition-colors hover:border-sky-500/50 hover:text-sky-200 active:bg-sky-500/20 cursor-pointer whitespace-nowrap"
                  >
                    Tab
                  </button>

                  <button
                    type="button"
                    tabIndex={-1}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onDeleteTab?.()}
                    title="Удалить табуляцию / уменьшить отступ"
                    aria-label="Удалить табуляцию / уменьшить отступ"
                    style={{
                      height: `${buttonHeight}px`,
                      minWidth: `${Math.round(76 * actionScale)}px`,
                      paddingInline: `${Math.max(4, Math.round(8 * widthScale))}px`,
                      fontSize: `${actionFontSize}px`,
                    }}
                    className="flex flex-1 items-center justify-center gap-1 rounded-md border border-[#2C354A] bg-[#0B0E14] font-semibold text-slate-100 transition-colors hover:border-sky-500/50 hover:text-sky-200 active:bg-sky-500/20 cursor-pointer whitespace-nowrap"
                  >
                    <IndentDecrease className="shrink-0 text-sky-400" style={iconStyle} />
                    <span>Del Tab</span>
                  </button>

                  <button
                    type="button"
                    tabIndex={-1}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onToggleCommentBlock?.()}
                    title="Закомментировать / раскомментировать выделенный блок или строку (; )"
                    aria-label="Закомментировать или раскомментировать блок"
                    style={{
                      height: `${buttonHeight}px`,
                      minWidth: `${Math.round(118 * actionScale)}px`,
                      paddingInline: `${Math.max(5, Math.round(10 * widthScale))}px`,
                      fontSize: `${actionFontSize}px`,
                    }}
                    className="flex flex-[1.35] items-center justify-center gap-1 rounded-md border border-[#2C354A] bg-[#0B0E14] font-semibold text-slate-100 transition-colors hover:border-sky-500/50 hover:text-sky-200 active:bg-sky-500/20 cursor-pointer whitespace-nowrap"
                  >
                    <MessageSquareCode className="shrink-0 text-sky-400" style={iconStyle} />
                    <span>Comment Block</span>
                  </button>

                  <button
                    type="button"
                    tabIndex={-1}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleCopyClick}
                    title="Копировать выделенный текст в буфер"
                    aria-label="Копировать выделенный текст"
                    style={{
                      height: `${buttonHeight}px`,
                      minWidth: `${Math.round(66 * actionScale)}px`,
                      paddingInline: `${Math.max(4, Math.round(8 * widthScale))}px`,
                      fontSize: `${actionFontSize}px`,
                    }}
                    className={`flex flex-1 items-center justify-center gap-1 rounded-md border border-[#2C354A] bg-[#0B0E14] font-semibold transition-colors hover:border-sky-500/50 active:bg-sky-500/20 cursor-pointer whitespace-nowrap ${
                      copyFeedback === 'copied'
                        ? 'text-emerald-300'
                        : copyFeedback === 'empty'
                          ? 'text-amber-300'
                          : 'text-slate-100 hover:text-sky-200'
                    }`}
                  >
                    {copyFeedback === 'copied' ? (
                      <Check className="shrink-0" style={iconStyle} />
                    ) : (
                      <Copy className="shrink-0 text-sky-400" style={iconStyle} />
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
                    style={{
                      height: `${buttonHeight}px`,
                      minWidth: `${Math.round(68 * actionScale)}px`,
                      paddingInline: `${Math.max(4, Math.round(8 * widthScale))}px`,
                      fontSize: `${actionFontSize}px`,
                    }}
                    className={`flex flex-1 items-center justify-center gap-1 rounded-md border border-[#2C354A] bg-[#0B0E14] font-semibold transition-colors hover:border-sky-500/50 active:bg-sky-500/20 cursor-pointer whitespace-nowrap ${
                      pasteFeedback === 'pasted'
                        ? 'text-emerald-300'
                        : pasteFeedback === 'denied'
                          ? 'text-amber-300'
                          : 'text-slate-100 hover:text-sky-200'
                    }`}
                  >
                    {pasteFeedback === 'pasted' ? (
                      <Check className="shrink-0" style={iconStyle} />
                    ) : (
                      <ClipboardPaste className="shrink-0 text-sky-400" style={iconStyle} />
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
            );
          })()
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
