import type { PageClient } from '../../adapters/chrome';
import type {
  DiscardSummary,
  LibraryState,
  OpenTabInfo,
  OpenWindowTabs,
  SaveSummary,
  WindowTabIds,
} from '../../types/index';
import type { ManagerRoute } from '../routes';
import { countTabsByCategory, sortCategoriesForSidebar } from '../routes';
import { clear, el } from '../../ui/dom';
import { createFavicon } from '../../ui/favicon';
import type { Feedback } from '../../ui/feedback';
import {
  countSkipped,
  describeCommandError,
  extractErrorMessage,
  formatSaveSummary,
  skipReasonLabel,
} from '../../ui/format';

export type OpenTabsScope = 'current' | 'all';
type OpenTabsRoute = Extract<ManagerRoute, { kind: 'current' } | { kind: 'all-windows' }>;
type OpenTabsBusyAction = 'save' | 'discard' | null;

export const UNNAMED_GROUP_LABEL = '未命名分组';

const TAB_GROUP_COLORS: Record<string, string> = {
  grey: '#9ca3af',
  blue: '#3b82f6',
  red: '#ef4444',
  yellow: '#eab308',
  green: '#22c55e',
  pink: '#ec4899',
  purple: '#8b5cf6',
  cyan: '#06b6d4',
  orange: '#f97316',
};

export function tabGroupDisplayTitle(title: string): string {
  const trimmed = title.trim();
  return trimmed === '' ? UNNAMED_GROUP_LABEL : trimmed;
}

export function tabGroupColorHex(color: string): string {
  return TAB_GROUP_COLORS[color.toLowerCase()] ?? TAB_GROUP_COLORS.grey;
}

export const OPEN_TABS_ACTION_HINT =
  '保存所选不会关闭标签页；休眠仅释放内存，不关闭标签页、不删除保存记录。活动标签页与已休眠标签页会自动跳过，非法页面保存时按原因跳过。';

export function tabSelectionKey(windowId: number, tabId: number): string {
  return `${windowId}:${tabId}`;
}

export function buildWindowTabItems(
  windows: readonly OpenWindowTabs[],
  selectedKeys: ReadonlySet<string>,
): WindowTabIds[] {
  const items: WindowTabIds[] = [];
  for (const win of windows) {
    const tabIds = win.tabs
      .filter((tab) => selectedKeys.has(tabSelectionKey(win.windowId, tab.sourceTabId)))
      .map((tab) => tab.sourceTabId);
    if (tabIds.length > 0) {
      items.push({ windowId: win.windowId, tabIds });
    }
  }
  return items;
}

export function formatCrossWindowSaveLines(summary: SaveSummary): string[] {
  return [formatSaveSummary(summary), '标签页保持打开，未关闭任何页面。'];
}

export function formatDiscardLines(summary: DiscardSummary): string[] {
  const lines = [`已休眠 ${summary.discardedCount} 个标签页`];
  const skippedParts: string[] = [];
  if (summary.skipped.ACTIVE_TAB > 0) {
    skippedParts.push(`活动标签页 ${summary.skipped.ACTIVE_TAB} 个`);
  }
  if (summary.skipped.ALREADY_DISCARDED > 0) {
    skippedParts.push(`已休眠标签页 ${summary.skipped.ALREADY_DISCARDED} 个`);
  }
  if (summary.skipped.NOT_FOUND > 0) {
    skippedParts.push(`已不存在标签页 ${summary.skipped.NOT_FOUND} 个`);
  }
  if (skippedParts.length > 0) {
    lines.push(`跳过：${skippedParts.join('、')}`);
  }
  if (summary.failedCount > 0) {
    const detail = summary.failures
      .map((failure) => `#${failure.tabId} ${failure.message}`)
      .join('；');
    lines.push(`休眠失败 ${summary.failedCount} 个${detail === '' ? '' : `：${detail}`}`);
  }
  lines.push('标签页均未关闭或删除，保存库未改变。');
  return lines;
}

export interface OpenTabsViewDeps {
  client: PageClient;
  feedback: Feedback;
  requestRender(): void;
}

export interface OpenTabsView {
  enter(scope: OpenTabsScope): void;
  render(container: HTMLElement, route: OpenTabsRoute, state: LibraryState): void;
}

