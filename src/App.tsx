import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignJustify,
  ArrowRight,
  ArrowUpFromLine,
  Binary,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Moon,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  Settings,
  StepForward,
  Sun,
  Sunset,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { AsmEditor, AsmEditorKeypadActions } from './components/AsmEditor';
import { ConsolePanel } from './components/ConsolePanel';
import { DebuggerPanel } from './components/DebuggerPanel';
import { EmulatorScreen } from './components/EmulatorScreen';
import { FileTree } from './components/FileTree';
import { HelpModal } from './components/HelpModal';
import { NumberConverterModal } from './components/NumberConverterModal';
import { ProjectModal } from './components/ProjectModal';
import { ProjectsModal } from './components/ProjectsModal';
import { OfflineIndicator } from './components/PWAInstallButton';
import { ResizeHandle } from './components/ResizeHandle';
import { DEMO_PROJECT_NODES, PROJECT_TEMPLATES } from './fs/defaultProject';
import {
  createProjectId,
  deleteStoredProject,
  extractProjectMeta,
  getStoredProject,
  listStoredProjects,
  saveStoredProject,
  StoredProjectMeta,
  StoredProjectRecord,
} from './fs/projectStorage';
import { createZipBlob, ZipEntryInput } from './fs/zipBuilder';
import {
  AssemblyResult,
  BootMode,
  Breakpoint,
  CallFrame,
  CompileDiagnostic,
  ConsoleEntry,
  CpuSnapshot,
  DEFAULT_OPTIMIZATIONS,
  DEFAULT_VIRTUAL_KEYPAD_SETTINGS,
  DeletedEntry,
  ExecutionStatus,
  OptimizationSettings,
  ProjectNode,
  VirtualKeypadSettings,
} from './types/ide';
import { assembleProject } from './z80/assembler';
import { BasicSourceMap, BasicStatementLoc, compileBasicSource } from './z80/basic';
import { ZX_FRAME_RATE_HZ } from './z80/beeper';
import {
  SpectrumMachine,
  TSTATES_PER_FRAME,
  ZX_ROM_BASIC_STMT,
  ZX_ROM_MAIN_4,
} from './z80/spectrum';

const STORAGE_KEY_NODES = 'zxstudio_project_nodes_v1';
const STORAGE_KEY_BPS = 'zxstudio_breakpoints_v1';
const STORAGE_KEY_LAYOUT = 'zxstudio_layout_v1';
const STORAGE_KEY_WORKSPACE = 'zxstudio_workspace_v2';
const STORAGE_KEY_BOOT_MODE = 'zxstudio_boot_mode_v1';
const STORAGE_KEY_THEME = 'zxstudio_theme_v1';
const STORAGE_KEY_MOBILE_MODE = 'zxstudio_mobile_mode_v1';
const STORAGE_KEY_TREE_COLLAPSED = 'zxstudio_tree_collapsed_v1';
const STORAGE_KEY_ABBREVIATION = 'zxstudio_abbreviation_v1';
const STORAGE_KEY_RIGHT_COLLAPSED = 'zxstudio_right_collapsed_v1';
const STORAGE_KEY_LOCK_LAYOUT = 'zxstudio_lock_layout_v1';
const STORAGE_KEY_CODE_FONT_WEIGHT = 'zxstudio_code_font_weight_v1';
const STORAGE_KEY_TRASH = 'zxstudio_trash_v1';
const STORAGE_KEY_SWAP_BOTTOM_PANES = 'zxstudio_swap_bottom_panes_v2';
const STORAGE_KEY_OPTIMIZATIONS = 'zxstudio_optimizations_v1';
const STORAGE_KEY_FLOAT_KEYS = 'zxstudio_float_keys_v1';
const STORAGE_KEY_VIRTUAL_KEYPAD = 'zxstudio_virtual_keypad_v1';
const STORAGE_KEY_BASIC_STEP_MODE = 'zxstudio_basic_step_mode_v1';
const STORAGE_KEY_ACTIVE_PROJECT_ID = 'zxstudio_active_project_id_v1';

interface SavedWorkspace {
  projectId?: string;
  projectName: string;
  nodes: ProjectNode[];
  breakpoints: Breakpoint[];
  activeFileId: string;
  openTabIds: string[];
  selectedTemplateId: string;
  bootMode?: BootMode;
  deletedEntries?: DeletedEntry[];
  updatedAt?: number;
}

function getProjectFileName(projectName: string): string {
  const cleaned = projectName
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\.zxstudio\.json$/i, '')
    .replace(/\.json$/i, '')
    .trim();
  const base = cleaned || 'zxstudio-project';
  return `${base}.zxstudio.json`;
}

function serializeProjectExportJson(record: {
  projectName: string;
  nodes: ProjectNode[];
  breakpoints: Breakpoint[];
  activeFileId: string;
  openTabIds: string[];
  updatedAt?: number;
}): string {
  return JSON.stringify(
    {
      format: 'zxstudio-project',
      version: 1,
      projectName: record.projectName.trim() || 'zxstudio-project',
      savedAt:
        typeof record.updatedAt === 'number'
          ? new Date(record.updatedAt).toISOString()
          : new Date().toISOString(),
      nodes: record.nodes,
      breakpoints: record.breakpoints,
      activeFileId: record.activeFileId,
      openTabIds: record.openTabIds,
    },
    null,
    2
  );
}

function loadInitialWorkspace(): SavedWorkspace & {
  projectId: string;
  updatedAt: number;
} {
  let storedId = '';
  try {
    storedId = localStorage.getItem(STORAGE_KEY_ACTIVE_PROJECT_ID) || '';
  } catch {
    // ignore
  }

  try {
    const rawWs = localStorage.getItem(STORAGE_KEY_WORKSPACE);
    if (rawWs) {
      const parsed = JSON.parse(rawWs) as Partial<SavedWorkspace>;
      if (Array.isArray(parsed.nodes) && parsed.nodes.length > 0) {
        const fileIds = new Set(parsed.nodes.filter((n) => n.type === 'file').map((n) => n.id));
        const fallback =
          parsed.nodes.find((n) => n.type === 'file' && n.name === 'main.asm' && n.parentId === null) ||
          parsed.nodes.find((n) => n.type === 'file')!;
        const validTabs = Array.isArray(parsed.openTabIds)
          ? parsed.openTabIds.filter((id) => fileIds.has(id))
          : [];
        const activeFileId =
          parsed.activeFileId && fileIds.has(parsed.activeFileId)
            ? parsed.activeFileId
            : fallback.id;
        return {
          projectId:
            typeof parsed.projectId === 'string' && parsed.projectId
              ? parsed.projectId
              : storedId || createProjectId(),
          projectName: typeof parsed.projectName === 'string' && parsed.projectName.trim()
            ? parsed.projectName
            : 'zxstudio-project',
          nodes: parsed.nodes,
          breakpoints: Array.isArray(parsed.breakpoints) ? parsed.breakpoints : [],
          activeFileId,
          openTabIds: validTabs.length > 0 ? validTabs : [activeFileId],
          selectedTemplateId: parsed.selectedTemplateId || 'demo-multi',
          bootMode: parsed.bootMode === 'fast' || parsed.bootMode === 'rom' ? parsed.bootMode : undefined,
          deletedEntries: Array.isArray(parsed.deletedEntries) ? parsed.deletedEntries : undefined,
          updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
        };
      }
    }

    // Migrate from v1 keys if present
    const savedNodes = localStorage.getItem(STORAGE_KEY_NODES);
    if (savedNodes) {
      const nodes = JSON.parse(savedNodes);
      if (Array.isArray(nodes) && nodes.length > 0) {
        const savedBps = localStorage.getItem(STORAGE_KEY_BPS);
        const breakpoints = savedBps ? JSON.parse(savedBps) : [];
        const fallback =
          nodes.find((n: ProjectNode) => n.type === 'file' && n.name === 'main.asm' && n.parentId === null) ||
          nodes.find((n: ProjectNode) => n.type === 'file')!;
        return {
          projectId: storedId || createProjectId(),
          projectName: 'zxstudio-project',
          nodes,
          breakpoints: Array.isArray(breakpoints) ? breakpoints : [],
          activeFileId: fallback.id,
          openTabIds: [fallback.id],
          selectedTemplateId: 'demo-multi',
          updatedAt: Date.now(),
        };
      }
    }
  } catch {
    // ignore storage errors
  }

  const main =
    DEMO_PROJECT_NODES.find((n) => n.type === 'file' && n.name === 'main.asm' && n.parentId === null) ||
    DEMO_PROJECT_NODES[0];
  return {
    projectId: storedId || createProjectId(),
    projectName: 'zxstudio-project',
    nodes: DEMO_PROJECT_NODES,
    breakpoints: [],
    activeFileId: main.id,
    openTabIds: [main.id],
    selectedTemplateId: 'demo-multi',
    updatedAt: Date.now(),
  };
}

interface LayoutSizes {
  leftPct: number;
  treeWidth: number;
  consoleHeight: number;
  screenHeight: number;
}

const DEFAULT_LAYOUT: LayoutSizes = {
  leftPct: 54,
  treeWidth: 208,
  consoleHeight: 176,
  screenHeight: 320,
};

