import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FileCode2,
  FileDigit,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  MoreVertical,
  Pencil,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { DeletedEntry, ProjectNode } from '../types/ide';

interface FileTreeProps {
  nodes: ProjectNode[];
  activeFileId: string;
  onSelectFile: (id: string) => void;
  onToggleFolder: (id: string) => void;
  onCreateNode: (parentId: string | null, type: 'file' | 'folder', name: string) => void;
  onRenameNode: (id: string, newName: string) => void;
  onDeleteNode: (id: string) => void;
  getFilePath: (id: string) => string;
  errorFiles: Set<string>;
  onToggleBuildEnabled?: (id: string) => void;
  onCollapse?: () => void;
  deletedEntries: DeletedEntry[];
  lastDeletedId: string | null;
  onDismissLastDeleted: () => void;
  onRestoreDeleted: (trashId: string) => void;
  onPurgeDeleted: (trashId?: string) => void;
}

export const FileTree: React.FC<FileTreeProps> = ({
  nodes,
  activeFileId,
  onSelectFile,
  onToggleFolder,
  onCreateNode,
  onRenameNode,
  onDeleteNode,
  getFilePath,
  errorFiles,
  onToggleBuildEnabled,
  onCollapse,
  deletedEntries,
  lastDeletedId,
  onDismissLastDeleted,
  onRestoreDeleted,
  onPurgeDeleted,
}) => {
  const [creating, setCreating] = useState<{ parentId: string | null; type: 'file' | 'folder' } | null>(null);
  const [draftName, setDraftName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [trashOpen, setTrashOpen] = useState(false);
  const [menuState, setMenuState] = useState<{
    nodeId: string;
    top: number;
    left: number;
  } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuState) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (menuRef.current && target && menuRef.current.contains(target)) return;
      if (target?.closest('[data-filetree-menu-trigger="true"]')) return;
      setMenuState(null);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuState(null);
    };
    const handleScroll = () => setMenuState(null);
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [menuState]);

  const openNodeMenu = (nodeId: string, buttonEl: HTMLButtonElement) => {
    if (menuState?.nodeId === nodeId) {
      setMenuState(null);
      return;
    }
    const rect = buttonEl.getBoundingClientRect();
    const targetNode = nodes.find((n) => n.id === nodeId);
    const menuWidth = 176;
    const menuEstHeight = targetNode?.type === 'folder' ? 164 : 84;
    const left = Math.max(
      8,
      Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8)
    );
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow >= menuEstHeight + 8
        ? rect.bottom + 4
        : Math.max(8, rect.top - menuEstHeight - 4);
    setMenuState({ nodeId, top, left });
  };

  const menuNode = menuState ? nodes.find((n) => n.id === menuState.nodeId) ?? null : null;

  const lastDeletedEntry = lastDeletedId
    ? deletedEntries.find((entry) => entry.id === lastDeletedId) ?? null
    : null;

  const submitCreate = () => {
    const trimmed = draftName.trim();
    if (trimmed && creating) {
      const finalName =
        creating.type === 'file' && !trimmed.includes('.') ? `${trimmed}.asm` : trimmed;
      onCreateNode(creating.parentId, creating.type, finalName);
    }
    setCreating(null);
    setDraftName('');
  };

  const submitRename = (id: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) {
      onRenameNode(id, trimmed);
    }
    setRenamingId(null);
    setRenameDraft('');
  };

  const renderBranch = (parentId: string | null, depth: number) => {
    const children = nodes
      .filter((n) => n.parentId === parentId)
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        if (a.name === 'main.asm') return -1;
        if (b.name === 'main.asm') return 1;
        if (a.name.toLowerCase() === 'basic.bas') return -1;
        if (b.name.toLowerCase() === 'basic.bas') return 1;
        return a.name.localeCompare(b.name);
      });

    return (
      <>
        {children.map((node) => {
          const isFolder = node.type === 'folder';
          const isActive = node.id === activeFileId;
          const isMain = node.parentId === null && node.name === 'main.asm';
          const isRootBasic = node.parentId === null && node.name.toLowerCase() === 'basic.bas';
          const isBasicExt = /\.bas$/i.test(node.name);
          const hasEyeToggle = isMain || isRootBasic;
          const isBuildDisabled = hasEyeToggle && Boolean(node.disabled);
          const path = getFilePath(node.id);
          const hasError = !isFolder && errorFiles.has(path);

          return (
            <div key={node.id}>
              {renamingId === node.id ? (
                <div
                  className="flex items-center gap-1.5 px-2 py-1"
                  style={{ paddingLeft: `${8 + depth * 12}px` }}
                >
                  <input
                    autoFocus
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onBlur={() => submitRename(node.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') submitRename(node.id);
                      if (e.key === 'Escape') setRenamingId(null);
                    }}
                    className="w-full rounded border border-sky-500/60 bg-[#0B0E14] px-1.5 py-0.5 text-xs text-slate-100 outline-none font-mono"
                  />
                </div>
              ) : (
                <div
                  onClick={() => (isFolder ? onToggleFolder(node.id) : onSelectFile(node.id))}
                  className={`group flex cursor-pointer items-center justify-between gap-1 px-2 py-1.5 text-xs transition-colors ${
                    isActive
                      ? 'bg-sky-500/15 text-sky-200'
                      : 'text-slate-300 hover:bg-white/[0.04] hover:text-slate-100'
                  }`}
                  style={{ paddingLeft: `${8 + depth * 12}px` }}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    {isFolder ? (
                      <>
                        {node.isOpen ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                        )}
                        {node.isOpen ? (
                          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-400/90" />
                        ) : (
                          <Folder className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
                        )}
                      </>
                    ) : (
                      <>
                        {hasEyeToggle ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleBuildEnabled?.(node.id);
                            }}
                            title={
                              isBuildDisabled
                                ? 'Исключён из сборки (Build and Run) — нажмите, чтобы включить'
                                : 'Включён в сборку (Build and Run) — нажмите, чтобы исключить'
                            }
                            aria-label={
                              isBuildDisabled
                                ? `Включить ${node.name} в сборку`
                                : `Исключить ${node.name} из сборки`
                            }
                            aria-pressed={!isBuildDisabled}
                            className={`flex h-4 w-3.5 shrink-0 items-center justify-center rounded transition-colors cursor-pointer ${
                              isBuildDisabled
                                ? 'text-slate-500 hover:bg-white/[0.08] hover:text-slate-200'
                                : isRootBasic
                                  ? 'text-fuchsia-400/90 hover:bg-white/[0.08] hover:text-fuchsia-300'
                                  : 'text-emerald-400/90 hover:bg-white/[0.08] hover:text-emerald-300'
                            }`}
                          >
                            {isBuildDisabled ? (
                              <EyeOff className="h-3 w-3" />
                            ) : (
                              <Eye className="h-3 w-3" />
                            )}
                          </button>
                        ) : (
                          <span className="w-3.5 shrink-0" />
                        )}
                        {/\.(txt|md)(?:$|\.)/i.test(node.name) ? (
                          <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        ) : isRootBasic || isBasicExt ? (
                          <FileCode2
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isBuildDisabled ? 'opacity-50 ' : ''
                            }${hasError ? 'text-rose-400' : 'text-fuchsia-400'}`}
                          />
                        ) : (
                          <FileDigit
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isBuildDisabled ? 'opacity-50 ' : ''
                            }${
                              hasError
                                ? 'text-rose-400'
                                : isMain
                                  ? 'text-emerald-400'
                                  : 'text-sky-400/80'
                            }`}
                          />
                        )}
                      </>
                    )}
                    <span
                      className={`truncate font-mono text-[12px] ${
                        isBuildDisabled ? 'opacity-50 line-through ' : ''
                      }${
                        hasError
                          ? 'text-rose-300'
                          : isRootBasic || isBasicExt
                            ? 'text-fuchsia-300'
                            : ''
                      }`}
                    >
                      {node.name}
                    </span>
                    {isMain && (
                      <span
                        className={`shrink-0 text-[10px] font-medium ${
                          isBuildDisabled ? 'text-slate-500' : 'text-emerald-400/90'
                        }`}
                      >
                        entry
                      </span>
                    )}
                  </div>

                  {(isFolder || !isMain) && (
                    <button
                      type="button"
                      data-filetree-menu-trigger="true"
                      title="Действия"
                      aria-label={`Действия для ${node.name}`}
                      aria-expanded={menuState?.nodeId === node.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        openNodeMenu(node.id, e.currentTarget);
                      }}
                      className={`shrink-0 rounded p-1 transition-colors cursor-pointer ${
                        menuState?.nodeId === node.id
                          ? 'bg-sky-500/20 text-sky-300'
                          : 'text-slate-400 hover:bg-white/[0.08] hover:text-slate-100'
                      }`}
                    >
                      <MoreVertical className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}

              {isFolder && node.isOpen && (
                <div>
                  {creating && creating.parentId === node.id && (
                    <div
                      className="flex items-center gap-1.5 px-2 py-1"
                      style={{ paddingLeft: `${8 + (depth + 1) * 12}px` }}
                    >
                      <input
                        autoFocus
                        placeholder={creating.type === 'file' ? 'module.asm' : 'folder'}
                        value={draftName}
                        onChange={(e) => setDraftName(e.target.value)}
                        onBlur={submitCreate}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') submitCreate();
                          if (e.key === 'Escape') setCreating(null);
                        }}
                        className="w-full rounded border border-sky-500/60 bg-[#0B0E14] px-1.5 py-0.5 text-xs text-slate-100 outline-none font-mono"
                      />
                    </div>
                  )}
                  {renderBranch(node.id, depth + 1)}
                </div>
              )}
            </div>
          );
        })}
      </>
    );
  };

  return (
    <div className="flex h-full flex-col bg-[#0F131C] select-none">
      <div className="flex items-center justify-between border-b border-[#232A3B] px-3 py-2">
        <button
          type="button"
          onClick={onCollapse}
          title="Скрыть панель «Проект»"
          className="group flex items-center gap-1 rounded px-1 py-0.5 -ml-1 text-xs font-semibold tracking-wide text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-sky-300 cursor-pointer"
        >
          <ChevronLeft className="h-3 w-3 text-slate-500 transition-colors group-hover:text-sky-300" />
        </button>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="Создать .asm файл"
            onClick={() => {
              setCreating({ parentId: null, type: 'file' });
              setDraftName('');
            }}
            className="rounded p-1 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-slate-100"
          >
            <FilePlus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Создать папку"
            onClick={() => {
              setCreating({ parentId: null, type: 'folder' });
              setDraftName('');
            }}
            className="rounded p-1 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-slate-100"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto py-1">
        {creating && creating.parentId === null && (
          <div className="px-2 py-1">
            <input
              autoFocus
              placeholder={creating.type === 'file' ? 'new_file.asm' : 'new_folder'}
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onBlur={submitCreate}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitCreate();
                if (e.key === 'Escape') setCreating(null);
              }}
              className="w-full rounded border border-sky-500/60 bg-[#0B0E14] px-2 py-0.5 text-xs text-slate-100 outline-none font-mono"
            />
          </div>
        )}
        {renderBranch(null, 0)}
      </div>

      {lastDeletedEntry && (
        <div className="flex shrink-0 items-center justify-between gap-1.5 border-t border-[#232A3B] bg-[#121722] px-2.5 py-1.5 text-[11px]">
          <span className="truncate text-slate-300" title={lastDeletedEntry.originalPath}>
            Удалено:{' '}
            <span className="font-mono font-medium text-slate-100">
              {lastDeletedEntry.rootName}
            </span>
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => onRestoreDeleted(lastDeletedEntry.id)}
              className="inline-flex items-center gap-1 rounded bg-sky-500/20 px-1.5 py-0.5 text-[11px] font-medium text-sky-300 transition-colors hover:bg-sky-500/30 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Вернуть</span>
            </button>
            <button
              type="button"
              onClick={onDismissLastDeleted}
              aria-label="Скрыть уведомление"
              title="Скрыть"
              className="rounded p-0.5 text-slate-500 transition-colors hover:bg-white/[0.06] hover:text-slate-200 cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {deletedEntries.length > 0 && (
        <div className="shrink-0 border-t border-[#232A3B] bg-[#0B0E14]">
          <div
            onClick={() => setTrashOpen((v) => !v)}
            className="flex cursor-pointer items-center justify-between gap-1 px-2.5 py-1.5 text-[11px] text-slate-400 transition-colors hover:bg-white/[0.04] hover:text-slate-200"
          >
            <span className="flex items-center gap-1.5 font-medium">
              {trashOpen ? (
                <ChevronDown className="h-3 w-3 text-slate-500" />
              ) : (
                <ChevronRight className="h-3 w-3 text-slate-500" />
              )}
              <Trash2 className="h-3 w-3 text-slate-400" />
              <span>Корзина ({deletedEntries.length})</span>
            </span>
            {trashOpen && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onPurgeDeleted();
                }}
                title="Очистить корзину"
                className="rounded px-1 py-0.5 text-[10px] text-slate-500 transition-colors hover:bg-rose-500/20 hover:text-rose-300 cursor-pointer"
              >
                Очистить
              </button>
            )}
          </div>

          {trashOpen && (
            <div className="max-h-40 overflow-y-auto border-t border-[#232A3B] py-1">
              {deletedEntries.map((entry) => {
                const fileCount = entry.nodes.filter((n) => n.type === 'file').length;
                return (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-1.5 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/[0.04]"
                  >
                    <div className="flex min-w-0 items-center gap-1.5" title={entry.originalPath}>
                      {entry.rootType === 'folder' ? (
                        <Folder className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
                      ) : /\.(txt|md)(?:$|\.)/i.test(entry.rootName) ? (
                        <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      ) : /\.bas$/i.test(entry.rootName) ? (
                        <FileCode2 className="h-3.5 w-3.5 shrink-0 text-fuchsia-400" />
                      ) : (
                        <FileDigit className="h-3.5 w-3.5 shrink-0 text-sky-400/80" />
                      )}
                      <span className="truncate font-mono">{entry.originalPath}</span>
                      {entry.rootType === 'folder' && (
                        <span className="shrink-0 text-[10px] text-slate-500">
                          ({fileCount})
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => onRestoreDeleted(entry.id)}
                        title="Восстановить"
                        aria-label={`Восстановить ${entry.rootName}`}
                        className="rounded p-1 text-sky-400 transition-colors hover:bg-sky-500/20 hover:text-sky-300 cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onPurgeDeleted(entry.id)}
                        title="Удалить навсегда"
                        aria-label={`Удалить навсегда ${entry.rootName}`}
                        className="rounded p-1 text-slate-500 transition-colors hover:bg-rose-500/20 hover:text-rose-300 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {menuState && menuNode && (
        <div
          ref={menuRef}
          role="menu"
          style={{ top: `${menuState.top}px`, left: `${menuState.left}px` }}
          className="fixed z-50 w-44 overflow-hidden rounded-md border border-[#2C354A] bg-[#121620] py-1 shadow-xl"
        >
          {menuNode.type === 'folder' && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const targetId = menuNode.id;
                  if (!menuNode.isOpen) onToggleFolder(targetId);
                  setCreating({ parentId: targetId, type: 'file' });
                  setDraftName('');
                  setMenuState(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-200 transition-colors hover:bg-white/[0.06] cursor-pointer"
              >
                <FilePlus className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                <span>Новый файл</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const targetId = menuNode.id;
                  if (!menuNode.isOpen) onToggleFolder(targetId);
                  setCreating({ parentId: targetId, type: 'folder' });
                  setDraftName('');
                  setMenuState(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-200 transition-colors hover:bg-white/[0.06] cursor-pointer"
              >
                <FolderPlus className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>Новая папка</span>
              </button>
              <div className="my-1 border-t border-[#232A3B]" />
            </>
          )}
          {!(menuNode.parentId === null && menuNode.name === 'main.asm') && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setRenamingId(menuNode.id);
                  setRenameDraft(menuNode.name);
                  setMenuState(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-200 transition-colors hover:bg-white/[0.06] cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span>Переименовать</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const idToDelete = menuNode.id;
                  setMenuState(null);
                  onDeleteNode(idToDelete);
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-rose-400 transition-colors hover:bg-rose-500/15 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span>Удалить</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
