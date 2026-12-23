import React, { useEffect, useState } from 'react';
import { ChevronRight, Grid3x3, Keyboard, Volume2, VolumeX } from 'lucide-react';
import { ZX_PALETTE } from '../z80/spectrum';
import { ExecutionStatus } from '../types/ide';

const STORAGE_KEY_GRID = 'zxstudio_screen_grid_v1';

const GRID_8X8_PATH = (() => {
  const parts: string[] = [];
  for (let x = 8; x < 256; x += 8) {
    parts.push(`M${x} 0V192`);
  }
  for (let y = 8; y < 192; y += 8) {
    parts.push(`M0 ${y}H256`);
  }
  return parts.join('');
})();

const COL_INDICES = Array.from({ length: 32 }, (_, i) => i);
const ROW_INDICES = Array.from({ length: 24 }, (_, i) => i);

interface EmulatorScreenProps {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  borderColorIndex: number;
  status: ExecutionStatus;
  tStates: number;
  audioMuted: boolean;
  onToggleAudio: () => void;
  onKeyInput: (code: string, pressed: boolean) => void;
  onCollapse?: () => void;
  hideCollapseOnMobile?: boolean;
  showLabels?: boolean;
}

const STATUS_LABELS: Record<ExecutionStatus, { text: string; color: string }> = {
  idle: { text: 'Ready to build', color: 'text-slate-400' },
  running: { text: 'Running', color: 'text-emerald-400' },
  paused: { text: 'Paused (Debug)', color: 'text-amber-400' },
  halted: { text: 'HALT', color: 'text-sky-400' },
  error: { text: 'Build error', color: 'text-rose-400' },
};

export const EmulatorScreen: React.FC<EmulatorScreenProps> = ({
  canvasRef,
  borderColorIndex,
  status,
  tStates,
  audioMuted,
  onToggleAudio,
  onKeyInput,
  onCollapse,
  hideCollapseOnMobile = true,
  showLabels = true,
}) => {
  const [scanlines, setScanlines] = useState(false);
  const [showGrid, setShowGrid] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_GRID) === 'true';
    } catch {
      return false;
    }
  });
  const [kbdFocused, setKbdFocused] = useState(false);
  const viewportRef = React.useRef<HTMLDivElement>(null);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 336, h: 252 });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_GRID, String(showGrid));
    } catch {
      // ignore
    }
  }, [showGrid]);

  const borderIdx = borderColorIndex & 0x07;
  const borderRgb = ZX_PALETTE[borderIdx] || [0, 0, 0];
  const borderCss = `rgb(${borderRgb[0]}, ${borderRgb[1]}, ${borderRgb[2]})`;
  // Borders 4 (Green), 5 (Cyan), 6 (Yellow), 7 (White) are bright -> dark labels; 0..3 -> light labels
  const rulerColor = borderIdx >= 4 ? '#090D16' : '#F8FAFC';
  const statusInfo = STATUS_LABELS[status];

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const updateSize = () => {
      const availW = Math.max(160, el.clientWidth - (showGrid ? 56 : 44));
      const availH = Math.max(120, el.clientHeight - (showGrid ? 54 : 44));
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
  }, [showGrid]);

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

  const cellPx = canvasSize.w / 32;
  const rulerFontSize = Math.max(7, Math.min(10, Math.floor(cellPx * 0.6)));

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#0F131C]">
      {/* Screen Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#232A3B] px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              title="Скрыть правую панель"
              aria-label="Скрыть правую панель"
              className={`${
                hideCollapseOnMobile ? 'hidden lg:flex' : 'flex'
              } shrink-0 items-center justify-center rounded p-1 -ml-1 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-sky-300 cursor-pointer`}
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          )}
          <span className={`truncate text-xs font-medium ${statusInfo.color}`}>{statusInfo.text}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span className="mr-1 hidden xl:inline font-mono text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
            T: {tStates.toLocaleString('ru-RU')}
          </span>
          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            aria-pressed={showGrid}
            aria-label="Сетка знакомест 8×8"
            title="Показать/скрыть сетку знакомест 8×8 (32×24)"
            className={`flex items-center gap-1 rounded py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showLabels ? 'px-2' : 'px-1.5'
            } ${
              showGrid
                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200 border border-transparent'
            }`}
          >
            <Grid3x3 className="h-3.5 w-3.5" />
            {showLabels && <span>8×8</span>}
          </button>
          <button
            type="button"
            onClick={() => setKbdFocused((v) => !v)}
            aria-pressed={kbdFocused}
            aria-label={kbdFocused ? 'Клавиатура активна' : 'Захват клавиатуры'}
            title="Захват клавиатуры для ввода в эмулятор (IN #FE / Kempston)"
            className={`flex items-center gap-1 rounded py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              showLabels ? 'px-2' : 'px-1.5'
            } ${
              kbdFocused
                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200 border border-transparent'
            }`}
          >
            <Keyboard className="h-3.5 w-3.5" />
            {showLabels && <span>{kbdFocused ? 'Активна' : 'Клавиатура'}</span>}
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
          className={`relative rounded-md transition-colors duration-150 shadow-inner border border-white/10 ${
            showGrid ? 'pt-0.5 pl-0.5 pr-3 pb-3' : 'p-3'
          }`}
          style={{ backgroundColor: borderCss }}
        >
          {showGrid && (
            <div
              aria-hidden="true"
              className="pointer-events-none ml-[18px] mb-0.5 grid font-mono font-semibold leading-none tracking-tighter tabular-nums select-none"
              style={{
                width: `${canvasSize.w}px`,
                height: '14px',
                gridTemplateColumns: 'repeat(32, minmax(0, 1fr))',
                fontSize: `${rulerFontSize}px`,
                color: rulerColor,
              }}
            >
              {COL_INDICES.map((col) => (
                <span key={col} className="flex items-center justify-center">
                  {col}
                </span>
              ))}
            </div>
          )}

          <div className="flex items-stretch">
            {showGrid && (
              <div
                aria-hidden="true"
                className="pointer-events-none mr-0.5 grid font-mono font-semibold leading-none tracking-tighter tabular-nums select-none"
                style={{
                  width: '16px',
                  height: `${canvasSize.h}px`,
                  gridTemplateRows: 'repeat(24, minmax(0, 1fr))',
                  fontSize: `${rulerFontSize}px`,
                  color: rulerColor,
                }}
              >
                {ROW_INDICES.map((row) => (
                  <span key={row} className="flex items-center justify-end pr-0.5">
                    {row}
                  </span>
                ))}
              </div>
            )}

            <div className="relative isolate overflow-hidden bg-black shadow-sm">
              <canvas
                ref={canvasRef}
                width={256}
                height={192}
                style={{ width: `${canvasSize.w}px`, height: `${canvasSize.h}px` }}
                className="pixelated block"
              />
              {showGrid && (
                <svg
                  viewBox="0 0 256 192"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 h-full w-full mix-blend-difference"
                >
                  <path
                    d={GRID_8X8_PATH}
                    fill="none"
                    stroke="rgba(255, 255, 255, 0.72)"
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                    shapeRendering="crispEdges"
                  />
                </svg>
              )}
              {scanlines && (
                <div className="crt-scanlines pointer-events-none absolute inset-0 opacity-60" />
              )}
            </div>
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
