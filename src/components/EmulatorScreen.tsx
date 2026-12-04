import React, { useEffect, useState } from 'react';
import { Keyboard, Volume2, VolumeX } from 'lucide-react';
import { ZX_PALETTE } from '../z80/spectrum';
import { ExecutionStatus, BootMode } from '../types/ide';

interface EmulatorScreenProps {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  borderColorIndex: number;
  status: ExecutionStatus;
  tStates: number;
  audioMuted: boolean;
  onToggleAudio: () => void;
  onKeyInput: (code: string, pressed: boolean) => void;
  bootMode: BootMode;
  onChangeBootMode: (mode: BootMode) => void;
}

const STATUS_LABELS: Record<ExecutionStatus, { text: string; color: string }> = {
  idle: { text: 'Готов к сборке', color: 'text-slate-400' },
  running: { text: 'Выполняется', color: 'text-emerald-400' },
  paused: { text: 'Пауза (Отладчик)', color: 'text-amber-400' },
  halted: { text: 'HALT', color: 'text-sky-400' },
  error: { text: 'Ошибка сборки', color: 'text-rose-400' },
};

export const EmulatorScreen: React.FC<EmulatorScreenProps> = ({
  canvasRef,
  borderColorIndex,
  status,
  tStates,
  audioMuted,
  onToggleAudio,
  onKeyInput,
  bootMode,
  onChangeBootMode,
}) => {
  const [scanlines, setScanlines] = useState(false);
  const [kbdFocused, setKbdFocused] = useState(false);
  const viewportRef = React.useRef<HTMLDivElement>(null);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 336, h: 252 });

  const borderRgb = ZX_PALETTE[borderColorIndex & 0x07] || [0, 0, 0];
  const borderCss = `rgb(${borderRgb[0]}, ${borderRgb[1]}, ${borderRgb[2]})`;
  const statusInfo = STATUS_LABELS[status];

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const updateSize = () => {
      const availW = Math.max(160, el.clientWidth - 44);
      const availH = Math.max(120, el.clientHeight - 44);
      // Fit 4:3 (256:192) inside available area
      let w = availW;
      let h = (w * 3) / 4;
      if (h > availH) {
        h = availH;
        w = (h * 4) / 3;
      }
      setCanvasSize({ w: Math.floor(w), h: Math.floor(h) });
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!kbdFocused) return;
    const onDown = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      onKeyInput(e.code, true);
    };
    const onUp = (e: KeyboardEvent) => {
      onKeyInput(e.code, false);
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, [kbdFocused, onKeyInput]);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#0F131C]">
      {/* Screen Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#232A3B] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`truncate text-xs font-medium ${statusInfo.color}`}>{statusInfo.text}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <select
            aria-label="Режим запуска"
            value={bootMode}
            onChange={(e) => onChangeBootMode(e.target.value as BootMode)}
            title="Старт через ROM (BASIC Ready): загрузка ПЗУ до © 1982 Sinclair Research Ltd, затем CALL ORG. Чистый старт (Fast Boot): сразу переход на ORG без запуска ПЗУ."
            className="rounded border border-[#232A3B] bg-[#0B0E14] px-2 py-0.5 text-[11px] font-medium text-slate-300 outline-none focus:border-sky-500 whitespace-nowrap shrink-0"
          >
            <option value="rom">ROM (BASIC Ready)</option>
            <option value="fast">Fast Boot (ORG)</option>
          </select>
          <span className="mr-1 hidden xl:inline font-mono text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
            T: {tStates.toLocaleString('ru-RU')}
          </span>
          <button
            type="button"
            onClick={() => setKbdFocused((v) => !v)}
            title="Захват клавиатуры для ввода в эмулятор (IN #FE / Kempston)"
            className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              kbdFocused
                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200 border border-transparent'
            }`}
          >
            <Keyboard className="h-3 w-3" />
            <span>{kbdFocused ? 'Активна' : 'Клавиатура'}</span>
          </button>
          <button
            type="button"
            onClick={() => setScanlines((v) => !v)}
            title="Переключить линии ЭЛТ-экрана"
            className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              scanlines
                ? 'bg-white/[0.08] text-slate-200'
                : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
            }`}
          >
            CRT
          </button>
          <button
            type="button"
            onClick={onToggleAudio}
            title={audioMuted ? 'Включить звук бипера' : 'Выключить звук бипера'}
            className="rounded p-1 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-slate-200"
          >
            {audioMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5 text-emerald-400" />}
          </button>
        </div>
      </div>

      {/* Screen Viewport with Authentic Border */}
      <div
        ref={viewportRef}
        onClick={() => setKbdFocused(true)}
        onBlur={() => setKbdFocused(false)}
        tabIndex={0}
        className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#090C11] p-2.5 outline-none cursor-pointer"
      >
        <div
          className="relative rounded-md p-3 transition-colors duration-150 shadow-inner border border-white/10"
          style={{ backgroundColor: borderCss }}
        >
          <div className="relative overflow-hidden bg-black shadow-sm">
            <canvas
              ref={canvasRef}
              width={256}
              height={192}
              style={{ width: `${canvasSize.w}px`, height: `${canvasSize.h}px` }}
              className="pixelated block"
            />
            {scanlines && (
              <div className="crt-scanlines pointer-events-none absolute inset-0 opacity-60" />
            )}
          </div>
        </div>
      </div>

      {kbdFocused && (
        <div className="flex shrink-0 items-center justify-between border-t border-[#232A3B] bg-[#121722] px-3 py-1 text-[11px] text-slate-400">
          <span className="truncate">Ввод направлен в Spectrum (A–Z, 0–9, Space, Enter, Стрелки).</span>
          <button
            type="button"
            onClick={() => setKbdFocused(false)}
            className="ml-2 shrink-0 text-sky-400 hover:underline"
          >
            Освободить
          </button>
        </div>
      )}
    </div>
  );
};
