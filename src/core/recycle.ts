import type {
  AutoRule,
  CategorySnapshot,
  ClearRecycleSummary,
  DeleteSummary,
  LibraryState,
  PurgeSummary,
  RecycleBinItem,
  RestoreCategorySummary,
  RestoreSummary,
  RestoreTabSummary,
  TabRecord,
} from '../types/index';
import { DEFAULT_CATEGORY_ID, DEFAULT_CATEGORY_NAME } from '../utils/id';
import { CodedError } from './errors';
import { canonicalTagIds, mergeTagIds } from './tab';
import { normalizeUrl } from './url';

function compactCategoryTabs(next: LibraryState, categoryId: string): void {
  const members = next.tabs
    .filter((tab) => tab.categoryId === categoryId)
    .sort((a, b) => a.order - b.order);
  members.forEach((tab, index) => {
    tab.order = index;
  });
}

export interface DeleteTabsOptions {
  tabIds: readonly string[];
  now: number;
  newId: () => string;
}

export interface DeleteTabsOutcome {
  state: LibraryState;
  changed: boolean;
  summary: DeleteSummary;
}

export function deleteTabs(state: LibraryState, options: DeleteTabsOptions): DeleteTabsOutcome {
  const next = structuredClone(state);
  let deletedCount = 0;
  let skippedCount = 0;
  let changed = false;

  for (const tabId of options.tabIds) {
    const index = next.tabs.findIndex((tab) => tab.id === tabId);
    if (index === -1) {
      skippedCount += 1;
      continue;
    }
    const tab = next.tabs[index];
    if (!tab) {
      skippedCount += 1;
      continue;
    }
    const snapshot = structuredClone(tab);
    next.tabs.splice(index, 1);
    const item: RecycleBinItem = {
      id: options.newId(),
      type: 'tab',
      originalId: tab.id,
      deletedAt: options.now,
      originalCategoryId: tab.categoryId,
      snapshot,
    };
    next.recycleBin.push(item);
    compactCategoryTabs(next, tab.categoryId);
    deletedCount += 1;
    changed = true;
  }

  const summary: DeleteSummary = { deletedCount, skippedCount };
  if (!changed) {
    return { state, changed: false, summary };
  }
  return { state: next, changed: true, summary };
}

export interface RestoreRecycleOptions {
  itemId: string;
  now: number;
  newId: () => string;
}

export interface RestoreRecycleOutcome {
  state: LibraryState;
  changed: boolean;
  summary: RestoreSummary;
}

function ensureTagsExist(tagIds: readonly string[], available: ReadonlySet<string>): void {
  for (const tagId of tagIds) {
    if (!available.has(tagId)) {
      throw new CodedError('INVALID_STATE', '快照引用了不存在的标签');
    }
  }
}

function restoreTabItem(
  state: LibraryState,
  item: RecycleBinItem,
  options: RestoreRecycleOptions,
): RestoreRecycleOutcome {
  const snapshot = item.snapshot as TabRecord;
  if (
    typeof snapshot !== 'object' ||
    snapshot === null ||
    typeof snapshot.url !== 'string' ||
    typeof snapshot.id !== 'string' ||
    typeof snapshot.title !== 'string' ||
    !Array.isArray(snapshot.tagIds)
  ) {
    throw new CodedError('INVALID_STATE', 'Tab 快照无效');
  }
  const next = structuredClone(state);
  const availableTags = new Set(next.tags.map((tag) => tag.id));
  ensureTagsExist(snapshot.tagIds, availableTags);

  const originalCategoryId = item.originalCategoryId ?? snapshot.categoryId;
  const originalStillActive = next.categories.some(
    (category) => category.id === originalCategoryId,
  );
  const targetCategoryId = originalStillActive ? originalCategoryId : DEFAULT_CATEGORY_ID;
  if (!next.categories.some((category) => category.id === targetCategoryId)) {
    throw new CodedError('INVALID_STATE', '目标分类不存在');
  }

  const normalized = normalizeUrl(snapshot.url);
  const targetTabs = next.tabs
    .filter((tab) => tab.categoryId === targetCategoryId)
    .sort((a, b) => a.order - b.order);
  const existing =
    normalized === null
      ? undefined
      : targetTabs.find((tab) => normalizeUrl(tab.url) === normalized);

  let summary: RestoreTabSummary;
  if (existing) {
    const merged = mergeTagIds(existing.tagIds, snapshot.tagIds);
    existing.tagIds = merged.tagIds;
    summary = {
      kind: 'tab',
      action: 'merged',
      targetCategoryId,
      idRemapped: false,
      tagsMerged: merged.changed,
    };
  } else {
    const usedTabIds = new Set(next.tabs.map((tab) => tab.id));
    const idRemapped = usedTabIds.has(snapshot.id);
    const tabId = idRemapped ? options.newId() : snapshot.id;
    let order: number;
    if (originalStillActive) {
      const insertIndex = Math.min(Math.max(snapshot.order, 0), targetTabs.length);
      for (const tab of targetTabs) {
        if (tab.order >= insertIndex) {
          tab.order += 1;
        }
      }
      order = insertIndex;
    } else {
      order = targetTabs.length;
    }
    const record: TabRecord = {
      id: tabId,
      title: snapshot.title,
      url: snapshot.url,
      favIconUrl: snapshot.favIconUrl,
      categoryId: targetCategoryId,
      tagIds: canonicalTagIds(snapshot.tagIds),
      order,
      createdAt: snapshot.createdAt,
    };
    next.tabs.push(record);
    summary = {
      kind: 'tab',
      action: 'restored',
      targetCategoryId,
      idRemapped,
      tagsMerged: false,
    };
  }

  next.recycleBin = next.recycleBin.filter((entry) => entry.id !== item.id);
  return { state: next, changed: true, summary };
}

