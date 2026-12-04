import React, { useState } from 'react';
import { Download, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  showLabel?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ showLabel = true }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        aria-label="Установить приложение ZXstudio"
        title="Установить ZXstudio как приложение (PWA)"
        className={`flex h-8 items-center gap-1.5 rounded-md border border-[#232A3B] bg-[#0B0E14] text-xs font-medium text-sky-300 transition-colors hover:border-sky-500/50 hover:text-sky-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 whitespace-nowrap shrink-0 ${
          showLabel ? 'px-2.5' : 'px-2'
        }`}
      >
        <Download className="h-3.5 w-3.5 text-sky-400" />
        {showLabel && <span className="hidden xl:inline">Установить</span>}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="Установить на iPhone / iPad"
          title="Установить ZXstudio на экран «Домой»"
          className={`flex h-8 items-center gap-1.5 rounded-md border border-[#232A3B] bg-[#0B0E14] text-xs font-medium text-sky-300 transition-colors hover:border-sky-500/50 hover:text-sky-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 whitespace-nowrap shrink-0 ${
            showLabel ? 'px-2.5' : 'px-2'
          }`}
        >
          <Download className="h-3.5 w-3.5 text-sky-400" />
          {showLabel && <span className="hidden xl:inline">Установить</span>}
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setShowIOSGuide(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-lg border border-[#2C354A] bg-[#121620] p-5 shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[#232A3B] pb-3">
                <h3 className="text-sm font-semibold text-slate-100">
                  Установка на iPhone / iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Закрыть"
                  className="rounded p-1 text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-slate-300">
                1. Нажмите кнопку <strong className="text-slate-100">Поделиться</strong> на панели Safari.
                <br />
                2. Прокрутите список и выберите{' '}
                <strong className="text-slate-100">На экран «Домой»</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full rounded-md bg-sky-500 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400"
              >
                Понятно
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-md border border-amber-500/40 bg-[#121620] px-3 py-1.5 text-xs font-medium text-amber-300 shadow-lg">
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>Офлайн-режим — используется кэшированная версия</span>
    </div>
  );
};
