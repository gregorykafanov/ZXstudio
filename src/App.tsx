import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpFromLine,
  Binary,
  ChevronLeft,
  ChevronRight,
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
import { OfflineIndicator } from './components/PWAInstallButton';
import { ResizeHandle } from './components/ResizeHandle';
import { DEMO_PROJECT_NODES, PROJECT_TEMPLATES } from './fs/defaultProject';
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
import { SpectrumMachine, TSTATES_PER_FRAME } from './z80/spectrum';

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

interface SavedWorkspace {
  projectName: string;
  nodes: ProjectNode[];
  breakpoints: Breakpoint[];
  activeFileId: string;
  openTabIds: string[];
  selectedTemplateId: string;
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

function loadInitialWorkspace(): SavedWorkspace {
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
          projectName: typeof parsed.projectName === 'string' && parsed.projectName.trim()
            ? parsed.projectName
            : 'zxstudio-project',
          nodes: parsed.nodes,
          breakpoints: Array.isArray(parsed.breakpoints) ? parsed.breakpoints : [],
          activeFileId,
          openTabIds: validTabs.length > 0 ? validTabs : [activeFileId],
          selectedTemplateId: parsed.selectedTemplateId || 'demo-multi',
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
          projectName: 'zxstudio-project',
          nodes,
          breakpoints: Array.isArray(breakpoints) ? breakpoints : [],
          activeFileId: fallback.id,
          openTabIds: [fallback.id],
          selectedTemplateId: 'demo-multi',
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
    projectName: 'zxstudio-project',
    nodes: DEMO_PROJECT_NODES,
    breakpoints: [],
    activeFileId: main.id,
    openTabIds: [main.id],
    selectedTemplateId: 'demo-multi',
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

  const [projectName, setProjectName] = useState<string>(initialWs.projectName);
  const [activeFileId, setActiveFileId] = useState<string>(initialWs.activeFileId);
  const [openTabIds, setOpenTabIds] = useState<string[]>(initialWs.openTabIds);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(initialWs.selectedTemplateId);
  const [mobilePane, setMobilePane] = useState<'editor' | 'emulator'>('editor');
  const [helpOpen, setHelpOpen] = useState(false);
  const [converterOpen, setConverterOpen] = useState(false);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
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

  // Persist complete project workspace (name, files, tabs, active file, template, breakpoints)
  const workspaceSnapshotRef = useRef<SavedWorkspace>({
    projectName,
    nodes,
    breakpoints,
    activeFileId,
    openTabIds,
    selectedTemplateId,
  });
  workspaceSnapshotRef.current = {
    projectName,
    nodes,
    breakpoints,
    activeFileId,
    openTabIds,
    selectedTemplateId,
  };

  const saveTimerRef = useRef<number | null>(null);

  const flushWorkspace = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    try {
      const snap = workspaceSnapshotRef.current;
      localStorage.setItem(STORAGE_KEY_WORKSPACE, JSON.stringify(snap));
      localStorage.setItem(STORAGE_KEY_NODES, JSON.stringify(snap.nodes));
      localStorage.setItem(STORAGE_KEY_BPS, JSON.stringify(snap.breakpoints));
    } catch {
      // ignore
    }
  }, []);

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
    projectName,
    nodes,
    breakpoints,
    activeFileId,
    openTabIds,
    selectedTemplateId,
    optimizations.debounceSave,
    flushWorkspace,
  ]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_TRASH, JSON.stringify(deletedEntries));
    } catch {
      // ignore
    }
  }, [deletedEntries]);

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
  const [bootMode, setBootMode] = useState<BootMode>(() => {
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
  const [jumpRequest, setJumpRequest] = useState<{
    filePath: string;
    line: number;
    seq: number;
  } | null>(null);

  // Refs used inside RAF loop
  const assemblyRef = useRef<AssemblyResult | null>(null);
  assemblyRef.current = assembly;
  const bpAddrSetRef = useRef<Set<number>>(new Set());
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
    const list: {
      name: string;
      kind: 'label' | 'constant';
      filePath: string;
      line: number;
      scope?: string;
    }[] = [];
    for (const n of symbolScanNodes) {
      if (n.type !== 'file' || !n.content || /\.(txt|md)(?:$|\.)/i.test(n.name)) continue;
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

  // Recompute breakpoint addresses whenever breakpoints or assembly change
  useEffect(() => {
    const set = new Set<number>();
    if (assembly) {
      for (const bp of breakpoints) {
        if (!bp.enabled) continue;
        const addr = assembly.lineToAddress.get(`${bp.filePath}:${bp.line}`);
        if (addr !== undefined) {
          set.add(addr);
        }
      }
    }
    bpAddrSetRef.current = set;
  }, [breakpoints, assembly]);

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

  // Initial screen render on mount
  useEffect(() => {
    if (bootModeRef.current === 'rom') {
      machine.bootRomToBasicReady(90);
    } else {
      machine.resetMachine(0x8000);
    }
    syncUiFromMachine(false);
  }, [machine, syncUiFromMachine]);

  // Compile project (returns assembly result)
  const compileCurrentProject = useCallback((): AssemblyResult => {
    const filesMap = new Map<string, string>();
    for (const n of nodes) {
      if (n.type === 'file') {
        const fp = filePathById.get(n.id);
        if (fp) filesMap.set(fp, n.content ?? '');
      }
    }
    const res = assembleProject(filesMap, 'main.asm');
    assemblyRef.current = res;
    setAssembly(res);
    return res;
  }, [nodes, filePathById]);

  // Build and Run
  const handleBuildAndRun = useCallback(() => {
    flushWorkspace();
    const res = compileCurrentProject();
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

    machine.loadProgram(res.segments, res.entryPoint, res.addressToLabel, res.sourceMap, bootMode);
    // Sync breakpoint address set immediately before running
    const bpSet = new Set<number>();
    for (const bp of breakpoints) {
      if (!bp.enabled) continue;
      const addr = res.lineToAddress.get(`${bp.filePath}:${bp.line}`);
      if (addr !== undefined) bpSet.add(addr);
    }
    bpAddrSetRef.current = bpSet;

    const modeLabel = bootMode === 'rom' ? 'ROM BASIC Ready → CALL' : 'Fast Boot → JP';
    appendLog(
      'success',
      `Сборка успешна: ${res.totalBytes} байт, ${modeLabel} #${res.entryPoint
        .toString(16)
        .toUpperCase()
        .padStart(4, '0')}, символов: ${Object.keys(res.symbols).length}`
    );

    setPrevCpuSnap(null);
    setStatus('running');
    syncUiFromMachine(false);
  }, [flushWorkspace, compileCurrentProject, machine, breakpoints, bootMode, appendLog, jumpToSource, syncUiFromMachine]);

  // Pause
  const handlePause = useCallback(() => {
    let guard = 0;
    while (machine.callStack.some((f) => f.kind === 'INT') && guard++ < 2000) {
      machine.cpu.step();
    }
    setStatus('paused');
    syncUiFromMachine(true);
    const loc = assemblyRef.current?.sourceMap.get(machine.cpu.pc);
    if (loc) jumpToSource(loc.filePath, loc.line);
    appendLog(
      'info',
      `Пауза на #${machine.cpu.pc.toString(16).toUpperCase().padStart(4, '0')}`,
      loc?.filePath,
      loc?.line
    );
  }, [machine, syncUiFromMachine, jumpToSource, appendLog]);

  // Continue / Resume
  const handleContinue = useCallback(() => {
    if (!assemblyRef.current?.success) {
      handleBuildAndRun();
      return;
    }
    // Execute 1 step first (or finish repeating block op like LDIR) if sitting on a breakpoint
    if (bpAddrSetRef.current.has(machine.cpu.pc)) {
      const startPc = machine.cpu.pc;
      const isBlockRepeat = machine.isRepeatingBlockOp(startPc);
      let blockGuard = 0;
      machine.cpu.step();
      while (isBlockRepeat && machine.cpu.pc === startPc && blockGuard < 2000000) {
        blockGuard += machine.cpu.step();
      }
    }
    setStatus('running');
  }, [handleBuildAndRun, machine]);

  // Reset
  const handleReset = useCallback(() => {
    const res = assemblyRef.current;
    if (res && res.success) {
      machine.loadProgram(res.segments, res.entryPoint, res.addressToLabel, res.sourceMap, bootMode);
    } else if (bootMode === 'rom') {
      machine.bootRomToBasicReady(90);
    } else {
      machine.resetMachine(0x8000);
    }
    setPrevCpuSnap(null);
    setStatus('paused');
    syncUiFromMachine(false);
    const loc = res?.sourceMap.get(machine.cpu.pc);
    if (loc) jumpToSource(loc.filePath, loc.line);
    appendLog('info', 'Процессор и память сброшены.');
  }, [machine, bootMode, syncUiFromMachine, jumpToSource, appendLog]);

  // Ensure compiled before single-stepping if idle
  const ensureReadyForDebug = useCallback((): boolean => {
    if (assemblyRef.current && assemblyRef.current.success) return true;
    const res = compileCurrentProject();
    if (!res.success) {
      setStatus('error');
      const firstErr = res.diagnostics[0];
      if (firstErr) {
        appendLog('error', firstErr.message, firstErr.filePath, firstErr.line);
        jumpToSource(firstErr.filePath, firstErr.line);
      }
      return false;
    }
    machine.loadProgram(res.segments, res.entryPoint, res.addressToLabel, res.sourceMap, bootMode);
    const bpSet = new Set<number>();
    for (const bp of breakpoints) {
      if (!bp.enabled) continue;
      const addr = res.lineToAddress.get(`${bp.filePath}:${bp.line}`);
      if (addr !== undefined) bpSet.add(addr);
    }
    bpAddrSetRef.current = bpSet;
    syncUiFromMachine(false);
    return true;
  }, [compileCurrentProject, machine, breakpoints, bootMode, syncUiFromMachine, appendLog, jumpToSource]);

  // Step Into (1 Z80 instruction)
  const handleStepInto = useCallback(() => {
    if (!ensureReadyForDebug()) return;
    if (statusRef.current === 'running') setStatus('paused');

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

    setStatus(machine.cpu.halted && !machine.cpu.iff1 ? 'halted' : 'paused');
    syncUiFromMachine(true);
    const loc = assemblyRef.current?.sourceMap.get(machine.cpu.pc);
    if (loc) jumpToSource(loc.filePath, loc.line);
  }, [ensureReadyForDebug, machine, syncUiFromMachine, jumpToSource]);

  // Step Over
  const handleStepOver = useCallback(() => {
    if (!ensureReadyForDebug()) return;
    if (statusRef.current === 'running') setStatus('paused');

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

    setStatus('paused');
    syncUiFromMachine(true);
    const loc = assemblyRef.current?.sourceMap.get(machine.cpu.pc);
    if (loc) jumpToSource(loc.filePath, loc.line);
    if (hitBp) {
      appendLog(
        'warning',
        `Точка останова во время Step Over (#${machine.cpu.pc.toString(16).toUpperCase().padStart(4, '0')})`,
        loc?.filePath,
        loc?.line
      );
    }
  }, [ensureReadyForDebug, machine, handleStepInto, syncUiFromMachine, jumpToSource, appendLog]);

  // Step Out
  const handleStepOut = useCallback(() => {
    if (!ensureReadyForDebug()) return;
    if (statusRef.current === 'running') setStatus('paused');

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

    setStatus('paused');
    syncUiFromMachine(true);
    const loc = assemblyRef.current?.sourceMap.get(machine.cpu.pc);
    if (loc) jumpToSource(loc.filePath, loc.line);
    if (hitBp) {
      appendLog(
        'warning',
        `Точка останова во время Step Out (#${machine.cpu.pc.toString(16).toUpperCase().padStart(4, '0')})`,
        loc?.filePath,
        loc?.line
      );
    }
  }, [ensureReadyForDebug, machine, handleStepInto, syncUiFromMachine, jumpToSource, appendLog]);

  // Run / Advance execution to next breakpoint
  const handleRunToNextBreakpoint = useCallback(() => {
    if (!ensureReadyForDebug()) return;

    if (bpAddrSetRef.current.size === 0) {
      appendLog('warning', 'Нет активных точек останова в проекте.');
      return;
    }

    // If currently stopped on a breakpoint, step past it (or finish repeating block op like LDIR)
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
    }

    const maxFrames = 120;
    let hitBp = false;
    let deadHalt = false;

    for (let f = 0; f < maxFrames; f++) {
      let frameCycles = 0;
      while (frameCycles < TSTATES_PER_FRAME) {
        if (bpAddrSetRef.current.has(machine.cpu.pc)) {
          hitBp = true;
          break;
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
      if (hitBp || deadHalt) break;
      machine.cpu.interrupt();
    }

    if (hitBp) {
      setStatus('paused');
      syncUiFromMachine(true);
      const loc = assemblyRef.current?.sourceMap.get(machine.cpu.pc);
      if (loc) jumpToSource(loc.filePath, loc.line);
      appendLog(
        'warning',
        `Точка останова: #${machine.cpu.pc.toString(16).toUpperCase().padStart(4, '0')}`,
        loc?.filePath,
        loc?.line
      );
      return;
    }

    if (deadHalt) {
      setStatus('halted');
      syncUiFromMachine(true);
      const loc = assemblyRef.current?.sourceMap.get(machine.cpu.pc);
      if (loc) jumpToSource(loc.filePath, loc.line);
      appendLog('warning', 'Процессор остановлен (HALT с запрещёнными прерываниями).');
      return;
    }

    syncUiFromMachine(true);
    setStatus('running');
    appendLog('info', 'Выполнение продолжено до следующей точки останова...');
  }, [ensureReadyForDebug, machine, syncUiFromMachine, jumpToSource, appendLog]);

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

  // Main 50Hz emulation loop (or ~15 FPS E-Ink mode) when running
  useEffect(() => {
    if (status !== 'running') return;
    let rafId = 0;
    let timerId = 0;
    let cancelled = false;
    const lowFps = optimizations.einkLowFps;

    const tick = () => {
      if (cancelled || statusRef.current !== 'running') return;

      const framesPerTick = lowFps ? 3 : 1;
      let framesExecuted = 0;
      let hitBreakpoint = false;

      for (let f = 0; f < framesPerTick; f++) {
        let frameCycles = 0;
        while (frameCycles < TSTATES_PER_FRAME) {
          if (bpAddrSetRef.current.has(machine.cpu.pc)) {
            hitBreakpoint = true;
            break;
          }
          if (machine.cpu.halted) {
            // Fast-forward remaining frame cycles when halted
            frameCycles = TSTATES_PER_FRAME;
            machine.cpu.tStates += 4;
            break;
          }
          frameCycles += machine.cpu.step();
        }
        if (hitBreakpoint) break;
        // 50Hz maskable frame interrupt
        machine.cpu.interrupt();
        framesExecuted += 1;
      }

      if (hitBreakpoint) {
        setStatus('paused');
        syncUiFromMachine(true);
        const loc = assemblyRef.current?.sourceMap.get(machine.cpu.pc);
        if (loc) jumpToSource(loc.filePath, loc.line);
        appendLog(
          'warning',
          `Точка останова: #${machine.cpu.pc.toString(16).toUpperCase().padStart(4, '0')}`,
          loc?.filePath,
          loc?.line
        );
        return;
      }

      const prevFlashInvert = Math.floor(flashCounterRef.current / 16) % 2 === 1;
      flashCounterRef.current += framesExecuted;
      const nextFlashInvert = Math.floor(flashCounterRef.current / 16) % 2 === 1;
      const flashFlipped = machine.screenHasFlash && prevFlashInvert !== nextFlashInvert;

      if (!optimizationsRef.current.skipStaticCanvas || machine.screenDirty || flashFlipped) {
        renderCanvas(false);
      }

      // Update React debugger panels smoothly (~17 Hz normal, ~5 Hz in E-Ink mode)
      uiSyncCounterRef.current += 1;
      if (uiSyncCounterRef.current % 3 === 0) {
        setCpuSnap(machine.snapshot());
        setCallStack([...machine.callStack]);
        setMemTick((t) => t + 1);
      }

      if (lowFps) {
        timerId = window.setTimeout(tick, 66);
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };

    if (lowFps) {
      timerId = window.setTimeout(tick, 66);
    } else {
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
    };
  }, [
    status,
    optimizations.einkLowFps,
    machine,
    renderCanvas,
    syncUiFromMachine,
    jumpToSource,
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
    const newNode: ProjectNode =
      type === 'folder'
        ? { id, name, type, parentId, isOpen: true }
        : {
            id,
            name,
            type,
            parentId,
            content: `; Модуль ${name}\n\n`,
          };
    setNodes((prev) => [...prev, newNode]);
    if (type === 'file') {
      setActiveFileId(id);
      setOpenTabIds((prev) => [...prev, id]);
    }
  };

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

  const handleTemplateChange = (templateId: string) => {
    const tpl = PROJECT_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    setSelectedTemplateId(templateId);
    setStatus('idle');
    setBreakpoints([]);
    setDeletedEntries([]);
    setLastDeletedId(null);
    setAssembly(null);
    const cloned = tpl.nodes.map((n) => ({ ...n }));
    setNodes(cloned);
    const main = cloned.find((n) => n.type === 'file' && n.name === 'main.asm') || cloned.find((n) => n.type === 'file')!;
    setActiveFileId(main.id);
    setOpenTabIds([main.id]);
    setEditorSessionId((s) => s + 1);
    if (bootMode === 'rom') {
      machine.bootRomToBasicReady(90);
    } else {
      machine.resetMachine(0x8000);
    }
    syncUiFromMachine(false);
    appendLog('info', `Загружен шаблон: ${tpl.name}`);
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

  const handleSaveProjectToPc = async () => {
    flushWorkspace();
    const fileName = getProjectFileName(projectName);
    const payload = JSON.stringify(
      {
        format: 'zxstudio-project',
        version: 1,
        projectName: projectName.trim() || 'zxstudio-project',
        savedAt: new Date().toISOString(),
        nodes,
        breakpoints,
        activeFileId,
        openTabIds,
      },
      null,
      2
    );

    // Prefer native Save As dialog when supported outside restricted iframes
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
          return; // User cancelled Save dialog
        }
        // Fallback to blob download below (e.g. iframe SecurityError)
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
  };

  const importFileFromPc = useCallback(
    async (file: File) => {
      const lower = file.name.toLowerCase();
      const isJson = lower.endsWith('.json');
      const isAsm =
        lower.endsWith('.asm') ||
        lower.endsWith('.txt') ||
        lower.endsWith('.inc') ||
        lower.endsWith('.s');

      if (!isJson && !isAsm) {
        appendLog(
          'error',
          `Формат файла "${file.name}" не поддерживается. Перетащите .zxstudio.json / .json проект или .asm файл.`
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

          setStatus('idle');
          setAssembly(null);
          setProjectName(loadedName);
          setNodes(parsed.nodes);
          setBreakpoints(Array.isArray(parsed.breakpoints) ? parsed.breakpoints : []);
          setDeletedEntries([]);
          setLastDeletedId(null);
          setActiveFileId(nextActive);
          setOpenTabIds(validTabs.length > 0 ? validTabs : [nextActive]);
          setEditorSessionId((s) => s + 1);
          if (bootMode === 'rom') {
            machine.bootRomToBasicReady(90);
          } else {
            machine.resetMachine(0x8000);
          }
          syncUiFromMachine(false);
          setProjectModalOpen(false);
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
    [bootMode, machine, nodes, appendLog, syncUiFromMachine]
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

  // Determine active debug line in the currently displayed file
  const activeDebugLine = useMemo(() => {
    if (status !== 'paused' && status !== 'halted') return null;
    const loc = assembly?.sourceMap.get(cpuSnap.pc);
    if (loc && loc.filePath === activeFilePath) return loc.line;
    return null;
  }, [status, assembly, cpuSnap.pc, activeFilePath]);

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
    return lbl ? `${lbl} (#${cpuSnap.pc.toString(16).toUpperCase().padStart(4, '0')})` : `PC: #${cpuSnap.pc.toString(16).toUpperCase().padStart(4, '0')}`;
  }, [assembly, cpuSnap.pc]);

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
            accept=".json,.zxstudio.json,.asm,.txt"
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
            onClick={() => setProjectModalOpen(true)}
            aria-label="Настройки проекта"
            title={`Управление проектом: ${projectName || 'zxstudio-project'}`}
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
                    return (
                      <div
                        key={tid}
                        onClick={() => setActiveFileId(tid)}
                        className={`group flex cursor-pointer items-center gap-2 border-r border-[#232A3B] px-3 py-2 text-xs font-mono transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-[#0B0E14] text-sky-300 border-t-2 border-t-sky-400'
                            : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                        }`}
                      >
                        <span className={hasErr ? 'text-rose-400' : ''}>{fp}</span>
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
                  activeDebugLine={activeDebugLine}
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
        projectName={projectName}
        onChangeProjectName={setProjectName}
        selectedTemplateId={selectedTemplateId}
        onSelectTemplate={handleTemplateChange}
        bootMode={bootMode}
        onChangeBootMode={handleChangeBootMode}
        onSaveProject={handleSaveProjectToPc}
        onOpenProject={() => fileInputRef.current?.click()}
        resolvedFileName={getProjectFileName(projectName)}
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
              <span className="font-mono text-slate-200">.asm</span>
            </p>
          </div>
        </div>
      )}
      <OfflineIndicator />
    </div>
  );
}
