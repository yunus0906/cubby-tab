import type { PageClient } from '../../adapters/chrome';
import type { Category, LibraryState, OpenCategoryResult, TabRecord } from '../../types/index';
import {
  sanitizeSelectedTagIds,
  searchSavedTabs,
  type SearchOutcome,
} from '../../core/search';
import {
  computeDropTargetIndex,
  computeReorder,
  type DropPlacement,
} from '../../core/tab';
import { sortTagsForDisplay } from '../../core/tag';
import {
  ROUTE_HASHES,
  categoryHash,
  sortCategoriesForSidebar,
  type ManagerRoute,
} from '../routes';
import { clear, el } from '../../ui/dom';
import { closeActiveActionMenu, createActionMenu, type ActionMenuItem } from '../../ui/actionMenu';
import { openFormDialog } from '../../ui/dialog';
import { createFavicon } from '../../ui/favicon';
import type { Feedback } from '../../ui/feedback';
import { extractErrorMessage, formatDateTime, formatDomain } from '../../ui/format';
import { applyTagColor } from '../../utils/color';

export interface SavedTabsViewDeps {
  client: PageClient;
  feedback: Feedback;
  requestRender(): void;
  navigate(hash: string): void;
}

type SavedTabsRoute = Extract<ManagerRoute, { kind: 'all' } | { kind: 'category' }>;
type OpenCategoryTarget = 'currentWindow' | 'newWindow' | 'nativeTabGroup';
type OpenTabMode = 'foreground' | 'background' | 'newWindow';
type BusyAction =
  | { kind: 'openTab'; tabId: string }
  | { kind: 'openCategory'; target: OpenCategoryTarget }
  | { kind: 'reorder'; tabId: string }
  | { kind: 'batchOpen' }
  | null;

interface RowReorderContext {
  categoryId: string;
  orderedIds: string[];
  orderedTabs: TabRecord[];
  index: number;
  allowed: boolean;
  disabledReason: string | null;
}

interface FocusSnapshot {
  filterKey: string | null;
  rowTabId: string | null;
}

export interface SavedTabsView {
  render(container: HTMLElement, state: LibraryState, route: SavedTabsRoute): void;
  openCreateCategoryDialog(): void;
}

export type SavedEmptyKind = 'library' | 'category' | 'no-match';

export function formatSavedMatchCount(totalCount: number, matchCount: number): string {
  return `共 ${totalCount} 个 · 命中 ${matchCount} 个`;
}

export interface SavedEmptyClassification {
  totalCount: number;
  matchCount: number;
  isCategoryView: boolean;
  categoryTabCount: number;
  narrowed: boolean;
}

export function classifySavedEmptyState(options: SavedEmptyClassification): SavedEmptyKind | null {
  if (options.totalCount === 0) {
    return 'library';
  }
  if (options.matchCount > 0) {
    return null;
  }
  if (options.isCategoryView && options.categoryTabCount === 0 && !options.narrowed) {
    return 'category';
  }
  return 'no-match';
}

export interface SavedReorderAvailability {
  isAllView: boolean;
  narrowed: boolean;
}

export function canReorderSavedTabs(options: SavedReorderAvailability): boolean {
  return !options.isAllView && !options.narrowed;
}

export function reorderDisabledNotice(options: SavedReorderAvailability): string | null {
  if (options.isAllView) {
    return '“所有 Tab”聚合视图不支持拖拽或键盘排序，请进入分类视图调整顺序。';
  }
  if (options.narrowed) {
    return '搜索或 Tag 筛选已激活，拖拽与键盘排序已暂时禁用；清除筛选后可重新排序。';
  }
  return null;
}

export interface NativeGroupFeedback {
  tone: 'info' | 'success' | 'error';
  lines: string[];
}

export function describeNativeGroupResult(
  categoryName: string,
  result: OpenCategoryResult,
  titlesById: ReadonlyMap<string, string>,
): NativeGroupFeedback {
  const lines = [`分类「${categoryName}」：成功打开 ${result.openedCount} 个标签页`];
  if (result.failedCount > 0) {
    lines.push(`失败 ${result.failedCount} 个，失败记录保持原样`);
  }
  for (const failure of result.failures) {
    lines.push(`${titlesById.get(failure.tabId) ?? failure.tabId}：${failure.message}`);
  }
  if (result.grouped && result.titleSet) {
    lines.push(`已创建原生标签组，标题为「${categoryName}」`);
  } else if (result.grouped) {
    lines.push(
      `已创建原生标签组，但分组标题未设置${result.groupError !== null ? `：${result.groupError}` : ''}`,
    );
  } else if (result.groupError !== null) {
    lines.push(`创建标签组失败：${result.groupError}；已打开的标签页保持不变`);
  } else if (result.openedCount > 0) {
    lines.push('未创建标签组');
  }
  const tone: NativeGroupFeedback['tone'] =
    result.openedCount === 0 ? 'error' : result.failedCount > 0 || result.groupError !== null ? 'info' : 'success';
  return { tone, lines };
}

const ALL_CATEGORY_VALUE = '__all__';

function resolveOpenMode(event: Pick<MouseEvent, 'shiftKey' | 'ctrlKey' | 'metaKey'>): OpenTabMode {
  if (event.shiftKey) {
    return 'newWindow';
  }
  if (event.ctrlKey || event.metaKey) {
    return 'background';
  }
  return 'foreground';
}

function tabsInCategory(state: LibraryState, categoryId: string): TabRecord[] {
  return state.tabs
    .filter((tab) => tab.categoryId === categoryId)
    .sort((left, right) => left.order - right.order);
}

function savedRouteKey(route: SavedTabsRoute): string {
  return route.kind === 'all' ? `all|${route.tagId ?? ''}` : `category|${route.categoryId}`;
}

