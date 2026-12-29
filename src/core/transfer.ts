import type {
  AutoRule,
  BackupData,
  Category,
  CategorySnapshot,
  ImportSummary,
  LibraryState,
  RecycleBinItem,
  TabRecord,
} from '../types/index';
import { DATA_VERSION, DEFAULT_CATEGORY_ID } from '../utils/id';
import { CodedError, isCodedError } from './errors';
import { sortRules } from './rules';
import { validateBackupData, validateLibraryState } from './schema';
import { canonicalTagIds } from './tab';
import { normalizePattern, normalizeUrl } from './url';

function compareIds(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

function nameKey(name: string): string {
  return name.trim().toLowerCase();
}

function compareCategoriesForExport(left: Category, right: Category): number {
  if (left.id === DEFAULT_CATEGORY_ID && right.id !== DEFAULT_CATEGORY_ID) {
    return -1;
  }
  if (right.id === DEFAULT_CATEGORY_ID && left.id !== DEFAULT_CATEGORY_ID) {
    return 1;
  }
  if (left.createdAt !== right.createdAt) {
    return left.createdAt - right.createdAt;
  }
  return compareIds(left.id, right.id);
}

function cloneRecycleItemForExport(item: RecycleBinItem): RecycleBinItem {
  const cloned = structuredClone(item);
  if (cloned.type === 'category') {
    const snapshot = cloned.snapshot as CategorySnapshot;
    snapshot.tabs = snapshot.tabs
      .slice()
      .sort((left, right) => left.order - right.order || compareIds(left.id, right.id))
      .map((tab) => structuredClone(tab));
    snapshot.rules = snapshot.rules
      .slice()
      .sort((left, right) => left.order - right.order || compareIds(left.id, right.id))
      .map((rule) => structuredClone(rule));
  }
  return cloned;
}

export function buildBackup(state: LibraryState, now: number): BackupData {
  const sortedCategories = state.categories.slice().sort(compareCategoriesForExport);
  const categoryRank = new Map<string, number>();
  sortedCategories.forEach((category, index) => {
    categoryRank.set(category.id, index);
  });
  const tabs = state.tabs
    .slice()
    .sort((left, right) => {
      const rankLeft = categoryRank.get(left.categoryId) ?? Number.MAX_SAFE_INTEGER;
      const rankRight = categoryRank.get(right.categoryId) ?? Number.MAX_SAFE_INTEGER;
      if (rankLeft !== rankRight) {
        return rankLeft - rankRight;
      }
      if (left.order !== right.order) {
        return left.order - right.order;
      }
      return compareIds(left.id, right.id);
    })
    .map((tab) => structuredClone(tab));
  const tags = state.tags
    .slice()
    .sort((left, right) => left.createdAt - right.createdAt || compareIds(left.id, right.id))
    .map((tag) => structuredClone(tag));
  const rules = state.rules
    .slice()
    .sort((left, right) => left.order - right.order || compareIds(left.id, right.id))
    .map((rule) => structuredClone(rule));
  const recycleBin = state.recycleBin
    .slice()
    .sort((left, right) => {
      if (left.deletedAt !== right.deletedAt) {
        return right.deletedAt - left.deletedAt;
      }
      return compareIds(left.id, right.id);
    })
    .map((item) => cloneRecycleItemForExport(item));
  return {
    version: state.version,
    exportedAt: now,
    categories: sortedCategories.map((category) => structuredClone(category)),
    tabs,
    tags,
    rules,
    recycleBin,
  };
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

export function formatBackupFilename(timestamp: number): string {
  const date = new Date(timestamp);
  const datePart = `${String(date.getFullYear()).padStart(4, '0')}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`;
  const timePart = `${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`;
  return `cubbytab-backup-${datePart}-${timePart}.json`;
}

export function parseBackupJson(json: unknown): BackupData {
  if (typeof json !== 'string') {
    throw new CodedError('INVALID_INPUT', '导入文件内容无效');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new CodedError('INVALID_INPUT', 'JSON 格式错误');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new CodedError('INVALID_INPUT', '备份文件顶层必须为对象');
  }
  const root = parsed as Record<string, unknown>;
  if (!Object.prototype.hasOwnProperty.call(root, 'version')) {
    throw new CodedError('INVALID_INPUT', '备份版本缺失或不是整数');
  }
  const version = root.version;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    throw new CodedError('INVALID_INPUT', '备份版本缺失或不是整数');
  }
  if (version > DATA_VERSION) {
    throw new CodedError('VERSION_UNSUPPORTED', '备份版本高于当前支持版本');
  }
  if (version !== DATA_VERSION) {
    throw new CodedError('VERSION_UNSUPPORTED', `不支持的备份版本 ${version}`);
  }
  return validateBackupData(parsed);
}

export interface MergeImportContext {
  newId: () => string;
  now: number;
}

export interface MergeImportResult {
  state: LibraryState;
  summary: ImportSummary;
}

export function createEmptyImportSummary(): ImportSummary {
  return {
    added: { categories: 0, tags: 0, rules: 0, tabs: 0, recycleItems: 0 },
    merged: { categories: 0, tags: 0, rules: 0, tabs: 0 },
    skipped: { recycleItems: 0 },
    totalAdded: 0,
    totalMerged: 0,
    totalSkipped: 0,
  };
}

function ensureUniqueCategoryName(base: string, usedNames: Set<string>): string {
  const firstKey = nameKey(base);
  if (!usedNames.has(firstKey)) {
    usedNames.add(firstKey);
    return base;
  }
  let candidate = `${base}（导入）`;
  if (!usedNames.has(nameKey(candidate))) {
    usedNames.add(nameKey(candidate));
    return candidate;
  }
  let suffix = 2;
  while (true) {
    candidate = `${base}（导入 ${suffix}）`;
    const key = nameKey(candidate);
    if (!usedNames.has(key)) {
      usedNames.add(key);
      return candidate;
    }
    suffix += 1;
  }
}

function resolveCategoryId(categoryMap: Map<string, string>, importedId: string): string {
  const mapped = categoryMap.get(importedId);
  if (mapped === undefined) {
    throw new CodedError('INVALID_INPUT', '备份引用了不存在的分类');
  }
  return mapped;
}

function mapTagIds(tagMap: Map<string, string>, importedIds: readonly string[]): string[] {
  const mapped: string[] = [];
  for (const importedId of importedIds) {
    const localId = tagMap.get(importedId);
    if (localId === undefined) {
      throw new CodedError('INVALID_INPUT', '备份引用了不存在的 Tag');
    }
    mapped.push(localId);
  }
  return canonicalTagIds(mapped);
}

function normalizeRulePatternForMerge(rule: Pick<AutoRule, 'matchField' | 'pattern'>): string {
  const normalized = normalizePattern(rule.matchField, rule.pattern);
  if (normalized === null) {
    throw new CodedError('INVALID_INPUT', '备份规则匹配模式无效');
  }
  return normalized;
}

function sameIdSet(left: readonly string[], right: readonly string[]): boolean {
  const a = canonicalTagIds(left);
  const b = canonicalTagIds(right);
  if (a.length !== b.length) {
    return false;
  }
  return a.every((value, index) => value === b[index]);
}

function ruleDefinitionsEqual(left: AutoRule, right: AutoRule): boolean {
  if (left.matchField !== right.matchField) {
    return false;
  }
  if (left.targetCategoryId !== right.targetCategoryId) {
    return false;
  }
  const leftPattern = normalizePattern(left.matchField, left.pattern);
  const rightPattern = normalizePattern(right.matchField, right.pattern);
  if (leftPattern === null || rightPattern === null || leftPattern !== rightPattern) {
    return false;
  }
  return sameIdSet(left.addTagIds, right.addTagIds);
}

function compactTabOrders(state: LibraryState): void {
  const byCategory = new Map<string, TabRecord[]>();
  for (const tab of state.tabs) {
    const members = byCategory.get(tab.categoryId);
    if (members) {
      members.push(tab);
    } else {
      byCategory.set(tab.categoryId, [tab]);
    }
  }
  for (const members of byCategory.values()) {
    members.sort((left, right) => left.order - right.order || compareIds(left.id, right.id));
    members.forEach((tab, index) => {
      tab.order = index;
    });
  }
}

export function mergeImport(
  local: LibraryState,
  backup: BackupData,
  ctx: MergeImportContext,
): MergeImportResult {
  const next = structuredClone(local);
  const summary = createEmptyImportSummary();

  // (1) 分类
  const categoryMap = new Map<string, string>();
  const usedCategoryNames = new Set(next.categories.map((category) => nameKey(category.name)));
  for (const imported of backup.categories) {
    if (imported.id === DEFAULT_CATEGORY_ID) {
      categoryMap.set(DEFAULT_CATEGORY_ID, DEFAULT_CATEGORY_ID);
      summary.merged.categories += 1;
      continue;
    }
    const sameId = next.categories.find((category) => category.id === imported.id);
    if (sameId) {
      if (nameKey(sameId.name) === nameKey(imported.name)) {
        categoryMap.set(imported.id, sameId.id);
        summary.merged.categories += 1;
      } else {
        const newCategoryId = ctx.newId();
        const name = ensureUniqueCategoryName(imported.name, usedCategoryNames);
        next.categories.push({
          id: newCategoryId,
          name,
          createdAt: imported.createdAt,
          updatedAt: imported.updatedAt,
        });
        categoryMap.set(imported.id, newCategoryId);
        summary.added.categories += 1;
      }
      continue;
    }
    const name = ensureUniqueCategoryName(imported.name, usedCategoryNames);
    next.categories.push({
      id: imported.id,
      name,
      createdAt: imported.createdAt,
      updatedAt: imported.updatedAt,
    });
    categoryMap.set(imported.id, imported.id);
    summary.added.categories += 1;
  }

  // (2) Tag
  const tagMap = new Map<string, string>();
  for (const imported of backup.tags) {
    const importedKey = nameKey(imported.name);
    const byId = next.tags.find((tag) => tag.id === imported.id);
    const byName = next.tags.find((tag) => nameKey(tag.name) === importedKey);
    if (byId && nameKey(byId.name) === importedKey) {
      tagMap.set(imported.id, byId.id);
      summary.merged.tags += 1;
      continue;
    }
    if (byId) {
      if (byName) {
        tagMap.set(imported.id, byName.id);
        summary.merged.tags += 1;
      } else {
        const newTagId = ctx.newId();
        next.tags.push({
          id: newTagId,
          name: imported.name,
          color: imported.color,
          createdAt: imported.createdAt,
          updatedAt: imported.updatedAt,
        });
        tagMap.set(imported.id, newTagId);
        summary.added.tags += 1;
      }
      continue;
    }
    if (byName) {
      tagMap.set(imported.id, byName.id);
      summary.merged.tags += 1;
    } else {
      next.tags.push({
        id: imported.id,
        name: imported.name,
        color: imported.color,
        createdAt: imported.createdAt,
        updatedAt: imported.updatedAt,
      });
      tagMap.set(imported.id, imported.id);
      summary.added.tags += 1;
    }
  }

  // (3) 自动规则
  const localRules = sortRules(next.rules);
  const addedRules: AutoRule[] = [];
  for (const imported of backup.rules) {
    const mapped: AutoRule = {
      id: imported.id,
      name: imported.name,
      enabled: imported.enabled,
      matchField: imported.matchField,
      pattern: normalizeRulePatternForMerge(imported),
      targetCategoryId: resolveCategoryId(categoryMap, imported.targetCategoryId),
      addTagIds: mapTagIds(tagMap, imported.addTagIds),
      order: 0,
      createdAt: imported.createdAt,
      updatedAt: imported.updatedAt,
    };
    const sameId =
      localRules.find((rule) => rule.id === imported.id) ??
      addedRules.find((rule) => rule.id === imported.id);
    if (sameId) {
      if (ruleDefinitionsEqual(sameId, mapped)) {
        summary.merged.rules += 1;
      } else {
        const newRuleId = ctx.newId();
        addedRules.push({ ...mapped, id: newRuleId });
        summary.added.rules += 1;
      }
      continue;
    }
    addedRules.push(mapped);
    summary.added.rules += 1;
  }
  next.rules = [...localRules, ...addedRules];
  next.rules.forEach((rule, index) => {
    rule.order = index;
  });

  // (4) 活动 Tab
  const usedTabIds = new Set(next.tabs.map((tab) => tab.id));
  const existingByKey = new Map<string, TabRecord>();
  const categoryTabCounts = new Map<string, number>();
  for (const tab of next.tabs) {
    const normalized = normalizeUrl(tab.url);
    if (normalized !== null) {
      existingByKey.set(`${tab.categoryId}\u0000${normalized}`, tab);
    }
    categoryTabCounts.set(tab.categoryId, (categoryTabCounts.get(tab.categoryId) ?? 0) + 1);
  }
  const importedTabsByCategory = new Map<string, TabRecord[]>();
  for (const tab of backup.tabs) {
    const bucket = importedTabsByCategory.get(tab.categoryId);
    if (bucket) {
      bucket.push(tab);
    } else {
      importedTabsByCategory.set(tab.categoryId, [tab]);
    }
  }
  for (const importedCategory of backup.categories) {
    const bucket = importedTabsByCategory.get(importedCategory.id);
    if (!bucket) {
      continue;
    }
    const orderedTabs = bucket.slice().sort((left, right) => left.order - right.order || compareIds(left.id, right.id));
    const targetCategoryId = resolveCategoryId(categoryMap, importedCategory.id);
    for (const imported of orderedTabs) {
      const mappedTagIds = mapTagIds(tagMap, imported.tagIds);
      const url = imported.url.trim();
      const normalized = normalizeUrl(url);
      if (normalized === null) {
        throw new CodedError('INVALID_INPUT', '备份 Tab 链接无效');
      }
      const key = `${targetCategoryId}\u0000${normalized}`;
      const existing = existingByKey.get(key);
      if (existing) {
        existing.tagIds = canonicalTagIds([...existing.tagIds, ...mappedTagIds]);
        summary.merged.tabs += 1;
        continue;
      }
      const tabId = usedTabIds.has(imported.id) ? ctx.newId() : imported.id;
      usedTabIds.add(tabId);
      const order = categoryTabCounts.get(targetCategoryId) ?? 0;
      const record: TabRecord = {
        id: tabId,
        title: imported.title,
        url,
        favIconUrl: imported.favIconUrl,
        categoryId: targetCategoryId,
        tagIds: mappedTagIds,
        order,
        createdAt: imported.createdAt,
      };
      next.tabs.push(record);
      existingByKey.set(key, record);
      categoryTabCounts.set(targetCategoryId, order + 1);
      summary.added.tabs += 1;
    }
  }
  compactTabOrders(next);

  // (5) 回收站
  const usedRecycleIds = new Set(next.recycleBin.map((item) => item.id));
  for (const imported of backup.recycleBin) {
    if (usedRecycleIds.has(imported.id)) {
      summary.skipped.recycleItems += 1;
      continue;
    }
    usedRecycleIds.add(imported.id);
    if (imported.type === 'tab') {
      const snapshot = structuredClone(imported.snapshot) as TabRecord;
      snapshot.tagIds = mapTagIds(tagMap, snapshot.tagIds);
      next.recycleBin.push({
        id: imported.id,
        type: 'tab',
        originalId: imported.originalId,
        deletedAt: imported.deletedAt,
        originalCategoryId: imported.originalCategoryId,
        snapshot,
      });
    } else {
      const snapshot = structuredClone(imported.snapshot) as CategorySnapshot;
      snapshot.tabs = snapshot.tabs.map((tab) => ({
        ...structuredClone(tab),
        tagIds: mapTagIds(tagMap, tab.tagIds),
      }));
      snapshot.rules = snapshot.rules.map((rule) => ({
        ...structuredClone(rule),
        addTagIds: mapTagIds(tagMap, rule.addTagIds),
      }));
      next.recycleBin.push({
        id: imported.id,
        type: 'category',
        originalId: imported.originalId,
        deletedAt: imported.deletedAt,
        snapshot,
      });
    }
    summary.added.recycleItems += 1;
  }

  summary.totalAdded =
    summary.added.categories +
    summary.added.tags +
    summary.added.rules +
    summary.added.tabs +
    summary.added.recycleItems;
  summary.totalMerged =
    summary.merged.categories +
    summary.merged.tags +
    summary.merged.rules +
    summary.merged.tabs;
  summary.totalSkipped = summary.skipped.recycleItems;

  let state: LibraryState;
  try {
    state = validateLibraryState(next);
  } catch (error) {
    const detail = isCodedError(error) ? error.message : '未知错误';
    throw new CodedError('INVALID_STATE', `导入合并结果无效：${detail}`);
  }
  return { state, summary };
}
