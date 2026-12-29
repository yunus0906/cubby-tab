import { createChromePageClient } from '../adapters/chrome';
import type { LibraryState, OpenTabInfo } from '../types/index';
import type { CommandMap } from '../types/protocol';
import { clear, el, requireQuery } from '../ui/dom';
import { createFavicon } from '../ui/favicon';
import { createFeedback } from '../ui/feedback';
import {
  describeCommandError,
  extractErrorMessage,
  formatSaveSummary,
  skipReasonLabel,
} from '../ui/format';
import {
  countTabsByCategory,
  sortCategoriesForSidebar,
} from '../manager/routes';

type SaveAction = 'current' | 'selected' | 'all' | 'saveAndClose' | 'openManager';

const content = requireQuery<HTMLElement>('#popup-content');
const subtitle = requireQuery<HTMLElement>('#popup-subtitle');
const actions = requireQuery<HTMLElement>('#popup-actions');
const feedback = createFeedback(requireQuery<HTMLElement>('#feedback'));
const refreshButton = requireQuery<HTMLButtonElement>('#refresh-button');
const selectionCount = requireQuery<HTMLElement>('#selection-count');
const categorySelect = requireQuery<HTMLSelectElement>('#category-select');
const actionHint = requireQuery<HTMLElement>('#popup-action-hint');
const saveCurrentButton = requireQuery<HTMLButtonElement>('#save-current-button');
const saveSelectedButton = requireQuery<HTMLButtonElement>('#save-selected-button');
const saveAllButton = requireQuery<HTMLButtonElement>('#save-all-button');
const saveCloseButton = requireQuery<HTMLButtonElement>('#save-close-button');
const openManagerButton = requireQuery<HTMLButtonElement>('#open-manager-button');
const client = createChromePageClient();

let state: LibraryState | null = null;
let openTabs: OpenTabInfo[] = [];
let selectedTabIds = new Set<number>();
let selectedCategoryId = 'default';
let loading = true;
let refreshing = false;
let loadError: string | null = null;
let busyAction: SaveAction | null = null;

const busy = (): boolean => busyAction !== null || refreshing;

function ensureCategorySelection(): void {
  if (state === null) {
    return;
  }
  if (state.categories.some((category) => category.id === selectedCategoryId)) {
    return;
  }
  selectedCategoryId = state.categories.some((category) => category.id === 'default')
    ? 'default'
    : (state.categories[0]?.id ?? 'default');
}

function applyState(next: LibraryState): boolean {
  if (state !== null && next.revision <= state.revision) {
    return false;
  }
  state = next;
  ensureCategorySelection();
  return true;
}

function applyOpenTabs(windows: readonly { tabs: OpenTabInfo[] }[]): void {
  openTabs = windows[0]?.tabs ?? [];
  const eligibleIds = new Set(
    openTabs.filter((tab) => tab.eligible).map((tab) => tab.sourceTabId),
  );
  selectedTabIds = new Set(
    Array.from(selectedTabIds).filter((tabId) => eligibleIds.has(tabId)),
  );
}

function selectedEligibleIds(): number[] {
  const eligible = new Set(
    openTabs.filter((tab) => tab.eligible).map((tab) => tab.sourceTabId),
  );
  return Array.from(selectedTabIds).filter((tabId) => eligible.has(tabId));
}

function activeEligibleTab(): OpenTabInfo | null {
  return openTabs.find((tab) => tab.active && tab.eligible) ?? null;
}

function renderErrorPanel(): HTMLElement {
  const panel = el('div', { className: 'error-panel', role: 'alert' });
  panel.appendChild(el('h2', { className: 'state-title', text: '加载失败' }));
  panel.appendChild(el('p', { className: 'state-message', text: loadError ?? '加载失败，请重试' }));
  const retry = el('button', { className: 'btn btn-primary', type: 'button', text: '重试' });
  retry.addEventListener('click', () => {
    void loadAll();
  });
  panel.appendChild(retry);
  return panel;
}