function isCategorySnapshot(value: unknown): value is CategorySnapshot {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.category === 'object' &&
    obj.category !== null &&
    Array.isArray(obj.tabs) &&
    Array.isArray(obj.rules)
  );
}

function restoreCategoryItem(
  state: LibraryState,
  item: RecycleBinItem,
  options: RestoreRecycleOptions,
): RestoreRecycleOutcome {
  if (!isCategorySnapshot(item.snapshot)) {
    throw new CodedError('INVALID_STATE', '分类快照无效');
  }
  const snapshot = item.snapshot;
  const snapshotCategory = snapshot.category;
  if (
    typeof snapshotCategory.id !== 'string' ||
    snapshotCategory.id.trim() === '' ||
    typeof snapshotCategory.name !== 'string' ||
    snapshotCategory.name.trim() === ''
  ) {
    throw new CodedError('INVALID_STATE', '分类快照无效');
  }
  if (
    snapshotCategory.id === DEFAULT_CATEGORY_ID ||
    snapshotCategory.name.trim().toLowerCase() === DEFAULT_CATEGORY_NAME.toLowerCase()
  ) {
    throw new CodedError('INVALID_STATE', '默认分类不能从回收站恢复');
  }

  const next = structuredClone(state);
  const availableTags = new Set(next.tags.map((tag) => tag.id));
  for (const tab of snapshot.tabs) {
    if (tab.categoryId !== snapshotCategory.id) {
      throw new CodedError('INVALID_STATE', '分类快照中的 Tab 归属无效');
    }
    ensureTagsExist(tab.tagIds, availableTags);
  }
  for (const rule of snapshot.rules) {
    if (rule.targetCategoryId !== snapshotCategory.id) {
      throw new CodedError('INVALID_STATE', '分类快照中的规则目标无效');
    }
    ensureTagsExist(rule.addTagIds, availableTags);
  }

  const idRemapped = next.categories.some((category) => category.id === snapshotCategory.id);
  const newCategoryId = idRemapped ? options.newId() : snapshotCategory.id;

  const nameKeys = new Set(next.categories.map((category) => category.name.trim().toLowerCase()));
  const baseName = snapshotCategory.name;
  let name = baseName;
  let nameSuffixed = false;
  if (nameKeys.has(baseName.trim().toLowerCase())) {
    let candidate = `${baseName}（已恢复）`;
    let suffix = 2;
    while (nameKeys.has(candidate.trim().toLowerCase())) {
      candidate = `${baseName}（已恢复 ${suffix}）`;
      suffix += 1;
    }
    name = candidate;
    nameSuffixed = true;
  }
  next.categories.push({
    id: newCategoryId,
    name,
    createdAt: snapshotCategory.createdAt,
    updatedAt: options.now,
  });

  const usedRuleIds = new Set(next.rules.map((rule) => rule.id));
  const sortedRules = snapshot.rules.slice().sort((a, b) => a.order - b.order);
  const restoredRules: AutoRule[] = [];
  for (const rule of sortedRules) {
    let ruleId = rule.id;
    if (usedRuleIds.has(ruleId)) {
      ruleId = options.newId();
    }
    usedRuleIds.add(ruleId);
    restoredRules.push({
      id: ruleId,
      name: rule.name,
      enabled: rule.enabled,
      matchField: rule.matchField,
      pattern: rule.pattern,
      targetCategoryId: newCategoryId,
      addTagIds: canonicalTagIds(rule.addTagIds),
      order: 0,
      createdAt: rule.createdAt,
      updatedAt: rule.updatedAt,
    });
  }
  const existingRules = next.rules.slice().sort((a, b) => a.order - b.order);
  next.rules = [...existingRules, ...restoredRules];
  next.rules.forEach((rule, index) => {
    rule.order = index;
  });

  const usedTabIds = new Set(next.tabs.map((tab) => tab.id));
  const newCategoryTabs = next.tabs
    .filter((tab) => tab.categoryId === newCategoryId)
    .sort((a, b) => a.order - b.order);
  const sortedTabs = snapshot.tabs.slice().sort((a, b) => a.order - b.order);
  let tabsAdded = 0;
  let tabsMerged = 0;
  for (const tab of sortedTabs) {
    const normalized = normalizeUrl(tab.url);
    const existing =
      normalized === null
        ? undefined
        : newCategoryTabs.find((entry) => normalizeUrl(entry.url) === normalized);
    if (existing) {
      existing.tagIds = mergeTagIds(existing.tagIds, tab.tagIds).tagIds;
      tabsMerged += 1;
      continue;
    }
    let tabId = tab.id;
    if (usedTabIds.has(tabId)) {
      tabId = options.newId();
    }
    usedTabIds.add(tabId);
    const record: TabRecord = {
      id: tabId,
      title: tab.title,
      url: tab.url,
      favIconUrl: tab.favIconUrl,
      categoryId: newCategoryId,
      tagIds: canonicalTagIds(tab.tagIds),
      order: newCategoryTabs.length,
      createdAt: tab.createdAt,
    };
    next.tabs.push(record);
    newCategoryTabs.push(record);
    tabsAdded += 1;
  }

  next.recycleBin = next.recycleBin.filter((entry) => entry.id !== item.id);
  const summary: RestoreCategorySummary = {
    kind: 'category',
    newCategoryId,
    name,
    nameSuffixed,
    idRemapped,
    tabsAdded,
    tabsMerged,
    rulesRestored: restoredRules.length,
  };
  return { state: next, changed: true, summary };
}

