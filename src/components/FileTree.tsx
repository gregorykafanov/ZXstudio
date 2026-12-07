import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileCode2,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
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
        return a.name.localeCompare(b.name);
      });

    return (
      <>
        {children.map((node) => {
          const isFolder = node.type === 'folder';
          const isActive = node.id === activeFileId;
          const isMain = node.parentId === null && node.name === 'main.asm';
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
                        <span className="w-3.5 shrink-0" />
                        {/\.(txt|md)(?:$|\.)/i.test(node.name) ? (
                          <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        ) : (
                          <FileCode2
                            className={`h-3.5 w-3.5 shrink-0 ${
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
                        hasError ? 'text-rose-300' : ''
                      }`}
                    >
                      {node.name}
                    </span>
                    {isMain && (
                      <span className="shrink-0 text-[10px] text-emerald-400/90 font-medium">
                        entry
                      </span>
                    )}
                  </div>

                  <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                    {isFolder && (
                      <>
                        <button
                          type="button"
                          title="Новый файл в папке"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!node.isOpen) onToggleFolder(node.id);
                            setCreating({ parentId: node.id, type: 'file' });
                            setDraftName('');
                          }}
                          className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-slate-100"
                        >
                          <FilePlus className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title="Новая подпапка"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!node.isOpen) onToggleFolder(node.id);
                            setCreating({ parentId: node.id, type: 'folder' });
                            setDraftName('');
                          }}
                          className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-slate-100"
                        >
                          <FolderPlus className="h-3 w-3" />
                        </button>
                      </>
                    )}
                    {!isMain && (
                      <>
                        <button
                          type="button"
                          title="Переименовать"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenamingId(node.id);
                            setRenameDraft(node.name);
                          }}
                          className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-slate-100"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title="Удалить"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteNode(node.id);
                          }}
                          className="rounded p-0.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </>
                    )}
                  </div>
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
          <span>Проект</span>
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
                      ) : (
                        <FileCode2 className="h-3.5 w-3.5 shrink-0 text-sky-400/80" />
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
    </div>
  );
};