function createTabRow(tab: OpenTabInfo): HTMLElement {
  const disabled = busy() || !tab.eligible;
  const checkbox = el('input', {
    className: 'tab-checkbox',
    type: 'checkbox',
    checked: tab.eligible && selectedTabIds.has(tab.sourceTabId),
    disabled,
    ariaLabel: `选择 ${tab.title}`,
  });
  checkbox.addEventListener('change', () => {
    if (!tab.eligible || busy()) {
      checkbox.checked = tab.eligible && selectedTabIds.has(tab.sourceTabId);
      return;
    }
    if (checkbox.checked) {
      selectedTabIds.add(tab.sourceTabId);
    } else {
      selectedTabIds.delete(tab.sourceTabId);
    }
    updateActions();
  });

  const body = el('div', { className: 'tab-body' });
  const titleRow = el('div', { className: 'tab-title-row' });
  titleRow.appendChild(el('span', { className: 'tab-title', text: tab.title }));
  if (tab.active) {
    titleRow.appendChild(el('span', { className: 'tab-badge', text: '当前' }));
  }
  if (tab.pinned) {
    titleRow.appendChild(el('span', { className: 'tab-badge', text: '固定' }));
  }
  if (!tab.eligible) {
    titleRow.appendChild(
      el('span', { className: 'tab-reason', text: skipReasonLabel(tab.skipReason) }),
    );
  }
  body.appendChild(titleRow);

  const urlHint = tab.url !== '' ? tab.url : '无链接';
  const rowClass = [
    'tab-row',
    tab.active ? 'tab-row-current' : '',
    tab.eligible ? '' : 'tab-row-disabled tab-row-invalid',
  ]
    .filter(Boolean)
    .join(' ');
  const children: Node[] = [checkbox, createFavicon(tab.eligible ? tab.url : null), body];
  if (tab.eligible && !busy()) {
    return el('label', { className: rowClass, title: urlHint }, ...children);
  }
  return el('div', { className: rowClass, title: urlHint }, ...children);
}

function renderList(): void {
  if (openTabs.length === 0) {
    content.appendChild(
      el(
        'div',
        { className: 'empty-panel' },
        el('p', { className: 'state-message', text: '当前窗口没有可显示的标签页。' }),
      ),
    );
    return;
  }
  const eligibleCount = openTabs.filter((tab) => tab.eligible).length;
  if (eligibleCount === 0) {
    content.appendChild(
      el('p', {
        className: 'popup-note',
        text: `当前窗口没有可保存的合法标签页（共 ${openTabs.length} 个）。`,
      }),
    );
  }
  const list = el('ul', { className: 'tab-list' });
  for (const tab of openTabs) {
    const item = el('li', { className: 'tab-item' });
    item.appendChild(createTabRow(tab));
    list.appendChild(item);
  }
  content.appendChild(list);
}

function updateActions(): void {
  if (state === null) {
    actions.hidden = true;
    return;
  }
  actions.hidden = loading || loadError !== null;
  const isBusy = busy();
  const eligibleCount = openTabs.filter((tab) => tab.eligible).length;
  const selectedIds = selectedEligibleIds();
  const selectedCount = selectedIds.length;

  selectionCount.textContent = `已选择 ${selectedCount} 个`;

  clear(categorySelect);
  const counts = countTabsByCategory(state.categories, state.tabs);
  for (const category of sortCategoriesForSidebar(state.categories)) {
    categorySelect.appendChild(
      el('option', {
        value: category.id,
        text: `${category.name}（${counts.get(category.id) ?? 0}）`,
        selected: category.id === selectedCategoryId,
      }),
    );
  }
  categorySelect.value = selectedCategoryId;
  categorySelect.disabled = isBusy;

  saveCurrentButton.disabled = isBusy || activeEligibleTab() === null;
  saveCurrentButton.textContent = busyAction === 'current' ? '保存中…' : '保存当前页签';
  saveSelectedButton.disabled = isBusy || selectedCount === 0;
  saveSelectedButton.textContent = busyAction === 'selected' ? '保存中…' : '保存选中';
  saveAllButton.disabled = isBusy || eligibleCount === 0;
  saveAllButton.textContent = busyAction === 'all' ? '保存中…' : '保存全部';
  saveCloseButton.disabled = isBusy || selectedCount === 0;
  saveCloseButton.textContent = busyAction === 'saveAndClose' ? '保存中…' : '保存并关闭';
  openManagerButton.disabled = isBusy;
  openManagerButton.textContent = busyAction === 'openManager' ? '正在打开…' : '打开管理页面';
  refreshButton.disabled = isBusy || loading;
  refreshButton.textContent = refreshing ? '刷新中…' : '刷新';

  if (openTabs.length === 0) {
    actionHint.textContent = '当前窗口没有标签页。';
  } else if (eligibleCount === 0) {
    actionHint.textContent = '当前窗口没有可保存的合法标签页，非法页面无法保存。';
  } else if (selectedCount === 0) {
    actionHint.textContent = `勾选要保存的标签页，或使用“保存当前页签”/“保存全部”（可保存 ${eligibleCount} 个）。`;
  } else {
    actionHint.textContent = '“保存并关闭”会关闭已保存的非活动标签页，其余操作只保存不关闭。';
  }
}

