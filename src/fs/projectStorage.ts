import { BootMode, Breakpoint, DeletedEntry, ProjectNode } from '../types/ide';

export interface StoredProjectRecord {
  id: string;
  projectName: string;
  nodes: ProjectNode[];
  breakpoints: Breakpoint[];
  activeFileId: string;
  openTabIds: string[];
  selectedTemplateId: string;
  bootMode: BootMode;
  deletedEntries: DeletedEntry[];
  createdAt: number;
  updatedAt: number;
}

export interface StoredProjectMeta {
  id: string;
  projectName: string;
  selectedTemplateId: string;
  fileCount: number;
  hasAsm: boolean;
  hasBasic: boolean;
  sizeBytes: number;
  createdAt: number;
  updatedAt: number;
}

const DB_NAME = 'zxstudio_db';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openProjectsDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
          const store = db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

export function createProjectId(): string {
  return `proj-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function extractProjectMeta(record: StoredProjectRecord): StoredProjectMeta {
  let fileCount = 0;
  let hasAsm = false;
  let hasBasic = false;
  let approxBytes = 128;

  for (const n of record.nodes) {
    approxBytes += n.name.length * 2 + 48;
    if (n.type === 'file') {
      fileCount++;
      const lower = n.name.toLowerCase();
      if (lower.endsWith('.bas')) hasBasic = true;
      else if (!lower.endsWith('.txt') && !lower.endsWith('.md')) hasAsm = true;
      if (n.content) {
        approxBytes += n.content.length;
      }
    }
  }

  return {
    id: record.id,
    projectName: record.projectName,
    selectedTemplateId: record.selectedTemplateId,
    fileCount,
    hasAsm,
    hasBasic,
    sizeBytes: approxBytes,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export async function listStoredProjects(): Promise<StoredProjectRecord[]> {
  const db = await openProjectsDb();
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECTS, 'readonly');
      const store = tx.objectStore(STORE_PROJECTS);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as StoredProjectRecord[]) : [];
        rows.sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function getStoredProject(id: string): Promise<StoredProjectRecord | null> {
  const db = await openProjectsDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECTS, 'readonly');
      const store = tx.objectStore(STORE_PROJECTS);
      const req = store.get(id);
      req.onsuccess = () => {
        resolve((req.result as StoredProjectRecord | undefined) ?? null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveStoredProject(record: StoredProjectRecord): Promise<boolean> {
  const db = await openProjectsDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      const store = tx.objectStore(STORE_PROJECTS);
      const req = store.put(record);
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function deleteStoredProject(id: string): Promise<boolean> {
  const db = await openProjectsDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      const store = tx.objectStore(STORE_PROJECTS);
      const req = store.delete(id);
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export function formatStorageBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}
