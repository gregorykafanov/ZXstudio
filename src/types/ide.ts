export type NodeType = 'file' | 'folder';

export interface ProjectNode {
  id: string;
  name: string;
  type: NodeType;
  parentId: string | null;
  content?: string; // present when type === 'file'
  isOpen?: boolean; // present when type === 'folder'
  disabled?: boolean; // when true (eye crossed out), excluded from Build and Run
}

export interface DeletedEntry {
  id: string;
  rootId: string;
  rootName: string;
  rootType: NodeType;
  rootParentId: string | null;
  originalPath: string;
  nodes: ProjectNode[];
  deletedAt: number;
}

export interface Breakpoint {
  id: string;
  filePath: string;
  line: number; // 1-indexed
  enabled: boolean;
}

export interface CompileDiagnostic {
  severity: 'error' | 'warning' | 'info';
  filePath: string;
  line: number;
  message: string;
}

export interface ConsoleEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'success' | 'warning' | 'error';
  message: string;
  filePath?: string;
  line?: number;
}

export interface SourceLocation {
  filePath: string;
  line: number; // 1-indexed
}

export interface AssembledSegment {
  org: number;
  bytes: Uint8Array;
}

export interface AssemblyResult {
  success: boolean;
  segments: AssembledSegment[];
  entryPoint: number;
  totalBytes: number;
  symbols: Record<string, number>;
  addressToLabel: Map<number, string>;
  sourceMap: Map<number, SourceLocation>;
  lineToAddress: Map<string, number>; // `${filePath}:${line}` -> addr
  diagnostics: CompileDiagnostic[];
}

export interface CallFrame {
  id: number;
  targetAddr: number;
  targetLabel: string;
  returnAddr: number;
  callerAddr: number;
  callerLoc?: SourceLocation;
  spAtCall: number;
  kind: 'CALL' | 'RST' | 'INT';
}

export interface CpuSnapshot {
  a: number;
  f: number;
  b: number;
  c: number;
  d: number;
  e: number;
  h: number;
  l: number;
  a_: number;
  f_: number;
  b_: number;
  c_: number;
  d_: number;
  e_: number;
  h_: number;
  l_: number;
  ix: number;
  iy: number;
  sp: number;
  pc: number;
  i: number;
  r: number;
  iff1: boolean;
  iff2: boolean;
  im: number;
  halted: boolean;
  tStates: number;
  border: number;
}

export type ExecutionStatus = 'idle' | 'running' | 'paused' | 'halted' | 'error';

export type BootMode = 'rom' | 'fast';

export interface OptimizationSettings {
  debounceSave: boolean;
  fastEditorScroll: boolean;
  skipStaticCanvas: boolean;
  einkLowFps: boolean;
  pauseWhenHidden: boolean;
  disableBackdropBlur: boolean;
}

export const DEFAULT_OPTIMIZATIONS: OptimizationSettings = {
  debounceSave: false,
  fastEditorScroll: false,
  skipStaticCanvas: false,
  einkLowFps: false,
  pauseWhenHidden: false,
  disableBackdropBlur: false,
};

export interface VirtualKeypadSettings {
  floatKeys: boolean;
  buttonWidth: number;
  buttonHeight: number;
  fontSize: number;
  keyGap: number;
}

export const DEFAULT_VIRTUAL_KEYPAD_SETTINGS: VirtualKeypadSettings = {
  floatKeys: false,
  buttonWidth: 38,
  buttonHeight: 36,
  fontSize: 14,
  keyGap: 6,
};