export function createOpenTabsView(deps: OpenTabsViewDeps): OpenTabsView {
  let scope: OpenTabsScope | null = null;
  let windows: OpenWindowTabs[] = [];
  let loaded = false;
  let loading = false;
  let error: string | null = null;
  let groupQueryFailed = false;
  let requestToken = 0;
  let selectedKeys = new Set<string>();
  let selectedCategoryId = 'default';
  let busyAction: OpenTabsBusyAction = null;

  const busy = (): boolean => busyAction !== null || loading;

  function ensureCategorySelection(state: LibraryState): void {
    if (state.categories.some((category) => category.id === selectedCategoryId)) {
      return;
    }
    selectedCategoryId = state.categories.some((category) => category.id === 'default')
      ? 'default'
      : (state.categories[0]?.id ?? 'default');
  }

  function applyWindows(nextWindows: OpenWindowTabs[], failed: boolean): void {
    windows = nextWindows;
    groupQueryFailed = failed;
    if (scope !== 'all') {
      selectedKeys.clear();
      return;
    }
    const present = new Set<string>();
    for (const win of nextWindows) {
      for (const tab of win.tabs) {
        present.add(tabSelectionKey(win.windowId, tab.sourceTabId));
      }
    }
    selectedKeys = new Set(Array.from(selectedKeys).filter((key) => present.has(key)));
  }

  function selectedItems(): WindowTabIds[] {
    return buildWindowTabItems(windows, selectedKeys);
  }

  function selectedCount(): number {
    return selectedItems().reduce((total, item) => total + item.tabIds.length, 0);
  }

  async function load(nextScope: OpenTabsScope, reset: boolean): Promise<void> {
    scope = nextScope;
    const token = ++requestToken;
    loading = true;
    error = null;
    if (reset) {
      windows = [];
      loaded = false;
      groupQueryFailed = false;
    }
    deps.requestRender();
    try {
      const result = await deps.client.sendCommand('browser.listOpenTabs', { scope: nextScope });
      if (token !== requestToken) {
        return;
      }
      applyWindows(result.windows, result.groupQueryFailed);
      loaded = true;
    } catch (caught) {
      if (token !== requestToken) {
        return;
      }
      error = describeCommandError(caught);
    } finally {
      if (token === requestToken) {
        loading = false;
        deps.requestRender();
      }
    }
  }

  async function refreshAfterAction(targetScope: OpenTabsScope): Promise<string | null> {
    const token = ++requestToken;
    loading = true;
    try {
      const result = await deps.client.sendCommand('browser.listOpenTabs', { scope: targetScope });
      if (token !== requestToken) {
        return null;
      }
      applyWindows(result.windows, result.groupQueryFailed);
      error = null;
      loaded = true;
      return null;
    } catch (caught) {
      if (token !== requestToken) {
        return null;
      }
      return extractErrorMessage(caught, '刷新实时列表失败');
    } finally {
      if (token === requestToken) {
        loading = false;
        deps.requestRender();
      }
    }
  }

  async function saveSelected(): Promise<void> {
    if (busy() || scope !== 'all') {
      return;
    }
    const items = selectedItems();
    if (items.length === 0) {
      return;
    }
    busyAction = 'save';
    deps.requestRender();
    try {
      const summary = await deps.client.sendCommand('tabs.saveAcrossWindows', {
        items,
        categoryId: selectedCategoryId,
      });
      selectedKeys.clear();
      const lines = formatCrossWindowSaveLines(summary);
      const refreshError = await refreshAfterAction('all');
      if (refreshError !== null) {
        lines.push(`实时列表刷新失败：${refreshError}`);
      }
      const savedCount = summary.newCount + summary.mergedCount;
      const tone = savedCount > 0 && countSkipped(summary.skipped) === 0 ? 'success' : 'info';
      deps.feedback.summary('跨窗口保存完成', lines, tone);
    } catch (caught) {
      deps.feedback.clear();
      deps.feedback.error(`保存失败：${extractErrorMessage(caught)}`);
    } finally {
      busyAction = null;
      deps.requestRender();
    }
  }

  async function discardSelected(): Promise<void> {
    if (busy() || scope !== 'all') {
      return;
    }
    const items = selectedItems();
    if (items.length === 0) {
      return;
    }
    busyAction = 'discard';
    deps.requestRender();
    try {
      const summary = await deps.client.sendCommand('tabs.discard', { items });
      selectedKeys.clear();
      const lines = formatDiscardLines(summary);
      const refreshError = await refreshAfterAction('all');
      if (refreshError !== null) {
        lines.push(`实时列表刷新失败：${refreshError}`);
      }
      const tone = summary.failedCount > 0 ? 'info' : summary.discardedCount > 0 ? 'success' : 'info';
      deps.feedback.summary('批量休眠完成', lines, tone);
    } catch (caught) {
      deps.feedback.clear();
      deps.feedback.error(`休眠失败：${extractErrorMessage(caught)}`);
    } finally {
      busyAction = null;
      deps.requestRender();
    }
  }

  function refresh(): void {
    if (scope === null || busy()) {
      return;
    }
    void load(scope, false);
  }

  function createOpenTabRow(tab: OpenTabInfo, selectable: boolean): HTMLElement {
    const key = tabSelectionKey(tab.windowId, tab.sourceTabId);
    const selected = selectable && selectedKeys.has(key);
    const row = el('li', {
      className: `${tab.eligible ? 'open-tab-row' : 'open-tab-row open-tab-row-invalid'}${selected ? ' is-selected' : ''}`,
    });
    if (selectable) {
      const checkbox = el('input', {
        className: 'row-select-checkbox open-tab-checkbox',
        type: 'checkbox',
        checked: selected,
        disabled: busy(),
        ariaLabel: `选择 ${tab.title}`,
      });
      checkbox.addEventListener('change', () => {
        if (busy()) {
          checkbox.checked = selectedKeys.has(key);
          return;
        }
        if (checkbox.checked) {
          selectedKeys.add(key);
        } else {
          selectedKeys.delete(key);
        }
        deps.requestRender();
      });
      row.appendChild(checkbox);
    }
    row.appendChild(createFavicon(tab.eligible ? tab.url : null));
    const body = el('div', { className: 'open-tab-body' });
    const titleRow = el('div', { className: 'open-tab-title-row' });
    titleRow.appendChild(el('span', { className: 'open-tab-title', title: tab.title, text: tab.title }));
    if (tab.active) {
      titleRow.appendChild(el('span', { className: 'tab-badge', text: '当前' }));
    }
    if (tab.pinned) {
      titleRow.appendChild(el('span', { className: 'tab-badge', text: '固定' }));
    }
    if (tab.discarded) {
      titleRow.appendChild(el('span', { className: 'tab-badge tab-badge-muted', text: '已休眠' }));
    }
    if (tab.group !== null) {
      const groupTitle = tabGroupDisplayTitle(tab.group.title);
      const badge = el('span', {
        className: 'tab-group-badge',
        title: `标签组：${groupTitle}${tab.group.collapsed ? '（已折叠）' : ''}`,
        attrs: { 'data-tab-group': String(tab.group.id) },
      });
      const dot = el('span', {
        className: 'tab-group-dot',
        attrs: { 'aria-hidden': 'true' },
      });
      dot.style.backgroundColor = tabGroupColorHex(tab.group.color);
      badge.appendChild(dot);
      badge.appendChild(el('span', { className: 'tab-group-title', text: groupTitle }));
      titleRow.appendChild(badge);
    }
    if (!tab.eligible) {
      titleRow.appendChild(el('span', { className: 'tab-reason', text: skipReasonLabel(tab.skipReason) }));
    }
    body.appendChild(titleRow);
    const helperText = tab.domain !== '' ? tab.domain : tab.url !== '' ? tab.url : '无链接';
    body.appendChild(el('p', { className: 'open-tab-helper', title: tab.url, text: helperText }));
    row.appendChild(body);
    return row;
  }

  function createHeader(route: OpenTabsRoute): HTMLElement {
    const title = route.kind === 'current' ? '当前窗口' : '所有窗口';
    const totalTabs = windows.reduce((total, win) => total + win.tabs.length, 0);
    const header = el('header', { className: 'view-header' });
    const heading = el('div', { className: 'view-heading' });
    heading.appendChild(el('h2', { className: 'view-title', text: title }));
    if (loaded && error === null) {
      heading.appendChild(el('span', { className: 'view-count', text: `共 ${totalTabs} 个标签页` }));
    }
    header.appendChild(heading);
    const refreshButton = el('button', {
      className: 'btn btn-secondary btn-small',
      type: 'button',
      text: loading ? '刷新中…' : '刷新',
    });
    refreshButton.disabled = busy();
    refreshButton.addEventListener('click', refresh);
    header.appendChild(el('div', { className: 'view-toolbar' }, refreshButton));
    return header;
  }

  function createAllWindowsActionBar(state: LibraryState): HTMLElement {
    const isBusy = busy();
    const count = selectedCount();
    const bar = el('div', {
      className: 'batch-bar open-tab-actions',
      attrs: { 'data-open-tab-actions': true },
    });
    const left = el('div', { className: 'batch-bar-group' });
    left.appendChild(
      el('span', {
        className: 'batch-selection-count',
        text: `已选择 ${count} 个`,
        attrs: { 'data-selection-count': String(count) },
      }),
    );
    const targetField = el('label', { className: 'batch-bar-group open-target-field' });
    targetField.appendChild(el('span', { className: 'filter-label', text: '目标分类' }));
    const categorySelect = el('select', {
      className: 'filter-select open-target-select',
      ariaLabel: '目标分类',
      disabled: isBusy,
    });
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
    categorySelect.addEventListener('change', () => {
      selectedCategoryId = categorySelect.value;
    });
    targetField.appendChild(categorySelect);
    left.appendChild(targetField);

    const right = el('div', { className: 'batch-bar-group' });
    const saveButton = el('button', {
      className: 'btn btn-primary btn-small',
      type: 'button',
      text: busyAction === 'save' ? '保存中…' : '保存所选到分类',
      title: '保存所选标签页到目标分类，不关闭标签页',
      disabled: isBusy || count === 0,
      attrs: { 'data-action': 'save-across-windows' },
    });
    saveButton.addEventListener('click', () => {
      void saveSelected();
    });
    const discardButton = el('button', {
      className: 'btn btn-secondary btn-small',
      type: 'button',
      text: busyAction === 'discard' ? '休眠中…' : '休眠所选',
      title: '释放所选标签页内存，不关闭标签页、不删除保存记录',
      disabled: isBusy || count === 0,
      attrs: { 'data-action': 'discard-selected' },
    });
    discardButton.addEventListener('click', () => {
      void discardSelected();
    });
    right.appendChild(saveButton);
    right.appendChild(discardButton);

    bar.appendChild(left);
    bar.appendChild(right);
    return bar;
  }

  function createErrorPanel(route: OpenTabsRoute): HTMLElement {
    const panel = el('div', { className: 'error-panel', role: 'alert' });
    panel.appendChild(el('h2', { className: 'state-title', text: '实时列表加载失败' }));
    panel.appendChild(el('p', { className: 'state-message', text: error ?? '加载失败，请重试' }));
    const retryButton = el('button', { className: 'btn btn-primary', type: 'button', text: '重试' });
    retryButton.addEventListener('click', () => {
      if (loading) {
        return;
      }
      const nextScope: OpenTabsScope = route.kind === 'current' ? 'current' : 'all';
      void load(nextScope, false);
    });
    panel.appendChild(retryButton);
    return panel;
  }

  function renderWindows(view: HTMLElement, route: OpenTabsRoute): void {
    const totalTabs = windows.reduce((total, win) => total + win.tabs.length, 0);
    if (windows.length === 0 || totalTabs === 0) {
      const message =
        route.kind === 'current' ? '当前窗口没有可显示的标签页。' : '没有可显示的普通窗口标签页。';
      view.appendChild(
        el('div', { className: 'empty-panel' }, el('p', { className: 'state-message', text: message })),
      );
      return;
    }
    for (const win of windows) {
      if (win.tabs.length === 0) {
        continue;
      }
      const section = el('section', { className: 'open-window' });
      const windowHeader = el('div', { className: 'open-window-header' });
      const windowTitle = el('h3', { className: 'open-window-title', text: `窗口 ${win.windowId}` });
      windowHeader.appendChild(windowTitle);
      if (win.focused) {
        windowHeader.appendChild(el('span', { className: 'tab-badge', text: '当前聚焦' }));
      }
      windowHeader.appendChild(
        el('span', { className: 'view-count', text: `${win.tabs.length} 个标签页` }),
      );
      section.appendChild(windowHeader);
      const list = el('ul', { className: 'open-tab-list' });
      const selectable = route.kind === 'all-windows';
      for (const tab of win.tabs) {
        list.appendChild(createOpenTabRow(tab, selectable));
      }
      section.appendChild(list);
      view.appendChild(section);
    }
  }

  return {
    enter(nextScope) {
      selectedKeys.clear();
      void load(nextScope, true);
    },
    render(container, route, state) {
      clear(container);
      if (route.kind === 'all-windows') {
        ensureCategorySelection(state);
      }
      const view = el('div', { className: 'view open-tabs-view' });
      view.appendChild(createHeader(route));
      if (loaded && error === null && groupQueryFailed) {
        view.appendChild(
          el('p', {
            className: 'view-note open-group-note',
            role: 'status',
            text: '实时分组信息暂不可用，已按无分组展示；标签页与其他功能不受影响。',
            attrs: { 'data-group-query-failed': true },
          }),
        );
      }
      if (route.kind === 'all-windows' && loaded && error === null) {
        view.appendChild(createAllWindowsActionBar(state));
        view.appendChild(
          el('p', {
            className: 'open-action-hint',
            role: 'note',
            text: OPEN_TABS_ACTION_HINT,
          }),
        );
      }
      if (loading && !loaded) {
        view.appendChild(el('div', { className: 'state-panel', role: 'status', text: '正在获取实时标签页…' }));
      } else if (error !== null) {
        view.appendChild(createErrorPanel(route));
      } else if (!loading) {
        renderWindows(view, route);
      } else if (loaded) {
        renderWindows(view, route);
      }
      container.appendChild(view);
    },
  };
}