export function createSavedTabsView(deps: SavedTabsViewDeps): SavedTabsView {
  let backgroundOpen = false;
  let busyAction: BusyAction = null;
  let categoryHint: { categoryId: string; message: string } | null = null;
  let lastState: LibraryState | null = null;
  let lastRoute: SavedTabsRoute | null = null;
  let lastRouteKey: string | null = null;
  let keywordFilter = '';
  let selectedTagIds: string[] = [];
  let allCategoryFilterId: string | null = null;
  let pendingRowFocusId: string | null = null;
  let draggedTabId: string | null = null;
  let draggedRow: HTMLElement | null = null;
  let dropIndicator: { row: HTMLElement; placement: DropPlacement } | null = null;
  const selectedTabIds = new Set<string>();
  let visibleTabs: TabRecord[] = [];
  let syncBatchControls: () => void = () => {};

  function isBusy(): boolean {
    return busyAction !== null;
  }

  function selectedVisibleTabs(): TabRecord[] {
    return visibleTabs.filter((tab) => selectedTabIds.has(tab.id));
  }

  function openCreateCategoryDialog(): void {
    void openFormDialog({
      title: '新建分类',
      description: '创建一个新的保存分类。',
      fields: [
        {
          name: 'name',
          label: '分类名称',
          type: 'text',
          placeholder: '输入分类名称',
        },
      ],
      confirmLabel: '创建分类',
      cancelLabel: '取消',
      onSubmit: async (values) => {
        const name = typeof values.name === 'string' ? values.name : '';
        try {
          const result = await deps.client.sendCommand('category.create', { name });
          deps.feedback.clear();
          deps.feedback.status(`已创建分类「${result.category.name}」`, 'success');
          return { close: true };
        } catch (error) {
          return { close: false, error: extractErrorMessage(error) };
        }
      },
    });
  }

  function openRenameCategoryDialog(category: Category): void {
    void openFormDialog({
      title: '重命名分类',
      description: `当前名称：${category.name}`,
      fields: [
        {
          name: 'name',
          label: '分类名称',
          type: 'text',
          value: category.name,
        },
      ],
      confirmLabel: '保存名称',
      cancelLabel: '取消',
      onSubmit: async (values) => {
        const name = typeof values.name === 'string' ? values.name : '';
        try {
          const result = await deps.client.sendCommand('category.rename', {
            categoryId: category.id,
            name,
          });
          deps.feedback.clear();
          deps.feedback.status(`已重命名分类为「${result.category.name}」`, 'success');
          return { close: true };
        } catch (error) {
          return { close: false, error: extractErrorMessage(error) };
        }
      },
    });
  }

  function openDeleteCategoryDialog(
    category: Category,
    tabs: readonly TabRecord[],
    ruleCount: number,
  ): void {
    let deleted = false;
    void openFormDialog({
      title: '删除分类',
      description: `确定删除分类「${category.name}」吗？`,
      details: [
        `将把 ${tabs.length} 个 Tab 和 ${ruleCount} 条自动规则移入回收站。`,
        '删除后可在回收站中恢复。',
      ],
      confirmLabel: '删除分类',
      cancelLabel: '取消',
      danger: true,
      onSubmit: async () => {
        try {
          const result = await deps.client.sendCommand('category.delete', {
            categoryId: category.id,
          });
          deps.feedback.clear();
          deps.feedback.summary(
            '已删除分类',
            [
              `分类「${category.name}」已移入回收站。`,
              `包含 ${result.tabCount} 个 Tab、${result.ruleCount} 条自动规则。`,
            ],
            'success',
          );
          deleted = true;
          return { close: true };
        } catch (error) {
          return { close: false, error: extractErrorMessage(error) };
        }
      },
    }).then(() => {
      if (
        deleted &&
        lastRoute !== null &&
        lastRoute.kind === 'category' &&
        lastRoute.categoryId === category.id
      ) {
        deps.navigate(ROUTE_HASHES.all);
      }
    });
  }

  function openMoveDialog(tab: TabRecord, state: LibraryState): void {
    const targets = sortCategoriesForSidebar(state.categories).filter(
      (category) => category.id !== tab.categoryId,
    );
    const firstTarget = targets[0];
    if (firstTarget === undefined) {
      deps.feedback.clear();
      deps.feedback.status('没有其他分类可移动。', 'info');
      return;
    }
    void openFormDialog({
      title: '移动 Tab',
      description: `将「${tab.title}」移动到其他分类。`,
      fields: [
        {
          name: 'categoryId',
          label: '目标分类',
          type: 'select',
          value: firstTarget.id,
          options: targets.map((category) => ({ value: category.id, label: category.name })),
          hint: '目标分类已有相同链接时将合并并保留目标记录。',
        },
      ],
      confirmLabel: '移动',
      cancelLabel: '取消',
      onSubmit: async (values) => {
        const targetCategoryId = typeof values.categoryId === 'string' ? values.categoryId : '';
        const targetCategory = targets.find((category) => category.id === targetCategoryId);
        if (!targetCategory) {
          return { close: false, error: '请选择有效的目标分类' };
        }
        try {
          const summary = await deps.client.sendCommand('tabs.move', {
            tabIds: [tab.id],
            categoryId: targetCategoryId,
          });
          deps.feedback.clear();
          const lines = [`「${tab.title}」→ ${targetCategory.name}`];
          if (summary.movedCount > 0) {
            lines.push(`已移动 ${summary.movedCount} 个`);
          }
          if (summary.mergedCount > 0) {
            lines.push(`合并 ${summary.mergedCount} 个：目标分类已有相同链接，已保留目标记录`);
          }
          if (summary.skippedCount > 0) {
            lines.push(`跳过 ${summary.skippedCount} 个`);
          }
          deps.feedback.summary(
            '移动完成',
            lines,
            summary.mergedCount > 0 ? 'info' : 'success',
          );
          return { close: true };
        } catch (error) {
          return { close: false, error: extractErrorMessage(error) };
        }
      },
    });
  }

  function openTagDialog(tab: TabRecord, state: LibraryState): void {
    const sortedTags = sortTagsForDisplay(state.tags);
    if (sortedTags.length === 0) {
      deps.feedback.clear();
      deps.feedback.status('还没有可用的 Tag，请先在 Tag 管理页创建。', 'info');
      return;
    }
    const original = new Set(tab.tagIds);
    const fields = sortedTags.map((tag, index) => ({
      name: `tag_${index}`,
      label: tag.name,
      color: tag.color,
      type: 'checkbox' as const,
      value: original.has(tag.id),
    }));
    void openFormDialog({
      title: '编辑 Tag',
      description: `为「${tab.title}」选择要保留的 Tag。`,
      fields,
      confirmLabel: '保存 Tag',
      cancelLabel: '取消',
      onSubmit: async (values) => {
        const desired = new Set<string>();
        sortedTags.forEach((tag, index) => {
          if (values[`tag_${index}`] === true) {
            desired.add(tag.id);
          }
        });
        const toAdd = sortedTags
          .filter((tag) => desired.has(tag.id) && !original.has(tag.id))
          .map((tag) => tag.id);
        const toRemove = sortedTags
          .filter((tag) => !desired.has(tag.id) && original.has(tag.id))
          .map((tag) => tag.id);
        if (toAdd.length === 0 && toRemove.length === 0) {
          deps.feedback.clear();
          deps.feedback.status('未更改 Tag。', 'info');
          return { close: true };
        }
        try {
          let skippedCount = 0;
          if (toRemove.length > 0) {
            const result = await deps.client.sendCommand('tag.unassign', {
              tabIds: [tab.id],
              tagIds: toRemove,
            });
            skippedCount += result.skippedCount;
          }
          if (toAdd.length > 0) {
            const result = await deps.client.sendCommand('tag.assign', {
              tabIds: [tab.id],
              tagIds: toAdd,
            });
            skippedCount += result.skippedCount;
          }
          deps.feedback.clear();
          if (skippedCount > 0) {
            deps.feedback.status(`「${tab.title}」已不存在，Tag 未更新。`, 'info');
          } else {
            const desiredNames = sortedTags
              .filter((tag) => desired.has(tag.id))
              .map((tag) => tag.name);
            if (desiredNames.length > 0) {
              deps.feedback.status(
                `已更新「${tab.title}」的 Tag：${desiredNames.join('、')}`,
                'success',
              );
            } else {
              deps.feedback.status(`已清空「${tab.title}」的 Tag`, 'success');
            }
          }
          return { close: true };
        } catch (error) {
          return { close: false, error: extractErrorMessage(error) };
        }
      },
    });
  }

  function openRemoveTagDialog(tab: TabRecord, state: LibraryState): void {
    const assignedTags = sortTagsForDisplay(
      state.tags.filter((tag) => tab.tagIds.includes(tag.id)),
    );
    if (assignedTags.length === 0) {
      deps.feedback.clear();
      deps.feedback.status(`「${tab.title}」当前没有可移除的 Tag。`, 'info');
      return;
    }
    const fields = assignedTags.map((tag, index) => ({
      name: `tag_${index}`,
      label: tag.name,
      color: tag.color,
      type: 'checkbox' as const,
      value: true,
    }));
    void openFormDialog({
      title: '移除 Tag',
      description: `勾选要从「${tab.title}」移除的 Tag。`,
      fields,
      confirmLabel: '移除所选 Tag',
      cancelLabel: '取消',
      onSubmit: async (values) => {
        const chosen = assignedTags.filter((_, index) => values[`tag_${index}`] === true);
        if (chosen.length === 0) {
          return { close: false, error: '请至少选择一个要移除的 Tag' };
        }
        try {
          const result = await deps.client.sendCommand('tag.unassign', {
            tabIds: [tab.id],
            tagIds: chosen.map((tag) => tag.id),
          });
          deps.feedback.clear();
          if (result.unassignedCount === 0) {
            deps.feedback.status(`「${tab.title}」已不存在，Tag 未移除。`, 'info');
          } else {
            deps.feedback.status(
              `已从「${tab.title}」移除 Tag：${chosen.map((tag) => tag.name).join('、')}`,
              'success',
            );
          }
          return { close: true };
        } catch (error) {
          return { close: false, error: extractErrorMessage(error) };
        }
      },
    });
  }

  function openBatchMoveDialog(tabs: readonly TabRecord[], state: LibraryState): void {
    if (tabs.length === 0) {
      return;
    }
    const categories = sortCategoriesForSidebar(state.categories);
    const categoryIds = new Set(tabs.map((tab) => tab.categoryId));
    const targets =
      categoryIds.size === 1
        ? categories.filter((category) => !categoryIds.has(category.id))
        : categories;
    const firstTarget = targets[0];
    if (firstTarget === undefined) {
      deps.feedback.clear();
      deps.feedback.status('没有其他分类可移动。', 'info');
      return;
    }
    const tabIds = tabs.map((tab) => tab.id);
    void openFormDialog({
      title: '批量移动 Tab',
      description: `将选中的 ${tabs.length} 个 Tab 移动到目标分类。`,
      details: ['按当前列表顺序依次移动；目标分类已有相同链接时将合并并保留目标记录。'],
      fields: [
        {
          name: 'categoryId',
          label: '目标分类',
          type: 'select',
          value: firstTarget.id,
          options: targets.map((category) => ({ value: category.id, label: category.name })),
          hint: '按顺序处理，刚移动的记录参与后续判重。',
        },
      ],
      confirmLabel: '移动',
      cancelLabel: '取消',
      onSubmit: async (values) => {
        const targetCategoryId = typeof values.categoryId === 'string' ? values.categoryId : '';
        const targetCategory = targets.find((category) => category.id === targetCategoryId);
        if (!targetCategory) {
          return { close: false, error: '请选择有效的目标分类' };
        }
        try {
          const summary = await deps.client.sendCommand('tabs.move', {
            tabIds,
            categoryId: targetCategoryId,
          });
          deps.feedback.clear();
          const changed = summary.movedCount + summary.mergedCount > 0;
          const lines = [`目标分类：${targetCategory.name}`];
          if (summary.movedCount > 0) {
            lines.push(`已移动 ${summary.movedCount} 个`);
          }
          if (summary.mergedCount > 0) {
            lines.push(`合并 ${summary.mergedCount} 个：目标分类已有相同链接，已保留目标记录`);
          }
          if (summary.skippedCount > 0) {
            lines.push(`跳过 ${summary.skippedCount} 个`);
          }
          if (!changed) {
            lines.push('没有需要移动的 Tab。');
          }
          deps.feedback.summary(
            '批量移动完成',
            lines,
            summary.mergedCount > 0 ? 'info' : changed ? 'success' : 'info',
          );
          return { close: true };
        } catch (error) {
          return { close: false, error: extractErrorMessage(error) };
        }
      },
    });
  }

  function openDeleteDialog(tabs: readonly TabRecord[]): void {
    if (tabs.length === 0) {
      return;
    }
    const multiple = tabs.length > 1;
    const single = tabs[0];
    if (!multiple && single === undefined) {
      return;
    }
    const tabIds = tabs.map((tab) => tab.id);
    void openFormDialog({
      title: multiple ? '批量删除 Tab' : '删除 Tab',
      description: multiple
        ? `确定将选中的 ${tabs.length} 个 Tab 移入回收站吗？`
        : `确定将「${single?.title ?? ''}」移入回收站吗？`,
      details: multiple
        ? [
            `将为每个被删除的 Tab 生成一条回收站记录（共 ${tabs.length} 条）。`,
            '删除后可在回收站中恢复；不会关闭浏览器中已打开的标签页。',
          ]
        : ['删除后可在回收站中恢复；不会关闭浏览器中已打开的标签页。'],
      confirmLabel: '移入回收站',
      cancelLabel: '取消',
      danger: true,
      onSubmit: async () => {
        try {
          const result = await deps.client.sendCommand('tabs.delete', { tabIds });
          deps.feedback.clear();
          const lines = multiple
            ? [`已移入回收站 ${result.deletedCount} 个 Tab`]
            : [`「${single?.title ?? ''}」已移入回收站`];
          if (result.skippedCount > 0) {
            lines.push(`跳过 ${result.skippedCount} 个（记录已不存在）`);
          }
          deps.feedback.summary(
            multiple ? '批量删除完成' : '删除完成',
            lines,
            result.deletedCount > 0 ? 'success' : 'info',
          );
          return { close: true };
        } catch (error) {
          return { close: false, error: extractErrorMessage(error) };
        }
      },
    });
  }

  function openBatchTagDialog(
    tabs: readonly TabRecord[],
    state: LibraryState,
    mode: 'add' | 'remove',
  ): void {
    if (tabs.length === 0) {
      return;
    }
    const sortedTags = sortTagsForDisplay(state.tags);
    if (sortedTags.length === 0) {
      deps.feedback.clear();
      deps.feedback.status('还没有可用的 Tag，请先在 Tag 管理页创建。', 'info');
      return;
    }
    const tabIds = tabs.map((tab) => tab.id);
    const fields = sortedTags.map((tag, index) => ({
      name: `tag_${index}`,
      label: tag.name,
      color: tag.color,
      type: 'checkbox' as const,
      value: false,
    }));
    void openFormDialog({
      title: mode === 'add' ? '批量添加 Tag' : '批量移除 Tag',
      description:
        mode === 'add'
          ? `为选中的 ${tabs.length} 个 Tab 添加所选的 Tag（已存在的会自动跳过）。`
          : `从选中的 ${tabs.length} 个 Tab 移除所选的 Tag（未关联的会自动跳过）。`,
      fields,
      confirmLabel: mode === 'add' ? '添加 Tag' : '移除 Tag',
      cancelLabel: '取消',
      onSubmit: async (values) => {
        const chosen = sortedTags.filter((_, index) => values[`tag_${index}`] === true);
        if (chosen.length === 0) {
          return { close: false, error: '请至少选择一个 Tag' };
        }
        const tagIds = chosen.map((tag) => tag.id);
        const tagNames = chosen.map((tag) => tag.name).join('、');
        try {
          if (mode === 'add') {
            const result = await deps.client.sendCommand('tag.assign', { tabIds, tagIds });
            deps.feedback.clear();
            const lines = [
              `已为 ${result.assignedCount} 个 Tab 新增 Tag，跳过 ${result.skippedCount} 个缺失记录`,
              `Tag：${tagNames}`,
            ];
            deps.feedback.summary(
              '批量添加 Tag 完成',
              lines,
              result.assignedCount > 0 ? 'success' : 'info',
            );
          } else {
            const result = await deps.client.sendCommand('tag.unassign', { tabIds, tagIds });
            deps.feedback.clear();
            const lines = [
              `已从 ${result.unassignedCount} 个 Tab 移除 Tag，跳过 ${result.skippedCount} 个缺失记录`,
              `Tag：${tagNames}`,
            ];
            deps.feedback.summary(
              '批量移除 Tag 完成',
              lines,
              result.unassignedCount > 0 ? 'success' : 'info',
            );
          }
          return { close: true };
        } catch (error) {
          return { close: false, error: extractErrorMessage(error) };
        }
      },
    });
  }

  async function openSelectedTabs(): Promise<void> {
    if (isBusy()) {
      return;
    }
    const records = selectedVisibleTabs();
    if (records.length === 0) {
      return;
    }
    const background = backgroundOpen;
    busyAction = { kind: 'batchOpen' };
    deps.requestRender();
    try {
      const result = await deps.client.sendCommand('tabs.open', {
        tabIds: records.map((tab) => tab.id),
        background,
      });
      deps.feedback.clear();
      if (result.failedCount > 0) {
        const titleById = new Map(records.map((tab) => [tab.id, tab.title]));
        const lines = [
          `成功打开 ${result.openedCount} 个，失败 ${result.failedCount} 个，失败记录保持原样`,
          ...result.failures.map(
            (failure) => `${titleById.get(failure.tabId) ?? failure.tabId}：${failure.message}`,
          ),
        ];
        deps.feedback.summary(
          '批量打开完成',
          lines,
          result.openedCount === 0 ? 'error' : 'info',
        );
      } else {
        deps.feedback.status(
          `已${background ? '后台' : '前台'}打开 ${result.openedCount} 个标签页`,
          'success',
        );
      }
    } catch (error) {
      deps.feedback.clear();
      deps.feedback.error(`批量打开失败：${extractErrorMessage(error)}`);
    } finally {
      busyAction = null;
      deps.requestRender();
    }
  }

  async function openTab(tabId: string, title: string, mode: OpenTabMode): Promise<void> {
    if (isBusy()) {
      return;
    }
    const payload =
      mode === 'background'
        ? { tabIds: [tabId], background: true }
        : mode === 'newWindow'
          ? { tabIds: [tabId], newWindow: true }
          : { tabIds: [tabId], background: false };
    if (mode === 'background') {
      try {
        const result = await deps.client.sendCommand('tabs.open', payload);
        deps.feedback.clear();
        if (result.failedCount > 0) {
          const message = result.failures[0]?.message ?? '未知原因';
          deps.feedback.error(`后台打开「${title}」失败：${message}`);
        } else {
          deps.feedback.status(`已在后台打开「${title}」`, 'success');
        }
      } catch (error) {
        deps.feedback.clear();
        deps.feedback.error(`后台打开失败：${extractErrorMessage(error)}`);
      }
      return;
    }
    busyAction = { kind: 'openTab', tabId };
    deps.requestRender();
    try {
      const result = await deps.client.sendCommand('tabs.open', payload);
      deps.feedback.clear();
      if (result.failedCount > 0) {
        const message = result.failures[0]?.message ?? '未知原因';
        deps.feedback.error(`打开「${title}」失败：${message}`);
      } else if (mode === 'newWindow') {
        deps.feedback.status(`已在新窗口打开「${title}」`, 'success');
      } else {
        deps.feedback.status(`已打开「${title}」`, 'success');
      }
    } catch (error) {
      deps.feedback.clear();
      deps.feedback.error(`打开失败：${extractErrorMessage(error)}`);
    } finally {
      busyAction = null;
      deps.requestRender();
    }
  }

  async function openCategory(
    categoryId: string,
    categoryName: string,
    target: OpenCategoryTarget,
    records: TabRecord[],
  ): Promise<void> {
    if (isBusy()) {
      return;
    }
    if (records.length === 0) {
      categoryHint = { categoryId, message: '该分类还没有保存的 Tab，无法打开。' };
      deps.requestRender();
      return;
    }
    busyAction = { kind: 'openCategory', target };
    deps.requestRender();
    try {
      const result = await deps.client.sendCommand('tabs.openCategory', {
        categoryId,
        target,
        background: backgroundOpen,
      });
      deps.feedback.clear();
      if (target === 'nativeTabGroup') {
        const titleById = new Map((lastState?.tabs ?? []).map((tab) => [tab.id, tab.title]));
        const outcome = describeNativeGroupResult(categoryName, result, titleById);
        if (outcome.tone === 'success') {
          deps.feedback.status(outcome.lines.join('；'), 'success');
        } else {
          deps.feedback.summary(
            outcome.tone === 'error' ? '原生分组失败' : '原生分组完成',
            outcome.lines,
            outcome.tone,
          );
        }
      } else if (result.failedCount > 0) {
        const titleById = new Map((lastState?.tabs ?? []).map((tab) => [tab.id, tab.title]));
        const lines = [
          `分类「${categoryName}」：成功打开 ${result.openedCount} 个，失败 ${result.failedCount} 个，失败记录保持原样`,
          ...result.failures.map(
            (failure) => `${titleById.get(failure.tabId) ?? failure.tabId}：${failure.message}`,
          ),
        ];
        deps.feedback.summary('打开分类完成', lines, result.openedCount === 0 ? 'error' : 'info');
      } else {
        const scopeLabel = target === 'currentWindow' ? '当前窗口' : '新窗口';
        deps.feedback.status(
          `已在${scopeLabel}打开分类「${categoryName}」的全部 ${result.openedCount} 个标签页`,
          'success',
        );
      }
    } catch (error) {
      deps.feedback.clear();
      deps.feedback.error(`打开分类失败：${extractErrorMessage(error)}`);
    } finally {
      busyAction = null;
      deps.requestRender();
    }
  }

  function showReorderBoundary(tab: TabRecord, position: 'top' | 'bottom'): void {
    deps.feedback.clear();
    deps.feedback.status(
      position === 'top'
        ? `「${tab.title}」已在分类顶部。`
        : `「${tab.title}」已在分类底部。`,
      'info',
    );
  }

  async function submitReorder(
    categoryId: string,
    orderedIds: readonly string[],
    tab: TabRecord,
    toIndex: number,
    silentNoChange: boolean,
  ): Promise<boolean> {
    if (isBusy()) {
      return false;
    }
    const planned = computeReorder(orderedIds, tab.id, toIndex);
    if (!planned.changed) {
      if (!silentNoChange) {
        const current = orderedIds.indexOf(tab.id);
        if (current === 0) {
          showReorderBoundary(tab, 'top');
        } else if (current === orderedIds.length - 1) {
          showReorderBoundary(tab, 'bottom');
        } else {
          deps.feedback.clear();
          deps.feedback.status(`「${tab.title}」位置未变化。`, 'info');
        }
      }
      return false;
    }
    busyAction = { kind: 'reorder', tabId: tab.id };
    pendingRowFocusId = tab.id;
    try {
      const result = await deps.client.sendCommand('tabs.reorder', {
        categoryId,
        tabId: tab.id,
        toIndex,
      });
      deps.feedback.clear();
      if (result.changed) {
        deps.feedback.status(`已调整「${tab.title}」的顺序`, 'success');
      } else {
        deps.feedback.status(`「${tab.title}」位置未变化。`, 'info');
      }
      return result.changed;
    } catch (error) {
      deps.feedback.clear();
      deps.feedback.error(`排序失败：${extractErrorMessage(error)}`);
      return false;
    } finally {
      busyAction = null;
      pendingRowFocusId = tab.id;
      deps.requestRender();
    }
  }

  function moveTabBy(reorder: RowReorderContext, tab: TabRecord, delta: -1 | 1): void {
    if (isBusy() || !reorder.allowed) {
      return;
    }
    const current = reorder.orderedIds.indexOf(tab.id);
    if (current === -1) {
      return;
    }
    const target = current + delta;
    if (target < 0) {
      showReorderBoundary(tab, 'top');
      return;
    }
    if (target >= reorder.orderedIds.length) {
      showReorderBoundary(tab, 'bottom');
      return;
    }
    void submitReorder(reorder.categoryId, reorder.orderedIds, tab, target, false);
  }

  function moveTabToEdge(
    reorder: RowReorderContext,
    tab: TabRecord,
    edge: 'first' | 'last',
  ): void {
    if (isBusy() || !reorder.allowed) {
      return;
    }
    const current = reorder.orderedIds.indexOf(tab.id);
    if (current === -1) {
      return;
    }
    const target = edge === 'first' ? 0 : reorder.orderedIds.length - 1;
    if (current === target) {
      showReorderBoundary(tab, edge === 'first' ? 'top' : 'bottom');
      return;
    }
    void submitReorder(reorder.categoryId, reorder.orderedIds, tab, target, false);
  }

  function clearDropIndicator(): void {
    if (dropIndicator !== null) {
      dropIndicator.row.classList.remove('drop-before', 'drop-after');
      dropIndicator = null;
    }
  }

  function resetDragState(): void {
    clearDropIndicator();
    if (draggedRow !== null) {
      draggedRow.classList.remove('is-dragging');
      draggedRow = null;
    }
    draggedTabId = null;
  }

  function placementForRow(row: HTMLElement, event: DragEvent): DropPlacement {
    const rect = row.getBoundingClientRect();
    return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
  }

  function createTabRow(
    tab: TabRecord,
    state: LibraryState,
    reorder?: RowReorderContext,
  ): HTMLElement {
    const opening = busyAction?.kind === 'openTab' && busyAction.tabId === tab.id;
    const disabled = isBusy();
    const hasMoveTarget = state.categories.some((category) => category.id !== tab.categoryId);
    const row = el('li', {
      className: 'saved-tab-row',
      attrs: { 'data-tab-focus-row': tab.id },
    });
    if (selectedTabIds.has(tab.id)) {
      row.classList.add('is-selected');
    }
    const selectCheckbox = el('input', {
      className: 'row-select-checkbox',
      type: 'checkbox',
      checked: selectedTabIds.has(tab.id),
      disabled,
      ariaLabel: `选择 ${tab.title}`,
      attrs: { 'data-tab-select-id': tab.id },
    });
    selectCheckbox.addEventListener('change', () => {
      if (selectCheckbox.checked) {
        selectedTabIds.add(tab.id);
      } else {
        selectedTabIds.delete(tab.id);
      }
      row.classList.toggle('is-selected', selectCheckbox.checked);
      syncBatchControls();
    });
    row.appendChild(selectCheckbox);
    if (reorder) {
      const handleTitle = reorder.allowed
        ? '拖拽调整顺序'
        : (reorder.disabledReason ?? '当前不可排序');
      const handle = el('span', {
        className: reorder.allowed ? 'drag-handle' : 'drag-handle is-disabled',
        text: '⋮⋮',
        title: handleTitle,
        ariaLabel: reorder.allowed ? `拖拽排序 ${tab.title}` : undefined,
        attrs: reorder.allowed
          ? { draggable: 'true', role: 'img' }
          : { 'aria-hidden': 'true' },
      });
      if (reorder.allowed) {
        handle.addEventListener('dragstart', (event) => {
          if (!reorder.allowed || isBusy()) {
            event.preventDefault();
            return;
          }
          draggedTabId = tab.id;
          draggedRow = row;
          row.classList.add('is-dragging');
          if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', tab.id);
          }
        });
        handle.addEventListener('dragend', () => {
          resetDragState();
        });
        row.addEventListener('dragover', (event) => {
          if (!reorder.allowed || isBusy()) {
            return;
          }
          if (draggedTabId === null || draggedTabId === tab.id) {
            return;
          }
          event.preventDefault();
          if (event.dataTransfer) {
            event.dataTransfer.dropEffect = 'move';
          }
          const placement = placementForRow(row, event);
          if (dropIndicator !== null && dropIndicator.row !== row) {
            clearDropIndicator();
          }
          row.classList.remove('drop-before', 'drop-after');
          row.classList.add(placement === 'before' ? 'drop-before' : 'drop-after');
          dropIndicator = { row, placement };
        });
        row.addEventListener('dragleave', (event) => {
          const related = event.relatedTarget;
          if (related instanceof Node && row.contains(related)) {
            return;
          }
          if (dropIndicator?.row === row) {
            clearDropIndicator();
          }
        });
        row.addEventListener('drop', (event) => {
          if (!reorder.allowed || isBusy()) {
            return;
          }
          if (draggedTabId === null || draggedTabId === tab.id) {
            resetDragState();
            return;
          }
          event.preventDefault();
          const dragId = draggedTabId;
          const placement = placementForRow(row, event);
          resetDragState();
          const draggedTab = reorder.orderedTabs.find((item) => item.id === dragId);
          if (!draggedTab) {
            return;
          }
          const toIndex = computeDropTargetIndex(
            reorder.orderedIds,
            dragId,
            tab.id,
            placement,
          );
          if (toIndex === null) {
            return;
          }
          void submitReorder(reorder.categoryId, reorder.orderedIds, draggedTab, toIndex, true);
        });
      }
      row.appendChild(handle);
      row.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.metaKey) {
          return;
        }
        if (event.altKey) {
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            if (!reorder.allowed || isBusy()) {
              return;
            }
            moveTabBy(reorder, tab, event.key === 'ArrowUp' ? -1 : 1);
          }
          return;
        }
        if (event.key === 'Home' || event.key === 'End') {
          if (!reorder.allowed || isBusy()) {
            return;
          }
          event.preventDefault();
          moveTabToEdge(reorder, tab, event.key === 'Home' ? 'first' : 'last');
        }
      });
    }
    row.appendChild(createFavicon(tab.url));
    const mainButton = el('button', {
      className: 'saved-tab-main',
      type: 'button',
      title: `打开「${tab.title}」（Ctrl 后台打开，Shift 新窗口）`,
      attrs: { 'data-tab-focus-id': tab.id },
    });
    mainButton.disabled = disabled;
    if (opening) {
      mainButton.setAttribute('aria-busy', 'true');
    }
    mainButton.appendChild(
      el('span', { className: 'saved-tab-title', title: tab.url, text: tab.title }),
    );
    const domain = formatDomain(tab.url);
    if (domain !== '') {
      mainButton.appendChild(el('span', { className: 'saved-tab-domain', title: tab.url, text: domain }));
    }
    mainButton.addEventListener('click', (event) => {
      void openTab(tab.id, tab.title, resolveOpenMode(event));
    });
    row.appendChild(mainButton);

    const tags = sortTagsForDisplay(state.tags.filter((tag) => tab.tagIds.includes(tag.id)));
    const tagNames = tags.map((tag) => tag.name);
    const tagCell = el('span', { className: 'saved-tab-tags' });
    if (tags.length > 0) {
      tagCell.title = `Tag：${tagNames.join('、')}`;
      for (const tag of tags.slice(0, 2)) {
        const chip = el('span', { className: 'tag-chip', text: tag.name });
        applyTagColor(chip, tag.color);
        tagCell.appendChild(chip);
      }
      if (tags.length > 2) {
        tagCell.appendChild(
          el('span', {
            className: 'tag-more',
            text: `+${tags.length - 2}`,
            title: `Tag：${tagNames.join('、')}`,
          }),
        );
      }
    }
    row.appendChild(tagCell);

    const savedAt = formatDateTime(tab.createdAt);
    const timeCell = el('time', {
      className: 'saved-tab-time',
      title: savedAt !== '' ? `保存于 ${savedAt}` : undefined,
    });
    if (savedAt !== '') {
      timeCell.textContent = savedAt;
      timeCell.dateTime = new Date(tab.createdAt).toISOString();
    }
    row.appendChild(timeCell);

    const actions = el('div', { className: 'saved-tab-actions' });
    const openButton = el('button', {
      className: 'saved-quick-action',
      type: 'button',
      text: opening ? '打开中…' : '打开',
      title: `打开「${tab.title}」（Ctrl 后台打开，Shift 新窗口）`,
      ariaLabel: `打开 ${tab.title}`,
      disabled,
    });
    openButton.addEventListener('click', (event) => {
      void openTab(tab.id, tab.title, resolveOpenMode(event));
    });
    const tagButton = el('button', {
      className: 'saved-quick-action',
      type: 'button',
      text: '标签',
      title: `编辑「${tab.title}」的 Tag`,
      ariaLabel: `编辑 ${tab.title} 的 Tag`,
      disabled,
    });
    tagButton.addEventListener('click', () => {
      openTagDialog(tab, state);
    });
    actions.appendChild(openButton);
    actions.appendChild(tagButton);

    const menuItems: ActionMenuItem[] = [];
    if (reorder) {
      const reorderDisabledReason = reorder.disabledReason ?? '当前不可排序';
      const atTop = reorder.index <= 0;
      menuItems.push(
        {
          label: '上移',
          onSelect: () => {
            moveTabBy(reorder, tab, -1);
          },
          disabled: disabled || !reorder.allowed || atTop,
          disabledReason: !reorder.allowed
            ? reorderDisabledReason
            : atTop
              ? '已在分类顶部'
              : undefined,
        },
        {
          label: '下移',
          onSelect: () => {
            moveTabBy(reorder, tab, 1);
          },
          disabled: disabled || !reorder.allowed || reorder.index >= reorder.orderedIds.length - 1,
          disabledReason: !reorder.allowed
            ? reorderDisabledReason
            : reorder.index >= reorder.orderedIds.length - 1
              ? '已在分类底部'
              : undefined,
        },
      );
    }
    menuItems.push(
      {
        label: '移动到分类…',
        onSelect: () => {
          openMoveDialog(tab, state);
        },
        disabled: disabled || !hasMoveTarget,
        disabledReason: hasMoveTarget ? undefined : '暂无可移动到的其他分类',
      },
      {
        label: '移除 Tag…',
        onSelect: () => {
          openRemoveTagDialog(tab, state);
        },
        disabled: disabled || tagNames.length === 0,
        disabledReason: tagNames.length === 0 ? '该 Tab 当前没有 Tag' : undefined,
      },
      {
        label: '移入回收站…',
        onSelect: () => {
          openDeleteDialog([tab]);
        },
        disabled,
        danger: true,
        separatorBefore: true,
      },
    );

    actions.appendChild(
      createActionMenu({
        label: `更多操作：${tab.title}`,
        items: menuItems,
        disabled,
      }),
    );
    row.appendChild(actions);
    return row;
  }

  function createNewCategoryButton(): HTMLButtonElement {
    const button = el('button', {
      className: 'btn btn-secondary btn-small',
      type: 'button',
      text: '新建分类',
    });
    button.disabled = isBusy();
    button.addEventListener('click', openCreateCategoryDialog);
    return button;
  }

  function createBackgroundToggle(): HTMLElement {
    const input = el('input', {
      id: 'saved-background-open',
      type: 'checkbox',
      checked: backgroundOpen,
      disabled: isBusy(),
    });
    input.addEventListener('change', () => {
      backgroundOpen = input.checked;
    });
    const label = el(
      'label',
      { className: 'toolbar-checkbox', attrs: { for: 'saved-background-open' } },
      input,
      el('span', { text: '后台打开' }),
    );
    label.title = '仅对“在当前窗口打开全部”与批量打开生效；新窗口打开始终前台聚焦';
    return label;
  }

  function createHeader(
    title: string,
    toolbar: readonly Node[],
  ): { header: HTMLElement; countEl: HTMLElement } {
    const countEl = el('span', { className: 'view-count' });
    const header = el('header', { className: 'view-header saved-view-header' });
    const heading = el(
      'div',
      { className: 'view-heading' },
      el('h2', { className: 'view-title', text: title }),
      countEl,
    );
    header.appendChild(heading);
    if (toolbar.length > 0) {
      header.appendChild(el('div', { className: 'view-toolbar' }, ...toolbar));
    }
    return { header, countEl };
  }

  function createEmptyPanel(message: string, guidance?: string): HTMLElement {
    const panel = el('div', { className: 'empty-panel' });
    panel.appendChild(el('p', { className: 'state-message', text: message }));
    if (guidance !== undefined && guidance !== '') {
      panel.appendChild(el('p', { className: 'empty-guidance', text: guidance }));
    }
    return panel;
  }

  function createNoMatchPanel(): HTMLElement {
    const panel = el('div', { className: 'empty-panel no-match-panel' });
    panel.appendChild(el('p', { className: 'state-message', text: '无匹配结果' }));
    panel.appendChild(
      el('p', {
        className: 'empty-guidance',
        text: '当前搜索或筛选条件下没有匹配的已保存 Tab。',
      }),
    );
    const clearButton = el('button', {
      className: 'btn btn-secondary btn-small',
      type: 'button',
      text: '清除筛选',
    });
    clearButton.addEventListener('click', () => {
      resetFilters();
      refreshResults();
    });
    panel.appendChild(clearButton);
    return panel;
  }

  function createCategoryToolbar(
    category: Category,
    state: LibraryState,
    tabs: TabRecord[],
  ): Node[] {
    const busy = isBusy();
    const currentWindowButton = el('button', {
      className: 'btn btn-primary btn-small',
      type: 'button',
      text:
        busyAction?.kind === 'openCategory' && busyAction.target === 'currentWindow'
          ? '正在打开…'
          : '在当前窗口打开全部',
    });
    currentWindowButton.disabled = busy;
    currentWindowButton.addEventListener('click', () => {
      void openCategory(category.id, category.name, 'currentWindow', tabs);
    });

    const menuItems: ActionMenuItem[] = [
      {
        label: '新建分类…',
        onSelect: openCreateCategoryDialog,
        disabled: busy,
      },
      {
        label: '在新窗口打开整个分类',
        onSelect: () => {
          void openCategory(category.id, category.name, 'newWindow', tabs);
        },
        disabled: busy,
        separatorBefore: true,
      },
      {
        label: '打开为原生标签组',
        onSelect: () => {
          void openCategory(category.id, category.name, 'nativeTabGroup', tabs);
        },
        disabled: busy,
      },
    ];

    if (category.id !== 'default') {
      const ruleCount = state.rules.filter(
        (rule) => rule.targetCategoryId === category.id,
      ).length;
      menuItems.push(
        {
          label: '重命名分类…',
          onSelect: () => {
            openRenameCategoryDialog(category);
          },
          disabled: busy,
          separatorBefore: true,
        },
        {
          label: '删除分类…',
          onSelect: () => {
            openDeleteCategoryDialog(category, tabs, ruleCount);
          },
          disabled: busy,
          danger: true,
        },
      );
    }

    return [
      currentWindowButton,
      createActionMenu({
        label: '更多分类操作',
        items: menuItems,
        triggerText: '更多',
        triggerClassName: 'btn btn-secondary btn-small saved-more-trigger',
        disabled: busy,
      }),
    ];
  }

  function resetFilters(): void {
    keywordFilter = '';
    selectedTagIds = [];
    allCategoryFilterId = null;
  }

  let refreshResults: () => void = () => {};

  function renderSavedView(
    view: HTMLElement,
    state: LibraryState,
    route: SavedTabsRoute,
    scroller: HTMLElement,
  ): void {
    const isAll = route.kind === 'all';
    const backToTopButton = el('button', {
      className: 'icon-button saved-top-button',
      type: 'button',
      text: '↑',
      title: '回到顶部',
      ariaLabel: '回到顶部',
    });
    backToTopButton.addEventListener('click', () => {
      scroller.scrollTop = 0;
    });
    let category: Category | undefined;
    const { header, countEl } = (() => {
      if (isAll) {
        return createHeader('所有 Tab', [createNewCategoryButton(), backToTopButton]);
      }
      category = state.categories.find((item) => item.id === route.categoryId);
      if (!category) {
        return createHeader('分类不存在', [backToTopButton]);
      }
      const categoryTabs = tabsInCategory(state, category.id);
      return createHeader(category.name, [
        ...createCategoryToolbar(category, state, categoryTabs),
        backToTopButton,
      ]);
    })();

    if (!isAll && !category) {
      countEl.textContent = formatSavedMatchCount(0, 0);
      view.appendChild(header);
      view.appendChild(createEmptyPanel('该分类不存在或已删除。'));
      return;
    }

    const fixedCategory = category;
    const categoryTabCount =
      fixedCategory === undefined ? 0 : tabsInCategory(state, fixedCategory.id).length;

    const keywordInput = el('input', {
      className: 'filter-input filter-keyword-input',
      type: 'search',
      placeholder: '搜索标题或 URL',
      value: keywordFilter,
      ariaLabel: '搜索已保存 Tab',
      attrs: { 'data-filter-focus': 'keyword' },
    });
    keywordInput.addEventListener('input', () => {
      keywordFilter = keywordInput.value;
      scroller.scrollTop = 0;
      refreshResults();
    });

    const categorySelect = el('select', {
      className: 'filter-select filter-category-select',
      ariaLabel: '分类筛选',
      attrs: { 'data-filter-focus': 'category' },
    });
    categorySelect.appendChild(
      el('option', { value: ALL_CATEGORY_VALUE, text: '全部分类' }),
    );
    for (const item of sortCategoriesForSidebar(state.categories)) {
      categorySelect.appendChild(el('option', { value: item.id, text: item.name }));
    }
    if (isAll) {
      categorySelect.value = allCategoryFilterId ?? ALL_CATEGORY_VALUE;
      categorySelect.addEventListener('change', () => {
        allCategoryFilterId =
          categorySelect.value === ALL_CATEGORY_VALUE ? null : categorySelect.value;
        scroller.scrollTop = 0;
        refreshResults();
      });
    } else if (fixedCategory) {
      categorySelect.value = fixedCategory.id;
      categorySelect.addEventListener('change', () => {
        if (categorySelect.value === ALL_CATEGORY_VALUE) {
          deps.navigate(ROUTE_HASHES.all);
        } else {
          deps.navigate(categoryHash(categorySelect.value));
        }
      });
    }

    const tags = sortTagsForDisplay(state.tags);
    const tagChips: HTMLButtonElement[] = [];
    const tagsWrap = el('div', { className: 'filter-tags' });
    if (tags.length === 0) {
      tagsWrap.appendChild(el('span', { className: 'filter-hint', text: '还没有可筛选的 Tag。' }));
    } else {
      for (const tag of tags) {
        const chip = el('button', {
          className: selectedTagIds.includes(tag.id)
            ? 'filter-tag-chip is-selected'
            : 'filter-tag-chip',
          type: 'button',
          text: tag.name,
          ariaLabel: `筛选 Tag ${tag.name}`,
          ariaPressed: selectedTagIds.includes(tag.id),
          attrs: { 'data-filter-focus': `tag:${tag.id}`, 'data-tag-id': tag.id },
        });
        applyTagColor(chip, tag.color);
        chip.addEventListener('click', () => {
          const next = new Set(selectedTagIds);
          if (next.has(tag.id)) {
            next.delete(tag.id);
          } else {
            next.add(tag.id);
          }
          selectedTagIds = sanitizeSelectedTagIds(state.tags, [...next]);
          scroller.scrollTop = 0;
          refreshResults();
        });
        tagChips.push(chip);
        tagsWrap.appendChild(chip);
      }
    }

    const clearButton = el('button', {
      className: 'btn btn-secondary btn-small filter-clear',
      type: 'button',
      text: '清除筛选',
      attrs: { 'data-filter-focus': 'clear' },
    });
    clearButton.addEventListener('click', () => {
      resetFilters();
      scroller.scrollTop = 0;
      refreshResults();
    });

    const filterBar = el(
      'section',
      { className: 'filter-bar', role: 'search', ariaLabel: '搜索与筛选已保存 Tab' },
      keywordInput,
      categorySelect,
      el(
        'div',
        { className: 'filter-tag-field', title: 'Tag（需同时包含所选 Tag）' },
        el('span', { className: 'filter-tag-prefix', text: 'Tag' }),
        tagsWrap,
      ),
      clearButton,
    );

    const selectedCountEl = el('span', {
      className: 'batch-selection-count',
      text: '已选 0 个',
      attrs: { 'data-batch-count': 'true', 'aria-live': 'polite' },
    });
    let columnSelectAll: HTMLInputElement | null = null;
    const setAllVisibleSelected = (selected: boolean): void => {
      if (isBusy() || visibleTabs.length === 0) {
        return;
      }
      for (const tab of visibleTabs) {
        if (selected) {
          selectedTabIds.add(tab.id);
        } else {
          selectedTabIds.delete(tab.id);
        }
      }
      refreshResults();
    };
    const selectAllButton = el('button', {
      className: 'btn btn-secondary btn-small',
      type: 'button',
      text: '选择全部可见项',
    });
    selectAllButton.addEventListener('click', () => {
      setAllVisibleSelected(true);
    });
    const clearSelectionButton = el('button', {
      className: 'btn btn-secondary btn-small',
      type: 'button',
      text: '清除选择',
    });
    clearSelectionButton.addEventListener('click', () => {
      if (isBusy()) {
        return;
      }
      selectedTabIds.clear();
      refreshResults();
    });
    const batchOpenButton = el('button', {
      className: 'btn btn-primary btn-small',
      type: 'button',
      text: busyAction?.kind === 'batchOpen' ? '正在打开…' : '批量打开',
    });
    batchOpenButton.addEventListener('click', () => {
      void openSelectedTabs();
    });
    const batchMoveButton = el('button', {
      className: 'btn btn-secondary btn-small',
      type: 'button',
      text: '批量移动',
    });
    batchMoveButton.addEventListener('click', () => {
      if (isBusy()) {
        return;
      }
      const selected = selectedVisibleTabs();
      if (selected.length === 0) {
        return;
      }
      openBatchMoveDialog(selected, state);
    });
    const batchDeleteButton = el('button', {
      className: 'btn btn-danger btn-small',
      type: 'button',
      text: '批量删除',
    });
    batchDeleteButton.addEventListener('click', () => {
      if (isBusy()) {
        return;
      }
      const selected = selectedVisibleTabs();
      if (selected.length === 0) {
        return;
      }
      openDeleteDialog(selected);
    });
    const batchTagAddButton = el('button', {
      className: 'btn btn-secondary btn-small',
      type: 'button',
      text: '添加 Tag',
    });
    batchTagAddButton.addEventListener('click', () => {
      if (isBusy()) {
        return;
      }
      const selected = selectedVisibleTabs();
      if (selected.length === 0) {
        return;
      }
      openBatchTagDialog(selected, state, 'add');
    });
    const batchTagRemoveButton = el('button', {
      className: 'btn btn-secondary btn-small',
      type: 'button',
      text: '移除 Tag',
    });
    batchTagRemoveButton.addEventListener('click', () => {
      if (isBusy()) {
        return;
      }
      const selected = selectedVisibleTabs();
      if (selected.length === 0) {
        return;
      }
      openBatchTagDialog(selected, state, 'remove');
    });
    const batchActionButtons = [
      batchOpenButton,
      batchMoveButton,
      batchDeleteButton,
      batchTagAddButton,
      batchTagRemoveButton,
    ];
    const batchBar = el(
      'section',
      { className: 'batch-bar', role: 'toolbar', ariaLabel: '批量操作', hidden: true },
      el(
        'div',
        { className: 'batch-bar-group' },
        selectedCountEl,
        selectAllButton,
        clearSelectionButton,
      ),
      el(
        'div',
        { className: 'batch-bar-group' },
        createBackgroundToggle(),
        batchOpenButton,
        batchMoveButton,
        batchDeleteButton,
        batchTagAddButton,
        batchTagRemoveButton,
      ),
    );
    syncBatchControls = () => {
      const busy = isBusy();
      const count = selectedTabIds.size;
      selectedCountEl.textContent = `已选 ${count} 个`;
      batchBar.hidden = count === 0;
      selectAllButton.disabled = busy || visibleTabs.length === 0;
      clearSelectionButton.disabled = busy || count === 0;
      for (const button of batchActionButtons) {
        button.disabled = busy || count === 0;
      }
      if (columnSelectAll !== null) {
        const visibleCount = visibleTabs.length;
        const selectedVisibleCount = visibleTabs.filter((tab) => selectedTabIds.has(tab.id)).length;
        columnSelectAll.disabled = busy || visibleCount === 0;
        columnSelectAll.checked = visibleCount > 0 && selectedVisibleCount === visibleCount;
        columnSelectAll.indeterminate =
          selectedVisibleCount > 0 && selectedVisibleCount < visibleCount;
      }
    };

    view.appendChild(
      el('div', { className: 'saved-sticky-top' }, header, filterBar, batchBar),
    );

    const reorderNoteHost = el('div', { className: 'reorder-note-host' });
    view.appendChild(reorderNoteHost);
    const resultsHost = el('div', { className: 'saved-results' });
    view.appendChild(resultsHost);

    const createListHeader = (reorder: boolean): HTMLElement => {
      const selectAllCheckbox = el('input', {
        className: 'row-select-checkbox',
        type: 'checkbox',
        ariaLabel: '选择全部可见项',
      });
      selectAllCheckbox.addEventListener('change', () => {
        setAllVisibleSelected(selectAllCheckbox.checked);
      });
      columnSelectAll = selectAllCheckbox;
      const spacer = (): HTMLElement =>
        el('span', { attrs: { 'aria-hidden': 'true' } });
      const row = el(
        'div',
        {
          className: reorder
            ? 'saved-list-header saved-list-header-reorder'
            : 'saved-list-header',
        },
        selectAllCheckbox,
        reorder ? spacer() : null,
        spacer(),
        el('span', { className: 'saved-list-head-title', text: '标题' }),
        el('span', { className: 'saved-list-head-tags', text: 'Tag' }),
        el('span', { className: 'saved-list-head-time', text: '保存于' }),
        el('span', { attrs: { 'aria-hidden': 'true' } }),
      );
      syncBatchControls();
      return row;
    };

    const orderedTabs = fixedCategory ? tabsInCategory(state, fixedCategory.id) : [];
    const orderedIds = orderedTabs.map((tab) => tab.id);

    refreshResults = (): void => {
      const outcome: SearchOutcome = searchSavedTabs(state, {
        keyword: keywordFilter,
        categoryId: isAll ? allCategoryFilterId : (fixedCategory?.id ?? null),
        tagIds: selectedTagIds,
      });
      selectedTagIds = outcome.filters.tagIds;
      if (isAll) {
        allCategoryFilterId = outcome.filters.categoryId;
      }
      if (keywordInput.value !== keywordFilter) {
        keywordInput.value = keywordFilter;
      }
      categorySelect.value = isAll
        ? (allCategoryFilterId ?? ALL_CATEGORY_VALUE)
        : (fixedCategory?.id ?? ALL_CATEGORY_VALUE);
      countEl.textContent = formatSavedMatchCount(outcome.totalCount, outcome.matchCount);
      for (const chip of tagChips) {
        const tagId = chip.getAttribute('data-tag-id') ?? '';
        const selected = selectedTagIds.includes(tagId);
        chip.setAttribute('aria-pressed', selected ? 'true' : 'false');
        chip.className = selected ? 'filter-tag-chip is-selected' : 'filter-tag-chip';
      }
      const filtersActive =
        keywordFilter !== '' ||
        selectedTagIds.length > 0 ||
        (isAll && allCategoryFilterId !== null);
      clearButton.disabled = !filtersActive;
      clearButton.hidden = !filtersActive;
      visibleTabs = outcome.tabs;
      const visibleIds = new Set(visibleTabs.map((tab) => tab.id));
      for (const selectedId of Array.from(selectedTabIds)) {
        if (!visibleIds.has(selectedId)) {
          selectedTabIds.delete(selectedId);
        }
      }
      syncBatchControls();
      const availability: SavedReorderAvailability = {
        isAllView: isAll,
        narrowed: outcome.narrowed,
      };
      const reorderNotice = reorderDisabledNotice(availability);
      const reorderAllowed = canReorderSavedTabs(availability);
      clear(reorderNoteHost);
      if (reorderNotice !== null && outcome.totalCount > 0) {
        reorderNoteHost.appendChild(
          el('p', { className: 'view-note reorder-note', role: 'status', text: reorderNotice }),
        );
      }

      clear(resultsHost);
      const emptyKind = classifySavedEmptyState({
        totalCount: outcome.totalCount,
        matchCount: outcome.matchCount,
        isCategoryView: !isAll,
        categoryTabCount,
        narrowed: outcome.narrowed,
      });
      if (emptyKind === 'library') {
        resultsHost.appendChild(
          createEmptyPanel(
            '还没有保存的 Tab，去 Popup 保存当前窗口。',
            '点击浏览器工具栏的 CubbyTab 图标，在 Popup 中勾选或全选当前窗口标签页后保存。',
          ),
        );
        return;
      }
      if (emptyKind === 'category') {
        if (fixedCategory) {
          const hint =
            categoryHint !== null && categoryHint.categoryId === fixedCategory.id
              ? categoryHint.message
              : '';
          if (hint !== '') {
            resultsHost.appendChild(
              el('p', { className: 'view-note', role: 'status', text: hint }),
            );
          }
        }
        resultsHost.appendChild(createEmptyPanel('该分类还没有保存的 Tab。'));
        return;
      }
      if (emptyKind === 'no-match') {
        resultsHost.appendChild(createNoMatchPanel());
        return;
      }

      resultsHost.appendChild(createListHeader(!isAll));

      if (isAll) {
        for (const groupCategory of sortCategoriesForSidebar(state.categories)) {
          const tabs = outcome.tabs.filter((tab) => tab.categoryId === groupCategory.id);
          if (tabs.length === 0) {
            continue;
          }
          const group = el('section', { className: 'saved-group' });
          const groupLink = el(
            'a',
            { className: 'saved-group-link', attrs: { href: categoryHash(groupCategory.id) } },
            el('span', { text: groupCategory.name }),
            el('span', { className: 'count-badge', text: String(tabs.length) }),
          );
          group.appendChild(el('div', { className: 'saved-group-header' }, groupLink));
          const list = el('ul', { className: 'saved-tab-list' });
          for (const tab of tabs) {
            list.appendChild(createTabRow(tab, state));
          }
          group.appendChild(list);
          resultsHost.appendChild(group);
        }
        return;
      }

      if (!fixedCategory) {
        return;
      }
      const list = el('ul', { className: 'saved-tab-list saved-tab-list-reorder' });
      for (const tab of outcome.tabs) {
        const reorderContext: RowReorderContext = {
          categoryId: fixedCategory.id,
          orderedIds,
          orderedTabs,
          index: orderedIds.indexOf(tab.id),
          allowed: reorderAllowed,
          disabledReason: reorderNotice,
        };
        list.appendChild(createTabRow(tab, state, reorderContext));
      }
      resultsHost.appendChild(list);
    };
    refreshResults();
  }

  function captureFocus(container: HTMLElement): FocusSnapshot {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !container.contains(active)) {
      return { filterKey: null, rowTabId: null };
    }
    const filterKey = active.getAttribute('data-filter-focus');
    const row = active.closest<HTMLElement>('[data-tab-focus-row]');
    return {
      filterKey,
      rowTabId: row?.getAttribute('data-tab-focus-row') ?? null,
    };
  }

  function restoreFocus(container: HTMLElement, snapshot: FocusSnapshot): void {
    const rowTabId = pendingRowFocusId ?? snapshot.rowTabId;
    pendingRowFocusId = null;
    if (snapshot.filterKey !== null) {
      const candidates = container.querySelectorAll<HTMLElement>('[data-filter-focus]');
      for (const candidate of candidates) {
        if (candidate.getAttribute('data-filter-focus') === snapshot.filterKey) {
          candidate.focus();
          if (candidate instanceof HTMLInputElement && candidate.type === 'search') {
            const end = candidate.value.length;
            candidate.setSelectionRange(end, end);
          }
          return;
        }
      }
    }
    if (rowTabId === null) {
      return;
    }
    const rowButtons = container.querySelectorAll<HTMLElement>('[data-tab-focus-id]');
    for (const candidate of rowButtons) {
      if (candidate.getAttribute('data-tab-focus-id') === rowTabId) {
        candidate.focus();
        return;
      }
    }
  }

  return {
    render(container, state, route) {
      const focusSnapshot = captureFocus(container);
      closeActiveActionMenu();
      resetDragState();
      const routeKey = savedRouteKey(route);
      if (routeKey !== lastRouteKey) {
        resetFilters();
        selectedTabIds.clear();
        if (route.kind === 'all' && route.tagId !== undefined) {
          selectedTagIds = [route.tagId];
        }
        lastRouteKey = routeKey;
        container.scrollTop = 0;
      }
      keywordFilter = typeof keywordFilter === 'string' ? keywordFilter : '';
      selectedTagIds = sanitizeSelectedTagIds(state.tags, selectedTagIds);
      if (
        allCategoryFilterId !== null &&
        !state.categories.some((item) => item.id === allCategoryFilterId)
      ) {
        allCategoryFilterId = null;
      }
      lastState = state;
      lastRoute = route;
      clear(container);
      const view = el('div', { className: 'view saved-view' });
      renderSavedView(view, state, route, container);
      container.appendChild(view);
      restoreFocus(container, focusSnapshot);
    },
    openCreateCategoryDialog,
  };
}
