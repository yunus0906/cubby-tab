import type { LibraryState } from '../types/index';
import { CodedError, isCodedError } from './errors';
import type { Clock, StoragePort } from './ports';
import { createDefaultLibraryState, validateLibraryState } from './schema';

export const STORAGE_KEY = 'cubbytab:library';

export interface MutationResult<T> {
  state: LibraryState;
  meta: T;
}

export interface UpdateResult<T> {
  changed: boolean;
  state: LibraryState;
  meta: T;
}

export interface Repository {
  get(): Promise<LibraryState>;
  update<T>(mutator: (current: LibraryState) => MutationResult<T>): Promise<UpdateResult<T>>;
}

export interface RepositoryOptions {
  storage: StoragePort;
  clock: Clock;
  key?: string;
  onStateChanged?: (state: LibraryState) => void | Promise<void>;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) {
        return false;
      }
    }
    return true;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) {
    return false;
  }
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(objB, key)) {
      return false;
    }
    if (!deepEqual(objA[key], objB[key])) {
      return false;
    }
  }
  return true;
}

function contentEqual(a: LibraryState, b: LibraryState): boolean {
  const { revision: _revA, ...restA } = a;
  const { revision: _revB, ...restB } = b;
  void _revA;
  void _revB;
  return deepEqual(restA, restB);
}

export function createRepository(options: RepositoryOptions): Repository {
  const { storage, clock, key = STORAGE_KEY, onStateChanged } = options;

  let cache: LibraryState | null = null;
  let queue: Promise<void> = Promise.resolve();

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function load(): Promise<LibraryState> {
    if (cache !== null) {
      return cache;
    }
    let stored: unknown;
    try {
      stored = await storage.get(key);
    } catch {
      throw new CodedError('STORAGE_FAILED', '读取本地数据失败，请重试');
    }
    if (stored === undefined) {
      const seeded = createDefaultLibraryState(clock.now());
      try {
        await storage.set(key, seeded);
      } catch {
        throw new CodedError('STORAGE_FAILED', '初始化本地数据失败，请重试');
      }
      cache = seeded;
      return seeded;
    }
    const validated = validateLibraryState(stored);
    cache = validated;
    return validated;
  }

  async function get(): Promise<LibraryState> {
    return enqueue(async () => structuredClone(await load()));
  }

  async function update<T>(mutator: (current: LibraryState) => MutationResult<T>): Promise<UpdateResult<T>> {
    return enqueue(async () => {
      const current = await load();
      let mutation: MutationResult<T>;
      try {
        mutation = mutator(structuredClone(current));
      } catch (error) {
        if (isCodedError(error)) {
          throw error;
        }
        throw new CodedError('INVALID_STATE', '操作失败：无法生成新的数据状态');
      }
      if (typeof mutation !== 'object' || mutation === null || typeof mutation.state !== 'object') {
        throw new CodedError('INVALID_STATE', '操作失败：变更结果无效');
      }
      const candidate = validateLibraryState({
        ...mutation.state,
        revision: current.revision + 1,
      });
      if (contentEqual(current, candidate)) {
        return { changed: false, state: structuredClone(current), meta: mutation.meta };
      }
      try {
        await storage.set(key, candidate);
      } catch {
        throw new CodedError('STORAGE_FAILED', '保存本地数据失败，请重试');
      }
      cache = candidate;
      if (onStateChanged) {
        try {
          await onStateChanged(structuredClone(candidate));
        } catch {
          // 广播失败不影响已提交的写入结果
        }
      }
      return { changed: true, state: structuredClone(candidate), meta: mutation.meta };
    });
  }

  return { get, update };
}
