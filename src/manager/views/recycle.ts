import type { PageClient } from '../../adapters/chrome';
import type {
  AutoRule,
  CategorySnapshot,
  LibraryState,
  RecycleBinItem,
  RestoreSummary,
  RuleMatchField,
  TabRecord,
} from '../../types/index';
import { clear, el } from '../../ui/dom';
import { openFormDialog } from '../../ui/dialog';
import type { Feedback } from '../../ui/feedback';
import { extractErrorMessage, formatDateTime } from '../../ui/format';

export interface RecycleViewDeps {
  client: PageClient;
  feedback: Feedback;
  requestRender(): void;
}

export interface RecycleView {
  render(container: HTMLElement, state: LibraryState): void;
}

type TabRecycleItem = RecycleBinItem & { type: 'tab'; snapshot: TabRecord };
type CategoryRecycleItem = RecycleBinItem & { type: 'category'; snapshot: CategorySnapshot };

export function isTabRecycleItem(item: RecycleBinItem): item is TabRecycleItem {
  return item.type === 'tab';
}

export function isCategoryRecycleItem(item: RecycleBinItem): item is CategoryRecycleItem {
  return item.type === 'category';
}

export function sortRecycleBinItems(items: readonly RecycleBinItem[]): RecycleBinItem[] {
  return [...items].sort((left, right) => {
    if (left.deletedAt !== right.deletedAt) {
      return right.deletedAt - left.deletedAt;
    }
    if (left.id < right.id) {
      return -1;
    }
    if (left.id > right.id) {
      return 1;
    }
    return 0;
  });
}

export function recycleItemName(item: RecycleBinItem): string {
  if (isTabRecycleItem(item)) {
    return item.snapshot.title;
  }
  if (isCategoryRecycleItem(item)) {
    return item.snapshot.category.name;
  }
  return item.originalId;
}

export function buildRestoreResultMessage(
  item: RecycleBinItem,
  summary: RestoreSummary,
  state: Pick<LibraryState, 'categories'>,
): { title: string; lines: string[] } {
  if (summary.kind === 'tab') {
    const lines: string[] = [];
    const title = isTabRecycleItem(item) ? item.snapshot.title : item.originalId;
    const targetCategory = state.categories.find(
      (category) => category.id === summary.targetCategoryId,
    );
    const categoryName = targetCategory?.name ?? summary.targetCategoryId;
    if (summary.action === 'restored') {
      lines.push(`已恢复「${title}」到分类「${categoryName}」。`);
    } else {
      lines.push(
        `「${title}」已合并到分类「${categoryName}」中的相同链接记录，未新建重复记录。`,
      );
      lines.push(
        summary.tagsMerged
          ? '快照中的 Tag 已合并到目标记录。'
          : '目标记录已存在，Tag 无新增。',
      );
    }
    if (summary.targetCategoryId !== item.originalCategoryId) {
      lines.push('原分类已不存在，已回退恢复到默认分类。');
    }
    if (summary.idRemapped) {
      lines.push('原 Tab ID 已被占用，已生成新 ID。');
    }
    return { title: '恢复 Tab 完成', lines };
  }
  const lines = [`已恢复分类「${summary.name}」。`];
  if (summary.nameSuffixed) {
    lines.push('分类名称与其他分类冲突，已自动重命名。');
  }
  if (summary.idRemapped) {
    lines.push('原分类 ID 已被占用，已生成新 ID。');
  }
  lines.push(`恢复 Tab：新增 ${summary.tabsAdded} 个，合并 ${summary.tabsMerged} 个。`);
  lines.push(`恢复自动规则 ${summary.rulesRestored} 条。`);
  return { title: '恢复分类完成', lines };
}

const RULE_FIELD_LABELS: Record<RuleMatchField, string> = {
  domain: '域名后缀',
  url: 'URL 子串',
  title: '标题子串',
};

