import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';

type NumberBase = 'dec' | 'hex' | 'bin';
type BitWidth = 'byte' | 'word' | 'double';

interface NumberConverterModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const BASES: { id: NumberBase; label: string; placeholder: string; radix: number }[] = [
  { id: 'dec', label: 'DEC', placeholder: 'Например: 32768', radix: 10 },
  { id: 'hex', label: 'HEX', placeholder: 'Например: 8000', radix: 16 },
  { id: 'bin', label: 'BIN', placeholder: 'Например: 10101100', radix: 2 },
];

const WIDTHS: { id: BitWidth; label: string; bits: number }[] = [
  { id: 'byte', label: 'BYTE', bits: 8 },
  { id: 'word', label: 'WORD', bits: 16 },
  { id: 'double', label: 'DOUBLE', bits: 32 },
];

function sanitizeForBase(raw: string, base: NumberBase): string {
  if (base === 'dec') return raw.replace(/[^0-9]/g, '');
  if (base === 'hex') return raw.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  return raw.replace(/[^01]/g, '');
}

function parseInputValue(raw: string, base: NumberBase): bigint | null {
  const s = sanitizeForBase(raw, base);
  if (!s) return null;

  if (base === 'hex') return BigInt('0x' + s);
  if (base === 'bin') return BigInt('0b' + s);
  return BigInt(s);
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const WIDTH_RANK: Record<BitWidth, number> = {
  byte: 0,
  word: 1,
  double: 2,
};

function fitWidthForBits(bitLen: number): BitWidth {
  if (bitLen > 16) return 'double';
  if (bitLen > 8) return 'word';
  return 'byte';
}

function maxWidth(a: BitWidth, b: BitWidth): BitWidth {
  return WIDTH_RANK[a] >= WIDTH_RANK[b] ? a : b;
}

export const NumberConverterModal: React.FC<NumberConverterModalProps> = ({ isOpen, onClose }) => {
  const [base, setBase] = useState<NumberBase>('dec');
  const [manualWidth, setManualWidth] = useState<BitWidth>('byte');
  const [bitWidth, setBitWidth] = useState<BitWidth>('byte');
  const [input, setInput] = useState<string>('255');
  const [copiedBase, setCopiedBase] = useState<NumberBase | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const t = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 10);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const parsedValue = useMemo(() => parseInputValue(input, base), [input, base]);
  const rawBinLength = useMemo(
    () => (parsedValue !== null ? parsedValue.toString(2).length : 0),
    [parsedValue]
  );

  const activeBits = useMemo(() => {
    const w = WIDTHS.find((item) => item.id === bitWidth)!;
    return w.bits;
  }, [bitWidth]);

  const formatted = useMemo(() => {
    if (parsedValue === null) {
      return { dec: '—', hex: '—', bin: '—' };
    }
    return {
      dec: parsedValue.toString(10),
      hex: parsedValue.toString(16).toUpperCase(),
      bin: parsedValue.toString(2).padStart(activeBits, '0'),
    };
  }, [parsedValue, activeBits]);

  const handleBaseChange = (nextBase: NumberBase) => {
    if (nextBase === base) return;
    if (parsedValue !== null) {
      const radix = nextBase === 'dec' ? 10 : nextBase === 'hex' ? 16 : 2;
      setInput(parsedValue.toString(radix).toUpperCase());
    } else {
      setInput('');
    }
    setBase(nextBase);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const sanitized = sanitizeForBase(e.target.value, base);
    setInput(sanitized);
    const nextVal = parseInputValue(sanitized, base);
    if (nextVal !== null) {
      const needed = fitWidthForBits(nextVal.toString(2).length);
      setBitWidth(maxWidth(needed, manualWidth));
    } else {
      setBitWidth(manualWidth);
    }
  };

  const handleWidthSelect = (nextWidth: BitWidth) => {
    setManualWidth(nextWidth);
    setBitWidth(maxWidth(fitWidthForBits(rawBinLength), nextWidth));
  };

  const handleCopy = async (targetBase: NumberBase) => {
    if (parsedValue === null) return;
    const val = formatted[targetBase];
    const ok = await copyToClipboard(val);
    if (ok) {
      setCopiedBase(targetBase);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedBase(null);
      }, 1400);
    }
  };

  if (!isOpen) return null;

  const currentMeta = BASES.find((b) => b.id === base)!;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="zxstudio-converter-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-lg border border-[#2C354A] bg-[#121620] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#232A3B] px-5 py-3.5">
          <h2 id="zxstudio-converter-title" className="text-sm font-semibold text-slate-100">
            Конвертер чисел
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть конвертер"
            className="rounded p-1 text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-3.5 p-5">
          {/* Base selector buttons: DEC, HEX, BIN */}
          <div className="grid grid-cols-3 gap-1.5 rounded-md border border-[#232A3B] bg-[#0B0E14] p-1">
            {BASES.map((b) => {
              const active = b.id === base;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => handleBaseChange(b.id)}
                  className={`rounded py-1.5 font-mono text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-100'
                  }`}
                >
                  {b.label}
                </button>
              );
            })}
          </div>

          {/* Number Input */}
          <div>
            <input
              ref={inputRef}
              type="text"
              inputMode={base === 'dec' ? 'numeric' : 'text'}
              value={input}
              onChange={handleInputChange}
              placeholder={currentMeta.placeholder}
              spellCheck={false}
              autoComplete="off"
              aria-label={`Ввод числа (${currentMeta.label})`}
              className="w-full rounded-md border border-[#2C354A] bg-[#0B0E14] px-3.5 py-2.5 font-mono text-base text-slate-100 outline-none transition-colors focus:border-sky-500"
            />
          </div>

          {/* Bit width selector buttons: BYTE, WORD, DOUBLE */}
          <div className="grid grid-cols-3 gap-1.5 rounded-md border border-[#232A3B] bg-[#0B0E14] p-1">
            {WIDTHS.map((w) => {
              const active = w.id === bitWidth;
              const disabled = rawBinLength > w.bits;
              return (
                <button
                  key={w.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => handleWidthSelect(w.id)}
                  title={
                    disabled
                      ? `Число превышает ${w.bits} бит`
                      : `${w.label} (${w.bits} бит)`
                  }
                  className={`rounded py-1 font-mono text-[11px] font-semibold transition-colors ${
                    active
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                      : 'text-slate-400 border border-transparent hover:bg-white/[0.06] hover:text-slate-100'
                  } disabled:pointer-events-none disabled:opacity-35`}
                >
                  {w.label}
                </button>
              );
            })}
          </div>

          {/* Output rows: DEC, HEX, BIN + Copy icon */}
          <div className="divide-y divide-[#232A3B] rounded-md border border-[#232A3B] bg-[#0B0E14]">
            {BASES.map((b) => {
              const value = formatted[b.id];
              const isCopied = copiedBase === b.id;
              return (
                <div
                  key={b.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="w-9 shrink-0 font-mono text-xs font-semibold text-slate-400">
                      {b.label}
                    </span>
                    <span
                      className={`break-all font-mono text-sm select-all ${
                        parsedValue !== null ? 'text-slate-100' : 'text-slate-600'
                      }`}
                    >
                      {value}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(b.id)}
                    disabled={parsedValue === null}
                    title={`Скопировать ${b.label} в буфер`}
                    aria-label={`Скопировать ${b.label} в буфер`}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-sky-300 disabled:pointer-events-none disabled:opacity-35"
                  >
                    {isCopied ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
