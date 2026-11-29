import { normalizePath } from '../runtime/apply-patch';
import type { FileMap } from '../runtime/apply-patch';

export const MAX_TASKS_FILE_BYTES = 2_000_000;

export interface TasksWorkspace {
  readonly root: string;
  readFiles(): Promise<FileMap>;
  writeFiles(files: FileMap): Promise<void>;
}

export const emptyTasksWorkspace = (root = '/workspace'): TasksWorkspace => {
  let files: FileMap = {};
  return {
    root,
    async readFiles() {
      return { ...files };
    },
    async writeFiles(next) {
      files = { ...next };
    },
  };
};

const splitPath = (path: string): string[] => {
  const normalized = normalizePath(path);
  return normalized === '/' ? [] : normalized.slice(1).split('/');
};

const getDirectory = async (
  root: FileSystemDirectoryHandle,
  parts: readonly string[],
  create = false,
): Promise<FileSystemDirectoryHandle> => {
  let current = root;
  for (const part of parts) current = await current.getDirectoryHandle(part, { create });
  return current;
};

const readDirectory = async (
  directory: FileSystemDirectoryHandle,
  prefix: string,
  output: FileMap,
): Promise<void> => {
  for await (const entry of (directory as any).values() as AsyncIterable<FileSystemHandle>) {
    const path = `${prefix}/${entry.name}`;
    if (entry.kind === 'directory') {
      await readDirectory(entry as FileSystemDirectoryHandle, path, output);
      continue;
    }
    const file = await (entry as FileSystemFileHandle).getFile();
    if (file.size > MAX_TASKS_FILE_BYTES) continue;
    output[normalizePath(path)] = await file.text();
  }
};

/**
 * One file of the OPFS workspace `createOpfsWorkspace(scope)` writes, by the path a run
 * reported it under. Null when it is not there (or the browser has no OPFS).
 */
export const readTasksWorkspaceFile = async (
  scope: string,
  path: string,
  rootName = 'workspace',
): Promise<string | null> => {
  const storage = navigator.storage as StorageManager & {
    getDirectory?: () => Promise<FileSystemDirectoryHandle>;
  };
  if (!storage?.getDirectory) return null;
  try {
    const parts = splitPath(path);
    if (parts.length === 0) return null;
    const root = await getDirectory(await storage.getDirectory(), ['willow-tasks', scope, rootName]);
    const directory = await getDirectory(root, parts.slice(0, -1));
    const file = await (await directory.getFileHandle(parts.at(-1)!)).getFile();
    return await file.text();
  } catch {
    return null;
  }
};

export const deleteTasksWorkspace = async (scope: string, threadId: string): Promise<void> => {
  if (!navigator.storage?.getDirectory) return;
  try {
    const parent = await getDirectory(await navigator.storage.getDirectory(), ['willow-tasks', scope]);
    await parent.removeEntry(threadId, { recursive: true });
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
  }
};

/** Private, small-file OPFS workspace used by Tasks when no mount is supplied. */
export const createOpfsWorkspace = async (
  scope: string,
  rootName = 'workspace',
): Promise<TasksWorkspace> => {
  const storage = navigator.storage as StorageManager & {
    getDirectory?: () => Promise<FileSystemDirectoryHandle>;
  };
  if (!storage.getDirectory) return emptyTasksWorkspace('/workspace');
  const opfsRoot = await storage.getDirectory();
  const root = await getDirectory(opfsRoot, ['willow-tasks', scope, rootName], true);
  return {
    root: '/workspace',
    async readFiles() {
      const output: FileMap = {};
      await readDirectory(root, '', output);
      return output;
    },
    async writeFiles(files) {
      for (const [rawPath, contents] of Object.entries(files)) {
        const path = normalizePath(rawPath);
        if (contents.length > MAX_TASKS_FILE_BYTES) throw new Error(`File ${path} exceeds Tasks's size limit.`);
        const parts = splitPath(path);
        if (parts.length === 0) continue;
        const directory = await getDirectory(root, parts.slice(0, -1), true);
        const handle = await directory.getFileHandle(parts.at(-1)!, { create: true });
        const writable = await handle.createWritable();
        await writable.write(contents);
        await writable.close();
      }
    },
  };
};
