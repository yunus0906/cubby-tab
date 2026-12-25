import type {
  LibraryState,
  MoveSummary,
  SkipCounts,
  SkipReason,
  TabCandidate,
  TabRecord,
} from '../types/index';
import { createEmptySkipCounts } from '../types/index';
import { DEFAULT_CATEGORY_ID } from '../utils/id';
import { CodedError } from './errors';
import type { BrowserTab } from './ports';
import { classifyUrl, isHttpUrlString, normalizeUrl } from './url';

export interface RuleMatchInput {
  title: string;
  url: string;
  rawUrl: string;
  hostname: string;
}

export interface RuleMatchResult {
  targetCategoryId: string;
  addTagIds: string[];
}

export type RuleMatcher = (input: RuleMatchInput) => RuleMatchResult | null;

export interface ApplySaveOptions {
  candidates: readonly TabCandidate[];
  targetCategoryId: string;
  now: number;
  newId: () => string;
  ruleMatcher?: RuleMatcher;
}

export type SaveOutcomeStatus = 'added' | 'merged' | 'skipped';

export interface SaveOutcome {
  sourceTabId: number;
  status: SaveOutcomeStatus;
  skipReason: SkipReason | null;
}

export interface SaveBaseSummary {
  newCount: number;
  mergedCount: number;
  autoRoutedCount: number;
  skipped: SkipCounts;
}

export interface ApplySaveResult {
  state: LibraryState;
  changed: boolean;
  summary: SaveBaseSummary;
  outcomes: SaveOutcome[];
}

export function canonicalTagIds(tagIds: readonly string[]): string[] {
  return Array.from(new Set(tagIds)).sort();
}

export function mergeTagIds(
  current: readonly string[],
  added: readonly string[],
): { tagIds: string[]; changed: boolean } {
  const before = canonicalTagIds(current);
  const merged = canonicalTagIds([...current, ...added]);
  const changed = merged.length !== before.length || merged.some((id, index) => id !== before[index]);
  return { tagIds: merged, changed };
}

function tabKey(categoryId: string, normalizedUrl: string): string {
  return `${categoryId}\u0000${normalizedUrl}`;
}

function compactCategory(next: LibraryState, categoryId: string): void {
  const members = next.tabs
    .filter((tab) => tab.categoryId === categoryId)
    .sort((a, b) => a.order - b.order);
  members.forEach((tab, index) => {
    tab.order = index;
  });
}

