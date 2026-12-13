import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  Copy,
  Download,
  FolderOpen,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { PROJECT_TEMPLATES } from '../fs/defaultProject';
import { formatStorageBytes, StoredProjectMeta } from '../fs/projectStorage';

interface ProjectsModalProps {
  isOpen: boolean;
  onClose: () => void;
  projects: StoredProjectMeta[];
  activeProjectId: string;
  onSelectProject: (projectId: string) => void;
  onCreateProject: (name: string, templateId: string) => void;
  onRenameProject: (projectId: string, newName: string) => void;
  onDuplicateProject: (projectId: string) => void;
  onExportProject: (projectId: string) => void;
  onExportAllZip: () => Promise<void> | void;
  onDeleteProject: (projectId: string) => void;
  onImportProjectFromPc: () => void;
}

function formatUpdatedAt(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return `сегодня, ${time}`;
  const date = d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
  return `${date} ${time}`;
}

function pluralProjects(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'проект';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'проекта';
  return 'проектов';
}

export const ProjectsModal: React.FC<ProjectsModalProps> = ({
  isOpen,
  onClose,
  projects,
  activeProjectId,
  onSelectProject,
  onCreateProject,
  onRenameProject,
  onDuplicateProject,
  onExportProject,
  onExportAllZip,
  onDeleteProject,
  onImportProjectFromPc,
}) => {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newTemplateId, setNewTemplateId] = useState(PROJECT_TEMPLATES[0]?.id || 'demo-multi');
  const [searchQuery, setSearchQuery] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isExportingZip, setIsExportingZip] = useState(false);

  const newNameInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) {
      setCreating(false);
      setRenamingId(null);
      setConfirmDeleteId(null);
      setSearchQuery('');
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (creating) {
          e.preventDefault();
          setCreating(false);
        } else if (renamingId) {
          e.preventDefault();
          setRenamingId(null);
        } else if (confirmDeleteId) {
          e.preventDefault();
          setConfirmDeleteId(null);
        } else {
          e.preventDefault();
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, creating, renamingId, confirmDeleteId, onClose]);

  useEffect(() => {
    if (creating) {
      requestAnimationFrame(() => {
        newNameInputRef.current?.focus();
        newNameInputRef.current?.select();
      });
    }
  }, [creating]);

  useEffect(() => {
    if (renamingId) {
      requestAnimationFrame(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      });
    }
  }, [renamingId]);

  const totalBytes = useMemo(
    () => projects.reduce((sum, p) => sum + p.sizeBytes, 0),
    [projects]
  );

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? projects.filter((p) => p.projectName.toLowerCase().includes(q))
      : projects;
    // Keep most recently updated first, with active project easily visible at top or ordered cleanly
    return [...list].sort((a, b) => {
      if (a.id === activeProjectId) return -1;
      if (b.id === activeProjectId) return 1;
      return b.updatedAt - a.updatedAt;
    });
  }, [projects, searchQuery, activeProjectId]);

  const confirmDeleteProject = useMemo(
    () => (confirmDeleteId ? projects.find((p) => p.id === confirmDeleteId) ?? null : null),
    [confirmDeleteId, projects]
  );

  if (!isOpen) return null;

  const openCreateForm = () => {
    setConfirmDeleteId(null);
    setRenamingId(null);
    setNewName(`project-${projects.length + 1}`);
    setCreating(true);
  };

  const submitCreate = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = newName.trim() || `project-${projects.length + 1}`;
    onCreateProject(trimmed, newTemplateId);
    setCreating(false);
    setNewName('');
    onClose();
  };

  const startRename = (proj: StoredProjectMeta) => {
    setConfirmDeleteId(null);
    setCreating(false);
    setRenamingId(proj.id);
    setRenameValue(proj.projectName);
  };

  const commitRename = (projId: string) => {
    const trimmed = renameValue.trim();
    if (trimmed) {
      onRenameProject(projId, trimmed);
    }
    setRenamingId(null);
  };

  const handleExportAllZipClick = async () => {
    if (isExportingZip || projects.length === 0) return;
    setIsExportingZip(true);
    try {
      await onExportAllZip();
    } finally {
      setIsExportingZip(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="zxstudio-projects-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
    >
      <div
        onClick={(e) => {
          e.stopPropagation();
          if (confirmDeleteId) {
            setConfirmDeleteId(null);
          }
        }}
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-[#2C354A] bg-[#121620] shadow-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#232A3B] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <FolderOpen className="h-4 w-4 shrink-0 text-amber-300" />
            <h2 id="zxstudio-projects-title" className="text-sm font-semibold text-slate-100">
              Проекты
            </h2>
            <span className="truncate font-mono text-[11px] text-slate-400">
              {projects.length} {pluralProjects(projects.length)} · {formatStorageBytes(totalBytes)}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно проектов"
            className="rounded p-1 text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-slate-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Action bar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#232A3B] bg-[#0F131C] px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => (creating ? setCreating(false) : openCreateForm())}
              className="flex items-center gap-1.5 rounded-md bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Новый проект</span>
            </button>
            <button
              type="button"
              onClick={onImportProjectFromPc}
              className="flex items-center gap-1.5 rounded-md border border-[#2C354A] bg-[#0B0E14] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-sky-500/60 hover:text-sky-200 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5 text-sky-400" />
              <span>Импорт JSON</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExportAllZipClick()}
              disabled={projects.length === 0 || isExportingZip}
              title="Скачать все проекты одним ZIP-архивом"
              className="flex items-center gap-1.5 rounded-md border border-[#2C354A] bg-[#0B0E14] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-emerald-500/60 hover:text-emerald-200 disabled:pointer-events-none disabled:opacity-40 cursor-pointer"
            >
              <Archive className="h-3.5 w-3.5 text-emerald-400" />
              <span>{isExportingZip ? 'Архивация...' : 'Скачать все (ZIP)'}</span>
            </button>
          </div>

          <div className="relative min-w-[180px] flex-1 sm:max-w-[260px]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск проекта..."
              aria-label="Поиск по проектам"
              className="w-full rounded-md border border-[#2C354A] bg-[#0B0E14] py-1.5 pl-8 pr-7 text-xs text-slate-200 outline-none focus:border-sky-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Очистить поиск"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-white/[0.08] hover:text-slate-100 cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        {/* Inline create form */}
        {creating && (
          <form
            onSubmit={submitCreate}
            className="shrink-0 border-b border-sky-500/30 bg-[#0B0E14] px-5 py-3"
          >
            <div className="flex flex-col gap-2.5 md:flex-row md:items-end">
              <label className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-[11px] font-medium text-slate-400">Название проекта</span>
                <input
                  ref={newNameInputRef}
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="my-spectrum-game"
                  spellCheck={false}
                  autoComplete="off"
                  className="h-8 w-full rounded-md border border-[#2C354A] bg-[#121620] px-2.5 text-xs text-slate-100 outline-none focus:border-sky-500"
                />
              </label>

              <label className="flex w-full flex-col gap-1 md:w-64 md:shrink-0">
                <span className="text-[11px] font-medium text-slate-400">Шаблон</span>
                <select
                  value={newTemplateId}
                  onChange={(e) => setNewTemplateId(e.target.value)}
                  className="h-8 w-full rounded-md border border-[#2C354A] bg-[#121620] px-2.5 text-xs text-slate-200 outline-none focus:border-sky-500"
                >
                  {PROJECT_TEMPLATES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex shrink-0 items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreating(false)}
                  className="h-8 rounded-md border border-[#2C354A] bg-[#121620] px-3 text-xs text-slate-300 transition-colors hover:text-slate-100 cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  className="h-8 rounded-md bg-sky-500 px-3.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 cursor-pointer"
                >
                  Создать и открыть
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Projects list */}
        <div className="min-h-[240px] flex-1 overflow-y-auto p-4">
          {filteredProjects.length === 0 ? (
            <div className="rounded-md border border-[#232A3B] bg-[#0B0E14] px-4 py-8 text-center text-xs text-slate-400">
              Проекты не найдены.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {filteredProjects.map((proj) => {
                const isActive = proj.id === activeProjectId;
                const isRenaming = renamingId === proj.id;
                const isConfirmDelete = confirmDeleteId === proj.id;
                const canDelete = projects.length > 1;

                return (
                  <div
                    key={proj.id}
                    onDoubleClick={() => {
                      if (!isActive && !isRenaming) {
                        onSelectProject(proj.id);
                        onClose();
                      }
                    }}
                    className={`flex flex-col justify-between rounded-md border px-2.5 py-2 transition-colors ${
                      isConfirmDelete
                        ? 'border-rose-500/60 bg-rose-500/10'
                        : isActive
                          ? 'border-sky-500/60 bg-sky-500/10'
                          : 'border-[#232A3B] bg-[#0B0E14] hover:border-[#2C354A]'
                    }`}
                  >
                    <div className="min-w-0">
                      {/* Row 1: Project name */}
                      {isRenaming ? (
                        <div className="flex items-center gap-1">
                          <input
                            ref={renameInputRef}
                            type="text"
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commitRename(proj.id);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setRenamingId(null);
                              }
                            }}
                            spellCheck={false}
                            className="min-w-0 flex-1 rounded border border-sky-500 bg-[#121620] px-1.5 py-0.5 text-xs text-slate-100 outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => commitRename(proj.id)}
                            aria-label="Сохранить название"
                            className="rounded bg-sky-500 p-1 text-slate-950 hover:bg-sky-400 cursor-pointer"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingId(null)}
                            aria-label="Отменить переименование"
                            className="rounded p-1 text-slate-400 hover:bg-white/[0.08] hover:text-slate-100 cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ) : (
                        <div
                          className="truncate text-xs font-semibold text-slate-100"
                          title={proj.projectName || 'zxstudio-project'}
                        >
                          {proj.projectName || 'zxstudio-project'}
                        </div>
                      )}

                      {/* Row 2: Tags under project name */}
                      <div className="mt-1 flex min-h-[18px] flex-wrap items-center gap-1">
                        {proj.hasAsm && (
                          <span className="rounded border border-[#232A3B] px-1.5 py-0.5 font-mono text-[10px] leading-none text-sky-300">
                            ASM
                          </span>
                        )}
                        {proj.hasBasic && (
                          <span className="rounded border border-[#232A3B] px-1.5 py-0.5 font-mono text-[10px] leading-none text-fuchsia-300">
                            BASIC
                          </span>
                        )}
                      </div>

                      {/* Row 3: Date only */}
                      <div className="mt-1 font-mono text-[11px] text-slate-400">
                        {formatUpdatedAt(proj.updatedAt)}
                      </div>
                    </div>

                    {/* Row 4: All actions at bottom */}
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1 border-t border-[#232A3B]/60 pt-1.5">
                      <div>
                        {!isActive && (
                          <button
                            type="button"
                            onClick={() => {
                              onSelectProject(proj.id);
                              onClose();
                            }}
                            className="rounded border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-200 transition-colors hover:bg-sky-500/25 cursor-pointer"
                          >
                            Открыть
                          </button>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => startRename(proj)}
                          title="Переименовать проект"
                          aria-label={`Переименовать ${proj.projectName}`}
                          className="rounded p-1 text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-sky-300 cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateProject(proj.id)}
                          title="Создать копию проекта"
                          aria-label={`Дублировать ${proj.projectName}`}
                          className="rounded p-1 text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-sky-300 cursor-pointer"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onExportProject(proj.id)}
                          title="Скачать JSON на ПК"
                          aria-label={`Скачать ${proj.projectName}`}
                          className="rounded p-1 text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-emerald-300 cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={!canDelete}
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenamingId(null);
                            setConfirmDeleteId(isConfirmDelete ? null : proj.id);
                          }}
                          title={
                            canDelete
                              ? 'Удалить проект из памяти браузера'
                              : 'Нельзя удалить единственный проект'
                          }
                          aria-label={`Удалить ${proj.projectName}`}
                          className={`rounded p-1 transition-colors disabled:pointer-events-none disabled:opacity-30 cursor-pointer ${
                            isConfirmDelete
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'text-slate-400 hover:bg-white/[0.08] hover:text-rose-300'
                          }`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer delete confirmation */}
        {confirmDeleteProject && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-rose-500/40 bg-rose-500/10 px-5 py-2.5"
          >
            <span className="min-w-0 truncate text-xs text-rose-200">
              Удалить проект «{confirmDeleteProject.projectName || 'zxstudio-project'}»?
            </span>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const idToDelete = confirmDeleteProject.id;
                  setConfirmDeleteId(null);
                  onDeleteProject(idToDelete);
                }}
                className="rounded border border-rose-500/50 bg-rose-500/20 px-3 py-1 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/35 cursor-pointer"
              >
                Да
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="rounded border border-[#2C354A] bg-[#121620] px-3 py-1 text-xs text-slate-200 transition-colors hover:text-slate-100 cursor-pointer"
              >
                Нет
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