type BusyAction =
  | { kind: 'restore'; itemId: string }
  | { kind: 'purge'; itemId: string }
  | { kind: 'clear' }
  | null;

export function createRecycleView(deps: RecycleViewDeps): RecycleView {
  let busyAction: BusyAction = null;
  let lastState: LibraryState | null = null;
  const expandedIds = new Set<string>();

  function isBusy(): boolean {
    return busyAction !== null;
  }

  function tagNames(state: LibraryState, tagIds: readonly string[]): string {
    const tags: Array<{ createdAt: number; name: string }> = [];
    for (const tagId of tagIds) {
      const tag = state.tags.find((candidate) => candidate.id === tagId);
      if (tag) {
        tags.push({ createdAt: tag.createdAt, name: tag.name });
      }
    }
    tags.sort(
      (left, right) =>
        left.createdAt - right.createdAt || left.name.localeCompare(right.name, 'zh-CN'),
    );
    return tags.length > 0 ? tags.map((tag) => tag.name).join('、') : '无';
  }

  function originalCategoryText(item: TabRecycleItem, state: LibraryState): string {
    const originalId = item.originalCategoryId ?? item.snapshot.categoryId;
    const category = state.categories.find((candidate) => candidate.id === originalId);
    if (category) {
      return category.name;
    }
    return '已不存在（恢复时回退到默认分类）';
  }

  function appendDefinition(list: HTMLElement, label: string, value: string): void {
    const field = el('div', { className: 'recycle-snapshot-field' });
    field.appendChild(el('dt', { text: label }));
    field.appendChild(el('dd', { text: value.trim() !== '' ? value : '无' }));
    list.appendChild(field);
  }

  function createRuleSnapshotRow(rule: AutoRule, snapshot: CategorySnapshot, state: LibraryState): HTMLElement {
    const row = el('li', { className: 'recycle-snapshot-row' });
    const titleRow = el('div', { className: 'recycle-snapshot-row-title' });
    titleRow.appendChild(el('span', { text: rule.name }));
    titleRow.appendChild(
      el('span', {
        className: rule.enabled ? 'tab-badge' : 'tab-badge tab-badge-muted',
        text: rule.enabled ? '启用' : '停用',
      }),
    );
    row.appendChild(titleRow);
    row.appendChild(
      el('span', {
        className: 'recycle-snapshot-row-helper',
        text: `${RULE_FIELD_LABELS[rule.matchField]}「${rule.pattern}」→ 分类「${snapshot.category.name}」`,
      }),
    );
    if (rule.addTagIds.length > 0) {
      row.appendChild(
        el('span', {
          className: 'recycle-snapshot-row-helper',
          text: `追加 Tag：${tagNames(state, rule.addTagIds)}`,
        }),
      );
    }
    return row;
  }

  function createSnapshotPanel(
    item: RecycleBinItem,
    state: LibraryState,
    panelId: string,
  ): HTMLElement {
    const panel = el('div', { className: 'recycle-snapshot', id: panelId });
    if (isTabRecycleItem(item)) {
      const tab = item.snapshot;
      const grid = el('dl', { className: 'recycle-snapshot-grid' });
      appendDefinition(grid, '标题', tab.title);
      appendDefinition(grid, '链接', tab.url);
      appendDefinition(grid, '原分类', originalCategoryText(item, state));
      appendDefinition(grid, '保存时间', formatDateTime(tab.createdAt));
      appendDefinition(grid, 'Tag', tagNames(state, tab.tagIds));
      panel.appendChild(grid);
      return panel;
    }
    if (!isCategoryRecycleItem(item)) {
      return panel;
    }
    const snapshot = item.snapshot;
    const grid = el('dl', { className: 'recycle-snapshot-grid' });
    appendDefinition(grid, '分类名称', snapshot.category.name);
    appendDefinition(grid, '创建时间', formatDateTime(snapshot.category.createdAt));
    appendDefinition(grid, 'Tab 数量', `${snapshot.tabs.length} 个`);
    appendDefinition(grid, '自动规则数量', `${snapshot.rules.length} 条`);
    panel.appendChild(grid);

    const tabsSection = el('section', { className: 'recycle-snapshot-section' });
    tabsSection.appendChild(
      el('h4', { className: 'recycle-snapshot-title', text: `快照 Tab（${snapshot.tabs.length}）` }),
    );
    if (snapshot.tabs.length === 0) {
      tabsSection.appendChild(el('p', { className: 'recycle-snapshot-empty', text: '快照中没有 Tab。' }));
    } else {
      const tabList = el('ul', { className: 'recycle-snapshot-list' });
      const sortedTabs = [...snapshot.tabs].sort((left, right) => left.order - right.order);
      for (const tab of sortedTabs) {
        const row = el('li', { className: 'recycle-snapshot-row' });
        row.appendChild(el('span', { className: 'recycle-snapshot-row-title', text: tab.title }));
        row.appendChild(
          el('span', { className: 'recycle-snapshot-row-helper', text: tab.url }),
        );
        if (tab.tagIds.length > 0) {
          row.appendChild(
            el('span', {
              className: 'recycle-snapshot-row-helper',
              text: `Tag：${tagNames(state, tab.tagIds)}`,
            }),
          );
        }
        tabList.appendChild(row);
      }
      tabsSection.appendChild(tabList);
    }
    panel.appendChild(tabsSection);

    const rulesSection = el('section', { className: 'recycle-snapshot-section' });
    rulesSection.appendChild(
      el('h4', {
        className: 'recycle-snapshot-title',
        text: `快照自动规则（${snapshot.rules.length}）`,
      }),
    );
    if (snapshot.rules.length === 0) {
      rulesSection.appendChild(
        el('p', { className: 'recycle-snapshot-empty', text: '快照中没有自动规则。' }),
      );
    } else {
      const ruleList = el('ul', { className: 'recycle-snapshot-list' });
      const sortedRules = [...snapshot.rules].sort((left, right) => left.order - right.order);
      for (const rule of sortedRules) {
        ruleList.appendChild(createRuleSnapshotRow(rule, snapshot, state));
      }
      rulesSection.appendChild(ruleList);
    }
    panel.appendChild(rulesSection);
    return panel;
  }

  async function restoreItem(item: RecycleBinItem): Promise<void> {
    if (isBusy()) {
      return;
    }
    busyAction = { kind: 'restore', itemId: item.id };
    deps.requestRender();
    try {
      const summary = await deps.client.sendCommand('recycle.restore', { itemId: item.id });
      deps.feedback.clear();
      const message = buildRestoreResultMessage(item, summary, lastState ?? { categories: [] });
      deps.feedback.summary(message.title, message.lines, 'success');
      expandedIds.delete(item.id);
    } catch (error) {
      deps.feedback.clear();
      deps.feedback.error(`恢复失败：${extractErrorMessage(error)}`);
    } finally {
      busyAction = null;
      deps.requestRender();
    }
  }

  function openPurgeDialog(item: RecycleBinItem): void {
    const name = recycleItemName(item);
    const details = isCategoryRecycleItem(item)
      ? [
          `删除后不可恢复，分类快照「${name}」及其中的 ${item.snapshot.tabs.length} 个 Tab、${item.snapshot.rules.length} 条自动规则将永久消失。`,
          '不会影响当前活动数据。',
        ]
      : [
          '删除后不可恢复，该 Tab 记录将从回收站永久消失。',
          '不会影响当前活动数据。',
        ];
    void openFormDialog({
      title: '永久删除回收站项',
      description: `确定永久删除「${name}」吗？`,
      details,
      confirmLabel: '永久删除',
      cancelLabel: '取消',
      danger: true,
      onSubmit: async () => {
        if (isBusy()) {
          return { close: false, error: '当前有操作正在进行，请稍后重试。' };
        }
        busyAction = { kind: 'purge', itemId: item.id };
        deps.requestRender();
        try {
          const result = await deps.client.sendCommand('recycle.purge', { itemId: item.id });
          deps.feedback.clear();
          deps.feedback.summary(
            '已永久删除',
            [
              `已永久删除${isCategoryRecycleItem(item) ? '分类' : 'Tab'}回收站项「${name}」，不可恢复。`,
              ...(result.purgedCount > 1 ? [`共永久删除 ${result.purgedCount} 项。`] : []),
            ],
            'success',
          );
          expandedIds.delete(item.id);
          return { close: true };
        } catch (error) {
          return { close: false, error: extractErrorMessage(error) };
        } finally {
          busyAction = null;
          deps.requestRender();
        }
      },
    });
  }

  function openClearDialog(items: readonly RecycleBinItem[]): void {
    const tabCount = items.filter(isTabRecycleItem).length;
    const categoryCount = items.filter(isCategoryRecycleItem).length;
    void openFormDialog({
      title: '清空回收站',
      description: `确定清空回收站中的全部 ${items.length} 项吗？`,
      details: [
        `其中包含 ${tabCount} 个 Tab 项、${categoryCount} 个分类项。`,
        '清空后不可恢复，所有回收站项（含分类快照内的 Tab 与自动规则）将永久消失。',
        '不会影响当前活动数据。',
      ],
      confirmLabel: '清空回收站',
      cancelLabel: '取消',
      danger: true,
      onSubmit: async () => {
        if (isBusy()) {
          return { close: false, error: '当前有操作正在进行，请稍后重试。' };
        }
        busyAction = { kind: 'clear' };
        deps.requestRender();
        try {
          const result = await deps.client.sendCommand('recycle.clear');
          deps.feedback.clear();
          deps.feedback.summary(
            '已清空回收站',
            [
              `已永久删除 ${result.clearedCount} 项回收站记录。`,
              '回收站中的分类快照、Tab 与自动规则已永久删除，不可恢复。',
            ],
            'success',
          );
          expandedIds.clear();
          return { close: true };
        } catch (error) {
          return { close: false, error: extractErrorMessage(error) };
        } finally {
          busyAction = null;
          deps.requestRender();
        }
      },
    });
  }

  function createItemCard(item: RecycleBinItem, state: LibraryState, index: number): HTMLElement {
    const name = recycleItemName(item);
    const typeLabel = isCategoryRecycleItem(item) ? '分类' : 'Tab';
    const card = el('li', { className: 'recycle-item' });
    const header = el('div', { className: 'recycle-item-header' });
    const info = el('div', { className: 'recycle-item-info' });

    const titleRow = el('div', { className: 'recycle-item-title-row' });
    titleRow.appendChild(el('span', { className: 'recycle-item-name', text: name }));
    titleRow.appendChild(el('span', { className: 'tab-badge', text: typeLabel }));
    if (isCategoryRecycleItem(item)) {
      titleRow.appendChild(
        el('span', {
          className: 'count-badge',
          text: `${item.snapshot.tabs.length} 个 Tab · ${item.snapshot.rules.length} 条规则`,
        }),
      );
    }
    info.appendChild(titleRow);

    const meta = el('div', { className: 'recycle-item-meta' });
    meta.appendChild(el('span', { text: `删除时间：${formatDateTime(item.deletedAt)}` }));
    if (isTabRecycleItem(item)) {
      meta.appendChild(el('span', { text: '·' }));
      meta.appendChild(el('span', { text: `原分类：${originalCategoryText(item, state)}` }));
    } else if (isCategoryRecycleItem(item)) {
      meta.appendChild(el('span', { text: '·' }));
      meta.appendChild(el('span', { text: '分类删除时其 Tab 与自动规则一并进入快照' }));
    }
    info.appendChild(meta);
    header.appendChild(info);

    const panelId = `recycle-snapshot-${index}`;
    const expanded = expandedIds.has(item.id);
    const panel = createSnapshotPanel(item, state, panelId);
    panel.hidden = !expanded;

    const actions = el('div', { className: 'recycle-item-actions' });
    const toggleButton = el('button', {
      className: 'btn btn-secondary btn-small',
      type: 'button',
      text: expanded ? '收起快照' : '展开快照',
      ariaExpanded: expanded,
      ariaLabel: `${expanded ? '收起' : '展开'}快照 ${name}`,
    });
    toggleButton.setAttribute('aria-controls', panelId);
    toggleButton.addEventListener('click', () => {
      const next = !expandedIds.has(item.id);
      if (next) {
        expandedIds.add(item.id);
      } else {
        expandedIds.delete(item.id);
      }
      panel.hidden = !next;
      toggleButton.setAttribute('aria-expanded', next ? 'true' : 'false');
      toggleButton.setAttribute('aria-label', `${next ? '收起' : '展开'}快照 ${name}`);
      toggleButton.textContent = next ? '收起快照' : '展开快照';
    });
    actions.appendChild(toggleButton);

    const restoring = busyAction?.kind === 'restore' && busyAction.itemId === item.id;
    const restoreButton = el('button', {
      className: 'btn btn-primary btn-small',
      type: 'button',
      text: restoring ? '恢复中…' : '恢复',
      ariaLabel: `恢复 ${name}`,
    });
    restoreButton.disabled = isBusy();
    if (restoring) {
      restoreButton.setAttribute('aria-busy', 'true');
    }
    restoreButton.addEventListener('click', () => {
      void restoreItem(item);
    });
    actions.appendChild(restoreButton);

    const purgeButton = el('button', {
      className: 'btn btn-danger btn-small',
      type: 'button',
      text: '永久删除',
      ariaLabel: `永久删除 ${name}`,
    });
    purgeButton.disabled = isBusy();
    purgeButton.addEventListener('click', () => {
      openPurgeDialog(item);
    });
    actions.appendChild(purgeButton);

    header.appendChild(actions);
    card.appendChild(header);
    card.appendChild(panel);
    return card;
  }

  function render(container: HTMLElement, state: LibraryState): void {
    lastState = state;
    clear(container);
    const items = sortRecycleBinItems(state.recycleBin);
    const existingIds = new Set(items.map((item) => item.id));
    for (const id of [...expandedIds]) {
      if (!existingIds.has(id)) {
        expandedIds.delete(id);
      }
    }

    const view = el('div', { className: 'view recycle-view' });
    const header = el('header', { className: 'view-header' });
    header.appendChild(
      el(
        'div',
        { className: 'view-heading' },
        el('h2', { className: 'view-title', text: '回收站' }),
        el('span', { className: 'view-count', text: `共 ${items.length} 项` }),
      ),
    );
    if (items.length > 0) {
      const clearButton = el('button', {
        className: 'btn btn-danger btn-small',
        type: 'button',
        text: busyAction?.kind === 'clear' ? '清空中…' : '清空回收站',
      });
      clearButton.disabled = isBusy();
      if (busyAction?.kind === 'clear') {
        clearButton.setAttribute('aria-busy', 'true');
      }
      clearButton.addEventListener('click', () => {
        openClearDialog(items);
      });
      header.appendChild(el('div', { className: 'view-toolbar' }, clearButton));
    }
    view.appendChild(header);

    if (items.length === 0) {
      const empty = el('div', { className: 'empty-panel' });
      empty.appendChild(el('p', { className: 'state-message', text: '回收站是空的。' }));
      empty.appendChild(
        el('p', {
          className: 'empty-guidance',
          text: '删除的 Tab 和分类会出现在这里，可在此恢复或永久删除。',
        }),
      );
      view.appendChild(empty);
    } else {
      const list = el('ul', { className: 'recycle-list' });
      items.forEach((item, index) => {
        list.appendChild(createItemCard(item, state, index));
      });
      view.appendChild(list);
    }
    container.appendChild(view);
  }

  return { render };
}
