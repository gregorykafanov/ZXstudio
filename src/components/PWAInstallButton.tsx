import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, ExternalLink, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  showLabel?: boolean;
  variant?: 'header' | 'modal';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  showLabel = true,
  variant = 'header',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);

  if (isInstalled) {
    return null;
  }

  const isInIframe = typeof window !== 'undefined' && window.self !== window.top;
  const appUrl = typeof window !== 'undefined' ? window.location.href : '';

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  const handleCopyUrl = async () => {
    if (!appUrl) return;
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        aria-label="Установить приложение ZXstudio (PWA)"
        title="Установить ZXstudio как приложение (PWA)"
        className={
          variant === 'modal'
            ? 'flex w-full items-center justify-center gap-2 rounded-md border border-[#2C354A] bg-[#0B0E14] px-3 py-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-sky-500/60 hover:text-sky-200 cursor-pointer'
            : `flex h-8 items-center gap-1.5 rounded-md border border-[#232A3B] bg-[#0B0E14] text-xs font-medium text-sky-300 transition-colors hover:border-sky-500/50 hover:text-sky-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 whitespace-nowrap shrink-0 cursor-pointer ${
                showLabel ? 'px-2.5' : 'px-2'
              }`
        }
      >
        <Download className="h-3.5 w-3.5 text-sky-400" />
        {variant === 'modal' ? (
          <span>Установить PWA</span>
        ) : (
          showLabel && <span className="hidden xl:inline">PWA</span>
        )}
      </button>

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setShowGuide(false)}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-lg border border-[#2C354A] bg-[#121620] p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#232A3B] pb-3">
              <h3 className="text-sm font-semibold text-slate-100">
                {isIOS ? 'Установка на iPhone / iPad' : 'Установка ZXstudio (PWA)'}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Закрыть"
                className="rounded p-1 text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIOS ? (
              <p className="mt-3 text-xs leading-relaxed text-slate-300">
                1. Нажмите кнопку <strong className="text-slate-100">Поделиться</strong> на панели Safari.
                <br />
                2. Прокрутите список и выберите{' '}
                <strong className="text-slate-100">На экран «Домой»</strong>.
              </p>
            ) : isInIframe ? (
              <div className="mt-3 space-y-3 text-xs leading-relaxed text-slate-300">
                <p>
                  В окне предпросмотра браузер блокирует установку PWA. Откройте приложение в отдельной
                  вкладке, чтобы установить его на устройство и работать офлайн.
                </p>
                <div className="flex gap-2">
                  <a
                    href={appUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-[#2C354A] bg-[#0B0E14] px-3 py-2 text-xs font-medium text-sky-300 transition-colors hover:border-sky-500/60 hover:text-sky-200"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Открыть отдельно</span>
                  </a>
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="flex items-center justify-center gap-1.5 rounded-md border border-[#2C354A] bg-[#0B0E14] px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-sky-500/60"
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 text-slate-400" />
                    )}
                    <span>{copied ? 'Скопировано' : 'Ссылка'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-3 space-y-2 text-xs leading-relaxed text-slate-300">
                <p>
                  <strong className="text-slate-100">На компьютере (Chrome / Edge):</strong> нажмите
                  иконку установки в правой части адресной строки или меню <strong className="text-slate-100">⋮</strong> →{' '}
                  <strong className="text-slate-100">Установить приложение ZXstudio</strong>.
                </p>
                <p>
                  <strong className="text-slate-100">На Android / Onyx Boox:</strong> откройте меню
                  браузера (<strong className="text-slate-100">⋮</strong>) и выберите{' '}
                  <strong className="text-slate-100">Добавить на главный экран</strong> /{' '}
                  <strong className="text-slate-100">Установить приложение</strong>.
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-4 w-full rounded-md bg-sky-500 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 cursor-pointer"
            >
              Понятно
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  const [visible, setVisible] = useState(!isOnline);

  useEffect(() => {
    if (isOnline) {
      setVisible(false);
      return;
    }
    setVisible(true);
    const timer = window.setTimeout(() => {
      setVisible(false);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [isOnline]);

  if (isOnline || !visible) return null;

  return (
    <button
      type="button"
      onClick={() => setVisible(false)}
      title="Нажмите, чтобы скрыть"
      aria-label="Офлайн-режим — используется кэшированная версия. Нажмите, чтобы скрыть"
      className="fixed bottom-4 left-4 z-50 flex cursor-pointer items-center gap-2 rounded-md border border-amber-500/40 bg-[#121620] px-3 py-1.5 text-xs font-medium text-amber-300 shadow-lg transition-opacity hover:opacity-90"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>Офлайн-режим — используется кэшированная версия</span>
    </button>
  );
};