export function applySave(state: LibraryState, options: ApplySaveOptions): ApplySaveResult {
  const next = structuredClone(state);
  const categoryIds = new Set(next.categories.map((category) => category.id));
  if (!categoryIds.has(options.targetCategoryId)) {
    throw new CodedError('NOT_FOUND', '目标分类不存在');
  }
  const availableTagIds = new Set(next.tags.map((tag) => tag.id));

  const index = new Map<string, TabRecord>();
  const counts = new Map<string, number>();
  for (const tab of next.tabs) {
    const normalized = normalizeUrl(tab.url);
    if (normalized !== null) {
      index.set(tabKey(tab.categoryId, normalized), tab);
    }
    counts.set(tab.categoryId, (counts.get(tab.categoryId) ?? 0) + 1);
  }

  const summary: SaveBaseSummary = {
    newCount: 0,
    mergedCount: 0,
    autoRoutedCount: 0,
    skipped: createEmptySkipCounts(),
  };
  const outcomes: SaveOutcome[] = [];
  let changed = false;

  for (const candidate of options.candidates) {
    const validation = classifyUrl(candidate.url);
    if (!validation.ok) {
      summary.skipped[validation.reason] += 1;
      outcomes.push({ sourceTabId: candidate.sourceTabId, status: 'skipped', skipReason: validation.reason });
      continue;
    }
    const rawUrl = validation.url;
    const trimmedTitle = typeof candidate.title === 'string' ? candidate.title.trim() : '';
    const title = trimmedTitle !== '' ? trimmedTitle : rawUrl;
    const favIconUrl =
      typeof candidate.favIconUrl === 'string' && isHttpUrlString(candidate.favIconUrl)
        ? candidate.favIconUrl
        : null;

    let finalCategoryId = options.targetCategoryId;
    let addedTagIds: string[] = [];
    if (finalCategoryId === DEFAULT_CATEGORY_ID && options.ruleMatcher) {
      const match = options.ruleMatcher({
        title,
        url: validation.normalized,
        rawUrl,
        hostname: validation.hostname,
      });
      if (match) {
        if (!categoryIds.has(match.targetCategoryId)) {
          throw new CodedError('INVALID_STATE', '自动规则目标分类不存在');
        }
        for (const tagId of match.addTagIds) {
          if (!availableTagIds.has(tagId)) {
            throw new CodedError('INVALID_STATE', '自动规则引用了不存在的标签');
          }
        }
        finalCategoryId = match.targetCategoryId;
        addedTagIds = match.addTagIds;
        summary.autoRoutedCount += 1;
      }
    }

    const key = tabKey(finalCategoryId, validation.normalized);
    const existing = index.get(key);
    if (existing) {
      summary.mergedCount += 1;
      const merged = mergeTagIds(existing.tagIds, addedTagIds);
      if (merged.changed) {
        existing.tagIds = merged.tagIds;
        changed = true;
      }
      outcomes.push({ sourceTabId: candidate.sourceTabId, status: 'merged', skipReason: null });
      continue;
    }

    const order = counts.get(finalCategoryId) ?? 0;
    const record: TabRecord = {
      id: options.newId(),
      title,
      url: rawUrl,
      favIconUrl,
      categoryId: finalCategoryId,
      tagIds: canonicalTagIds(addedTagIds),
      order,
      createdAt: options.now,
    };
    next.tabs.push(record);
    index.set(key, record);
    counts.set(finalCategoryId, order + 1);
    summary.newCount += 1;
    changed = true;
    outcomes.push({ sourceTabId: candidate.sourceTabId, status: 'added', skipReason: null });
  }

  return { state: next, changed, summary, outcomes };
}

export interface ClosePlan {
  toClose: number[];
  kept: number[];
}

export function computeClosePlan(
  eligibleIds: readonly number[],
  windowTabs: readonly BrowserTab[],
): ClosePlan {
  const uniqueEligible = Array.from(new Set(eligibleIds));
  const sorted = windowTabs.slice().sort((a, b) => a.index - b.index);
  const nonPinned = sorted.filter((tab) => !tab.pinned);
  let protectedId: number | null = null;
  const activeNonPinned = nonPinned.find((tab) => tab.active);
  if (activeNonPinned) {
    protectedId = activeNonPinned.id;
  } else if (nonPinned.length > 0) {
    protectedId = nonPinned[0].id;
  }

  const eligibleSet = new Set(uniqueEligible);
  const toClose: number[] = [];
  for (const tab of sorted) {
    if (!eligibleSet.has(tab.id)) {
      continue;
    }
    if (tab.active || tab.pinned) {
      continue;
    }
    if (tab.id === protectedId) {
      continue;
    }
    toClose.push(tab.id);
  }
  const toCloseSet = new Set(toClose);
  const kept = uniqueEligible.filter((id) => !toCloseSet.has(id));
  return { toClose, kept };
}

export interface MoveTabsOptions {
  tabIds: readonly string[];
  targetCategoryId: string;
}

export interface ApplyMoveResult {
  state: LibraryState;
  changed: boolean;
  summary: MoveSummary;
}

