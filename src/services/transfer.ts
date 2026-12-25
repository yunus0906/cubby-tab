import { CodedError } from '../core/errors';
import type { IdGenerator, Clock } from '../core/ports';
import type { Repository } from '../core/storage';
import {
  buildBackup,
  formatBackupFilename,
  mergeImport,
  parseBackupJson,
} from '../core/transfer';
import type { ExportResult, ImportSummary } from '../types/index';

export interface TransferServiceDeps {
  repository: Repository;
  clock: Clock;
  ids: IdGenerator;
}

export interface TransferService {
  exportBackup(): Promise<ExportResult>;
  previewImport(payload: unknown): Promise<ImportSummary>;
  commitImport(payload: unknown): Promise<ImportSummary>;
}

function readJsonPayload(payload: unknown): string {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new CodedError('INVALID_INPUT', '导入参数无效');
  }
  const record = payload as Record<string, unknown>;
  if (!Object.prototype.hasOwnProperty.call(record, 'json')) {
    throw new CodedError('INVALID_INPUT', '导入文件内容无效');
  }
  const json = record.json;
  if (typeof json !== 'string') {
    throw new CodedError('INVALID_INPUT', '导入文件内容无效');
  }
  return json;
}

export function createTransferService(deps: TransferServiceDeps): TransferService {
  const { repository, clock, ids } = deps;

  async function exportBackup(): Promise<ExportResult> {
    const state = await repository.get();
    const now = clock.now();
    const data = buildBackup(state, now);
    return {
      filename: formatBackupFilename(now),
      json: JSON.stringify(data, null, 2),
    };
  }

  async function previewImport(payload: unknown): Promise<ImportSummary> {
    const json = readJsonPayload(payload);
    const backup = parseBackupJson(json);
    const local = await repository.get();
    const result = mergeImport(local, backup, {
      newId: () => ids.newId(),
      now: clock.now(),
    });
    return result.summary;
  }

  async function commitImport(payload: unknown): Promise<ImportSummary> {
    const json = readJsonPayload(payload);
    const updated = await repository.update((state) => {
      const backup = parseBackupJson(json);
      const result = mergeImport(state, backup, {
        newId: () => ids.newId(),
        now: clock.now(),
      });
      return { state: result.state, meta: result.summary };
    });
    return updated.meta;
  }

  return { exportBackup, previewImport, commitImport };
}
