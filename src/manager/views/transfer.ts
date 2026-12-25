import type { PageClient } from '../../adapters/chrome';
import type { ImportSummary } from '../../types/index';
import { clear, el } from '../../ui/dom';
import type { Feedback } from '../../ui/feedback';
import { extractErrorMessage } from '../../ui/format';

export const IMPORT_MERGE_NOTICE =
  '导入采用合并模式，不覆盖本地已有数据；最终数量可能因本地数据变化而与预览略有不同。';

export interface ImportSummaryRow {
  label: string;
  added: number;
  merged: number | null;
  skipped: number | null;
}

export function buildImportSummaryRows(summary: ImportSummary): ImportSummaryRow[] {
  return [
    { label: '分类', added: summary.added.categories, merged: summary.merged.categories, skipped: null },
    { label: 'Tag', added: summary.added.tags, merged: summary.merged.tags, skipped: null },
    { label: '自动规则', added: summary.added.rules, merged: summary.merged.rules, skipped: null },
    { label: 'Tab', added: summary.added.tabs, merged: summary.merged.tabs, skipped: null },
    {
      label: '回收站项',
      added: summary.added.recycleItems,
      merged: null,
      skipped: summary.skipped.recycleItems,
    },
  ];
}

export function buildImportSummaryLines(summary: ImportSummary): string[] {
  const { added, merged, skipped } = summary;
  return [
    `新增：分类 ${added.categories}、Tag ${added.tags}、自动规则 ${added.rules}、Tab ${added.tabs}、回收站项 ${added.recycleItems}（共 ${summary.totalAdded} 项）`,
    `合并：分类 ${merged.categories}、Tag ${merged.tags}、自动规则 ${merged.rules}、Tab ${merged.tabs}（共 ${summary.totalMerged} 项）`,
    `跳过：回收站项 ${skipped.recycleItems}（共 ${summary.totalSkipped} 项）`,
  ];
}

export interface TransferViewDeps {
  client: PageClient;
  feedback: Feedback;
  requestRender(): void;
}

export interface TransferView {
  render(container: HTMLElement): void;
}

type BusyAction = 'export' | 'preview' | 'commit' | null;

interface PendingImport {
  json: string;
  summary: ImportSummary;
  fileName: string;
}

