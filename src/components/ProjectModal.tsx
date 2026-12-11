import React, { useEffect, useState } from 'react';
import {
  Download,
  HelpCircle,
  Keyboard,
  Minus,
  Plus,
  RotateCcw,
  Settings,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { PROJECT_TEMPLATES } from '../fs/defaultProject';
import {
  BootMode,
  DEFAULT_VIRTUAL_KEYPAD_SETTINGS,
  OptimizationSettings,
  VirtualKeypadSettings,
} from '../types/ide';
import { PWAInstallButton } from './PWAInstallButton';

interface ProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectName: string;
  onChangeProjectName: (name: string) => void;
  selectedTemplateId: string;
  onSelectTemplate: (templateId: string) => void;
  bootMode: BootMode;
  onChangeBootMode: (mode: BootMode) => void;
  onSaveProject: () => void;
  onOpenProject: () => void;
  resolvedFileName: string;
  mobileMode: boolean;
  onChangeMobileMode: (enabled: boolean) => void;
  abbreviation: boolean;
  onChangeAbbreviation: (enabled: boolean) => void;
  lockLayout: boolean;
  onChangeLockLayout: (locked: boolean) => void;
  codeFontWeight: number;
  onChangeCodeFontWeight: (weight: number) => void;
  swapBottomPanes: boolean;
  onChangeSwapBottomPanes: (swapped: boolean) => void;
  optimizations: OptimizationSettings;
  onChangeOptimization: (key: keyof OptimizationSettings, enabled: boolean) => void;
  virtualKeypad: VirtualKeypadSettings;
  onChangeVirtualKeypad: (patch: Partial<VirtualKeypadSettings>) => void;
  onResetVirtualKeypad: () => void;
  onOpenHelp: () => void;
}

const OPTIMIZATION_ITEMS: {
  key: keyof OptimizationSettings;
  title: string;
  description: string;
}[] = [
  {
    key: 'debounceSave',
    title: 'Отложенное автосохранение',
    description: 'Записывать изменения в память спустя ~1 сек после паузы в печати (при сборке и Ctrl+S — сразу)',
  },
  {
    key: 'fastEditorScroll',
    title: 'Оптимизация редактора и скролла',
    description: 'Кэшировать подсветку строк и обновлять скролл без лишних перерисовок интерфейса',
  },
  {
    key: 'skipStaticCanvas',
    title: 'Пропуск статичных кадров экрана',
    description: 'Не перерисовывать экран Spectrum, если видеопамять не менялась или панель скрыта',
  },
  {
    key: 'einkLowFps',
    title: 'E-Ink режим эмулятора (~15 FPS)',
    description: 'Обновлять экран и отладчик реже (~15 кадров/с) для экономии батареи и снижения мерцания',
  },
  {
    key: 'pauseWhenHidden',
    title: 'Пауза при сворачивании вкладки',
    description: 'Автоматически ставить эмулятор на паузу, когда окно скрыто или свернуто',
  },
  {
    key: 'disableBackdropBlur',
    title: 'Отключить размытие окон',
    description: 'Убирает эффект blur за всплывающими окнами (снижает нагрузку на GPU на E-Ink)',
  },
];

