import React, { useEffect } from 'react';
import { X } from 'lucide-react';

interface HelpModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const KeyCombo: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <kbd className="inline-block rounded border border-[#2C354A] bg-[#0B0E14] px-1.5 py-0.5 font-mono text-[11px] font-medium text-sky-300">
    {children}
  </kbd>
);

export const HelpModal: React.FC<HelpModalProps> = ({ isOpen, onClose }) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="zxstudio-help-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-[#2C354A] bg-[#121620] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#232A3B] px-5 py-3.5">
          <h2 id="zxstudio-help-title" className="text-sm font-semibold text-slate-100">
            Справка и горячие клавиши ZXstudio
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть справку"
            className="rounded p-1 text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="grid gap-5 overflow-y-auto p-5 text-xs leading-relaxed text-slate-300 sm:grid-cols-2">
          {/* Editor & Navigation */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-100">Редактор и навигация</h3>
            <ul className="space-y-2 text-slate-400">
              <li className="flex items-start justify-between gap-3">
                <span>Переход к определению метки, константы или файла в INCLUDE</span>
                <span className="shrink-0 whitespace-nowrap">
                  <KeyCombo>⌘ / Ctrl + клик</KeyCombo>
                </span>
              </li>
              <li className="flex items-start justify-between gap-3">
                <span>Автодополнение инструкций, регистров и меток</span>
                <span className="shrink-0 whitespace-nowrap">
                  <KeyCombo>Ctrl + Space</KeyCombo>
                </span>
              </li>
              <li className="flex items-start justify-between gap-3">
                <span>Закомментировать / раскомментировать блок (;)</span>
                <span className="shrink-0 whitespace-nowrap">
                  <KeyCombo>⌘ / Ctrl + /</KeyCombo>
                </span>
              </li>
              <li className="flex items-start justify-between gap-3">
                <span>Поставить или снять точку останова (Breakpoint)</span>
                <span className="shrink-0 whitespace-nowrap">
                  <KeyCombo>Клик по номеру</KeyCombo>
                </span>
              </li>
              <li className="flex items-start justify-between gap-3">
                <span>Вставить подсказку автодополнения</span>
                <span className="shrink-0 whitespace-nowrap">
                  <KeyCombo>Tab / Enter</KeyCombo>
                </span>
              </li>
              <li className="flex items-start justify-between gap-3">
                <span>Масштаб кода в редакторе</span>
                <span className="shrink-0 whitespace-nowrap">
                  <KeyCombo>⌘ / Ctrl + +/- / 0</KeyCombo>
                </span>
              </li>
            </ul>
          </section>

          {/* Debugger & Execution */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-100">Сборка и отладчик</h3>
            <ul className="space-y-2 text-slate-400">
              <li className="flex items-start justify-between gap-3">
                <span>Собрать проект и запустить эмулятор</span>
                <span className="shrink-0 whitespace-nowrap">
                  <KeyCombo>F9</KeyCombo> / <KeyCombo>⌘+Enter</KeyCombo>
                </span>
              </li>
              <li className="flex items-start justify-between gap-3">
                <span>Продолжить выполнение или поставить на паузу</span>
                <span className="shrink-0 whitespace-nowrap">
                  <KeyCombo>F5</KeyCombo>
                </span>
              </li>
              <li className="flex items-start justify-between gap-3">
                <span>Step — один шаг с заходом в CALL</span>
                <span className="shrink-0 whitespace-nowrap">
                  <KeyCombo>F11</KeyCombo>
                </span>
              </li>
              <li className="flex items-start justify-between gap-3">
                <span>Over — шаг с обходом подпрограмм</span>
                <span className="shrink-0 whitespace-nowrap">
                  <KeyCombo>F10</KeyCombo>
                </span>
              </li>
              <li className="flex items-start justify-between gap-3">
                <span>Out — выйти из текущей подпрограммы</span>
                <span className="shrink-0 whitespace-nowrap">
                  <KeyCombo>Shift + F11</KeyCombo>
                </span>
              </li>
            </ul>
          </section>

          {/* Project Structure */}
          <section className="space-y-2 border-t border-[#232A3B] pt-4">
            <h3 className="text-xs font-semibold text-slate-100">Структура проекта и модули</h3>
            <p className="text-slate-400">
              Точкой входа при сборке всегда является корневой файл{' '}
              <span className="font-mono text-emerald-400">main.asm</span>. Подключайте модули из
              любых папок директивой{' '}
              <span className="font-mono text-sky-400">INCLUDE &quot;lib/constants.asm&quot;</span>.
            </p>
            <p className="text-slate-400">
              Новые файлы и папки создаются в проводнике проекта. Кнопка{' '}
              <span className="text-slate-200">Project</span> в верхней панели открывает управление
              проектом: переименование, выбор шаблона, сохранение на ПК (
              <span className="font-mono text-slate-200">.zxstudio.json</span>) и загрузку проекта.
            </p>
          </section>

          {/* Memory Dump & Screen */}
          <section className="space-y-2 border-t border-[#232A3B] pt-4">
            <h3 className="text-xs font-semibold text-slate-100">Память, экран и окна</h3>
            <p className="text-slate-400">
              Эмулятор работает строго в режиме <span className="text-slate-200">ZX Spectrum 48K</span>{' '}
              (16 КБ ПЗУ <span className="font-mono text-slate-200">#0000–#3FFF</span> + 48 КБ ОЗУ{' '}
              <span className="font-mono text-slate-200">#4000–#FFFF</span>):{' '}
              <span className="font-mono text-slate-200">#4000</span> — пиксели экрана,{' '}
              <span className="font-mono text-slate-200">#5800</span> — атрибуты,{' '}
              <span className="font-mono text-slate-200">#8000</span> — код программы.
            </p>
            <p className="text-slate-400">
              Режим запуска выбирается в окне <span className="text-slate-200">Project</span>:{' '}
              <span className="text-slate-200">ROM (BASIC Ready)</span>{' '}
              (по умолчанию) инициализирует оригинальное ПЗУ 1982 года до экрана{' '}
              <span className="font-mono text-slate-200">© 1982 Sinclair Research Ltd</span>, затем
              вызывает ваш код через <span className="font-mono text-slate-200">CALL ORG</span>;{' '}
              <span className="text-slate-200">Fast Boot (ORG)</span> сразу запускает код с{' '}
              <span className="font-mono text-slate-200">ORG</span> без загрузки Бейсика.
            </p>
            <p className="text-slate-400">
              Клик по экрану эмулятора направляет клавиши в Spectrum. Границы всех панелей
              перетаскиваются курсором, а двойной клик по разделителю сбрасывает размер.
            </p>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-[#232A3B] bg-[#0F131C] px-5 py-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-sky-500 px-4 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400"
          >
            Понятно
          </button>
        </div>
      </div>
    </div>
  );
};