function downloadBackup(filename: string, json: string): void {
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function createTransferView(deps: TransferViewDeps): TransferView {
  let busy: BusyAction = null;
  let pending: PendingImport | null = null;
  let inlineError: string | null = null;

  async function runExport(): Promise<void> {
    if (busy !== null) {
      return;
    }
    busy = 'export';
    deps.requestRender();
    try {
      const result = await deps.client.sendCommand('transfer.export');
      downloadBackup(result.filename, result.json);
      deps.feedback.clear();
      deps.feedback.status(`已导出备份「${result.filename}」`, 'success');
    } catch (error) {
      deps.feedback.clear();
      deps.feedback.error(`导出失败：${extractErrorMessage(error)}`);
    } finally {
      busy = null;
      deps.requestRender();
    }
  }

  async function handleFile(file: File): Promise<void> {
    if (busy !== null) {
      return;
    }
    busy = 'preview';
    pending = null;
    inlineError = null;
    deps.requestRender();
    let text: string | null = null;
    try {
      text = await file.text();
    } catch {
      inlineError = '无法读取文件';
    }
    if (text !== null) {
      try {
        const summary = await deps.client.sendCommand('transfer.previewImport', { json: text });
        pending = { json: text, summary, fileName: file.name };
      } catch (error) {
        inlineError = extractErrorMessage(error, '预览导入失败，请检查备份文件');
      }
    }
    busy = null;
    deps.requestRender();
  }

  async function confirmImport(): Promise<void> {
    if (busy !== null || pending === null) {
      return;
    }
    const json = pending.json;
    busy = 'commit';
    inlineError = null;
    deps.requestRender();
    try {
      const summary = await deps.client.sendCommand('transfer.commitImport', { json });
      pending = null;
      deps.feedback.clear();
      deps.feedback.summary('导入完成', buildImportSummaryLines(summary), 'success');
    } catch (error) {
      inlineError = extractErrorMessage(error, '导入失败，请重试');
    } finally {
      busy = null;
      deps.requestRender();
    }
  }

  function cancelImport(): void {
    if (busy !== null) {
      return;
    }
    pending = null;
    inlineError = null;
    deps.requestRender();
  }

  function renderExportSection(container: HTMLElement): void {
    const section = el('section', { className: 'transfer-section' });
    section.appendChild(el('h3', { className: 'transfer-section-title', text: '导出备份' }));
    section.appendChild(
      el('p', {
        className: 'transfer-section-description',
        text: '导出全部活动分类、Tab、Tag、自动规则与回收站为 JSON 备份文件。导出不包含本地修订号，也不会修改本地数据。',
      }),
    );
    const exportButton = el('button', {
      className: 'btn btn-primary',
      type: 'button',
      text: busy === 'export' ? '导出中…' : '导出 JSON 备份',
      disabled: busy !== null,
      attrs: { 'data-action': 'export' },
    });
    exportButton.addEventListener('click', () => {
      void runExport();
    });
    section.appendChild(el('div', { className: 'transfer-actions' }, exportButton));
    container.appendChild(section);
  }

  function renderPreview(view: HTMLElement): void {
    if (pending === null) {
      return;
    }
    const panel = el('div', { className: 'transfer-preview', attrs: { 'data-transfer-preview': true } });
    panel.appendChild(
      el('p', {
        className: 'transfer-preview-file',
        text: `待导入文件：${pending.fileName}`,
      }),
    );

    const table = el('table', {
      className: 'transfer-table',
      ariaLabel: '导入预览统计',
    });
    const head = el('thead');
    const headRow = el('tr');
    for (const title of ['类型', '新增', '合并', '跳过']) {
      headRow.appendChild(el('th', { text: title, attrs: { scope: 'col' } }));
    }
    head.appendChild(headRow);
    table.appendChild(head);
    const body = el('tbody');
    for (const row of buildImportSummaryRows(pending.summary)) {
      const tr = el('tr');
      tr.appendChild(el('th', { text: row.label, attrs: { scope: 'row' } }));
      tr.appendChild(el('td', { text: String(row.added) }));
      tr.appendChild(el('td', { text: row.merged === null ? '—' : String(row.merged) }));
      tr.appendChild(el('td', { text: row.skipped === null ? '—' : String(row.skipped) }));
      body.appendChild(tr);
    }
    const totalRow = el('tr', { className: 'transfer-table-total' });
    totalRow.appendChild(el('th', { text: '总计', attrs: { scope: 'row' } }));
    totalRow.appendChild(el('td', { text: String(pending.summary.totalAdded) }));
    totalRow.appendChild(el('td', { text: String(pending.summary.totalMerged) }));
    totalRow.appendChild(el('td', { text: String(pending.summary.totalSkipped) }));
    body.appendChild(totalRow);
    table.appendChild(body);
    panel.appendChild(table);

    panel.appendChild(
      el('p', {
        className: 'transfer-notice',
        text: IMPORT_MERGE_NOTICE,
        attrs: { 'data-transfer-notice': true },
      }),
    );
    panel.appendChild(
      el('p', {
        className: 'transfer-hint',
        text: '提交时会基于最新本地数据重新校验并合并，最终以导入完成摘要为准。',
      }),
    );

    const confirmButton = el('button', {
      className: 'btn btn-primary',
      type: 'button',
      text: busy === 'commit' ? '正在导入…' : '确认导入',
      disabled: busy !== null,
      attrs: { 'data-action': 'confirm-import' },
    });
    confirmButton.addEventListener('click', () => {
      void confirmImport();
    });
    const cancelButton = el('button', {
      className: 'btn btn-secondary',
      type: 'button',
      text: '取消',
      disabled: busy !== null,
      attrs: { 'data-action': 'cancel-import' },
    });
    cancelButton.addEventListener('click', cancelImport);
    const actions = el('div', { className: 'transfer-actions' }, confirmButton, cancelButton);
    if (busy === 'commit') {
      actions.appendChild(el('span', { className: 'transfer-loading', role: 'status', text: '正在导入，请稍候…' }));
    }
    panel.appendChild(actions);
    view.appendChild(panel);
  }

  function renderImportSection(view: HTMLElement): void {
    const section = el('section', { className: 'transfer-section' });
    section.appendChild(el('h3', { className: 'transfer-section-title', text: '导入备份（合并模式）' }));
    section.appendChild(
      el('p', {
        className: 'transfer-section-description',
        text: '选择由 CubbyTab 导出的 JSON 备份文件。导入前会先校验并显示预览，确认后才会写入本地数据；导入不会打开、关闭或移动浏览器现有标签页。',
      }),
    );

    const fileInput = el('input', {
      className: 'transfer-file-input',
      type: 'file',
      ariaLabel: '选择备份 JSON 文件',
      disabled: busy !== null,
      attrs: { accept: '.json,application/json', 'data-transfer-file': true },
    });
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files.length > 0 ? fileInput.files[0] ?? null : null;
      fileInput.value = '';
      if (file !== null) {
        void handleFile(file);
      }
    });
    const controls = el('div', { className: 'transfer-import-controls' }, fileInput);
    if (busy === 'preview') {
      controls.appendChild(el('span', { className: 'transfer-loading', role: 'status', text: '正在读取并校验备份文件…' }));
    }
    section.appendChild(controls);

    if (inlineError !== null) {
      section.appendChild(
        el('p', {
          className: 'transfer-error',
          text: inlineError,
          role: 'alert',
          attrs: { 'data-transfer-error': true },
        }),
      );
    }

    renderPreview(section);
    view.appendChild(section);
  }

  return {
    render(container) {
      clear(container);
      const view = el('div', { className: 'view transfer-view' });
      const header = el('header', { className: 'view-header' });
      header.appendChild(
        el('div', { className: 'view-heading' }, el('h2', { className: 'view-title', text: '导入 / 导出' })),
      );
      view.appendChild(header);
      renderExportSection(view);
      renderImportSection(view);
      container.appendChild(view);
    },
  };
}
