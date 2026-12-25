import { classifyUrl } from '../core/url';
import type { SaveSummary, SkipCounts, SkipReason } from '../types/index';
import { SKIP_REASONS } from '../types/index';

export const SKIP_REASON_LABELS: Record<SkipReason, string> = {
  BROWSER_INTERNAL: '浏览器内部页面',
  LOCAL_FILE: '本地文件',
  SCRIPT_URL: '脚本链接',
  DATA_URL: '数据链接',
  EXTENSION_PAGE: '扩展页面',
  OTHER_UNSUPPORTED: '不支持的页面',
};

const MAX_FALLBACK_DOMAIN_LENGTH = 48;

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

export function formatDateTime(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatDomain(url: string): string {
  const validation = classifyUrl(url);
  if (validation.ok) {
    return validation.hostname;
  }
  const trimmed = typeof url === 'string' ? url.trim() : '';
  if (trimmed === '') {
    return '';
  }
  if (trimmed.length > MAX_FALLBACK_DOMAIN_LENGTH) {
    return `${trimmed.slice(0, MAX_FALLBACK_DOMAIN_LENGTH - 1)}…`;
  }
  return trimmed;
}

export function skipReasonLabel(reason: SkipReason | null): string {
  return reason === null ? '' : SKIP_REASON_LABELS[reason];
}

export function countSkipped(skipped: SkipCounts): number {
  return SKIP_REASONS.reduce((total, reason) => total + skipped[reason], 0);
}

export function formatSkipDetails(skipped: SkipCounts): string {
  return SKIP_REASONS.filter((reason) => skipped[reason] > 0)
    .map((reason) => `${SKIP_REASON_LABELS[reason]} ${skipped[reason]} 个`)
    .join('、');
}

export function extractErrorMessage(error: unknown, fallback = '操作失败，请重试'): string {
  if (typeof error === 'object' && error !== null) {
    const record = error as { message?: unknown };
    if (typeof record.message === 'string' && record.message.trim() !== '') {
      return record.message;
    }
  }
  if (typeof error === 'string' && error.trim() !== '') {
    return error;
  }
  return fallback;
}

export function describeCommandError(error: unknown): string {
  let code = '';
  if (typeof error === 'object' && error !== null) {
    const record = error as { code?: unknown };
    if (typeof record.code === 'string') {
      code = record.code;
    }
  }
  const message = extractErrorMessage(error, '无法连接后台服务，请重试');
  if (code === 'INVALID_STATE') {
    return `本地数据无法读取或校验失败，页面不会自动重置数据。${message}。请检查数据或从备份恢复后重试。`;
  }
  if (code === 'VERSION_UNSUPPORTED') {
    return `本地数据版本不受支持：${message}`;
  }
  if (code === 'BROWSER_FAILED') {
    return `浏览器操作失败：${message}`;
  }
  if (code === 'STORAGE_FAILED') {
    return `本地存储失败：${message}`;
  }
  return message;
}

export function formatSaveSummary(summary: SaveSummary): string {
  const parts: string[] = [`新增 ${summary.newCount} 个`, `已存在/合并 ${summary.mergedCount} 个`];
  if (summary.autoRoutedCount > 0) {
    parts.push(`自动归类 ${summary.autoRoutedCount} 个`);
  }
  const skippedTotal = countSkipped(summary.skipped);
  if (skippedTotal > 0) {
    const detail = formatSkipDetails(summary.skipped);
    parts.push(detail === '' ? `跳过 ${skippedTotal} 个` : `跳过 ${skippedTotal} 个（${detail}）`);
  }
  if (summary.closedCount > 0) {
    parts.push(`已关闭 ${summary.closedCount} 个`);
  }
  if (summary.keptCount > 0) {
    parts.push(`保留未关闭 ${summary.keptCount} 个`);
  }
  if (summary.closeFailures > 0) {
    parts.push(`关闭失败 ${summary.closeFailures} 个`);
  }
  return parts.join('，');
}