export function restoreRecycleItem(
  state: LibraryState,
  options: RestoreRecycleOptions,
): RestoreRecycleOutcome {
  const item = state.recycleBin.find((entry) => entry.id === options.itemId);
  if (!item) {
    throw new CodedError('NOT_FOUND', '回收站项不存在');
  }
  if (item.type === 'tab') {
    return restoreTabItem(state, item, options);
  }
  return restoreCategoryItem(state, item, options);
}

export interface PurgeRecycleOutcome {
  state: LibraryState;
  changed: boolean;
  summary: PurgeSummary;
}

export function purgeRecycleItem(
  state: LibraryState,
  options: { itemId: string },
): PurgeRecycleOutcome {
  if (!state.recycleBin.some((entry) => entry.id === options.itemId)) {
    throw new CodedError('NOT_FOUND', '回收站项不存在');
  }
  const next = structuredClone(state);
  next.recycleBin = next.recycleBin.filter((entry) => entry.id !== options.itemId);
  return { state: next, changed: true, summary: { purgedCount: 1 } };
}

export interface ClearRecycleOutcome {
  state: LibraryState;
  changed: boolean;
  summary: ClearRecycleSummary;
}

export function clearRecycle(state: LibraryState): ClearRecycleOutcome {
  const clearedCount = state.recycleBin.length;
  if (clearedCount === 0) {
    return { state, changed: false, summary: { clearedCount: 0 } };
  }
  const next = structuredClone(state);
  next.recycleBin = [];
  return { state: next, changed: true, summary: { clearedCount } };
}