function render(): void {
  if (loading || refreshing) {
    subtitle.textContent = '当前窗口 · 加载中…';
  } else {
    subtitle.textContent = `当前窗口 · ${openTabs.length} 个标签页`;
  }
  const scrollTop = content.scrollTop;
  clear(content);
  if (loading) {
    content.appendChild(el('div', { className: 'state-panel', role: 'status', text: '正在加载当前窗口…' }));
  } else if (loadError !== null) {
    content.appendChild(renderErrorPanel());
  } else {
    renderList();
  }
  content.scrollTop = scrollTop;
  updateActions();
}

async function loadAll(): Promise<void> {
  loading = true;
  loadError = null;
  feedback.clear();
  render();
  try {
    const [stateResult, listResult] = await Promise.all([
      client.sendCommand('state.get'),
      client.sendCommand('browser.listOpenTabs', { scope: 'current' }),
    ]);
    applyState(stateResult.state);
    selectedTabIds.clear();
    applyOpenTabs(listResult.windows);
  } catch (error) {
    loadError = describeCommandError(error);
  }
  loading = false;
  render();
}

async function refreshList(clearSelection: boolean): Promise<void> {
  if (busy()) {
    return;
  }
  refreshing = true;
  if (clearSelection) {
    selectedTabIds.clear();
  }
  render();
  try {
    const result = await client.sendCommand('browser.listOpenTabs', { scope: 'current' });
    applyOpenTabs(result.windows);
    loadError = null;
  } catch (error) {
    if (state === null) {
      loadError = describeCommandError(error);
    } else {
      feedback.clear();
      feedback.error(`刷新失败：${extractErrorMessage(error)}`);
    }
  }
  refreshing = false;
  render();
}

async function save(scope: 'current' | 'selected' | 'all' | 'saveAndClose'): Promise<void> {
  if (busy() || state === null) {
    return;
  }
  let payload: CommandMap['tabs.save']['payload'];
  let savedIds: number[] = [];
  if (scope === 'all') {
    payload = { scope: 'all', categoryId: selectedCategoryId, mode: 'save' };
  } else {
    let tabIds: number[];
    if (scope === 'current') {
      const active = activeEligibleTab();
      tabIds = active === null ? [] : [active.sourceTabId];
    } else {
      tabIds = selectedEligibleIds();
    }
    if (tabIds.length === 0) {
      return;
    }
    payload = {
      scope: 'selected',
      tabIds,
      categoryId: selectedCategoryId,
      mode: scope === 'saveAndClose' ? 'saveAndClose' : 'save',
    };
    savedIds = tabIds;
  }
  busyAction = scope;
  render();
  try {
    const summary = await client.sendCommand('tabs.save', payload);
    if (scope === 'all') {
      selectedTabIds.clear();
    } else {
      for (const tabId of savedIds) {
        selectedTabIds.delete(tabId);
      }
    }
    const lines = [formatSaveSummary(summary)];
    try {
      const result = await client.sendCommand('browser.listOpenTabs', { scope: 'current' });
      applyOpenTabs(result.windows);
      if (openTabs.every((tab) => !tab.eligible)) {
        lines.push('当前窗口已无可保存的合法标签页。');
      }
    } catch (error) {
      lines.push(`刷新当前窗口列表失败：${extractErrorMessage(error)}`);
    }
    feedback.summary('保存完成', lines, summary.closeFailures > 0 ? 'info' : 'success');
  } catch (error) {
    feedback.clear();
    feedback.error(`保存失败：${extractErrorMessage(error)}`);
  } finally {
    busyAction = null;
    render();
  }
}

async function openManager(): Promise<void> {
  if (busy()) {
    return;
  }
  busyAction = 'openManager';
  render();
  try {
    await client.sendCommand('app.openManager');
    feedback.status('已打开管理页面', 'info');
  } catch (error) {
    feedback.clear();
    feedback.error(`无法打开管理页面：${extractErrorMessage(error)}`);
  } finally {
    busyAction = null;
    render();
  }
}

categorySelect.addEventListener('change', () => {
  selectedCategoryId = categorySelect.value;
  updateActions();
});

saveCurrentButton.addEventListener('click', () => {
  void save('current');
});

saveSelectedButton.addEventListener('click', () => {
  void save('selected');
});

saveAllButton.addEventListener('click', () => {
  void save('all');
});

saveCloseButton.addEventListener('click', () => {
  void save('saveAndClose');
});

openManagerButton.addEventListener('click', () => {
  void openManager();
});

refreshButton.addEventListener('click', () => {
  if (loading) {
    return;
  }
  if (state === null || loadError !== null) {
    void loadAll();
    return;
  }
  void refreshList(false);
});

client.subscribeStateChanged((next) => {
  if (!applyState(next)) {
    return;
  }
  render();
});

render();
void loadAll();