export function applyMove(state: LibraryState, options: MoveTabsOptions): ApplyMoveResult {
  if (!state.categories.some((category) => category.id === options.targetCategoryId)) {
    throw new CodedError('NOT_FOUND', '目标分类不存在');
  }
  const next = structuredClone(state);
  let movedCount = 0;
  let mergedCount = 0;
  let skippedCount = 0;
  let changed = false;

  for (const tabId of options.tabIds) {
    const source = next.tabs.find((tab) => tab.id === tabId);
    if (!source) {
      skippedCount += 1;
      continue;
    }
    if (source.categoryId === options.targetCategoryId) {
      skippedCount += 1;
      continue;
    }
    const sourceCategoryId = source.categoryId;
    const targetTabs = next.tabs
      .filter((tab) => tab.categoryId === options.targetCategoryId)
      .sort((a, b) => a.order - b.order);
    const normalized = normalizeUrl(source.url);
    const existing =
      normalized === null
        ? undefined
        : targetTabs.find((tab) => normalizeUrl(tab.url) === normalized);
    if (existing) {
      existing.tagIds = mergeTagIds(existing.tagIds, source.tagIds).tagIds;
      next.tabs = next.tabs.filter((tab) => tab.id !== source.id);
      compactCategory(next, sourceCategoryId);
      mergedCount += 1;
    } else {
      source.categoryId = options.targetCategoryId;
      source.order = targetTabs.length;
      compactCategory(next, sourceCategoryId);
      movedCount += 1;
    }
    changed = true;
  }

  const summary: MoveSummary = { movedCount, mergedCount, skippedCount };
  if (!changed) {
    return { state, changed: false, summary };
  }
  return { state: next, changed: true, summary };
}

export interface ReorderOutcome {
  order: string[];
  changed: boolean;
}

export function computeReorder(
  orderedIds: readonly string[],
  tabId: string,
  toIndex: number,
): ReorderOutcome {
  if (typeof toIndex !== 'number' || !Number.isSafeInteger(toIndex)) {
    throw new CodedError('INVALID_INPUT', '目标位置无效');
  }
  const fromIndex = orderedIds.indexOf(tabId);
  if (fromIndex === -1) {
    throw new CodedError('NOT_FOUND', '待排序的 Tab 不存在');
  }
  const order = orderedIds.slice();
  const target = Math.min(Math.max(toIndex, 0), order.length - 1);
  if (target === fromIndex) {
    return { order, changed: false };
  }
  const [item] = order.splice(fromIndex, 1);
  if (item !== undefined) {
    order.splice(target, 0, item);
  }
  return { order, changed: true };
}

export type DropPlacement = 'before' | 'after';

export function computeDropTargetIndex(
  orderedIds: readonly string[],
  draggedId: string,
  targetId: string,
  placement: DropPlacement,
): number | null {
  if (placement !== 'before' && placement !== 'after') {
    throw new CodedError('INVALID_INPUT', '放置位置无效');
  }
  const sourceIndex = orderedIds.indexOf(draggedId);
  if (sourceIndex === -1) {
    return null;
  }
  const targetIndex = orderedIds.indexOf(targetId);
  if (targetIndex === -1) {
    return null;
  }
  if (sourceIndex === targetIndex) {
    return sourceIndex;
  }
  const base = placement === 'before' ? targetIndex : targetIndex + 1;
  return base - (sourceIndex < targetIndex ? 1 : 0);
}

export interface ApplyReorderOptions {
  categoryId: string;
  tabId: string;
  toIndex: number;
}

export interface ApplyReorderResult {
  state: LibraryState;
  changed: boolean;
}

export function applyReorder(state: LibraryState, options: ApplyReorderOptions): ApplyReorderResult {
  if (!state.categories.some((category) => category.id === options.categoryId)) {
    throw new CodedError('NOT_FOUND', '分类不存在');
  }
  const categoryTabs = state.tabs
    .filter((tab) => tab.categoryId === options.categoryId)
    .sort((a, b) => a.order - b.order);
  if (!categoryTabs.some((tab) => tab.id === options.tabId)) {
    throw new CodedError('NOT_FOUND', '待排序的 Tab 不存在');
  }
  const result = computeReorder(
    categoryTabs.map((tab) => tab.id),
    options.tabId,
    options.toIndex,
  );
  if (!result.changed) {
    return { state, changed: false };
  }
  const next = structuredClone(state);
  const byId = new Map(
    next.tabs.filter((tab) => tab.categoryId === options.categoryId).map((tab) => [tab.id, tab]),
  );
  result.order.forEach((id, index) => {
    const tab = byId.get(id);
    if (tab) {
      tab.order = index;
    }
  });
  return { state: next, changed: true };
}