function buildPathForNode(nodeId: string, nodes: ProjectNode[]): string {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const parts: string[] = [];
  let cur = byId.get(nodeId);
  let guard = 0;
  while (cur && guard++ < 32) {
    parts.unshift(cur.name);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return parts.join('/');
}

function nowTimeStr(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

export default function App() {
  const initialWs = useMemo(() => loadInitialWorkspace(), []);

  const [nodes, setNodes] = useState<ProjectNode[]>(initialWs.nodes);
  const [breakpoints, setBreakpoints] = useState<Breakpoint[]>(initialWs.breakpoints);
  const [deletedEntries, setDeletedEntries] = useState<DeletedEntry[]>(() => {
    if (Array.isArray(initialWs.deletedEntries)) return initialWs.deletedEntries;
    try {
      const raw = localStorage.getItem(STORAGE_KEY_TRASH);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [lastDeletedId, setLastDeletedId] = useState<string | null>(null);

  const firstFile = useMemo(
    () =>
      nodes.find((n) => n.type === 'file' && n.name === 'main.asm' && n.parentId === null) ||
      nodes.find((n) => n.type === 'file')!,
    [nodes]
  );

  const [activeProjectId, setActiveProjectId] = useState<string>(initialWs.projectId);
  const activeProjectIdRef = useRef<string>(initialWs.projectId);
  activeProjectIdRef.current = activeProjectId;
  const activeProjectCreatedAtRef = useRef<number>(initialWs.updatedAt);

  const [projectName, setProjectName] = useState<string>(initialWs.projectName);
  const [activeFileId, setActiveFileId] = useState<string>(initialWs.activeFileId);
  const [openTabIds, setOpenTabIds] = useState<string[]>(initialWs.openTabIds);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(initialWs.selectedTemplateId);
  const [bootMode, setBootMode] = useState<BootMode>(() => {
    if (initialWs.bootMode) return initialWs.bootMode;
    try {
      const saved = localStorage.getItem(STORAGE_KEY_BOOT_MODE);
      if (saved === 'fast' || saved === 'rom') return saved;
    } catch {
      // ignore
    }
    return 'rom';
  });
  const bootModeRef = useRef<BootMode>(bootMode);
  bootModeRef.current = bootMode;

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_BOOT_MODE, bootMode);
    } catch {
      // ignore
    }
  }, [bootMode]);

  const [projectMetas, setProjectMetas] = useState<StoredProjectMeta[]>(() => [
    extractProjectMeta({
      id: initialWs.projectId,
      projectName: initialWs.projectName,
      nodes: initialWs.nodes,
      breakpoints: initialWs.breakpoints,
      activeFileId: initialWs.activeFileId,
      openTabIds: initialWs.openTabIds,
      selectedTemplateId: initialWs.selectedTemplateId,
      bootMode: initialWs.bootMode ?? 'rom',
      deletedEntries: initialWs.deletedEntries ?? [],
      createdAt: initialWs.updatedAt,
      updatedAt: initialWs.updatedAt,
    }),
  ]);
  const [mobilePane, setMobilePane] = useState<'editor' | 'emulator'>('editor');
  const [helpOpen, setHelpOpen] = useState(false);
  const [converterOpen, setConverterOpen] = useState(false);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [projectsModalOpen, setProjectsModalOpen] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light' | 'dusk'>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_THEME);
      if (saved === 'light' || saved === 'dusk') return saved;
      return 'dark';
    } catch {
      return 'dark';
    }
  });
  const [mobileMode, setMobileMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_MOBILE_MODE) !== 'false';
    } catch {
      return true;
    }
  });
  const [projectTreeCollapsed, setProjectTreeCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_TREE_COLLAPSED) === 'true';
    } catch {
      return false;
    }
  });
  const [abbreviation, setAbbreviation] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_ABBREVIATION) !== 'false';
    } catch {
      return true;
    }
  });
  const [rightPaneCollapsed, setRightPaneCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_RIGHT_COLLAPSED) === 'true';
    } catch {
      return false;
    }
  });
  const [lockLayout, setLockLayout] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_LOCK_LAYOUT) === 'true';
    } catch {
      return false;
    }
  });
  const [codeFontWeight, setCodeFontWeight] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(STORAGE_KEY_CODE_FONT_WEIGHT));
      if (saved === 400 || saved === 500 || saved === 600 || saved === 700) {
        return saved;
      }
      return 400;
    } catch {
      return 400;
    }
  });
  const [swapBottomPanes, setSwapBottomPanes] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_SWAP_BOTTOM_PANES) !== 'false';
    } catch {
      return true;
    }
  });
  const [optimizations, setOptimizations] = useState<OptimizationSettings>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_OPTIMIZATIONS);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<OptimizationSettings>;
        return {
          debounceSave: parsed.debounceSave === true,
          fastEditorScroll: parsed.fastEditorScroll === true,
          skipStaticCanvas: parsed.skipStaticCanvas === true,
          einkLowFps: parsed.einkLowFps === true,
          pauseWhenHidden: parsed.pauseWhenHidden === true,
          disableBackdropBlur: parsed.disableBackdropBlur === true,
        };
      }
    } catch {
      // ignore
    }
    return { ...DEFAULT_OPTIMIZATIONS };
  });
  const optimizationsRef = useRef<OptimizationSettings>(optimizations);
  optimizationsRef.current = optimizations;

  const handleChangeOptimization = useCallback(
    (key: keyof OptimizationSettings, enabled: boolean) => {
      setOptimizations((prev) => ({ ...prev, [key]: enabled }));
    },
    []
  );

  const [virtualKeypad, setVirtualKeypad] = useState<VirtualKeypadSettings>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_VIRTUAL_KEYPAD);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<VirtualKeypadSettings>;
        const clamp = (val: unknown, fallback: number, min: number, max: number) =>
          typeof val === 'number' && Number.isFinite(val)
            ? Math.min(max, Math.max(min, Math.round(val)))
            : fallback;
        return {
          floatKeys: parsed.floatKeys === true,
          buttonWidth: clamp(parsed.buttonWidth, DEFAULT_VIRTUAL_KEYPAD_SETTINGS.buttonWidth, 26, 76),
          buttonHeight: clamp(parsed.buttonHeight, DEFAULT_VIRTUAL_KEYPAD_SETTINGS.buttonHeight, 24, 60),
          fontSize: clamp(parsed.fontSize, DEFAULT_VIRTUAL_KEYPAD_SETTINGS.fontSize, 10, 24),
          keyGap: clamp(parsed.keyGap, DEFAULT_VIRTUAL_KEYPAD_SETTINGS.keyGap, 0, 16),
        };
      }
      const legacyFloat = localStorage.getItem(STORAGE_KEY_FLOAT_KEYS) === 'true';
      return { ...DEFAULT_VIRTUAL_KEYPAD_SETTINGS, floatKeys: legacyFloat };
    } catch {
      return { ...DEFAULT_VIRTUAL_KEYPAD_SETTINGS };
    }
  });

  const handleChangeVirtualKeypad = useCallback((patch: Partial<VirtualKeypadSettings>) => {
    setVirtualKeypad((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleResetVirtualKeypad = useCallback(() => {
    setVirtualKeypad({ ...DEFAULT_VIRTUAL_KEYPAD_SETTINGS });
  }, []);

  const [layout, setLayout] = useState<LayoutSizes>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_LAYOUT);
      if (saved) {
        return { ...DEFAULT_LAYOUT, ...JSON.parse(saved) };
      }
    } catch {
      // ignore
    }
    return DEFAULT_LAYOUT;
  });

  const workspaceRef = useRef<HTMLDivElement>(null);
  const leftSectionRef = useRef<HTMLElement>(null);
  const rightSectionRef = useRef<HTMLElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editorKeypadRef = useRef<AsmEditorKeypadActions | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [editorSessionId, setEditorSessionId] = useState(0);

  const handleHistoryStateChange = useCallback((nextCanUndo: boolean, nextCanRedo: boolean) => {
    setCanUndo(nextCanUndo);
    setCanRedo(nextCanRedo);
  }, []);

  const handleUndoEditor = useCallback(() => {
    editorKeypadRef.current?.undo();
  }, []);

  const handleRedoEditor = useCallback(() => {
    editorKeypadRef.current?.redo();
  }, []);

  const handleInsertTextToEditor = useCallback((text: string) => {
    editorKeypadRef.current?.insertText(text);
  }, []);

  const handleCopyFromEditor = useCallback(async () => {
    if (!editorKeypadRef.current) return false;
    return editorKeypadRef.current.copySelection();
  }, []);

  const handlePasteToEditor = useCallback(async () => {
    if (!editorKeypadRef.current) return 'empty' as const;
    return editorKeypadRef.current.pasteAtCursor();
  }, []);

  const handleDeleteTabInEditor = useCallback(() => {
    editorKeypadRef.current?.deleteTab();
  }, []);

  const handleToggleCommentBlockInEditor = useCallback(() => {
    editorKeypadRef.current?.toggleCommentBlock();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_LAYOUT, JSON.stringify(layout));
    } catch {
      // ignore
    }
  }, [layout]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.classList.toggle('light', theme === 'light');
    root.classList.toggle('dusk', theme === 'dusk');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'light' ? '#f8fafc' : '#0B0E14');
    }
    try {
      localStorage.setItem(STORAGE_KEY_THEME, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_MOBILE_MODE, String(mobileMode));
    } catch {
      // ignore
    }
  }, [mobileMode]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_TREE_COLLAPSED, String(projectTreeCollapsed));
    } catch {
      // ignore
    }
  }, [projectTreeCollapsed]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_ABBREVIATION, String(abbreviation));
    } catch {
      // ignore
    }
  }, [abbreviation]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_RIGHT_COLLAPSED, String(rightPaneCollapsed));
    } catch {
      // ignore
    }
  }, [rightPaneCollapsed]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_VIRTUAL_KEYPAD, JSON.stringify(virtualKeypad));
      localStorage.setItem(STORAGE_KEY_FLOAT_KEYS, String(virtualKeypad.floatKeys));
    } catch {
      // ignore
    }
  }, [virtualKeypad]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_LOCK_LAYOUT, String(lockLayout));
    } catch {
      // ignore
    }
  }, [lockLayout]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_CODE_FONT_WEIGHT, String(codeFontWeight));
    } catch {
      // ignore
    }
  }, [codeFontWeight]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_SWAP_BOTTOM_PANES, String(swapBottomPanes));
    } catch {
      // ignore
    }
  }, [swapBottomPanes]);

  useEffect(() => {
    document.documentElement.classList.toggle('no-blur', optimizations.disableBackdropBlur);
    try {
      localStorage.setItem(STORAGE_KEY_OPTIMIZATIONS, JSON.stringify(optimizations));
    } catch {
      // ignore
    }
  }, [optimizations]);

  const startDrag = useCallback(
    (
      e: React.PointerEvent<HTMLDivElement>,
      cursor: 'col-resize' | 'row-resize',
      onMove: (ev: PointerEvent) => void
    ) => {
      if (lockLayout) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      e.preventDefault();
      const target = e.currentTarget;
      const pointerId = e.pointerId;
      const startX = e.clientX;
      const startY = e.clientY;
      const isTouchLike = e.pointerType === 'touch' || e.pointerType === 'pen';
      let activated = !isTouchLike;

      try {
        target.setPointerCapture(pointerId);
      } catch {
        // ignore if unsupported
      }

      document.body.style.userSelect = 'none';
      document.body.style.cursor = cursor;

      const cleanup = () => {
        document.body.style.userSelect = '';
        document.body.style.cursor = '';
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleEnd);
        window.removeEventListener('pointercancel', handleEnd);
        window.removeEventListener('blur', cleanup);
        target.removeEventListener('lostpointercapture', cleanup);
        try {
          if (target.hasPointerCapture(pointerId)) {
            target.releasePointerCapture(pointerId);
          }
        } catch {
          // ignore
        }
      };

      const handleMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        if (ev.pointerType === 'mouse' && ev.buttons === 0) {
          cleanup();
          return;
        }
        if (!activated) {
          const dx = Math.abs(ev.clientX - startX);
          const dy = Math.abs(ev.clientY - startY);
          const primary = cursor === 'col-resize' ? dx : dy;
          const orthogonal = cursor === 'col-resize' ? dy : dx;
          // Cancel immediately if user is scrolling orthogonally on touch/pen
          if (orthogonal > 10 && orthogonal > primary) {
            cleanup();
            return;
          }
          if (primary < 8) return;
          activated = true;
        }
        onMove(ev);
      };

      const handleEnd = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        cleanup();
      };

      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleEnd);
      window.addEventListener('pointercancel', handleEnd);
      window.addEventListener('blur', cleanup);
      target.addEventListener('lostpointercapture', cleanup);
    },
    [lockLayout]
  );

  // Persist complete project workspace (localStorage fast mirror + IndexedDB multi-project DB)
  const workspaceSnapshotRef = useRef<SavedWorkspace>({
    projectId: activeProjectId,
    projectName,
    nodes,
    breakpoints,
    activeFileId,
    openTabIds,
    selectedTemplateId,
    bootMode,
    deletedEntries,
  });
  workspaceSnapshotRef.current = {
    projectId: activeProjectId,
    projectName,
    nodes,
    breakpoints,
    activeFileId,
    openTabIds,
    selectedTemplateId,
    bootMode,
    deletedEntries,
  };

  const buildCurrentProjectRecord = useCallback((now = Date.now()): StoredProjectRecord => {
    const snap = workspaceSnapshotRef.current;
    return {
      id: activeProjectIdRef.current,
      projectName: snap.projectName,
      nodes: snap.nodes,
      breakpoints: snap.breakpoints,
      activeFileId: snap.activeFileId,
      openTabIds: snap.openTabIds,
      selectedTemplateId: snap.selectedTemplateId,
      bootMode: bootModeRef.current,
      deletedEntries: snap.deletedEntries ?? [],
      createdAt: activeProjectCreatedAtRef.current,
      updatedAt: now,
    };
  }, []);

  const dbBootstrappedRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);

  const writeLocalMirror = useCallback((record: StoredProjectRecord) => {
    try {
      localStorage.setItem(STORAGE_KEY_ACTIVE_PROJECT_ID, record.id);
      localStorage.setItem(
        STORAGE_KEY_WORKSPACE,
        JSON.stringify({
          projectId: record.id,
          projectName: record.projectName,
          nodes: record.nodes,
          breakpoints: record.breakpoints,
          activeFileId: record.activeFileId,
          openTabIds: record.openTabIds,
          selectedTemplateId: record.selectedTemplateId,
          bootMode: record.bootMode,
          deletedEntries: record.deletedEntries,
          updatedAt: record.updatedAt,
        } satisfies SavedWorkspace)
      );
      localStorage.setItem(STORAGE_KEY_NODES, JSON.stringify(record.nodes));
      localStorage.setItem(STORAGE_KEY_BPS, JSON.stringify(record.breakpoints));
      localStorage.setItem(STORAGE_KEY_TRASH, JSON.stringify(record.deletedEntries));
    } catch {
      // ignore localStorage quota errors — IndexedDB persists full project
    }
  }, []);

  const flushWorkspace = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const record = buildCurrentProjectRecord(Date.now());
    writeLocalMirror(record);
    const nextMeta = extractProjectMeta(record);
    setProjectMetas((prev) => {
      const idx = prev.findIndex((p) => p.id === record.id);
      if (idx === -1) return [nextMeta, ...prev];
      const copy = [...prev];
      copy[idx] = nextMeta;
      return copy;
    });
    if (dbBootstrappedRef.current) {
      void saveStoredProject(record);
    }
  }, [buildCurrentProjectRecord, writeLocalMirror]);

  useEffect(() => {
    if (optimizations.debounceSave) {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        flushWorkspace();
      }, 1000);
      return () => {
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
      };
    }
    flushWorkspace();
  }, [
    activeProjectId,
    projectName,
    nodes,
    breakpoints,
    activeFileId,
    openTabIds,
    selectedTemplateId,
    bootMode,
    deletedEntries,
    optimizations.debounceSave,
    flushWorkspace,
  ]);

  useEffect(() => {
    if (!lastDeletedId) return;
    const timer = window.setTimeout(() => {
      setLastDeletedId((curr) => (curr === lastDeletedId ? null : curr));
    }, 10000);
    return () => window.clearTimeout(timer);
  }, [lastDeletedId]);

  useEffect(() => {
    const onUnload = () => flushWorkspace();
    const onVisibility = () => {
      if (document.hidden && saveTimerRef.current !== null) {
        flushWorkspace();
      }
    };
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pagehide', onUnload);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('pagehide', onUnload);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [flushWorkspace]);

  // Core emulator instance
  const machineRef = useRef<SpectrumMachine | null>(null);
  if (!machineRef.current) {
    machineRef.current = new SpectrumMachine();
  }
  const machine = machineRef.current;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageDataRef = useRef<ImageData | null>(null);

  // Assembly & Debugger state
  const [assembly, setAssembly] = useState<AssemblyResult | null>(null);
  const [status, setStatus] = useState<ExecutionStatus>('idle');
  const statusRef = useRef<ExecutionStatus>('idle');
  statusRef.current = status;

  const [cpuSnap, setCpuSnap] = useState<CpuSnapshot>(() => machine.snapshot());
  const [prevCpuSnap, setPrevCpuSnap] = useState<CpuSnapshot | null>(null);
  const [callStack, setCallStack] = useState<CallFrame[]>([]);
  const [, setMemTick] = useState(0);
  const [audioMuted, setAudioMuted] = useState(true);

  const [logs, setLogs] = useState<ConsoleEntry[]>([]);
  const [jumpRequest, setJumpRequest] = useState<{
    filePath: string;
    line: number;
    seq: number;
  } | null>(null);

  // Refs used inside RAF loop
  const assemblyRef = useRef<AssemblyResult | null>(null);
  assemblyRef.current = assembly;
  const [basicSourceMap, setBasicSourceMap] = useState<BasicSourceMap | null>(null);
  const basicSourceMapRef = useRef<BasicSourceMap | null>(null);
  basicSourceMapRef.current = basicSourceMap;
  const [basicStepMode, setBasicStepMode] = useState<'statement' | 'line'>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_BASIC_STEP_MODE);
      if (saved === 'line' || saved === 'statement') return saved;
    } catch {
      // ignore
    }
    return 'statement';
  });
  const basicStepModeRef = useRef<'statement' | 'line'>(basicStepMode);
  basicStepModeRef.current = basicStepMode;

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_BASIC_STEP_MODE, basicStepMode);
    } catch {
      // ignore
    }
  }, [basicStepMode]);

  const basicBytesRef = useRef<Uint8Array | null>(null);
  const buildTargetKindRef = useRef<'asm' | 'basic' | null>(null);
  const bpAddrSetRef = useRef<Set<number>>(new Set());
  const bpBasicLineSetRef = useRef<Set<number>>(new Set());
  const suppressedBasicBpLineRef = useRef<number | null>(null);
  const lastBasicSubppcRef = useRef<number>(0);
  const flashCounterRef = useRef(0);
  const uiSyncCounterRef = useRef(0);

  // Compute file paths map
  const filePathById = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of nodes) {
      if (n.type === 'file') {
        map.set(n.id, buildPathForNode(n.id, nodes));
      }
    }
    return map;
  }, [nodes]);

  const fileIdByPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const [id, path] of filePathById) {
      map.set(path, id);
    }
    return map;
  }, [filePathById]);

  const allFilePaths = useMemo(() => Array.from(filePathById.values()), [filePathById]);

  const [symbolScanNodes, setSymbolScanNodes] = useState<ProjectNode[]>(nodes);
  useEffect(() => {
    if (!optimizations.fastEditorScroll) {
      setSymbolScanNodes(nodes);
      return;
    }
    const t = window.setTimeout(() => {
      setSymbolScanNodes(nodes);
    }, 350);
    return () => window.clearTimeout(t);
  }, [nodes, optimizations.fastEditorScroll]);

  // Live symbol scanner for autocomplete & Cmd+Click go-to-definition across all project files
  const projectSymbols = useMemo(() => {
    const mainFile = symbolScanNodes.find(
      (n) => n.type === 'file' && n.parentId === null && n.name === 'main.asm'
    );
    if (mainFile?.disabled) {
      return [];
    }
    const list: {
      name: string;
      kind: 'label' | 'constant';
      filePath: string;
      line: number;
      scope?: string;
    }[] = [];
    for (const n of symbolScanNodes) {
      if (n.type !== 'file' || !n.content || /\.(txt|md|bas)(?:$|\.)/i.test(n.name)) continue;
      const fp = filePathById.get(n.id) || n.name;
      const lines = n.content.split(/\r?\n/);
      let curScope = '';
      for (let i = 0; i < lines.length; i++) {
        const clean = lines[i].split(';')[0].trim();
        if (!clean) continue;
        const equM = /^([A-Za-z_.][A-Za-z0-9_.]*)\s+(?:EQU|=)\s+/i.exec(clean);
        if (equM) {
          list.push({
            name: equM[1],
            kind: 'constant',
            filePath: fp,
            line: i + 1,
            scope: equM[1].startsWith('.') ? curScope : undefined,
          });
          continue;
        }
        const lblM = /^([A-Za-z_.][A-Za-z0-9_.]*)\s*:/.exec(clean);
        if (lblM) {
          const isLocal = lblM[1].startsWith('.');
          if (!isLocal) curScope = lblM[1];
          list.push({
            name: lblM[1],
            kind: 'label',
            filePath: fp,
            line: i + 1,
            scope: isLocal ? curScope : undefined,
          });
        }
      }
    }
    return list;
  }, [symbolScanNodes, filePathById]);

  // Recompute breakpoint addresses & BASIC lines whenever breakpoints or build maps change
  useEffect(() => {
    const addrSet = new Set<number>();
    const basicSet = new Set<number>();
    for (const bp of breakpoints) {
      if (!bp.enabled) continue;
      if (assembly) {
        const addr = assembly.lineToAddress.get(`${bp.filePath}:${bp.line}`);
        if (addr !== undefined) {
          addrSet.add(addr);
        }
      }
      if (basicSourceMap) {
        const basicLine = basicSourceMap.editorLineToBasicLine.get(`${bp.filePath}:${bp.line}`);
        if (basicLine !== undefined) {
          basicSet.add(basicLine);
        }
      }
    }
    bpAddrSetRef.current = addrSet;
    bpBasicLineSetRef.current = basicSet;
  }, [breakpoints, assembly, basicSourceMap]);

  const appendLog = useCallback(
    (level: ConsoleEntry['level'], message: string, filePath?: string, line?: number) => {
      setLogs((prev) => [
        ...prev.slice(-150),
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: nowTimeStr(),
          level,
          message,
          filePath,
          line,
        },
      ]);
    },
    []
  );

  const renderCanvas = useCallback(
    (force = false) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      if (!force && optimizationsRef.current.skipStaticCanvas) {
        if (canvas.clientWidth === 0 || canvas.clientHeight === 0) {
          return;
        }
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      if (!imageDataRef.current) {
        imageDataRef.current = ctx.createImageData(256, 192);
      }
      const flashInvert = Math.floor(flashCounterRef.current / 16) % 2 === 1;
      machine.renderScreen(imageDataRef.current, flashInvert);
      ctx.putImageData(imageDataRef.current, 0, 0);
    },
    [machine]
  );

  useEffect(() => {
    if (!rightPaneCollapsed || (mobileMode && mobilePane === 'emulator')) {
      renderCanvas(true);
    }
  }, [rightPaneCollapsed, mobileMode, mobilePane, renderCanvas]);

  const syncUiFromMachine = useCallback(
    (capturePrev = true) => {
      setCpuSnap((prev) => {
        if (capturePrev) setPrevCpuSnap(prev);
        return machine.snapshot();
      });
      setCallStack([...machine.callStack]);
      setMemTick((t) => t + 1);
      renderCanvas(true);
    },
    [machine, renderCanvas]
  );

  const jumpToSource = useCallback(
    (filePath: string, line: number) => {
      const targetId = fileIdByPath.get(filePath);
      if (!targetId) return;
      setActiveFileId(targetId);
      setOpenTabIds((prev) => (prev.includes(targetId) ? prev : [...prev, targetId]));
      setJumpRequest({ filePath, line, seq: Date.now() });
    },
    [fileIdByPath]
  );

  // Apply a stored project record into active editor/emulator state
  const applyProjectRecord = useCallback(
    (record: StoredProjectRecord) => {
      const fileIds = new Set(record.nodes.filter((n) => n.type === 'file').map((n) => n.id));
      const fallback =
        record.nodes.find((n) => n.type === 'file' && n.name === 'main.asm' && n.parentId === null) ||
        record.nodes.find((n) => n.type === 'file')!;
      const validTabs = record.openTabIds.filter((id) => fileIds.has(id));
      const nextActive = fileIds.has(record.activeFileId) ? record.activeFileId : fallback.id;
      const nextTabs = validTabs.length > 0 ? validTabs : [nextActive];
      const nextBoot: BootMode = record.bootMode === 'fast' ? 'fast' : 'rom';

      activeProjectIdRef.current = record.id;
      activeProjectCreatedAtRef.current = record.createdAt;
      bootModeRef.current = nextBoot;
      workspaceSnapshotRef.current = {
        projectId: record.id,
        projectName: record.projectName,
        nodes: record.nodes,
        breakpoints: record.breakpoints,
        activeFileId: nextActive,
        openTabIds: nextTabs,
        selectedTemplateId: record.selectedTemplateId,
        bootMode: nextBoot,
        deletedEntries: record.deletedEntries,
      };
      writeLocalMirror({
        ...record,
        activeFileId: nextActive,
        openTabIds: nextTabs,
        bootMode: nextBoot,
      });

      setStatus('idle');
      setAssembly(null);
      assemblyRef.current = null;
      setBasicSourceMap(null);
      basicSourceMapRef.current = null;
      basicBytesRef.current = null;
      buildTargetKindRef.current = null;
      suppressedBasicBpLineRef.current = null;
      lastBasicSubppcRef.current = 0;
      setPrevCpuSnap(null);

      setActiveProjectId(record.id);
      setProjectName(record.projectName);
      setNodes(record.nodes);
      setBreakpoints(record.breakpoints);
      setDeletedEntries(record.deletedEntries);
      setLastDeletedId(null);
      setSelectedTemplateId(record.selectedTemplateId);
      setBootMode(nextBoot);
      setActiveFileId(nextActive);
      setOpenTabIds(nextTabs);
      setEditorSessionId((s) => s + 1);

      if (nextBoot === 'rom') {
        machine.bootRomToBasicReady(90);
      } else {
        machine.resetMachine(0x8000);
      }
      syncUiFromMachine(false);
    },
    [machine, syncUiFromMachine, writeLocalMirror]
  );

  // Initial screen render & IndexedDB multi-project bootstrap / localStorage migration
  useEffect(() => {
    if (bootModeRef.current === 'rom') {
      machine.bootRomToBasicReady(90);
    } else {
      machine.resetMachine(0x8000);
    }
    syncUiFromMachine(false);

    let cancelled = false;
    void (async () => {
      const dbProjects = await listStoredProjects();
      if (cancelled) return;

      if (dbProjects.length === 0) {
        // First run with IndexedDB: migrate current localStorage workspace seamlessly
        const initialRecord = buildCurrentProjectRecord(initialWs.updatedAt || Date.now());
        await saveStoredProject(initialRecord);
        if (cancelled) return;
        writeLocalMirror(initialRecord);
        setProjectMetas([extractProjectMeta(initialRecord)]);
        dbBootstrappedRef.current = true;
        return;
      }

      let storedActiveId = '';
      try {
        storedActiveId = localStorage.getItem(STORAGE_KEY_ACTIVE_PROJECT_ID) || '';
      } catch {
        // ignore
      }

      const target =
        dbProjects.find((p) => p.id === storedActiveId) ??
        dbProjects[0];

      const localWasSameProject = target.id === activeProjectIdRef.current;
      const localUpdatedAt = initialWs.updatedAt || 0;

      if (localWasSameProject && localUpdatedAt > target.updatedAt) {
        const mergedRecord = buildCurrentProjectRecord(localUpdatedAt);
        mergedRecord.createdAt = target.createdAt;
        activeProjectCreatedAtRef.current = target.createdAt;
        await saveStoredProject(mergedRecord);
        if (cancelled) return;
        const refreshed = dbProjects.map((p) => (p.id === mergedRecord.id ? mergedRecord : p));
        setProjectMetas(refreshed.map(extractProjectMeta));
      } else {
        setProjectMetas(dbProjects.map(extractProjectMeta));
        if (!localWasSameProject || target.updatedAt > localUpdatedAt) {
          applyProjectRecord(target);
        } else {
          activeProjectCreatedAtRef.current = target.createdAt;
        }
      }
      dbBootstrappedRef.current = true;
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Compile project (ASM, BASIC, or hybrid ASM + BASIC depending on active files & eye toggles)
  const compileCurrentProject = useCallback((): {
    mode: 'none' | 'asm' | 'basic' | 'hybrid';
    result: AssemblyResult;
    basicBytes: Uint8Array | null;
    basicLineCount: number;
    basicSourceMap: BasicSourceMap | null;
  } => {
    const filesMap = new Map<string, string>();
    for (const n of nodes) {
      if (n.type === 'file') {
        const fp = filePathById.get(n.id);
        if (fp) filesMap.set(fp, n.content ?? '');
      }
    }

    const mainNode = nodes.find(
      (n) => n.type === 'file' && n.parentId === null && n.name === 'main.asm'
    );
    const basicNode = nodes.find(
      (n) =>
        n.type === 'file' &&
        n.parentId === null &&
        n.name.toLowerCase() === 'basic.bas'
    );

    const asmActive = Boolean(mainNode && !mainNode.disabled);
    const basicActive = Boolean(basicNode && !basicNode.disabled);

    const emptyResult = (diagnostics: CompileDiagnostic[]): AssemblyResult => ({
      success: !diagnostics.some((d) => d.severity === 'error'),
      segments: [],
      entryPoint: 0x5ccb,
      totalBytes: 0,
      symbols: {},
      addressToLabel: new Map(),
      sourceMap: new Map(),
      lineToAddress: new Map(),
      diagnostics,
    });

    if (!asmActive && !basicActive) {
      const targetPath = mainNode
        ? filePathById.get(mainNode.id) || 'main.asm'
        : basicNode
          ? filePathById.get(basicNode.id) || basicNode.name
          : 'main.asm';
      const diag: CompileDiagnostic = {
        severity: 'error',
        filePath: targetPath,
        line: 1,
        message: 'Включите хотя бы один файл для сборки (значок глаза рядом с main.asm или basic.bas).',
      };
      const res = emptyResult([diag]);
      assemblyRef.current = res;
      setAssembly(res);
      basicSourceMapRef.current = null;
      setBasicSourceMap(null);
      return { mode: 'none', result: res, basicBytes: null, basicLineCount: 0, basicSourceMap: null };
    }

    if (asmActive && !basicActive) {
      const res = assembleProject(filesMap, 'main.asm');
      assemblyRef.current = res;
      setAssembly(res);
      basicSourceMapRef.current = null;
      setBasicSourceMap(null);
      return { mode: 'asm', result: res, basicBytes: null, basicLineCount: 0, basicSourceMap: null };
    }

    const basicPath = basicNode ? filePathById.get(basicNode.id) || basicNode.name : 'basic.bas';
    const basicSource = basicNode?.content ?? '';

    if (!asmActive && basicActive) {
      const basicRes = compileBasicSource(basicSource, {}, basicPath, { asmEnabled: false });
      const res = emptyResult(basicRes.diagnostics);
      assemblyRef.current = res;
      setAssembly(res);
      basicSourceMapRef.current = basicRes.sourceMap;
      setBasicSourceMap(basicRes.sourceMap);
      return {
        mode: 'basic',
        result: res,
        basicBytes: basicRes.bytes,
        basicLineCount: basicRes.lineCount,
        basicSourceMap: basicRes.sourceMap,
      };
    }

    // Both main.asm and basic.bas active (hybrid ASM + BASIC)
    const asmRes = assembleProject(filesMap, 'main.asm');
    const basicRes = compileBasicSource(basicSource, asmRes.symbols, basicPath, {
      asmEnabled: true,
    });
    const combined: AssemblyResult = {
      ...asmRes,
      success: asmRes.success && basicRes.success,
      diagnostics: [...asmRes.diagnostics, ...basicRes.diagnostics],
    };
    assemblyRef.current = combined;
    setAssembly(combined);
    basicSourceMapRef.current = basicRes.sourceMap;
    setBasicSourceMap(basicRes.sourceMap);
    return {
      mode: 'hybrid',
      result: combined,
      basicBytes: basicRes.bytes,
      basicLineCount: basicRes.lineCount,
      basicSourceMap: basicRes.sourceMap,
    };
  }, [nodes, filePathById]);

  const loadBuildIntoMachine = useCallback(
    (build: {
      mode: 'none' | 'asm' | 'basic' | 'hybrid';
      result: AssemblyResult;
      basicBytes: Uint8Array | null;
      basicSourceMap: BasicSourceMap | null;
    }) => {
      suppressedBasicBpLineRef.current = null;
      lastBasicSubppcRef.current = 0;

      if ((build.mode === 'basic' || build.mode === 'hybrid') && build.basicBytes) {
        basicBytesRef.current = build.basicBytes;
        buildTargetKindRef.current = 'basic';
        machine.loadBasicProgram(
          build.basicBytes,
          build.result.segments,
          build.result.addressToLabel,
          build.result.sourceMap
        );
      } else {
        basicBytesRef.current = null;
        buildTargetKindRef.current = 'asm';
        machine.loadProgram(
          build.result.segments,
          build.result.entryPoint,
          build.result.addressToLabel,
          build.result.sourceMap,
          bootMode
        );
      }

      const bpSet = new Set<number>();
      const basicBpSet = new Set<number>();
      for (const bp of breakpoints) {
        if (!bp.enabled) continue;
        const addr = build.result.lineToAddress.get(`${bp.filePath}:${bp.line}`);
        if (addr !== undefined) bpSet.add(addr);
        const basicLine = build.basicSourceMap?.editorLineToBasicLine.get(`${bp.filePath}:${bp.line}`);
        if (basicLine !== undefined) basicBpSet.add(basicLine);
      }
      bpAddrSetRef.current = bpSet;
      bpBasicLineSetRef.current = basicBpSet;
    },
    [machine, bootMode, breakpoints]
  );

  // Build and Run
  const handleBuildAndRun = useCallback(() => {
    flushWorkspace();
    if (!audioMuted) {
      machine.ensureAudioStarted();
    }
    const build = compileCurrentProject();
    const res = build.result;
    if (!res.success) {
      setStatus('error');
      const firstErr = res.diagnostics.find((d) => d.severity === 'error');
      appendLog(
        'error',
        `Сборка завершилась с ошибками (${res.diagnostics.length}).`,
        firstErr?.filePath,
        firstErr?.line
      );
      for (const d of res.diagnostics) {
        appendLog('error', d.message, d.filePath, d.line);
      }
      if (firstErr) {
        jumpToSource(firstErr.filePath, firstErr.line);
      }
      return;
    }

    loadBuildIntoMachine(build);

    if (build.mode === 'basic' && build.basicBytes) {
      appendLog(
        'success',
        `Сборка BASIC успешна: ${build.basicLineCount} стр., ${build.basicBytes.length} байт, старт в ROM BASIC`
      );
    } else if (build.mode === 'hybrid' && build.basicBytes) {
      const basicEnd = 0x5ccb + build.basicBytes.length + 16;
      const overlapSeg = res.segments.find((s) => s.org < basicEnd && s.org + s.bytes.length > 0x5ccb);
      if (overlapSeg) {
        appendLog(
          'warning',
          `Внимание: ASM-код (#${overlapSeg.org.toString(16).toUpperCase().padStart(4, '0')}) перекрывает область BASIC (#5CCB..#${basicEnd.toString(16).toUpperCase().padStart(4, '0')}).`
        );
      }
      appendLog(
        'success',
        `Сборка успешна: BASIC (${build.basicLineCount} стр., ${build.basicBytes.length} Б) + ASM (${res.totalBytes} Б), старт с basic.bas`
      );
    } else {
      const modeLabel = bootMode === 'rom' ? 'ROM BASIC Ready → CALL' : 'Fast Boot → JP';
      appendLog(
        'success',
        `Сборка успешна: ${res.totalBytes} байт, ${modeLabel} #${res.entryPoint
          .toString(16)
          .toUpperCase()
          .padStart(4, '0')}, символов: ${Object.keys(res.symbols).length}`
      );
    }

    setPrevCpuSnap(null);
    setStatus('running');
    syncUiFromMachine(false);
  }, [flushWorkspace, compileCurrentProject, loadBuildIntoMachine, bootMode, appendLog, jumpToSource, syncUiFromMachine, audioMuted, machine]);

  const getCurrentDebugLocation = useCallback((): {
    filePath: string;
    line: number;
    stmt?: BasicStatementLoc;
  } | null => {
    const asmLoc = assemblyRef.current?.sourceMap.get(machine.cpu.pc);
    if (asmLoc) return asmLoc;

    if (
      buildTargetKindRef.current === 'basic' &&
      basicSourceMapRef.current &&
      !machine.basicProgramEnded &&
      machine.cpu.pc !== ZX_ROM_MAIN_4
    ) {
      const pos = machine.readBasicPosition();
      if (pos.ppc >= 1 && pos.ppc <= 9999) {
        const stmt =
          basicSourceMapRef.current.statements.get(`${pos.ppc}:${pos.subppc}`) ??
          basicSourceMapRef.current.statementsByBasicLine.get(pos.ppc)?.[0];
        if (stmt) {
          return { filePath: stmt.filePath, line: stmt.editorLine, stmt };
        }
      }
    }
    return null;
  }, [machine]);

  const jumpToCurrentDebugLocation = useCallback(() => {
    const loc = getCurrentDebugLocation();
    if (loc) jumpToSource(loc.filePath, loc.line);
    return loc;
  }, [getCurrentDebugLocation, jumpToSource]);

  const reportBasicStepOutcome = useCallback(
    (res: {
      reason: 'stmt' | 'asm' | 'bp-asm' | 'bp-basic' | 'ended' | 'halted' | 'limit';
      suppressedBasicBpLine: number | null;
      lastSubppc: number;
    }) => {
      suppressedBasicBpLineRef.current = res.suppressedBasicBpLine;
      lastBasicSubppcRef.current = res.lastSubppc;
      setStatus(res.reason === 'halted' ? 'halted' : 'paused');
      syncUiFromMachine(true);
      const loc = jumpToCurrentDebugLocation();

      if (res.reason === 'bp-asm') {
        appendLog(
          'warning',
          `Точка останова ASM (#${machine.cpu.pc.toString(16).toUpperCase().padStart(4, '0')})`,
          loc?.filePath,
          loc?.line
        );
      } else if (res.reason === 'bp-basic') {
        const pos = machine.readBasicPosition();
        appendLog(
          'warning',
          `Точка останова BASIC: строка ${pos.ppc}`,
          loc?.filePath,
          loc?.line
        );
      } else if (res.reason === 'ended') {
        const errNr = machine.memory[0x5c3a];
        appendLog(
          'info',
          errNr === 8 ? 'Программа BASIC остановлена (STOP).' : 'Программа BASIC завершена.'
        );
      } else if (res.reason === 'limit') {
        appendLog(
          'warning',
          'Лимит шага (ожидание клавиши, PAUSE 0 или долгий цикл) — нажмите Continue или используйте клавиатуру.',
          loc?.filePath,
          loc?.line
        );
      }
    },
    [machine, syncUiFromMachine, jumpToCurrentDebugLocation, appendLog]
  );

  // Pause
  const handlePause = useCallback(() => {
    machine.setAudioRunning(false);
    let guard = 0;
    while (machine.callStack.some((f) => f.kind === 'INT') && guard++ < 2000) {
      machine.cpu.step();
    }
    setStatus('paused');
    syncUiFromMachine(true);
    const loc = jumpToCurrentDebugLocation();
    if (loc?.stmt) {
      const blockLabel =
        loc.stmt.statementCount > 1
          ? `, блок ${loc.stmt.statementIndex + 1}/${loc.stmt.statementCount}`
          : '';
      appendLog(
        'info',
        `Пауза на BASIC стр. ${loc.stmt.basicLineNumber}${blockLabel}`,
        loc.filePath,
        loc.line
      );
    } else {
      appendLog(
        'info',
        `Пауза на #${machine.cpu.pc.toString(16).toUpperCase().padStart(4, '0')}`,
        loc?.filePath,
        loc?.line
      );
    }
  }, [machine, syncUiFromMachine, jumpToCurrentDebugLocation, appendLog]);

  // Continue / Resume
  const handleContinue = useCallback(() => {
    if (!assemblyRef.current?.success) {
      handleBuildAndRun();
      return;
    }
    // Step past current ASM or BASIC breakpoint before resuming
    if (bpAddrSetRef.current.has(machine.cpu.pc)) {
      const startPc = machine.cpu.pc;
      const isBlockRepeat = machine.isRepeatingBlockOp(startPc);
      let blockGuard = 0;
      machine.cpu.step();
      while (isBlockRepeat && machine.cpu.pc === startPc && blockGuard < 2000000) {
        blockGuard += machine.cpu.step();
      }
    } else if (
      buildTargetKindRef.current === 'basic' &&
      machine.cpu.pc === ZX_ROM_BASIC_STMT
    ) {
      const pos = machine.readBasicPosition();
      if (pos.ppc >= 1 && pos.ppc <= 9999 && bpBasicLineSetRef.current.has(pos.ppc)) {
        suppressedBasicBpLineRef.current = pos.ppc;
        lastBasicSubppcRef.current = pos.rawSubppc;
      }
      machine.cpu.step();
    }
    if (!audioMuted) {
      machine.ensureAudioStarted();
    }
    setStatus('running');
  }, [handleBuildAndRun, machine, audioMuted]);

  // Reset
  const handleReset = useCallback(() => {
    machine.setAudioRunning(false);
    const res = assemblyRef.current;
    suppressedBasicBpLineRef.current = null;
    lastBasicSubppcRef.current = 0;
    if (res && res.success) {
      if (buildTargetKindRef.current === 'basic' && basicBytesRef.current) {
        machine.loadBasicProgram(
          basicBytesRef.current,
          res.segments,
          res.addressToLabel,
          res.sourceMap
        );
        machine.advanceBasicToFirstStatement();
      } else {
        machine.loadProgram(res.segments, res.entryPoint, res.addressToLabel, res.sourceMap, bootMode);
      }
    } else if (bootMode === 'rom') {
      machine.bootRomToBasicReady(90);
    } else {
      machine.resetMachine(0x8000);
    }
    setPrevCpuSnap(null);
    setStatus('paused');
    syncUiFromMachine(false);
    jumpToCurrentDebugLocation();
    appendLog('info', 'Процессор и память сброшены.');
  }, [machine, bootMode, syncUiFromMachine, jumpToCurrentDebugLocation, appendLog]);

  // Ensure compiled before single-stepping if idle
  const ensureReadyForDebug = useCallback(
    (advanceBasicToStart = true): boolean => {
      if (assemblyRef.current && assemblyRef.current.success) {
        if (
          advanceBasicToStart &&
          buildTargetKindRef.current === 'basic' &&
          machine.cpu.pc === 0x12b4
        ) {
          machine.advanceBasicToFirstStatement();
          syncUiFromMachine(false);
        }
        return true;
      }
      const build = compileCurrentProject();
      const res = build.result;
      if (!res.success) {
        setStatus('error');
        const firstErr = res.diagnostics[0];
        if (firstErr) {
          appendLog('error', firstErr.message, firstErr.filePath, firstErr.line);
          jumpToSource(firstErr.filePath, firstErr.line);
        }
        return false;
      }
      loadBuildIntoMachine(build);
      if (
        advanceBasicToStart &&
        (build.mode === 'basic' || build.mode === 'hybrid')
      ) {
        machine.advanceBasicToFirstStatement();
      }
      syncUiFromMachine(false);
      return true;
    },
    [compileCurrentProject, loadBuildIntoMachine, machine, syncUiFromMachine, appendLog, jumpToSource]
  );

  // Step Into (1 Z80 instruction in ASM, or next : block / line / USR entry in BASIC)
  const handleStepInto = useCallback(() => {
    if (!ensureReadyForDebug(true)) return;
    if (statusRef.current === 'running') setStatus('paused');

    if (buildTargetKindRef.current === 'basic' && !machine.isInUserAsm()) {
      const res = machine.stepBasicDebug(
        'into',
        basicStepModeRef.current,
        bpAddrSetRef.current,
        bpBasicLineSetRef.current,
        suppressedBasicBpLineRef.current
      );
      reportBasicStepOutcome(res);
      return;
    }

    // If CPU is HALTed with interrupts enabled, wake it via IM1 interrupt so user can step
    if (machine.cpu.halted && machine.cpu.iff1) {
      machine.cpu.interrupt();
    } else {
      machine.cpu.step();
    }
    // Step out of the 48K ROM IM1 ISR ($0038) automatically so user lands back in ASM code
    let guard = 0;
    while (machine.callStack.some((f) => f.kind === 'INT') && guard++ < 2000) {
      machine.cpu.step();
    }

    // If ASM executed final RET from USR back into BASIC ROM, advance to next BASIC statement
    if (buildTargetKindRef.current === 'basic' && !machine.isInUserAsm()) {
      const res = machine.stepBasicDebug(
        'to-stmt',
        basicStepModeRef.current,
        bpAddrSetRef.current,
        bpBasicLineSetRef.current,
        suppressedBasicBpLineRef.current
      );
      reportBasicStepOutcome(res);
      return;
    }

    setStatus(machine.cpu.halted && !machine.cpu.iff1 ? 'halted' : 'paused');
    syncUiFromMachine(true);
    jumpToCurrentDebugLocation();
  }, [ensureReadyForDebug, machine, reportBasicStepOutcome, syncUiFromMachine, jumpToCurrentDebugLocation]);

  // Step Over
  const handleStepOver = useCallback(() => {
    if (!ensureReadyForDebug(true)) return;
    if (statusRef.current === 'running') setStatus('paused');

    if (buildTargetKindRef.current === 'basic' && !machine.isInUserAsm()) {
      const res = machine.stepBasicDebug(
        'over',
        basicStepModeRef.current,
        bpAddrSetRef.current,
        bpBasicLineSetRef.current,
        suppressedBasicBpLineRef.current
      );
      reportBasicStepOutcome(res);
      return;
    }

    const startPc = machine.cpu.pc;
    const { isOver, nextAddr, isBlockRepeat } = machine.isCallOrStepOverTarget(startPc);
    if (!isOver) {
      handleStepInto();
      return;
    }

    const maxCycles = 2000000;
    let cycles = 0;
    let hitBp = false;

    // Execute first instruction (the CALL/RST/LDIR)
    cycles += machine.cpu.step();
    while (machine.cpu.pc !== nextAddr && cycles < maxCycles) {
      if (
        bpAddrSetRef.current.has(machine.cpu.pc) &&
        !(isBlockRepeat && machine.cpu.pc === startPc)
      ) {
        hitBp = true;
        break;
      }
      if (machine.cpu.halted) {
        if (machine.cpu.iff1) machine.cpu.interrupt();
        else break;
      }
      cycles += machine.cpu.step();
    }

    if (!hitBp && buildTargetKindRef.current === 'basic' && !machine.isInUserAsm()) {
      const res = machine.stepBasicDebug(
        'to-stmt',
        basicStepModeRef.current,
        bpAddrSetRef.current,
        bpBasicLineSetRef.current,
        suppressedBasicBpLineRef.current
      );
      reportBasicStepOutcome(res);
      return;
    }

    setStatus('paused');
    syncUiFromMachine(true);
    const loc = jumpToCurrentDebugLocation();
    if (hitBp) {
      appendLog(
        'warning',
        `Точка останова во время Step Over (#${machine.cpu.pc.toString(16).toUpperCase().padStart(4, '0')})`,
        loc?.filePath,
        loc?.line
      );
    }
  }, [ensureReadyForDebug, machine, reportBasicStepOutcome, handleStepInto, syncUiFromMachine, jumpToCurrentDebugLocation, appendLog]);

  // Step Out
  const handleStepOut = useCallback(() => {
    if (!ensureReadyForDebug(true)) return;
    if (statusRef.current === 'running') setStatus('paused');

    if (buildTargetKindRef.current === 'basic' && !machine.isInUserAsm()) {
      const res = machine.stepBasicDebug(
        'out',
        basicStepModeRef.current,
        bpAddrSetRef.current,
        bpBasicLineSetRef.current,
        suppressedBasicBpLineRef.current
      );
      reportBasicStepOutcome(res);
      return;
    }

    const startDepth = machine.callStack.length;
    if (startDepth === 0) {
      handleStepInto();
      return;
    }

    const maxCycles = 800000;
    let cycles = 0;
    let hitBp = false;

    while (machine.callStack.length >= startDepth && cycles < maxCycles) {
      if (bpAddrSetRef.current.has(machine.cpu.pc) && cycles > 0) {
        hitBp = true;
        break;
      }
      if (machine.cpu.halted) {
        if (machine.cpu.iff1) machine.cpu.interrupt();
        else break;
      }
      cycles += machine.cpu.step();
    }

    if (!hitBp && buildTargetKindRef.current === 'basic' && !machine.isInUserAsm()) {
      const res = machine.stepBasicDebug(
        'to-stmt',
        basicStepModeRef.current,
        bpAddrSetRef.current,
        bpBasicLineSetRef.current,
        suppressedBasicBpLineRef.current
      );
      reportBasicStepOutcome(res);
      return;
    }

    setStatus('paused');
    syncUiFromMachine(true);
    const loc = jumpToCurrentDebugLocation();
    if (hitBp) {
      appendLog(
        'warning',
        `Точка останова во время Step Out (#${machine.cpu.pc.toString(16).toUpperCase().padStart(4, '0')})`,
        loc?.filePath,
        loc?.line
      );
    }
  }, [ensureReadyForDebug, machine, reportBasicStepOutcome, handleStepInto, syncUiFromMachine, jumpToCurrentDebugLocation, appendLog]);

  // Run / Advance execution to next breakpoint
  const handleRunToNextBreakpoint = useCallback(() => {
    if (!ensureReadyForDebug(false)) return;

    if (bpAddrSetRef.current.size === 0 && bpBasicLineSetRef.current.size === 0) {
      appendLog('warning', 'Нет активных точек останова в проекте.');
      return;
    }

    // If currently stopped on a breakpoint, step past it before searching for the next one
    if (bpAddrSetRef.current.has(machine.cpu.pc)) {
      const startPc = machine.cpu.pc;
      const isBlockRepeat = machine.isRepeatingBlockOp(startPc);
      if (machine.cpu.halted && machine.cpu.iff1) {
        machine.cpu.interrupt();
      } else {
        machine.cpu.step();
      }
      let blockGuard = 0;
      while (isBlockRepeat && machine.cpu.pc === startPc && blockGuard < 2000000) {
        blockGuard += machine.cpu.step();
      }
      let intGuard = 0;
      while (machine.callStack.some((f) => f.kind === 'INT') && intGuard++ < 2000) {
        machine.cpu.step();
      }
    } else if (
      buildTargetKindRef.current === 'basic' &&
      machine.cpu.pc === ZX_ROM_BASIC_STMT
    ) {
      const pos = machine.readBasicPosition();
      if (pos.ppc >= 1 && pos.ppc <= 9999 && bpBasicLineSetRef.current.has(pos.ppc)) {
        suppressedBasicBpLineRef.current = pos.ppc;
        lastBasicSubppcRef.current = pos.rawSubppc;
      }
      machine.cpu.step();
    }

    const maxFrames = 120;
    let hitAsmBp = false;
    let hitBasicBpLine: number | null = null;
    let basicEnded = false;
    let deadHalt = false;
    const isBasicMode = buildTargetKindRef.current === 'basic';

    for (let f = 0; f < maxFrames; f++) {
      let frameCycles = 0;
      while (frameCycles < TSTATES_PER_FRAME) {
        const pc = machine.cpu.pc;
        if (bpAddrSetRef.current.has(pc)) {
          hitAsmBp = true;
          break;
        }
        if (isBasicMode) {
          if (pc === ZX_ROM_MAIN_4 && !machine.basicProgramEnded) {
            machine.basicProgramEnded = true;
            machine.finishBasicReport();
            basicEnded = true;
            break;
          }
          if (pc === ZX_ROM_BASIC_STMT) {
            const pos = machine.readBasicPosition();
            if (pos.ppc >= 1 && pos.ppc <= 9999 && pos.ch !== 0x3a && pos.ch !== 0x0d) {
              if (
                suppressedBasicBpLineRef.current !== null &&
                (pos.ppc !== suppressedBasicBpLineRef.current ||
                  (pos.rawSubppc === 0 && lastBasicSubppcRef.current > 0))
              ) {
                suppressedBasicBpLineRef.current = null;
              }
              lastBasicSubppcRef.current = pos.rawSubppc;
              if (
                bpBasicLineSetRef.current.has(pos.ppc) &&
                suppressedBasicBpLineRef.current !== pos.ppc
              ) {
                hitBasicBpLine = pos.ppc;
                break;
              }
            }
          }
        }
        if (machine.cpu.halted) {
          if (machine.cpu.iff1) {
            frameCycles = TSTATES_PER_FRAME;
            machine.cpu.tStates += 4;
            break;
          }
          deadHalt = true;
          break;
        }
        frameCycles += machine.cpu.step();
      }
      if (hitAsmBp || hitBasicBpLine !== null || basicEnded || deadHalt) break;
      machine.cpu.interrupt();
    }

    if (hitAsmBp) {
      setStatus('paused');
      syncUiFromMachine(true);
      const loc = jumpToCurrentDebugLocation();
      appendLog(
        'warning',
        `Точка останова: #${machine.cpu.pc.toString(16).toUpperCase().padStart(4, '0')}`,
        loc?.filePath,
        loc?.line
      );
      return;
    }

    if (hitBasicBpLine !== null) {
      setStatus('paused');
      syncUiFromMachine(true);
      const loc = jumpToCurrentDebugLocation();
      appendLog(
        'warning',
        `Точка останова BASIC: строка ${hitBasicBpLine}`,
        loc?.filePath,
        loc?.line
      );
      return;
    }

    if (basicEnded) {
      setStatus('paused');
      syncUiFromMachine(true);
      const errNr = machine.memory[0x5c3a];
      appendLog(
        'info',
        errNr === 8 ? 'Программа BASIC остановлена (STOP).' : 'Программа BASIC завершена.'
      );
      return;
    }

    if (deadHalt) {
      setStatus('halted');
      syncUiFromMachine(true);
      jumpToCurrentDebugLocation();
      appendLog('warning', 'Процессор остановлен (HALT с запрещёнными прерываниями).');
      return;
    }

    syncUiFromMachine(true);
    setStatus('running');
    appendLog('info', 'Выполнение продолжено до следующей точки останова...');
  }, [ensureReadyForDebug, machine, syncUiFromMachine, jumpToCurrentDebugLocation, appendLog]);

  // Pause emulator automatically when browser tab is hidden (optional optimization)
  useEffect(() => {
    if (!optimizations.pauseWhenHidden) return;
    const onVisibilityChange = () => {
      if (document.hidden && statusRef.current === 'running') {
        handlePause();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [optimizations.pauseWhenHidden, handlePause]);

  // Main 50.08 Hz PAL emulation loop locked to AudioContext clock when audio is active
  // (or performance.now() PAL rate accumulator when muted), decoupled from canvas rendering
  useEffect(() => {
    if (status !== 'running') {
      machine.setAudioRunning(false);
      return;
    }

    machine.setAudioRunning(true);
    let rafId = 0;
    let simTimerId = 0;
    let cancelled = false;
    const lowFps = optimizations.einkLowFps;

    const frameMs = 1000 / ZX_FRAME_RATE_HZ; // ~19.968 ms per 69,888 T-state PAL frame
    let lastNow = performance.now();
    let timeAccumMs = frameMs; // Run first frame promptly on start
    let lastDrawNow = 0;
    let lastUiSyncNow = 0;
    let pendingFlashFrames = 0;
    let frameOverflow = 0;

    const runOneFrame = (): { hitBreakpoint: boolean; hitBasicBpLine: number | null } => {
      const isBasicMode = buildTargetKindRef.current === 'basic';
      let hitBreakpoint = false;
      let hitBasicBpLine: number | null = null;
      const prevOverflow = frameOverflow;
      let frameCycles = prevOverflow;

      machine.beginAudioFrame();
      while (frameCycles < TSTATES_PER_FRAME) {
        const pc = machine.cpu.pc;
        if (bpAddrSetRef.current.has(pc)) {
          hitBreakpoint = true;
          break;
        }
        if (isBasicMode) {
          if (pc === ZX_ROM_MAIN_4) {
            machine.basicProgramEnded = true;
          } else if (pc === ZX_ROM_BASIC_STMT && !machine.basicProgramEnded) {
            const pos = machine.readBasicPosition();
            if (pos.ppc >= 1 && pos.ppc <= 9999 && pos.ch !== 0x3a && pos.ch !== 0x0d) {
              if (
                suppressedBasicBpLineRef.current !== null &&
                (pos.ppc !== suppressedBasicBpLineRef.current ||
                  (pos.rawSubppc === 0 && lastBasicSubppcRef.current > 0))
              ) {
                suppressedBasicBpLineRef.current = null;
              }
              lastBasicSubppcRef.current = pos.rawSubppc;
              if (
                bpBasicLineSetRef.current.has(pos.ppc) &&
                suppressedBasicBpLineRef.current !== pos.ppc
              ) {
                hitBasicBpLine = pos.ppc;
                break;
              }
            }
          }
        }
        if (machine.cpu.halted) {
          // Fast-forward remaining frame cycles when halted (beeper holds current bit level)
          const remaining = Math.max(4, TSTATES_PER_FRAME - frameCycles);
          machine.cpu.tStates += remaining;
          frameCycles = TSTATES_PER_FRAME;
          break;
        }
        frameCycles += machine.cpu.step();
      }

      if (hitBreakpoint || hitBasicBpLine !== null) {
        machine.finishAudioFrame(0);
        frameOverflow = 0;
        return { hitBreakpoint, hitBasicBpLine };
      }

      // 50.08 Hz maskable frame interrupt (include its T-states in continuous audio timeline)
      const intStartT = machine.cpu.tStates;
      machine.cpu.interrupt();
      const intCycles = machine.cpu.tStates - intStartT;
      frameCycles += intCycles;

      const frameDurationTStates = Math.max(0, frameCycles - prevOverflow);
      frameOverflow = Math.max(0, Math.min(256, frameCycles - TSTATES_PER_FRAME));
      machine.finishAudioFrame(frameDurationTStates);

      return { hitBreakpoint: false, hitBasicBpLine: null };
    };

    const drawAndSync = (now: number) => {
      if (pendingFlashFrames > 0) {
        const prevFlashInvert = Math.floor(flashCounterRef.current / 16) % 2 === 1;
        flashCounterRef.current += pendingFlashFrames;
        pendingFlashFrames = 0;
        const nextFlashInvert = Math.floor(flashCounterRef.current / 16) % 2 === 1;
        const flashFlipped = machine.screenHasFlash && prevFlashInvert !== nextFlashInvert;

        const minDrawGap = lowFps ? 66 : 0;
        if (now - lastDrawNow >= minDrawGap) {
          lastDrawNow = now;
          if (!optimizationsRef.current.skipStaticCanvas || machine.screenDirty || flashFlipped) {
            renderCanvas(false);
          }
        }
      }

      // Keep React debugger re-renders light (~8 Hz normal, ~5 Hz E-Ink) so audio never starves
      const minUiGap = lowFps ? 200 : 120;
      if (now - lastUiSyncNow >= minUiGap) {
        lastUiSyncNow = now;
        setCpuSnap(machine.snapshot());
        setCallStack([...machine.callStack]);
        setMemTick((t) => t + 1);
      }
    };

    const stopAll = () => {
      cancelled = true;
      machine.setAudioRunning(false);
      if (rafId) cancelAnimationFrame(rafId);
      if (simTimerId) window.clearTimeout(simTimerId);
    };

    const simTick = () => {
      if (cancelled || statusRef.current !== 'running') return;

      const now = performance.now();
      const dtMs = Math.min(120, Math.max(0, now - lastNow));
      lastNow = now;

      let framesToRun = 0;
      const audioActive = machine.beeper.isAudioClockActive;
      if (audioActive) {
        // Lock frame execution strictly to AudioContext ring-buffer consumption (exact 3.5 MHz CPU clock)
        const queued = machine.beeper.getEstimatedQueuedSamples();
        const target = machine.beeper.targetBufferedSamples;
        const maxBuf = machine.beeper.maxBufferedSamples;
        const perFrame = machine.beeper.samplesPerPalFrame;
        if (queued < maxBuf) {
          let projected = queued;
          while (projected < target && framesToRun < 6) {
            framesToRun++;
            projected += perFrame;
          }
        }
        timeAccumMs = 0;
      } else {
        timeAccumMs = Math.min(frameMs * 6, timeAccumMs + dtMs);
        while (timeAccumMs >= frameMs && framesToRun < 6) {
          framesToRun++;
          timeAccumMs -= frameMs;
        }
      }

      let hitBreakpoint = false;
      let hitBasicBpLine: number | null = null;

      for (let f = 0; f < framesToRun; f++) {
        const res = runOneFrame();
        if (res.hitBreakpoint) {
          hitBreakpoint = true;
          break;
        }
        if (res.hitBasicBpLine !== null) {
          hitBasicBpLine = res.hitBasicBpLine;
          break;
        }
        pendingFlashFrames += 1;
      }

      if (hitBreakpoint) {
        stopAll();
        setStatus('paused');
        syncUiFromMachine(true);
        const loc = jumpToCurrentDebugLocation();
        appendLog(
          'warning',
          `Точка останова: #${machine.cpu.pc.toString(16).toUpperCase().padStart(4, '0')}`,
          loc?.filePath,
          loc?.line
        );
        return;
      }

      if (hitBasicBpLine !== null) {
        stopAll();
        setStatus('paused');
        syncUiFromMachine(true);
        const loc = jumpToCurrentDebugLocation();
        appendLog(
          'warning',
          `Точка останова BASIC: строка ${hitBasicBpLine}`,
          loc?.filePath,
          loc?.line
        );
        return;
      }

      if (lowFps) {
        drawAndSync(now);
      }

      // Independent 10ms audio/simulation pump keeps the AudioWorklet ring buffer smoothly full
      const nextDelay = lowFps && !audioActive ? 66 : 10;
      simTimerId = window.setTimeout(simTick, nextDelay);
    };

    const renderTick = () => {
      if (cancelled || statusRef.current !== 'running') return;
      drawAndSync(performance.now());
      rafId = requestAnimationFrame(renderTick);
    };

    simTick();
    if (!lowFps) {
      rafId = requestAnimationFrame(renderTick);
    }

    return stopAll;
  }, [
    status,
    optimizations.einkLowFps,
    machine,
    renderCanvas,
    syncUiFromMachine,
    jumpToCurrentDebugLocation,
    appendLog,
  ]);

  // Global keyboard shortcuts (F5, F9/Ctrl+Enter, F10, F11, Shift+F11)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        flushWorkspace();
        appendLog('info', 'Проект сохранён в памяти браузера.');
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleBuildAndRun();
      } else if (e.key === 'F9') {
        e.preventDefault();
        handleBuildAndRun();
      } else if (e.key === 'F10') {
        e.preventDefault();
        handleStepOver();
      } else if (e.key === 'F11') {
        e.preventDefault();
        if (e.shiftKey) handleStepOut();
        else handleStepInto();
      } else if (e.key === 'F8') {
        e.preventDefault();
        handleRunToNextBreakpoint();
      } else if (e.key === 'F5') {
        e.preventDefault();
        if (statusRef.current === 'running') handlePause();
        else handleContinue();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    handleBuildAndRun,
    handleStepOver,
    handleStepInto,
    handleStepOut,
    handleRunToNextBreakpoint,
    handlePause,
    handleContinue,
  ]);

  // File Tree handlers
  const handleSelectFile = (id: string) => {
    setActiveFileId(id);
    setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  const handleCloseTab = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (openTabIds.length <= 1) return;
    const nextTabs = openTabIds.filter((t) => t !== id);
    setOpenTabIds(nextTabs);
    if (activeFileId === id) {
      setActiveFileId(nextTabs[nextTabs.length - 1]);
    }
  };

  const handleToggleFolder = (id: string) => {
    setNodes((prev) =>
      prev.map((n) => (n.id === id ? { ...n, isOpen: !n.isOpen } : n))
    );
  };

  const handleCreateNode = (parentId: string | null, type: 'file' | 'folder', name: string) => {
    const id = `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const isBasicFile = /\.bas$/i.test(name);
    const newNode: ProjectNode =
      type === 'folder'
        ? { id, name, type, parentId, isOpen: true }
        : {
            id,
            name,
            type,
            parentId,
            content: isBasicFile
              ? '10 REM Sinclair BASIC\n20 BORDER 1: PAPER 1: INK 7: CLS\n30 PRINT AT 10,8;"HELLO SPECTRUM!"\n40 REM RANDOMIZE USR @start\n'
              : `; Модуль ${name}\n\n`,
          };
    setNodes((prev) => [...prev, newNode]);
    if (type === 'file') {
      setActiveFileId(id);
      setOpenTabIds((prev) => [...prev, id]);
    }
  };

  const handleToggleNodeBuildEnabled = useCallback((id: string) => {
    setNodes((prev) =>
      prev.map((n) => (n.id === id ? { ...n, disabled: !n.disabled } : n))
    );
  }, []);

  const handleRenameNode = (id: string, newName: string) => {
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, name: newName } : n)));
  };

  const handleDeleteNode = (id: string) => {
    const targetNode = nodes.find((n) => n.id === id);
    if (!targetNode) return;
    if (targetNode.parentId === null && targetNode.name === 'main.asm') return;

    const toRemove = new Set<string>([id]);
    let added = true;
    while (added) {
      added = false;
      for (const n of nodes) {
        if (n.parentId && toRemove.has(n.parentId) && !toRemove.has(n.id)) {
          toRemove.add(n.id);
          added = true;
        }
      }
    }

    const removedNodes = nodes.filter((n) => toRemove.has(n.id)).map((n) => ({ ...n }));
    const trashEntry: DeletedEntry = {
      id: `trash-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      rootId: targetNode.id,
      rootName: targetNode.name,
      rootType: targetNode.type,
      rootParentId: targetNode.parentId,
      originalPath: buildPathForNode(id, nodes) || targetNode.name,
      nodes: removedNodes,
      deletedAt: Date.now(),
    };
    setDeletedEntries((prev) => [trashEntry, ...prev].slice(0, 20));
    setLastDeletedId(trashEntry.id);

    const nextNodes = nodes.filter((n) => !toRemove.has(n.id));
    setNodes(nextNodes);
    const nextTabs = openTabIds.filter((tid) => !toRemove.has(tid));
    const fallbackFile = nextNodes.find((n) => n.type === 'file');
    if (nextTabs.length === 0 && fallbackFile) {
      setOpenTabIds([fallbackFile.id]);
      setActiveFileId(fallbackFile.id);
    } else {
      setOpenTabIds(nextTabs);
      if (toRemove.has(activeFileId) && nextTabs.length > 0) {
        setActiveFileId(nextTabs[0]);
      }
    }
  };

  const handleRestoreDeleted = useCallback(
    (trashId: string) => {
      const entry = deletedEntries.find((e) => e.id === trashId);
      if (!entry) return;

      const parentExists =
        entry.rootParentId === null ||
        nodes.some((n) => n.id === entry.rootParentId && n.type === 'folder');
      const resolvedParentId = parentExists ? entry.rootParentId : null;

      const siblingNames = new Set(
        nodes.filter((n) => n.parentId === resolvedParentId).map((n) => n.name)
      );
      let uniqueName = entry.rootName;
      if (siblingNames.has(uniqueName)) {
        const dotIdx = entry.rootType === 'file' ? uniqueName.lastIndexOf('.') : -1;
        const base = dotIdx > 0 ? uniqueName.slice(0, dotIdx) : uniqueName;
        const ext = dotIdx > 0 ? uniqueName.slice(dotIdx) : '';
        let suffix = 1;
        do {
          uniqueName =
            suffix === 1 ? `${base}_restored${ext}` : `${base}_restored_${suffix}${ext}`;
          suffix++;
        } while (siblingNames.has(uniqueName));
      }

      const existingIds = new Set(nodes.map((n) => n.id));
      const nodesToRestore = entry.nodes
        .filter((n) => !existingIds.has(n.id))
        .map((n) => {
          if (n.id === entry.rootId) {
            return {
              ...n,
              parentId: resolvedParentId,
              name: uniqueName,
              ...(n.type === 'folder' ? { isOpen: true } : {}),
            };
          }
          return { ...n };
        });

      if (nodesToRestore.length > 0) {
        setNodes((prev) => [...prev, ...nodesToRestore]);
      }

      setDeletedEntries((prev) => prev.filter((e) => e.id !== trashId));
      setLastDeletedId((curr) => (curr === trashId ? null : curr));

      if (entry.rootType === 'file' && nodesToRestore.some((n) => n.id === entry.rootId)) {
        setActiveFileId(entry.rootId);
        setOpenTabIds((prev) => (prev.includes(entry.rootId) ? prev : [...prev, entry.rootId]));
      }

      appendLog(
        'info',
        `Восстановлен${entry.rootType === 'folder' ? 'а папка' : ' файл'}: ${uniqueName}`
      );
    },
    [deletedEntries, nodes, appendLog]
  );

  const handlePurgeDeleted = useCallback((trashId?: string) => {
    if (trashId) {
      setDeletedEntries((prev) => prev.filter((e) => e.id !== trashId));
      setLastDeletedId((curr) => (curr === trashId ? null : curr));
    } else {
      setDeletedEntries([]);
      setLastDeletedId(null);
    }
  }, []);

  const handleUpdateFileContent = (content: string) => {
    setNodes((prev) => prev.map((n) => (n.id === activeFileId ? { ...n, content } : n)));
  };

  const handleToggleBreakpoint = (filePath: string, line: number) => {
    setBreakpoints((prev) => {
      const exists = prev.find((b) => b.filePath === filePath && b.line === line);
      if (exists) {
        return prev.filter((b) => !(b.filePath === filePath && b.line === line));
      }
      return [
        ...prev,
        { id: `${filePath}:${line}`, filePath, line, enabled: true },
      ];
    });
  };

  const handleChangeBootMode = useCallback(
    (mode: BootMode) => {
      setBootMode(mode);
      const label =
        mode === 'rom'
          ? 'Старт через ROM (BASIC Ready)'
          : 'Чистый старт (Fast Boot)';
      if (statusRef.current === 'idle') {
        if (mode === 'rom') {
          machine.bootRomToBasicReady(90);
        } else {
          machine.resetMachine(0x8000);
        }
        syncUiFromMachine(false);
        appendLog('info', `Режим запуска: ${label}.`);
      } else {
        appendLog('info', `Режим запуска: ${label} (применится при Build and Run или Reset).`);
      }
    },
    [machine, syncUiFromMachine, appendLog]
  );

  const exportProjectRecordToPc = useCallback(
    async (record: {
      projectName: string;
      nodes: ProjectNode[];
      breakpoints: Breakpoint[];
      activeFileId: string;
      openTabIds: string[];
    }) => {
      const fileName = getProjectFileName(record.projectName);
      const payload = serializeProjectExportJson(record);

      const winWithPicker = window as unknown as {
        showSaveFilePicker?: (opts: {
          suggestedName?: string;
          types?: { description: string; accept: Record<string, string[]> }[];
        }) => Promise<{
          name: string;
          createWritable: () => Promise<{
            write: (data: string) => Promise<void>;
            close: () => Promise<void>;
          }>;
        }>;
      };

      if (typeof winWithPicker.showSaveFilePicker === 'function') {
        try {
          const handle = await winWithPicker.showSaveFilePicker({
            suggestedName: fileName,
            types: [
              {
                description: 'Проект ZXstudio (.zxstudio.json)',
                accept: { 'application/json': ['.zxstudio.json', '.json'] },
              },
            ],
          });
          const writable = await handle.createWritable();
          await writable.write(payload);
          await writable.close();
          appendLog('success', `Проект сохранён на ПК: ${handle.name}`);
          return;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
        }
      }

      const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      appendLog('success', `Проект скачан на ПК: ${fileName}`);
    },
    [appendLog]
  );

  // Multi-project IndexedDB handlers
  const handleSelectProject = useCallback(
    async (targetId: string) => {
      if (targetId === activeProjectIdRef.current) return;
      flushWorkspace();
      const currentRecord = buildCurrentProjectRecord(Date.now());
      await saveStoredProject(currentRecord);
      const target = await getStoredProject(targetId);
      if (!target) {
        appendLog('error', 'Не удалось загрузить выбранный проект из памяти браузера.');
        return;
      }
      applyProjectRecord(target);
      appendLog('info', `Открыт проект: ${target.projectName}`);
    },
    [flushWorkspace, buildCurrentProjectRecord, applyProjectRecord, appendLog]
  );

  const handleCreateProject = useCallback(
    async (name: string, templateId: string) => {
      flushWorkspace();
      const currentRecord = buildCurrentProjectRecord(Date.now());
      await saveStoredProject(currentRecord);

      const tpl = PROJECT_TEMPLATES.find((t) => t.id === templateId) ?? PROJECT_TEMPLATES[0];
      const cloned = tpl.nodes.map((n) => ({ ...n }));
      const initialFile =
        cloned.find((n) => n.type === 'file' && !n.disabled && /\.bas$/i.test(n.name)) ||
        cloned.find((n) => n.type === 'file' && !n.disabled && n.name === 'main.asm') ||
        cloned.find((n) => n.type === 'file' && !n.disabled) ||
        cloned.find((n) => n.type === 'file')!;
      const now = Date.now();
      const newRecord: StoredProjectRecord = {
        id: createProjectId(),
        projectName: name.trim() || 'new-project',
        nodes: cloned,
        breakpoints: [],
        activeFileId: initialFile.id,
        openTabIds: [initialFile.id],
        selectedTemplateId: tpl.id,
        bootMode: bootModeRef.current,
        deletedEntries: [],
        createdAt: now,
        updatedAt: now,
      };
      await saveStoredProject(newRecord);
      setProjectMetas((prev) => [extractProjectMeta(newRecord), ...prev]);
      applyProjectRecord(newRecord);
      appendLog('success', `Создан новый проект: ${newRecord.projectName} (${tpl.name})`);
    },
    [flushWorkspace, buildCurrentProjectRecord, applyProjectRecord, appendLog]
  );

  const handleRenameProject = useCallback(
    async (targetId: string, nextName: string) => {
      const cleaned = nextName.trim();
      if (!cleaned) return;
      if (targetId === activeProjectIdRef.current) {
        setProjectName(cleaned);
        appendLog('info', `Проект переименован: ${cleaned}`);
        return;
      }
      const existing = await getStoredProject(targetId);
      if (!existing) return;
      const updated: StoredProjectRecord = {
        ...existing,
        projectName: cleaned,
        updatedAt: Date.now(),
      };
      await saveStoredProject(updated);
      setProjectMetas((prev) =>
        prev.map((m) => (m.id === targetId ? extractProjectMeta(updated) : m))
      );
      appendLog('info', `Проект переименован: ${cleaned}`);
    },
    [appendLog]
  );

  const handleDuplicateProject = useCallback(
    async (targetId: string) => {
      let sourceRecord: StoredProjectRecord | null = null;
      if (targetId === activeProjectIdRef.current) {
        flushWorkspace();
        sourceRecord = buildCurrentProjectRecord(Date.now());
      } else {
        sourceRecord = await getStoredProject(targetId);
      }
      if (!sourceRecord) return;
      const now = Date.now();
      const copyRecord: StoredProjectRecord = {
        ...sourceRecord,
        id: createProjectId(),
        projectName: `${sourceRecord.projectName} (копия)`,
        nodes: sourceRecord.nodes.map((n) => ({ ...n })),
        breakpoints: sourceRecord.breakpoints.map((b) => ({ ...b })),
        openTabIds: [...sourceRecord.openTabIds],
        deletedEntries: [],
        createdAt: now,
        updatedAt: now,
      };
      await saveStoredProject(copyRecord);
      setProjectMetas((prev) => [extractProjectMeta(copyRecord), ...prev]);
      appendLog('success', `Создана копия проекта: ${copyRecord.projectName}`);
    },
    [flushWorkspace, buildCurrentProjectRecord, appendLog]
  );

  const handleExportStoredProject = useCallback(
    async (targetId: string) => {
      if (targetId === activeProjectIdRef.current) {
        flushWorkspace();
        await exportProjectRecordToPc({
          projectName,
          nodes,
          breakpoints,
          activeFileId,
          openTabIds,
        });
        return;
      }
      const rec = await getStoredProject(targetId);
      if (!rec) return;
      await exportProjectRecordToPc(rec);
    },
    [flushWorkspace, exportProjectRecordToPc, projectName, nodes, breakpoints, activeFileId, openTabIds]
  );

  const handleExportAllProjectsZip = useCallback(async () => {
    try {
      flushWorkspace();
      const currentRecord = buildCurrentProjectRecord(Date.now());
      await saveStoredProject(currentRecord);

      const stored = await listStoredProjects();
      const allRecords = stored.length > 0 ? stored : [currentRecord];

      const usedNames = new Set<string>();
      const zipEntries: ZipEntryInput[] = allRecords.map((rec) => {
        const defaultName = getProjectFileName(rec.projectName);
        const baseWithoutExt = defaultName.replace(/\.zxstudio\.json$/i, '');
        let candidate = defaultName;
        let suffix = 2;
        while (usedNames.has(candidate.toLowerCase())) {
          candidate = `${baseWithoutExt} (${suffix}).zxstudio.json`;
          suffix++;
        }
        usedNames.add(candidate.toLowerCase());
        return {
          name: candidate,
          data: serializeProjectExportJson(rec),
          mtime: rec.updatedAt,
        };
      });

      const zipBlob = await createZipBlob(zipEntries);
      const today = new Date().toISOString().slice(0, 10);
      const zipFileName = `zxstudio-projects-${today}.zip`;

      const winWithPicker = window as unknown as {
        showSaveFilePicker?: (opts: {
          suggestedName?: string;
          types?: { description: string; accept: Record<string, string[]> }[];
        }) => Promise<{
          name: string;
          createWritable: () => Promise<{
            write: (data: Blob) => Promise<void>;
            close: () => Promise<void>;
          }>;
        }>;
      };

      if (typeof winWithPicker.showSaveFilePicker === 'function') {
        try {
          const handle = await winWithPicker.showSaveFilePicker({
            suggestedName: zipFileName,
            types: [
              {
                description: 'ZIP-архив проектов ZXstudio (.zip)',
                accept: { 'application/zip': ['.zip'] },
              },
            ],
          });
          const writable = await handle.createWritable();
          await writable.write(zipBlob);
          await writable.close();
          appendLog(
            'success',
            `Сохранён ZIP-архив (${allRecords.length} проектов): ${handle.name}`
          );
          return;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
        }
      }

      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = zipFileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      appendLog('success', `Скачан ZIP-архив (${allRecords.length} проектов): ${zipFileName}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      appendLog('error', `Не удалось создать ZIP-архив: ${message}`);
    }
  }, [flushWorkspace, buildCurrentProjectRecord, appendLog]);

  const handleDeleteProject = useCallback(
    async (targetId: string) => {
      if (projectMetas.length <= 1) return;
      const deletingMeta = projectMetas.find((p) => p.id === targetId);
      await deleteStoredProject(targetId);
      const remaining = projectMetas.filter((p) => p.id !== targetId);
      setProjectMetas(remaining);

      if (targetId === activeProjectIdRef.current) {
        const all = await listStoredProjects();
        const fallback = all[0];
        if (fallback) {
          applyProjectRecord(fallback);
        }
      }
      if (deletingMeta) {
        appendLog('info', `Проект удалён из памяти: ${deletingMeta.projectName}`);
      }
    },
    [projectMetas, applyProjectRecord, appendLog]
  );

  const importFileFromPc = useCallback(
    async (file: File) => {
      const lower = file.name.toLowerCase();
      const isJson = lower.endsWith('.json');
      const isAsm =
        lower.endsWith('.asm') ||
        lower.endsWith('.bas') ||
        lower.endsWith('.txt') ||
        lower.endsWith('.inc') ||
        lower.endsWith('.s');

      if (!isJson && !isAsm) {
        appendLog(
          'error',
          `Формат файла "${file.name}" не поддерживается. Перетащите .zxstudio.json / .json проект, .asm или .bas файл.`
        );
        return;
      }

      try {
        const text = await file.text();
        if (isJson) {
          const parsed = JSON.parse(text) as Partial<SavedWorkspace>;
          if (!Array.isArray(parsed.nodes) || parsed.nodes.length === 0) {
            appendLog('error', `Файл "${file.name}" не является корректным проектом ZXstudio.`);
            return;
          }
          const fileIds = new Set(
            parsed.nodes.filter((n) => n.type === 'file').map((n) => n.id)
          );
          if (fileIds.size === 0) {
            appendLog('error', `В проекте "${file.name}" нет ни одного файла.`);
            return;
          }
          const fallback =
            parsed.nodes.find(
              (n) => n.type === 'file' && n.name === 'main.asm' && n.parentId === null
            ) || parsed.nodes.find((n) => n.type === 'file')!;
          const validTabs = Array.isArray(parsed.openTabIds)
            ? parsed.openTabIds.filter((id) => fileIds.has(id))
            : [];
          const nextActive =
            parsed.activeFileId && fileIds.has(parsed.activeFileId)
              ? parsed.activeFileId
              : fallback.id;
          const loadedName =
            typeof parsed.projectName === 'string' && parsed.projectName.trim()
              ? parsed.projectName.trim()
              : file.name.replace(/\.zxstudio\.json$/i, '').replace(/\.json$/i, '') ||
                'zxstudio-project';

          // Save current project before importing JSON as a new stored project
          flushWorkspace();
          await saveStoredProject(buildCurrentProjectRecord(Date.now()));

          const now = Date.now();
          const importedRecord: StoredProjectRecord = {
            id: createProjectId(),
            projectName: loadedName,
            nodes: parsed.nodes,
            breakpoints: Array.isArray(parsed.breakpoints) ? parsed.breakpoints : [],
            activeFileId: nextActive,
            openTabIds: validTabs.length > 0 ? validTabs : [nextActive],
            selectedTemplateId:
              typeof parsed.selectedTemplateId === 'string'
                ? parsed.selectedTemplateId
                : selectedTemplateId,
            bootMode:
              parsed.bootMode === 'fast' || parsed.bootMode === 'rom'
                ? parsed.bootMode
                : bootModeRef.current,
            deletedEntries: [],
            createdAt: now,
            updatedAt: now,
          };

          await saveStoredProject(importedRecord);
          setProjectMetas((prev) => [extractProjectMeta(importedRecord), ...prev]);
          applyProjectRecord(importedRecord);
          setProjectModalOpen(false);
          setProjectsModalOpen(false);
          appendLog('success', `Проект загружен с ПК: ${file.name}`);
        } else {
          // Import single .asm file into project root
          const existing = nodes.find(
            (n) => n.type === 'file' && n.parentId === null && n.name === file.name
          );
          if (existing) {
            setNodes((prev) =>
              prev.map((n) => (n.id === existing.id ? { ...n, content: text } : n))
            );
            setActiveFileId(existing.id);
            setOpenTabIds((prev) => (prev.includes(existing.id) ? prev : [...prev, existing.id]));
          } else {
            const newId = `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            const newNode: ProjectNode = {
              id: newId,
              name: file.name,
              type: 'file',
              parentId: null,
              content: text,
            };
            setNodes((prev) => [...prev, newNode]);
            setActiveFileId(newId);
            setOpenTabIds((prev) => [...prev, newId]);
          }
          appendLog('success', `Файл импортирован с ПК: ${file.name}`);
        }
      } catch (err) {
        appendLog(
          'error',
          `Не удалось открыть файл "${file.name}": ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
    },
    [nodes, selectedTemplateId, flushWorkspace, buildCurrentProjectRecord, applyProjectRecord, appendLog]
  );

  const handleFileSelectedFromPc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await importFileFromPc(file);
  };

  useEffect(() => {
    const resetDrag = () => setIsDraggingFile(false);
    window.addEventListener('dragend', resetDrag);
    window.addEventListener('blur', resetDrag);
    return () => {
      window.removeEventListener('dragend', resetDrag);
      window.removeEventListener('blur', resetDrag);
    };
  }, []);

  const activeNode = nodes.find((n) => n.id === activeFileId) || firstFile;
  const activeFilePath = filePathById.get(activeNode.id) || activeNode.name;
  const isActiveFileBasic = /\.bas$/i.test(activeNode.name);

  // Determine active debug line & statement range in the currently displayed file
  const activeDebugInfo = useMemo<{
    line: number | null;
    range: { colStart: number; colEnd: number; label?: string } | null;
    basicStmt: BasicStatementLoc | null;
  }>(() => {
    if (status !== 'paused' && status !== 'halted') {
      return { line: null, range: null, basicStmt: null };
    }
    const loc = assembly?.sourceMap.get(cpuSnap.pc);
    if (loc) {
      return {
        line: loc.filePath === activeFilePath ? loc.line : null,
        range: null,
        basicStmt: null,
      };
    }

    if (
      buildTargetKindRef.current === 'basic' &&
      basicSourceMap &&
      !machine.basicProgramEnded &&
      cpuSnap.pc !== ZX_ROM_MAIN_4
    ) {
      const pos = machine.readBasicPosition();
      if (pos.ppc >= 1 && pos.ppc <= 9999) {
        const stmt =
          basicSourceMap.statements.get(`${pos.ppc}:${pos.subppc}`) ??
          basicSourceMap.statementsByBasicLine.get(pos.ppc)?.[0] ??
          null;
        if (stmt) {
          const isActiveFile = stmt.filePath === activeFilePath;
          const range =
            basicStepMode === 'statement' && isActiveFile && stmt.colEnd > stmt.colStart
              ? {
                  colStart: stmt.colStart,
                  colEnd: stmt.colEnd,
                  label:
                    stmt.statementCount > 1
                      ? `блок ${stmt.statementIndex + 1}/${stmt.statementCount}`
                      : undefined,
                }
              : null;
          return {
            line: isActiveFile ? stmt.editorLine : null,
            range,
            basicStmt: stmt,
          };
        }
      }
    }
    return { line: null, range: null, basicStmt: null };
  }, [status, assembly, basicSourceMap, machine, cpuSnap, activeFilePath, basicStepMode]);

  const errorFiles = useMemo(() => {
    const s = new Set<string>();
    if (assembly) {
      for (const d of assembly.diagnostics) {
        if (d.severity === 'error') s.add(d.filePath);
      }
    }
    return s;
  }, [assembly]);

  const currentPcLabel = useMemo(() => {
    const lbl = assembly?.addressToLabel.get(cpuSnap.pc);
    const hex = cpuSnap.pc.toString(16).toUpperCase().padStart(4, '0');
    if (lbl) return `${lbl} (#${hex})`;
    if (activeDebugInfo.basicStmt && (status === 'paused' || status === 'halted')) {
      const st = activeDebugInfo.basicStmt;
      const blk =
        basicStepMode === 'statement' && st.statementCount > 1
          ? ` · блок ${st.statementIndex + 1}/${st.statementCount}`
          : '';
      return `BASIC стр. ${st.basicLineNumber}${blk} (#${hex})`;
    }
    return `PC: #${hex}`;
  }, [assembly, cpuSnap.pc, activeDebugInfo.basicStmt, status, basicStepMode]);

  return (
    <div
      onDragEnter={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          setIsDraggingFile(true);
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }
      }}
      className="flex h-dvh w-full flex-col overflow-hidden bg-[#0B0E14] text-slate-100"
    >
      {/* Top Bar: Brand + Undo/Redo — Debugger Controls — Primary Build & Run CTA + Settings */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[#232A3B] bg-[#0F131C] px-4">
        {/* Zone 1: Brand + Undo / Redo */}
        <div className="flex items-center gap-4 shrink-0">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <div className="flex h-4 w-4 flex-col justify-between py-0.5" aria-hidden="true">
              <span className="h-[2px] w-full bg-[#EF4444]" />
              <span className="h-[2px] w-full bg-[#F59E0B]" />
              <span className="h-[2px] w-full bg-[#10B981]" />
              <span className="h-[2px] w-full bg-[#06B6D4]" />
            </div>
            <span className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap">
              ZXstudio
            </span>
          </div>

          <div className="flex items-center gap-0.5 rounded-md border border-[#232A3B] bg-[#0B0E14] p-0.5 shrink-0">
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleUndoEditor}
              disabled={!canUndo}
              aria-label="Отменить (Undo)"
              title="Отменить последнее действие (Ctrl+Z)"
              className="flex h-7 w-7 items-center justify-center rounded text-slate-200 transition-colors hover:bg-white/[0.07] hover:text-sky-300 disabled:pointer-events-none disabled:opacity-35 cursor-pointer"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <div className="h-3.5 w-px bg-[#232A3B]" />
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleRedoEditor}
              disabled={!canRedo}
              aria-label="Повторить (Redo)"
              title="Повторить отменённое действие (Ctrl+Y / Ctrl+Shift+Z)"
              className="flex h-7 w-7 items-center justify-center rounded text-slate-200 transition-colors hover:bg-white/[0.07] hover:text-sky-300 disabled:pointer-events-none disabled:opacity-35 cursor-pointer"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.zxstudio.json,.asm,.bas,.txt"
            onChange={handleFileSelectedFromPc}
            className="hidden"
          />
        </div>

        {/* Zone 2: Debugger Toolbar */}
        <div className="flex items-center gap-1 rounded-md border border-[#232A3B] bg-[#0B0E14] p-1">
          {status === 'running' ? (
            <button
              type="button"
              onClick={handlePause}
              aria-label="Pause"
              title="Пауза (F5)"
              className={`flex items-center gap-1.5 rounded py-1 text-xs font-medium text-amber-300 transition-colors hover:bg-amber-500/15 whitespace-nowrap shrink-0 ${
                abbreviation ? 'px-2.5' : 'px-2'
              }`}
            >
              <Pause className="h-3.5 w-3.5" />
              {abbreviation && <span>Pause</span>}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleContinue}
              aria-label="Continue"
              title="Продолжить выполнение (F5)"
              className={`flex items-center gap-1.5 rounded py-1 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/15 whitespace-nowrap shrink-0 ${
                abbreviation ? 'px-2.5' : 'px-2'
              }`}
            >
              <Play className="h-3.5 w-3.5" />
              {abbreviation && <span>Continue</span>}
            </button>
          )}

          <div className="h-4 w-px bg-[#232A3B]" />

          <button
            type="button"
            onClick={handleStepInto}
            aria-label="Step"
            title="Step — шаг с заходом в CALL (F11)"
            className={`flex items-center gap-1 rounded py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.07] whitespace-nowrap shrink-0 ${
              abbreviation ? 'px-2.5' : 'px-2'
            }`}
          >
            <ArrowRight className="h-3.5 w-3.5 text-sky-400" />
            {abbreviation && <span>Step</span>}
          </button>

          <button
            type="button"
            onClick={handleStepOver}
            aria-label="Over"
            title="Over — шаг с обходом CALL/LDIR (F10)"
            className={`flex items-center gap-1 rounded py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.07] whitespace-nowrap shrink-0 ${
              abbreviation ? 'px-2.5' : 'px-2'
            }`}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="h-3.5 w-3.5 text-sky-400"
            >
              <path d="M4.5 13C6.5 7 17.5 7 19.5 13" />
              <path d="M15.5 12l4 1l1-4" />
              <circle cx="12" cy="17.5" r="2.25" fill="currentColor" stroke="none" />
            </svg>
            {abbreviation && <span>Over</span>}
          </button>

          <button
            type="button"
            onClick={handleStepOut}
            aria-label="Out"
            title="Out — выход из текущей подпрограммы (Shift+F11)"
            className={`flex items-center gap-1 rounded py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.07] whitespace-nowrap shrink-0 ${
              abbreviation ? 'px-2.5' : 'px-2'
            }`}
          >
            <ArrowUpFromLine className="h-3.5 w-3.5 text-sky-400" />
            {abbreviation && <span>Out</span>}
          </button>

          <button
            type="button"
            onClick={handleRunToNextBreakpoint}
            aria-label="Next Breakpoint"
            title="К следующей точке останова (F8)"
            className={`flex items-center gap-1 rounded py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.07] whitespace-nowrap shrink-0 ${
              abbreviation ? 'px-2.5' : 'px-2'
            }`}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="h-3.5 w-3.5 text-sky-400"
            >
              <path d="M3 12h10.5" />
              <path d="M10 8.5L13.5 12L10 15.5" />
              <circle cx="19" cy="12" r="3" fill="#f43f5e" stroke="none" />
            </svg>
            {abbreviation && <span>Next BP</span>}
          </button>

          <div className="h-4 w-px bg-[#232A3B]" />

          <button
            type="button"
            onClick={handleReset}
            aria-label="Reset"
            title="Сбросить CPU и память"
            className="flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-slate-400 transition-colors hover:bg-white/[0.07] hover:text-slate-100 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {abbreviation && <span className="hidden md:inline">Reset</span>}
          </button>

          {isActiveFileBasic && (
            <>
              <div className="h-4 w-px bg-[#232A3B]" />
              <div
                className="flex items-center rounded border border-[#232A3B] bg-[#0F131C] p-0.5 shrink-0"
                role="group"
                aria-label="Режим шага в BASIC"
              >
                <button
                  type="button"
                  onClick={() => setBasicStepMode('statement')}
                  aria-pressed={basicStepMode === 'statement'}
                  title="Шаг в BASIC по : блокам (каждый оператор отдельно)"
                  className={`flex items-center gap-1 rounded py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    abbreviation ? 'px-1.5' : 'px-1.5'
                  } ${
                    basicStepMode === 'statement'
                      ? 'bg-fuchsia-500/20 text-fuchsia-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span className="font-mono font-bold text-fuchsia-400">:</span>
                  {abbreviation && <span>Блок</span>}
                </button>
                <button
                  type="button"
                  onClick={() => setBasicStepMode('line')}
                  aria-pressed={basicStepMode === 'line'}
                  title="Шаг в BASIC по целым строкам (пропуская блоки :)"
                  className={`flex items-center gap-1 rounded py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    abbreviation ? 'px-1.5' : 'px-1.5'
                  } ${
                    basicStepMode === 'line'
                      ? 'bg-fuchsia-500/20 text-fuchsia-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <AlignJustify className="h-3 w-3 text-fuchsia-400" />
                  {abbreviation && <span>Строка</span>}
                </button>
              </div>
            </>
          )}
        </div>

        {/* Zone 3: Primary CTA Build & Run */}
        <div className="flex items-center gap-2 shrink-0">
          {mobileMode && (
            <div className="flex lg:hidden items-center rounded border border-[#232A3B] bg-[#0B0E14] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setMobilePane('editor')}
                className={`rounded px-2 py-1 whitespace-nowrap ${
                  mobilePane === 'editor' ? 'bg-sky-500/20 text-sky-200' : 'text-slate-400'
                }`}
              >
                Код
              </button>
              <button
                type="button"
                onClick={() => setMobilePane('emulator')}
                className={`rounded px-2 py-1 whitespace-nowrap ${
                  mobilePane === 'emulator' ? 'bg-sky-500/20 text-sky-200' : 'text-slate-400'
                }`}
              >
                Экран
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={handleBuildAndRun}
            aria-label="Build and Run"
            title="Собрать проект из main.asm и запустить (Ctrl+Enter / F9)"
            className={`flex items-center gap-2 rounded-md bg-sky-500 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 whitespace-nowrap shrink-0 ${
              abbreviation ? 'px-4' : 'px-2.5'
            }`}
          >
            <StepForward className="h-3.5 w-3.5" />
            {abbreviation && <span>Build and Run</span>}
          </button>
          <button
            type="button"
            onClick={() => setConverterOpen(true)}
            aria-label="Конвертер чисел DEC / HEX / BIN"
            title="Конвертер чисел (DEC / HEX / BIN)"
            className="flex h-8 items-center gap-1.5 rounded-md border border-[#232A3B] bg-[#0B0E14] px-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-sky-500/50 hover:text-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 whitespace-nowrap shrink-0"
          >
            <Binary className="h-3.5 w-3.5 text-sky-400" />
            <span className="hidden xl:inline">DEC/HEX</span>
          </button>
          <button
            type="button"
            onClick={() =>
              setTheme((prev) =>
                prev === 'dark' ? 'light' : prev === 'light' ? 'dusk' : 'dark'
              )
            }
            aria-label={
              theme === 'dark'
                ? 'Тёмная тема. Включить светлую тему'
                : theme === 'light'
                  ? 'Светлая тема. Включить сумрачную тему'
                  : 'Сумрачная тема. Включить тёмную тему'
            }
            title={
              theme === 'dark'
                ? 'Тёмная тема'
                : theme === 'light'
                  ? 'Светлая тема'
                  : 'Сумрачная тема (светлое поле кода)'
            }
            className="flex h-8 w-8 items-center justify-center rounded-full border border-[#232A3B] bg-[#0B0E14] text-slate-300 transition-colors hover:border-sky-500/50 hover:text-sky-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 shrink-0"
          >
            {theme === 'dark' ? (
              <Moon className="h-4 w-4 text-sky-300" />
            ) : theme === 'light' ? (
              <Sun className="h-4 w-4 text-amber-400" />
            ) : (
              <Sunset className="h-4 w-4 text-orange-500" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setProjectsModalOpen(true)}
            aria-label="Проекты"
            title={`Проекты (${projectMetas.length}) — текущий: ${projectName || 'zxstudio-project'}`}
            className="flex h-8 w-8 items-center justify-center rounded-md border border-[#232A3B] bg-[#0B0E14] text-slate-200 transition-colors hover:border-sky-500/50 hover:text-sky-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 shrink-0 cursor-pointer"
          >
            <FolderOpen className="h-4 w-4 text-amber-300" />
          </button>
          <button
            type="button"
            onClick={() => setProjectModalOpen(true)}
            aria-label="Settings"
            title="Settings"
            className="flex h-8 w-8 items-center justify-center rounded-md border border-[#232A3B] bg-[#0B0E14] text-slate-200 transition-colors hover:border-sky-500/50 hover:text-sky-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 shrink-0 cursor-pointer"
          >
            <Settings className="h-4 w-4 text-sky-400" />
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div ref={workspaceRef} className="flex flex-1 overflow-hidden">
        {/* LEFT HALF: Project Tree + Assembly Editor + Output Console */}
        <section
          ref={leftSectionRef}
          style={{ '--left-pane-w': `${layout.leftPct}%` } as React.CSSProperties}
          className={`${
            mobileMode
              ? `${mobilePane === 'editor' ? 'flex' : 'hidden lg:flex'} w-full ${
                  rightPaneCollapsed ? 'lg:flex-1' : 'lg:w-[var(--left-pane-w)] lg:shrink-0'
                }`
              : rightPaneCollapsed
                ? 'flex flex-1 w-full'
                : 'flex w-[var(--left-pane-w)] shrink-0'
          } flex-col overflow-hidden`}
        >
          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* Project Explorer */}
            {!projectTreeCollapsed && (
              <>
                <div
                  style={{ width: `${layout.treeWidth}px` }}
                  className="hidden sm:block shrink-0 overflow-hidden"
                >
                  <FileTree
                    nodes={nodes}
                    activeFileId={activeNode.id}
                    onSelectFile={handleSelectFile}
                    onToggleFolder={handleToggleFolder}
                    onCreateNode={handleCreateNode}
                    onRenameNode={handleRenameNode}
                    onDeleteNode={handleDeleteNode}
                    getFilePath={(id) => filePathById.get(id) || ''}
                    errorFiles={errorFiles}
                    onToggleBuildEnabled={handleToggleNodeBuildEnabled}
                    onCollapse={() => setProjectTreeCollapsed(true)}
                    deletedEntries={deletedEntries}
                    lastDeletedId={lastDeletedId}
                    onDismissLastDeleted={() => setLastDeletedId(null)}
                    onRestoreDeleted={handleRestoreDeleted}
                    onPurgeDeleted={handlePurgeDeleted}
                  />
                </div>

                <div className="hidden sm:flex">
                  <ResizeHandle
                    direction="horizontal"
                    locked={lockLayout}
                    onDoubleClick={() => setLayout((l) => ({ ...l, treeWidth: DEFAULT_LAYOUT.treeWidth }))}
                    onDragStart={(e) => {
                      const startX = e.clientX;
                      const startW = layout.treeWidth;
                      startDrag(e, 'col-resize', (ev) => {
                        const next = Math.min(380, Math.max(130, startW + (ev.clientX - startX)));
                        setLayout((l) => ({ ...l, treeWidth: next }));
                      });
                    }}
                  />
                </div>
              </>
            )}

            {/* Editor Tabs + Code Editor */}
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
              <div className="flex items-stretch border-b border-[#232A3B] bg-[#0F131C]">
                {projectTreeCollapsed && (
                  <button
                    type="button"
                    onClick={() => setProjectTreeCollapsed(false)}
                    title="Показать панель «Проект»"
                    aria-label="Показать панель Проект"
                    className="hidden sm:flex shrink-0 items-center justify-center border-r border-[#232A3B] px-1.5 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-sky-300 cursor-pointer"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                )}
                <div className="flex min-w-0 flex-1 items-center overflow-x-auto">
                  {openTabIds.map((tid) => {
                    const n = nodes.find((node) => node.id === tid);
                    if (!n) return null;
                    const fp = filePathById.get(tid) || n.name;
                    const active = tid === activeNode.id;
                    const hasErr = errorFiles.has(fp);
                    const isBas = /\.bas$/i.test(n.name);
                    return (
                      <div
                        key={tid}
                        onClick={() => setActiveFileId(tid)}
                        className={`group flex cursor-pointer items-center gap-2 border-r border-[#232A3B] px-3 py-2 text-xs font-mono transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? isBas
                              ? 'bg-[#0B0E14] text-fuchsia-300 border-t-2 border-t-fuchsia-400'
                              : 'bg-[#0B0E14] text-sky-300 border-t-2 border-t-sky-400'
                            : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                        }`}
                      >
                        <span
                          className={`${n.disabled ? 'opacity-50 line-through ' : ''}${
                            hasErr ? 'text-rose-400' : isBas ? 'text-fuchsia-300' : ''
                          }`}
                        >
                          {fp}
                        </span>
                        {openTabIds.length > 1 && (
                          <button
                            type="button"
                            onClick={(e) => handleCloseTab(tid, e)}
                            className="rounded p-0.5 text-slate-500 hover:bg-white/10 hover:text-slate-200"
                            aria-label={`Закрыть ${fp}`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                {rightPaneCollapsed && (
                  <button
                    type="button"
                    onClick={() => setRightPaneCollapsed(false)}
                    title="Показать правую панель (экран и отладчик)"
                    aria-label="Показать правую панель"
                    className={`${
                      mobileMode ? 'hidden lg:flex' : 'flex'
                    } shrink-0 items-center justify-center border-l border-[#232A3B] px-1.5 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-sky-300 cursor-pointer`}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="min-h-0 flex-1 overflow-hidden">
                <AsmEditor
                  filePath={activeFilePath}
                  content={activeNode.content ?? ''}
                  onChange={handleUpdateFileContent}
                  breakpoints={breakpoints}
                  onToggleBreakpoint={handleToggleBreakpoint}
                  activeDebugLine={activeDebugInfo.line}
                  activeDebugRange={activeDebugInfo.range}
                  diagnostics={assembly?.diagnostics ?? []}
                  allFilePaths={allFilePaths}
                  projectSymbols={projectSymbols}
                  jumpRequest={jumpRequest}
                  onJumpToSource={jumpToSource}
                  codeFontWeight={codeFontWeight}
                  fastScroll={optimizations.fastEditorScroll}
                  keypadActionsRef={editorKeypadRef}
                  historySessionId={editorSessionId}
                  onHistoryStateChange={handleHistoryStateChange}
                  onNotify={appendLog}
                />
              </div>
            </div>
          </div>

          <ResizeHandle
            direction="vertical"
            locked={lockLayout}
            onDoubleClick={() =>
              setLayout((l) => ({ ...l, consoleHeight: DEFAULT_LAYOUT.consoleHeight }))
            }
            onDragStart={(e) => {
              const startY = e.clientY;
              const startH = layout.consoleHeight;
              const maxH = leftSectionRef.current
                ? Math.max(160, leftSectionRef.current.clientHeight - 140)
                : 440;
              startDrag(e, 'row-resize', (ev) => {
                const next = Math.min(maxH, Math.max(84, startH - (ev.clientY - startY)));
                setLayout((l) => ({ ...l, consoleHeight: next }));
              });
            }}
          />

          {/* Bottom-Left Panel (Console or Debugger when swapped) */}
          <div
            style={{ height: `min(${layout.consoleHeight}px, calc(100% - 140px))` }}
            className="flex shrink-0 flex-col overflow-hidden"
          >
            {swapBottomPanes ? (
              <DebuggerPanel
                cpu={cpuSnap}
                prevCpu={prevCpuSnap}
                memory={machine.memory}
                recentWrites={machine.recentWrites}
                writeSeq={machine.writeSeq}
                callStack={callStack}
                entryPoint={assembly?.entryPoint ?? 0x8000}
                onJumpToSource={jumpToSource}
                currentInstructionText={currentPcLabel}
                showLabels={abbreviation}
              />
            ) : (
              <ConsolePanel
                logs={logs}
                diagnostics={assembly?.diagnostics ?? []}
                symbols={assembly?.symbols ?? {}}
                onJumpToSource={jumpToSource}
                onClearLogs={() => setLogs([])}
                onInsertText={handleInsertTextToEditor}
                onCopySelection={handleCopyFromEditor}
                onPasteAtCursor={handlePasteToEditor}
                onDeleteTab={handleDeleteTabInEditor}
                onToggleCommentBlock={handleToggleCommentBlockInEditor}
                keypadSettings={virtualKeypad}
              />
            )}
          </div>
        </section>

        {/* Main Center Splitter between Code (Left) & Emulator/Debugger (Right) */}
        {!rightPaneCollapsed && (
          <div className={mobileMode ? 'hidden lg:flex' : 'flex'}>
            <ResizeHandle
              direction="horizontal"
              locked={lockLayout}
              onDoubleClick={() => setLayout((l) => ({ ...l, leftPct: DEFAULT_LAYOUT.leftPct }))}
              onDragStart={(e) => {
                const ws = workspaceRef.current;
                if (!ws) return;
                const rect = ws.getBoundingClientRect();
                startDrag(e, 'col-resize', (ev) => {
                  const pct = ((ev.clientX - rect.left) / rect.width) * 100;
                  const clamped = Math.min(78, Math.max(25, pct));
                  setLayout((l) => ({ ...l, leftPct: Number(clamped.toFixed(2)) }));
                });
              }}
            />
          </div>
        )}

        {/* RIGHT HALF: ZX Spectrum Emulator Screen + Live Debugger Inspector */}
        <section
          ref={rightSectionRef}
          className={`${
            mobileMode
              ? mobilePane === 'emulator'
                ? rightPaneCollapsed
                  ? 'flex lg:hidden'
                  : 'flex'
                : rightPaneCollapsed
                  ? 'hidden'
                  : 'hidden lg:flex'
              : rightPaneCollapsed
                ? 'hidden'
                : 'flex'
          } min-w-0 flex-1 flex-col overflow-hidden bg-[#0F131C]`}
        >
          <div
            style={{ height: `min(${layout.screenHeight}px, calc(100% - 140px))` }}
            className="shrink-0 overflow-hidden"
          >
            <EmulatorScreen
              canvasRef={canvasRef}
              borderColorIndex={cpuSnap.border}
              status={status}
              tStates={cpuSnap.tStates}
              audioMuted={audioMuted}
              onToggleAudio={() => {
                const next = !audioMuted;
                setAudioMuted(next);
                machine.setAudioMuted(next);
              }}
              onKeyInput={(code, pressed) => machine.setKey(code, pressed)}
              onCollapse={() => setRightPaneCollapsed(true)}
              hideCollapseOnMobile={mobileMode}
              showLabels={abbreviation}
            />
          </div>

          <ResizeHandle
            direction="vertical"
            locked={lockLayout}
            onDoubleClick={() =>
              setLayout((l) => ({ ...l, screenHeight: DEFAULT_LAYOUT.screenHeight }))
            }
            onDragStart={(e) => {
              const startY = e.clientY;
              const startH = layout.screenHeight;
              const maxH = rightSectionRef.current
                ? Math.max(220, rightSectionRef.current.clientHeight - 150)
                : 560;
              startDrag(e, 'row-resize', (ev) => {
                const next = Math.min(maxH, Math.max(180, startH + (ev.clientY - startY)));
                setLayout((l) => ({ ...l, screenHeight: next }));
              });
            }}
          />

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {swapBottomPanes ? (
              <ConsolePanel
                logs={logs}
                diagnostics={assembly?.diagnostics ?? []}
                symbols={assembly?.symbols ?? {}}
                onJumpToSource={jumpToSource}
                onClearLogs={() => setLogs([])}
                onInsertText={handleInsertTextToEditor}
                onCopySelection={handleCopyFromEditor}
                onPasteAtCursor={handlePasteToEditor}
                onDeleteTab={handleDeleteTabInEditor}
                onToggleCommentBlock={handleToggleCommentBlockInEditor}
                keypadSettings={virtualKeypad}
              />
            ) : (
              <DebuggerPanel
                cpu={cpuSnap}
                prevCpu={prevCpuSnap}
                memory={machine.memory}
                recentWrites={machine.recentWrites}
                writeSeq={machine.writeSeq}
                callStack={callStack}
                entryPoint={assembly?.entryPoint ?? 0x8000}
                onJumpToSource={jumpToSource}
                currentInstructionText={currentPcLabel}
                showLabels={abbreviation}
              />
            )}
          </div>
        </section>
      </div>

      <ProjectModal
        isOpen={projectModalOpen}
        onClose={() => setProjectModalOpen(false)}
        bootMode={bootMode}
        onChangeBootMode={handleChangeBootMode}
        mobileMode={mobileMode}
        onChangeMobileMode={setMobileMode}
        abbreviation={abbreviation}
        onChangeAbbreviation={setAbbreviation}
        lockLayout={lockLayout}
        onChangeLockLayout={setLockLayout}
        codeFontWeight={codeFontWeight}
        onChangeCodeFontWeight={setCodeFontWeight}
        swapBottomPanes={swapBottomPanes}
        onChangeSwapBottomPanes={setSwapBottomPanes}
        optimizations={optimizations}
        onChangeOptimization={handleChangeOptimization}
        virtualKeypad={virtualKeypad}
        onChangeVirtualKeypad={handleChangeVirtualKeypad}
        onResetVirtualKeypad={handleResetVirtualKeypad}
        onOpenHelp={() => {
          setProjectModalOpen(false);
          setHelpOpen(true);
        }}
      />
      <ProjectsModal
        isOpen={projectsModalOpen}
        onClose={() => setProjectsModalOpen(false)}
        projects={projectMetas}
        activeProjectId={activeProjectId}
        onSelectProject={(id) => void handleSelectProject(id)}
        onCreateProject={(name, tplId) => void handleCreateProject(name, tplId)}
        onRenameProject={(id, newName) => void handleRenameProject(id, newName)}
        onDuplicateProject={(id) => void handleDuplicateProject(id)}
        onExportProject={(id) => void handleExportStoredProject(id)}
        onExportAllZip={handleExportAllProjectsZip}
        onDeleteProject={(id) => void handleDeleteProject(id)}
        onImportProjectFromPc={() => fileInputRef.current?.click()}
      />
      <NumberConverterModal isOpen={converterOpen} onClose={() => setConverterOpen(false)} />
      <HelpModal isOpen={helpOpen} onClose={() => setHelpOpen(false)} />

      {isDraggingFile && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) {
              setIsDraggingFile(false);
            }
          }}
          onDrop={async (e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDraggingFile(false);
            const file = e.dataTransfer?.files?.[0];
            if (file) {
              await importFileFromPc(file);
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B0E14]/85 p-6 backdrop-blur-[2px]"
        >
          <div className="pointer-events-none flex max-w-md flex-col items-center gap-3 rounded-xl border-2 border-dashed border-sky-400/70 bg-[#121620] px-8 py-7 text-center shadow-2xl">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-sky-500/15 text-sky-400">
              <Upload className="h-5 w-5" />
            </div>
            <p className="text-sm font-semibold text-slate-100">
              Отпустите файл, чтобы загрузить в ZXstudio
            </p>
            <p className="text-xs text-slate-400">
              Поддерживаются проекты{' '}
              <span className="font-mono text-slate-200">.zxstudio.json</span> /{' '}
              <span className="font-mono text-slate-200">.json</span> и файлы{' '}
              <span className="font-mono text-slate-200">.asm</span> /{' '}
              <span className="font-mono text-fuchsia-300">.bas</span>
            </p>
          </div>
        </div>
      )}
      <OfflineIndicator />
    </div>
  );
}