export const ProjectModal: React.FC<ProjectModalProps> = ({
  isOpen,
  onClose,
  projectName,
  onChangeProjectName,
  selectedTemplateId,
  onSelectTemplate,
  bootMode,
  onChangeBootMode,
  onSaveProject,
  onOpenProject,
  resolvedFileName,
  mobileMode,
  onChangeMobileMode,
  abbreviation,
  onChangeAbbreviation,
  lockLayout,
  onChangeLockLayout,
  codeFontWeight,
  onChangeCodeFontWeight,
  swapBottomPanes,
  onChangeSwapBottomPanes,
  optimizations,
  onChangeOptimization,
  virtualKeypad,
  onChangeVirtualKeypad,
  onResetVirtualKeypad,
  onOpenHelp,
}) => {
  const [activeTab, setActiveTab] = useState<'project' | 'editor' | 'keypad' | 'optimization' | 'misc'>('project');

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

  const tabs: {
    id: 'project' | 'editor' | 'keypad' | 'optimization' | 'misc';
    label: string;
  }[] = [
    { id: 'project', label: 'Проект' },
    { id: 'editor', label: 'Редактор' },
    { id: 'keypad', label: 'Клавиатура' },
    { id: 'optimization', label: 'Оптимизация' },
    { id: 'misc', label: 'Разное' },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="zxstudio-project-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-lg border border-[#2C354A] bg-[#121620] shadow-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#232A3B] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Settings className="h-4 w-4 text-sky-400" />
            <h2 id="zxstudio-project-title" className="text-sm font-semibold text-slate-100">
              Проект
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно проекта"
            className="rounded p-1 text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div
          role="tablist"
          aria-label="Разделы настроек проекта"
          className="flex shrink-0 items-center overflow-x-auto border-b border-[#232A3B] bg-[#0F131C] px-3"
        >
          {tabs.map((t) => {
            const selected = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(t.id)}
                className={`shrink-0 border-b-2 px-3 py-2.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  selected
                    ? 'border-sky-400 bg-sky-500/10 text-sky-300'
                    : 'border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="space-y-4 overflow-y-auto p-5">
          {activeTab === 'project' && (
            <>
          {/* Project Name */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="zxstudio-project-name" className="text-xs font-medium text-slate-300">
                Название проекта
              </label>
              <span className="truncate font-mono text-[11px] text-slate-500">
                {resolvedFileName}
              </span>
            </div>
            <input
              id="zxstudio-project-name"
              type="text"
              value={projectName}
              onChange={(e) => onChangeProjectName(e.target.value)}
              placeholder="zxstudio-project"
              spellCheck={false}
              autoComplete="off"
              className="w-full rounded-md border border-[#2C354A] bg-[#0B0E14] px-3 py-2 text-xs text-slate-100 outline-none transition-colors focus:border-sky-500"
            />
          </div>

          {/* Template Selector */}
          <div className="space-y-1.5">
            <label htmlFor="zxstudio-project-template" className="block text-xs font-medium text-slate-300">
              Шаблон проекта
            </label>
            <select
              id="zxstudio-project-template"
              value={selectedTemplateId}
              onChange={(e) => onSelectTemplate(e.target.value)}
              className="w-full rounded-md border border-[#2C354A] bg-[#0B0E14] px-3 py-2 text-xs text-slate-200 outline-none transition-colors focus:border-sky-500"
            >
              {PROJECT_TEMPLATES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          {/* Boot Mode Selector */}
          <div className="space-y-1.5">
            <label htmlFor="zxstudio-boot-mode" className="block text-xs font-medium text-slate-300">
              Режим запуска
            </label>
            <select
              id="zxstudio-boot-mode"
              value={bootMode}
              onChange={(e) => onChangeBootMode(e.target.value as BootMode)}
              title="Старт через ROM (BASIC Ready): загрузка ПЗУ до © 1982 Sinclair Research Ltd, затем CALL ORG. Чистый старт (Fast Boot): сразу переход на ORG без запуска ПЗУ."
              className="w-full rounded-md border border-[#2C354A] bg-[#0B0E14] px-3 py-2 text-xs text-slate-200 outline-none transition-colors focus:border-sky-500"
            >
              <option value="rom">ROM (BASIC Ready)</option>
              <option value="fast">Fast Boot (ORG)</option>
            </select>
          </div>

          {/* Save / Open Actions */}
          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={onSaveProject}
              className="flex items-center justify-center gap-2 rounded-md border border-[#2C354A] bg-[#0B0E14] px-3 py-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-sky-500/60 hover:text-sky-200 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 text-sky-400" />
              <span>Сохранить проект</span>
            </button>
            <button
              type="button"
              onClick={onOpenProject}
              className="flex items-center justify-center gap-2 rounded-md border border-[#2C354A] bg-[#0B0E14] px-3 py-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-sky-500/60 hover:text-sky-200 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5 text-slate-400" />
              <span>Открыть проект</span>
            </button>
          </div>
            </>
          )}

          {activeTab === 'editor' && (
            <>
          {/* Code Font Weight Selector */}
          <div className="space-y-1.5">
            <label htmlFor="zxstudio-code-font-weight" className="block text-xs font-medium text-slate-300">
              Вес шрифта
            </label>
            <select
              id="zxstudio-code-font-weight"
              value={codeFontWeight}
              onChange={(e) => onChangeCodeFontWeight(Number(e.target.value))}
              className="w-full rounded-md border border-[#2C354A] bg-[#0B0E14] px-3 py-2 text-xs text-slate-200 outline-none transition-colors focus:border-sky-500"
            >
              <option value={400}>Обычный (400)</option>
              <option value={500}>Средний (500)</option>
              <option value={600}>Полужирный (600)</option>
              <option value={700}>Жирный (700)</option>
            </select>
          </div>

          {/* Mobile layout toggle */}
          <label
            htmlFor="zxstudio-mobile-mode"
            className="flex cursor-pointer items-start gap-2.5 rounded-md border border-[#232A3B] bg-[#0B0E14] px-3 py-2.5 transition-colors hover:border-sky-500/50"
          >
            <input
              id="zxstudio-mobile-mode"
              type="checkbox"
              checked={mobileMode}
              onChange={(e) => onChangeMobileMode(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer rounded accent-sky-500"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-xs font-medium text-slate-200">Mobile</span>
              <span className="text-[11px] leading-snug text-slate-400">
                Скрывать правую панель на узких экранах и показывать переключатель «Код / Экран»
              </span>
            </span>
          </label>

          {/* Abbreviation (show text labels) toggle */}
          <label
            htmlFor="zxstudio-abbreviation-mode"
            className="flex cursor-pointer items-start gap-2.5 rounded-md border border-[#232A3B] bg-[#0B0E14] px-3 py-2.5 transition-colors hover:border-sky-500/50"
          >
            <input
              id="zxstudio-abbreviation-mode"
              type="checkbox"
              checked={abbreviation}
              onChange={(e) => onChangeAbbreviation(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer rounded accent-sky-500"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-xs font-medium text-slate-200">Abbreviation</span>
              <span className="text-[11px] leading-snug text-slate-400">
                Показывать подписи на кнопках управления и вкладках отладчика
              </span>
            </span>
          </label>

          {/* Lock panel sizes toggle */}
          <label
            htmlFor="zxstudio-lock-layout"
            className="flex cursor-pointer items-start gap-2.5 rounded-md border border-[#232A3B] bg-[#0B0E14] px-3 py-2.5 transition-colors hover:border-sky-500/50"
          >
            <input
              id="zxstudio-lock-layout"
              type="checkbox"
              checked={lockLayout}
              onChange={(e) => onChangeLockLayout(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer rounded accent-sky-500"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-xs font-medium text-slate-200">Зафиксировать панели</span>
              <span className="text-[11px] leading-snug text-slate-400">
                Отключает перетаскивание границ (удобно при скролле на сенсорных экранах и Onyx Boox)
              </span>
            </span>
          </label>

          {/* Swap Console and Debugger bottom panels toggle */}
          <label
            htmlFor="zxstudio-swap-bottom-panes"
            className="flex cursor-pointer items-start gap-2.5 rounded-md border border-[#232A3B] bg-[#0B0E14] px-3 py-2.5 transition-colors hover:border-sky-500/50"
          >
            <input
              id="zxstudio-swap-bottom-panes"
              type="checkbox"
              checked={swapBottomPanes}
              onChange={(e) => onChangeSwapBottomPanes(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer rounded accent-sky-500"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-xs font-medium text-slate-200">Отладчик под кодом</span>
              <span className="text-[11px] leading-snug text-slate-400">
                Меняет местами «Регистры, стек, дамп» и «Консоль, ошибки, символы»
              </span>
            </span>
          </label>
            </>
          )}

          {activeTab === 'optimization' && (
            /* Optimization Settings Block */
            <div className="space-y-2 rounded-md border border-[#232A3B] bg-[#0B0E14] p-3">
            <div className="flex items-center justify-between gap-2 pb-1">
              <div className="flex items-center gap-1.5">
                <Zap className="h-3.5 w-3.5 text-amber-400" />
                <span className="text-xs font-semibold text-slate-200">Оптимизация</span>
              </div>
              <span className="text-[11px] text-slate-500">экономия батареи и CPU</span>
            </div>

            <div className="space-y-2">
              {OPTIMIZATION_ITEMS.map((item) => {
                const inputId = `zxstudio-opt-${item.key}`;
                return (
                  <label
                    key={item.key}
                    htmlFor={inputId}
                    className="flex cursor-pointer items-start gap-2.5 rounded border border-transparent px-1.5 py-1 transition-colors hover:border-[#232A3B] hover:bg-white/[0.02]"
                  >
                    <input
                      id={inputId}
                      type="checkbox"
                      checked={optimizations[item.key]}
                      onChange={(e) => onChangeOptimization(item.key, e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer rounded accent-sky-500"
                    />
                    <span className="flex flex-col gap-0.5">
                      <span className="text-xs font-medium text-slate-200">{item.title}</span>
                      <span className="text-[11px] leading-snug text-slate-400">
                        {item.description}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
            </div>
          )}

          {activeTab === 'keypad' && (
            /* Virtual Input Settings Block */
            <div className="space-y-2.5 rounded-md border border-[#232A3B] bg-[#0B0E14] p-3">
            <div className="flex items-center justify-between gap-2 pb-0.5">
              <div className="flex items-center gap-1.5">
                <Keyboard className="h-3.5 w-3.5 text-sky-400" />
                <span className="text-xs font-semibold text-slate-200">Virtual input</span>
              </div>
              <span className="text-[11px] text-slate-500">быстрая клавиатура</span>
            </div>

            <label
              htmlFor="zxstudio-float-keys"
              className="flex cursor-pointer items-start gap-2.5 rounded border border-transparent px-1.5 py-1 transition-colors hover:border-[#232A3B] hover:bg-white/[0.02]"
            >
              <input
                id="zxstudio-float-keys"
                type="checkbox"
                checked={virtualKeypad.floatKeys}
                onChange={(e) => onChangeVirtualKeypad({ floatKeys: e.target.checked })}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer rounded accent-sky-500"
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-xs font-medium text-slate-200">Float keys</span>
                <span className="text-[11px] leading-snug text-slate-400">
                  Кнопки идут сплошным потоком от левого края и переносятся на новую строку по ширине панели
                </span>
              </span>
            </label>

            <div className="space-y-2.5 border-t border-[#232A3B] pt-2.5">
              {(
                [
                  {
                    key: 'buttonWidth',
                    id: 'zxstudio-vk-width',
                    label: 'Ширина кнопок',
                    min: 26,
                    max: 76,
                    step: 2,
                    value: virtualKeypad.buttonWidth,
                  },
                  {
                    key: 'buttonHeight',
                    id: 'zxstudio-vk-height',
                    label: 'Высота кнопок',
                    min: 24,
                    max: 60,
                    step: 2,
                    value: virtualKeypad.buttonHeight,
                  },
                  {
                    key: 'fontSize',
                    id: 'zxstudio-vk-font',
                    label: 'Размер шрифта',
                    min: 10,
                    max: 24,
                    step: 1,
                    value: virtualKeypad.fontSize,
                  },
                  {
                    key: 'keyGap',
                    id: 'zxstudio-vk-gap',
                    label: 'Расстояние между кнопками',
                    min: 0,
                    max: 16,
                    step: 1,
                    value: virtualKeypad.keyGap,
                  },
                ] as const
              ).map((item) => {
                const clamp = (v: number) => Math.min(item.max, Math.max(item.min, v));
                return (
                  <div key={item.key} className="space-y-1 px-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor={item.id} className="text-xs font-medium text-slate-300">
                        {item.label}
                      </label>
                      <span className="font-mono text-[11px] text-sky-300 tabular-nums">
                        {item.value} px
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          onChangeVirtualKeypad({ [item.key]: clamp(item.value - item.step) })
                        }
                        disabled={item.value <= item.min}
                        aria-label={`Уменьшить: ${item.label}`}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[#2C354A] bg-[#121620] text-slate-300 transition-colors hover:border-sky-500/50 hover:text-sky-200 disabled:pointer-events-none disabled:opacity-35 cursor-pointer"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <input
                        id={item.id}
                        type="range"
                        min={item.min}
                        max={item.max}
                        step={item.step}
                        value={item.value}
                        onChange={(e) =>
                          onChangeVirtualKeypad({ [item.key]: clamp(Number(e.target.value)) })
                        }
                        className="h-1.5 w-full cursor-pointer accent-sky-500"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          onChangeVirtualKeypad({ [item.key]: clamp(item.value + item.step) })
                        }
                        disabled={item.value >= item.max}
                        aria-label={`Увеличить: ${item.label}`}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[#2C354A] bg-[#121620] text-slate-300 transition-colors hover:border-sky-500/50 hover:text-sky-200 disabled:pointer-events-none disabled:opacity-35 cursor-pointer"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {(() => {
              const isDefault =
                virtualKeypad.floatKeys === DEFAULT_VIRTUAL_KEYPAD_SETTINGS.floatKeys &&
                virtualKeypad.buttonWidth === DEFAULT_VIRTUAL_KEYPAD_SETTINGS.buttonWidth &&
                virtualKeypad.buttonHeight === DEFAULT_VIRTUAL_KEYPAD_SETTINGS.buttonHeight &&
                virtualKeypad.fontSize === DEFAULT_VIRTUAL_KEYPAD_SETTINGS.fontSize &&
                virtualKeypad.keyGap === DEFAULT_VIRTUAL_KEYPAD_SETTINGS.keyGap;
              return (
                <button
                  type="button"
                  onClick={onResetVirtualKeypad}
                  disabled={isDefault}
                  className="flex w-full items-center justify-center gap-1.5 rounded border border-[#2C354A] bg-[#121620] px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-sky-500/50 hover:text-sky-200 disabled:pointer-events-none disabled:opacity-40 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3 text-sky-400" />
                  <span>Сбросить по дефолту</span>
                </button>
              );
            })()}
            </div>
          )}

          {activeTab === 'misc' && (
            <>
              {/* Install PWA */}
              <PWAInstallButton variant="modal" />

              {/* Help / Hotkeys trigger */}
              <button
                type="button"
                onClick={onOpenHelp}
                className="flex w-full items-center justify-center gap-2 rounded-md border border-[#2C354A] bg-[#0B0E14] px-3 py-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-sky-500/60 hover:text-sky-200"
              >
                <HelpCircle className="h-3.5 w-3.5 text-sky-400" />
                <span>Справка и горячие клавиши ZXstudio</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
