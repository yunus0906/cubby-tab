import { CodedError, isCodedError } from '../core/errors';
import {
  createCategory as createCategoryInState,
  deleteCategory as deleteCategoryInState,
  renameCategory as renameCategoryInState,
} from '../core/category';
import type { BrowserPort, BrowserTab, Clock, IdGenerator } from '../core/ports';
import {
  clearRecycle as clearRecycleInState,
  deleteTabs as deleteTabsInState,
  purgeRecycleItem as purgeRecycleItemInState,
  restoreRecycleItem as restoreRecycleItemInState,
} from '../core/recycle';
import {
  assignTags as assignTagsInState,
  createTag as createTagInState,
  deleteTag as deleteTagInState,
  renameTag as renameTagInState,
  unassignTags as unassignTagsInState,
} from '../core/tag';
import {
  createRule as createRuleInState,
  createRuleMatcher,
  deleteRule as deleteRuleInState,
  moveRule as moveRuleInState,
  toggleRule as toggleRuleInState,
  updateRule as updateRuleInState,
} from '../core/rules';
import type { Repository, UpdateResult } from '../core/storage';
import { applyMove, applyReorder, applySave, computeClosePlan } from '../core/tab';
import type { ApplySaveResult } from '../core/tab';
import { classifyUrl } from '../core/url';
import type {
  CategoryDeleteResult,
  ClearRecycleSummary,
  DeleteSummary,
  DiscardFailure,
  DiscardSummary,
  ListOpenTabsResult,
  MoveSummary,
  OpenCategoryResult,
  OpenFailure,
  OpenManagerResult,
  OpenTabGroupInfo,
  OpenTabInfo,
  OpenTabsResult,
  PurgeSummary,
  ReorderResult,
  RestoreSummary,
  RuleDeleteResult,
  RuleInput,
  RuleMoveResult,
  SaveSummary,
  TagAssignResult,
  TagDeleteResult,
  TagUnassignResult,
  TabCandidate,
  WindowTabIds,
} from '../types/index';
import type {
  CategoryMutationResult,
  RequestContext,
  RuleCreateResult,
  RuleToggleResult,
  RuleUpdateResult,
  TagMutationResult,
} from '../types/protocol';

export interface LibraryServiceDeps {
  repository: Repository;
  browser: BrowserPort;
  clock: Clock;
  ids: IdGenerator;
  managerUrl: string;
}

export interface LibraryService {
  saveTabs(payload: unknown, context: RequestContext): Promise<SaveSummary>;
  saveAcrossWindows(payload: unknown): Promise<SaveSummary>;
  discardTabs(payload: unknown): Promise<DiscardSummary>;
  openTabs(payload: unknown, context: RequestContext): Promise<OpenTabsResult>;
  openCategory(payload: unknown, context: RequestContext): Promise<OpenCategoryResult>;
  createCategory(payload: unknown): Promise<CategoryMutationResult>;
  renameCategory(payload: unknown): Promise<CategoryMutationResult>;
  deleteCategory(payload: unknown): Promise<CategoryDeleteResult>;
  createTag(payload: unknown): Promise<TagMutationResult>;
  renameTag(payload: unknown): Promise<TagMutationResult>;
  deleteTag(payload: unknown): Promise<TagDeleteResult>;
  assignTags(payload: unknown): Promise<TagAssignResult>;
  unassignTags(payload: unknown): Promise<TagUnassignResult>;
  createRule(payload: unknown): Promise<RuleCreateResult>;
  updateRule(payload: unknown): Promise<RuleUpdateResult>;
  deleteRule(payload: unknown): Promise<RuleDeleteResult>;
  toggleRule(payload: unknown): Promise<RuleToggleResult>;
  moveRule(payload: unknown): Promise<RuleMoveResult>;
  moveTabs(payload: unknown): Promise<MoveSummary>;
  reorderTabs(payload: unknown): Promise<ReorderResult>;
  deleteTabs(payload: unknown): Promise<DeleteSummary>;
  restoreRecycleItem(payload: unknown): Promise<RestoreSummary>;
  purgeRecycleItem(payload: unknown): Promise<PurgeSummary>;
  clearRecycle(): Promise<ClearRecycleSummary>;
  listOpenTabs(payload: unknown, context: RequestContext): Promise<ListOpenTabsResult>;
  openManager(): Promise<OpenManagerResult>;
}

function asRecord(value: unknown, message: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new CodedError('INVALID_INPUT', message);
  }
  return value as Record<string, unknown>;
}

function readOwn(obj: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

function readNonEmptyString(value: unknown, message: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new CodedError('INVALID_INPUT', message);
  }
  return value;
}

function readString(value: unknown, message: string): string {
  if (typeof value !== 'string') {
    throw new CodedError('INVALID_INPUT', message);
  }
  return value;
}

function readInteger(value: unknown, message: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new CodedError('INVALID_INPUT', message);
  }
  return value;
}

function readStringArray(value: unknown, message: string): string[] {
  if (!Array.isArray(value)) {
    throw new CodedError('INVALID_INPUT', message);
  }
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.trim() === '') {
      throw new CodedError('INVALID_INPUT', message);
    }
    result.push(item);
  }
  return result;
}

function readIntegerArray(value: unknown, message: string): number[] {
  if (!Array.isArray(value)) {
    throw new CodedError('INVALID_INPUT', message);
  }
  const result: number[] = [];
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isSafeInteger(item)) {
      throw new CodedError('INVALID_INPUT', message);
    }
    result.push(item);
  }
  return result;
}

function readWindowTabItems(value: unknown, message: string): WindowTabIds[] {
  if (!Array.isArray(value)) {
    throw new CodedError('INVALID_INPUT', message);
  }
  const result: WindowTabIds[] = [];
  for (const entry of value) {
    const obj = asRecord(entry, message);
    const windowId = readInteger(readOwn(obj, 'windowId'), message);
    const tabIds = readIntegerArray(readOwn(obj, 'tabIds'), message);
    result.push({ windowId, tabIds });
  }
  return result;
}

function readOptionalBoolean(obj: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = readOwn(obj, key);
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'boolean') {
    throw new CodedError('INVALID_INPUT', '布尔参数无效');
  }
  return value;
}

function readRuleInput(obj: Record<string, unknown>): RuleInput {
  const name = readString(readOwn(obj, 'name'), '规则名称无效');
  const enabled = readOwn(obj, 'enabled');
  if (typeof enabled !== 'boolean') {
    throw new CodedError('INVALID_INPUT', '规则启用状态无效');
  }
  const matchField = readOwn(obj, 'matchField');
  if (matchField !== 'domain' && matchField !== 'url' && matchField !== 'title') {
    throw new CodedError('INVALID_INPUT', '规则匹配方式无效');
  }
  const pattern = readString(readOwn(obj, 'pattern'), '规则匹配模式无效');
  const targetCategoryId = readNonEmptyString(readOwn(obj, 'targetCategoryId'), '目标分类无效');
  const addTagIds = readStringArray(readOwn(obj, 'addTagIds'), 'Tag 参数无效');
  return { name, enabled, matchField, pattern, targetCategoryId, addTagIds };
}

function errorMessage(error: unknown, fallback: string): string {
  if (isCodedError(error)) {
    return error.message;
  }
  return fallback;
}

function sortTabs(tabs: readonly BrowserTab[]): BrowserTab[] {
  return tabs.slice().sort((a, b) => a.index - b.index);
}

async function callBrowser<T>(operation: () => Promise<T>, fallbackMessage: string): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw new CodedError('BROWSER_FAILED', errorMessage(error, fallbackMessage));
  }
}

function mapOpenTab(
  tab: BrowserTab,
  groupMap: ReadonlyMap<number, OpenTabGroupInfo> | null,
): OpenTabInfo {
  const validation = classifyUrl(tab.url);
  const trimmedTitle = typeof tab.title === 'string' ? tab.title.trim() : '';
  const group = groupMap !== null && tab.groupId >= 0 ? (groupMap.get(tab.groupId) ?? null) : null;
  return {
    windowId: tab.windowId,
    sourceTabId: tab.id,
    index: tab.index,
    title: trimmedTitle !== '' ? trimmedTitle : tab.url,
    url: tab.url,
    domain: validation.ok ? validation.hostname : '',
    favIconUrl: tab.favIconUrl,
    eligible: validation.ok,
    skipReason: validation.ok ? null : validation.reason,
    active: tab.active,
    pinned: tab.pinned,
    discarded: tab.discarded,
    group,
  };
}

function requireManagerWindowId(context: RequestContext): number {
  if (typeof context.windowId !== 'number' || !Number.isSafeInteger(context.windowId)) {
    throw new CodedError('INVALID_INPUT', '无法确定管理页面所在窗口');
  }
  return context.windowId;
}

export function createLibraryService(deps: LibraryServiceDeps): LibraryService {
  const { repository, browser, clock, ids, managerUrl } = deps;

  async function persistSave(
    candidates: TabCandidate[],
    categoryId: string,
  ): Promise<UpdateResult<ApplySaveResult>> {
    const now = clock.now();
    return repository.update((state) => {
      const result = applySave(state, {
        candidates,
        targetCategoryId: categoryId,
        now,
        newId: () => ids.newId(),
        ruleMatcher: createRuleMatcher(state.rules),
      });
      return { state: result.state, meta: result };
    });
  }

  async function saveTabs(payload: unknown): Promise<SaveSummary> {
    const obj = asRecord(payload, '保存参数无效');
    const scope = readOwn(obj, 'scope');
    if (scope !== 'selected' && scope !== 'all') {
      throw new CodedError('INVALID_INPUT', '保存范围无效');
    }
    const mode = readOwn(obj, 'mode');
    if (mode !== 'save' && mode !== 'saveAndClose') {
      throw new CodedError('INVALID_INPUT', '保存模式无效');
    }
    if (mode === 'saveAndClose' && scope !== 'selected') {
      throw new CodedError('INVALID_INPUT', '保存并关闭仅支持保存选中');
    }
    const categoryId = readNonEmptyString(readOwn(obj, 'categoryId'), '目标分类无效');
    let requestedIds: Set<number> | null = null;
    if (scope === 'selected') {
      requestedIds = new Set(readIntegerArray(readOwn(obj, 'tabIds'), '选中的标签页无效'));
    }

    const windowId = await browser.getLastFocusedNormalWindowId();
    if (windowId === null) {
      throw new CodedError('BROWSER_FAILED', '无法获取当前窗口');
    }
    const windowTabs = sortTabs(await browser.getWindowTabs(windowId));
    const selectedTabs =
      scope === 'all' || requestedIds === null
        ? windowTabs
        : windowTabs.filter((tab) => requestedIds.has(tab.id));
    const candidates: TabCandidate[] = selectedTabs.map((tab) => ({
      sourceTabId: tab.id,
      title: tab.title,
      url: tab.url,
      favIconUrl: tab.favIconUrl,
    }));
    const updated = await persistSave(candidates, categoryId);

    const base = updated.meta.summary;
    const summary: SaveSummary = {
      newCount: base.newCount,
      mergedCount: base.mergedCount,
      autoRoutedCount: base.autoRoutedCount,
      skipped: base.skipped,
      closedCount: 0,
      keptCount: 0,
      closeFailures: 0,
    };
    if (mode !== 'saveAndClose') {
      return summary;
    }

    const eligibleIds = updated.meta.outcomes
      .filter((outcome) => outcome.status === 'added' || outcome.status === 'merged')
      .map((outcome) => outcome.sourceTabId);
    let liveTabs: BrowserTab[];
    try {
      liveTabs = sortTabs(await browser.getWindowTabs(windowId));
    } catch {
      liveTabs = [];
    }
    const plan = computeClosePlan(eligibleIds, liveTabs);
    let closedCount = 0;
    let closeFailures = 0;
    for (const tabId of plan.toClose) {
      try {
        await browser.removeTab(tabId);
        closedCount += 1;
      } catch {
        closeFailures += 1;
      }
    }
    summary.closedCount = closedCount;
    summary.closeFailures = closeFailures;
    summary.keptCount = plan.kept.length;
    return summary;
  }

  async function collectExistingCandidates(items: readonly WindowTabIds[]): Promise<TabCandidate[]> {
    const candidates: TabCandidate[] = [];
    const seenTabIds = new Set<number>();
    const windowTabsCache = new Map<number, Promise<BrowserTab[]>>();
    for (const item of items) {
      let tabsPromise = windowTabsCache.get(item.windowId);
      if (tabsPromise === undefined) {
        tabsPromise = callBrowser(() => browser.getWindowTabs(item.windowId), '无法查询窗口标签页');
        windowTabsCache.set(item.windowId, tabsPromise);
      }
      const tabs = await tabsPromise;
      const byId = new Map<number, BrowserTab>();
      for (const tab of tabs) {
        byId.set(tab.id, tab);
      }
      for (const tabId of item.tabIds) {
        if (seenTabIds.has(tabId)) {
          continue;
        }
        const tab = byId.get(tabId);
        if (tab === undefined) {
          continue;
        }
        seenTabIds.add(tabId);
        candidates.push({
          sourceTabId: tab.id,
          title: tab.title,
          url: tab.url,
          favIconUrl: tab.favIconUrl,
        });
      }
    }
    return candidates;
  }

  async function saveAcrossWindows(payload: unknown): Promise<SaveSummary> {
    const obj = asRecord(payload, '跨窗口保存参数无效');
    const categoryId = readNonEmptyString(readOwn(obj, 'categoryId'), '目标分类无效');
    const items = readWindowTabItems(readOwn(obj, 'items'), '跨窗口保存参数无效');
    const snapshot = await repository.get();
    if (!snapshot.categories.some((category) => category.id === categoryId)) {
      throw new CodedError('NOT_FOUND', '目标分类不存在');
    }
    const candidates = await collectExistingCandidates(items);
    const updated = await persistSave(candidates, categoryId);
    const base = updated.meta.summary;
    return {
      newCount: base.newCount,
      mergedCount: base.mergedCount,
      autoRoutedCount: base.autoRoutedCount,
      skipped: base.skipped,
      closedCount: 0,
      keptCount: 0,
      closeFailures: 0,
    };
  }

  async function discardTabs(payload: unknown): Promise<DiscardSummary> {
    const obj = asRecord(payload, '休眠参数无效');
    const items = readWindowTabItems(readOwn(obj, 'items'), '休眠参数无效');
    const skipped = { ACTIVE_TAB: 0, ALREADY_DISCARDED: 0, NOT_FOUND: 0 };
    const failures: DiscardFailure[] = [];
    let discardedCount = 0;
    const windowTabsCache = new Map<number, Promise<BrowserTab[]>>();
    const seenRefs = new Set<string>();
    const processedTabIds = new Set<number>();
    for (const item of items) {
      let tabsPromise = windowTabsCache.get(item.windowId);
      if (tabsPromise === undefined) {
        tabsPromise = callBrowser(() => browser.getWindowTabs(item.windowId), '无法查询窗口标签页');
        windowTabsCache.set(item.windowId, tabsPromise);
      }
      const tabs = await tabsPromise;
      const byId = new Map<number, BrowserTab>();
      for (const tab of tabs) {
        byId.set(tab.id, tab);
      }
      for (const tabId of item.tabIds) {
        const refKey = `${item.windowId}:${tabId}`;
        if (seenRefs.has(refKey)) {
          continue;
        }
        seenRefs.add(refKey);
        if (processedTabIds.has(tabId)) {
          continue;
        }
        const tab = byId.get(tabId);
        if (tab === undefined) {
          skipped.NOT_FOUND += 1;
          continue;
        }
        processedTabIds.add(tabId);
        if (tab.active) {
          skipped.ACTIVE_TAB += 1;
          continue;
        }
        if (tab.discarded) {
          skipped.ALREADY_DISCARDED += 1;
          continue;
        }
        try {
          await browser.discardTab(tabId);
          discardedCount += 1;
        } catch (error) {
          failures.push({ tabId, message: errorMessage(error, '无法休眠标签页') });
        }
      }
    }
    return {
      discardedCount,
      skipped,
      failedCount: failures.length,
      failures,
    };
  }

  async function openTabs(payload: unknown, context: RequestContext): Promise<OpenTabsResult> {
    const obj = asRecord(payload, '打开参数无效');
    const tabIds = readStringArray(readOwn(obj, 'tabIds'), '待打开的记录无效');
    const background = readOptionalBoolean(obj, 'background', false);
    const newWindow = readOptionalBoolean(obj, 'newWindow', false);
    const windowId = newWindow ? null : requireManagerWindowId(context);
    const state = await repository.get();
    const byId = new Map(state.tabs.map((tab) => [tab.id, tab]));

    const failures: OpenFailure[] = [];
    const valid: Array<{ tabId: string; url: string }> = [];
    for (const tabId of Array.from(new Set(tabIds))) {
      const record = byId.get(tabId);
      if (!record) {
        failures.push({ tabId, message: '记录不存在' });
        continue;
      }
      const validation = classifyUrl(record.url);
      if (!validation.ok) {
        failures.push({ tabId, message: '链接无效，无法打开' });
        continue;
      }
      valid.push({ tabId, url: validation.url });
    }

    if (valid.length === 0) {
      return { openedCount: 0, failedCount: failures.length, failures };
    }

    if (newWindow) {
      try {
        await browser.createWindow(valid.map((item) => item.url));
        return { openedCount: valid.length, failedCount: failures.length, failures };
      } catch (error) {
        const message = errorMessage(error, '无法创建新窗口');
        for (const item of valid) {
          failures.push({ tabId: item.tabId, message });
        }
        return { openedCount: 0, failedCount: failures.length, failures };
      }
    }

    let openedCount = 0;
    for (const item of valid) {
      try {
        await browser.createTab({ windowId: windowId as number, url: item.url, active: !background });
        openedCount += 1;
      } catch (error) {
        failures.push({ tabId: item.tabId, message: errorMessage(error, '打开标签页失败') });
      }
    }
    return { openedCount, failedCount: failures.length, failures };
  }

  async function openCategory(payload: unknown, context: RequestContext): Promise<OpenCategoryResult> {
    const obj = asRecord(payload, '打开分类参数无效');
    const categoryId = readNonEmptyString(readOwn(obj, 'categoryId'), '分类参数无效');
    const target = readOwn(obj, 'target');
    if (target !== 'currentWindow' && target !== 'newWindow' && target !== 'nativeTabGroup') {
      throw new CodedError('INVALID_INPUT', '打开方式无效');
    }
    const background = readOptionalBoolean(obj, 'background', false);
    let windowId: number | null = null;
    if (target === 'currentWindow' || target === 'nativeTabGroup') {
      windowId = requireManagerWindowId(context);
    }

    const state = await repository.get();
    const category = state.categories.find((item) => item.id === categoryId);
    if (!category) {
      throw new CodedError('NOT_FOUND', '分类不存在');
    }
    const records = state.tabs
      .filter((tab) => tab.categoryId === categoryId)
      .sort((a, b) => a.order - b.order);
    const result: OpenCategoryResult = {
      target,
      openedCount: 0,
      failedCount: 0,
      failures: [],
      grouped: false,
      titleSet: false,
      groupError: null,
    };
    if (records.length === 0) {
      return result;
    }

    if (target === 'newWindow') {
      try {
        await browser.createWindow(records.map((record) => record.url));
        return { ...result, openedCount: records.length };
      } catch (error) {
        const message = errorMessage(error, '无法创建新窗口');
        return {
          ...result,
          failedCount: records.length,
          failures: records.map((record) => ({ tabId: record.id, message })),
        };
      }
    }

    if (target === 'nativeTabGroup') {
      const failures: OpenFailure[] = [];
      const openedTabIds: Array<{ tabId: number; recordId: string }> = [];
      for (const record of records) {
        try {
          const created = await browser.createTab({
            windowId: windowId as number,
            url: record.url,
            active: false,
          });
          openedTabIds.push({ tabId: created.id, recordId: record.id });
        } catch (error) {
          failures.push({ tabId: record.id, message: errorMessage(error, '打开标签页失败') });
        }
      }
      let grouped = false;
      let titleSet = false;
      let groupError: string | null = null;
      if (openedTabIds.length > 0) {
        let groupId: number | null = null;
        try {
          groupId = await browser.groupTabs(
            openedTabIds.map((item) => item.tabId),
            windowId as number,
          );
          grouped = true;
        } catch (error) {
          groupError = errorMessage(error, '无法创建标签组');
        }
        if (groupId !== null) {
          try {
            await browser.updateTabGroup(groupId, { title: category.name });
            titleSet = true;
          } catch (error) {
            groupError = errorMessage(error, '无法更新标签组标题');
          }
        }
        const last = openedTabIds[openedTabIds.length - 1] as { tabId: number; recordId: string };
        try {
          await browser.activateTab(last.tabId, windowId as number);
        } catch (error) {
          failures.push({ tabId: last.recordId, message: errorMessage(error, '无法激活标签页') });
        }
      }
      return {
        ...result,
        openedCount: openedTabIds.length,
        failedCount: failures.length,
        failures,
        grouped,
        titleSet,
        groupError,
      };
    }

    const failures: OpenFailure[] = [];
    let openedCount = 0;
    for (const record of records) {
      try {
        await browser.createTab({ windowId: windowId as number, url: record.url, active: !background });
        openedCount += 1;
      } catch (error) {
        failures.push({ tabId: record.id, message: errorMessage(error, '打开标签页失败') });
      }
    }
    return { ...result, openedCount, failedCount: failures.length, failures };
  }

  async function createCategory(payload: unknown): Promise<CategoryMutationResult> {
    const obj = asRecord(payload, '分类参数无效');
    const name = readString(readOwn(obj, 'name'), '分类名称无效');
    const now = clock.now();
    const updated = await repository.update((state) => {
      const result = createCategoryInState(state, { name, now, newId: () => ids.newId() });
      return { state: result.state, meta: { category: result.category } };
    });
    return updated.meta;
  }

  async function renameCategory(payload: unknown): Promise<CategoryMutationResult> {
    const obj = asRecord(payload, '分类参数无效');
    const categoryId = readNonEmptyString(readOwn(obj, 'categoryId'), '分类参数无效');
    const name = readString(readOwn(obj, 'name'), '分类名称无效');
    const now = clock.now();
    const updated = await repository.update((state) => {
      const result = renameCategoryInState(state, { categoryId, name, now });
      return { state: result.state, meta: { category: result.category } };
    });
    return updated.meta;
  }

  async function deleteCategory(payload: unknown): Promise<CategoryDeleteResult> {
    const obj = asRecord(payload, '分类参数无效');
    const categoryId = readNonEmptyString(readOwn(obj, 'categoryId'), '分类参数无效');
    const now = clock.now();
    const updated = await repository.update((state) => {
      const result = deleteCategoryInState(state, { categoryId, now, newId: () => ids.newId() });
      return { state: result.state, meta: result.result };
    });
    return updated.meta;
  }

  async function createTag(payload: unknown): Promise<TagMutationResult> {
    const obj = asRecord(payload, 'Tag 参数无效');
    const name = readString(readOwn(obj, 'name'), 'Tag 名称无效');
    const rawColor = readOwn(obj, 'color');
    const color = rawColor === undefined ? undefined : readString(rawColor, 'Tag 颜色无效');
    const now = clock.now();
    const updated = await repository.update((state) => {
      const result = createTagInState(state, { name, color, now, newId: () => ids.newId() });
      return { state: result.state, meta: { tag: result.tag } };
    });
    return updated.meta;
  }

  async function renameTag(payload: unknown): Promise<TagMutationResult> {
    const obj = asRecord(payload, 'Tag 参数无效');
    const tagId = readNonEmptyString(readOwn(obj, 'tagId'), 'Tag 参数无效');
    const name = readString(readOwn(obj, 'name'), 'Tag 名称无效');
    const rawColor = readOwn(obj, 'color');
    const color = rawColor === undefined ? undefined : readString(rawColor, 'Tag 颜色无效');
    const now = clock.now();
    const updated = await repository.update((state) => {
      const result = renameTagInState(state, { tagId, name, color, now });
      return { state: result.state, meta: { tag: result.tag } };
    });
    return updated.meta;
  }

  async function deleteTag(payload: unknown): Promise<TagDeleteResult> {
    const obj = asRecord(payload, 'Tag 参数无效');
    const tagId = readNonEmptyString(readOwn(obj, 'tagId'), 'Tag 参数无效');
    const updated = await repository.update((state) => {
      const result = deleteTagInState(state, { tagId });
      return { state: result.state, meta: result.result };
    });
    return updated.meta;
  }

  async function assignTags(payload: unknown): Promise<TagAssignResult> {
    const obj = asRecord(payload, 'Tag 分配参数无效');
    const tabIds = readStringArray(readOwn(obj, 'tabIds'), '待分配 Tab 参数无效');
    const tagIds = readStringArray(readOwn(obj, 'tagIds'), 'Tag 参数无效');
    const updated = await repository.update((state) => {
      const result = assignTagsInState(state, { tabIds, tagIds });
      return { state: result.state, meta: result.result };
    });
    return updated.meta;
  }

  async function unassignTags(payload: unknown): Promise<TagUnassignResult> {
    const obj = asRecord(payload, 'Tag 移除参数无效');
    const tabIds = readStringArray(readOwn(obj, 'tabIds'), '待处理 Tab 参数无效');
    const tagIds = readStringArray(readOwn(obj, 'tagIds'), 'Tag 参数无效');
    const updated = await repository.update((state) => {
      const result = unassignTagsInState(state, { tabIds, tagIds });
      return { state: result.state, meta: result.result };
    });
    return updated.meta;
  }

  async function createRule(payload: unknown): Promise<RuleCreateResult> {
    const obj = asRecord(payload, '规则参数无效');
    const input = readRuleInput(obj);
    const now = clock.now();
    const updated = await repository.update((state) => {
      const result = createRuleInState(state, { input, now, newId: () => ids.newId() });
      return { state: result.state, meta: { rule: result.rule } };
    });
    return updated.meta;
  }

  async function updateRule(payload: unknown): Promise<RuleUpdateResult> {
    const obj = asRecord(payload, '规则参数无效');
    const ruleId = readNonEmptyString(readOwn(obj, 'ruleId'), '规则参数无效');
    const input = readRuleInput(obj);
    const now = clock.now();
    const updated = await repository.update((state) => {
      const result = updateRuleInState(state, {
        ruleId,
        input: { ...input, ruleId },
        now,
      });
      return { state: result.state, meta: { rule: result.rule } };
    });
    return updated.meta;
  }

  async function deleteRule(payload: unknown): Promise<RuleDeleteResult> {
    const obj = asRecord(payload, '规则参数无效');
    const ruleId = readNonEmptyString(readOwn(obj, 'ruleId'), '规则参数无效');
    const updated = await repository.update((state) => {
      const result = deleteRuleInState(state, { ruleId });
      return { state: result.state, meta: result.result };
    });
    return updated.meta;
  }

  async function toggleRule(payload: unknown): Promise<RuleToggleResult> {
    const obj = asRecord(payload, '规则参数无效');
    const ruleId = readNonEmptyString(readOwn(obj, 'ruleId'), '规则参数无效');
    const enabled = readOwn(obj, 'enabled');
    if (typeof enabled !== 'boolean') {
      throw new CodedError('INVALID_INPUT', '规则启用状态无效');
    }
    const now = clock.now();
    const updated = await repository.update((state) => {
      const result = toggleRuleInState(state, { ruleId, enabled, now });
      return { state: result.state, meta: { rule: result.rule } };
    });
    return updated.meta;
  }

  async function moveRule(payload: unknown): Promise<RuleMoveResult> {
    const obj = asRecord(payload, '规则参数无效');
    const ruleId = readNonEmptyString(readOwn(obj, 'ruleId'), '规则参数无效');
    const direction = readOwn(obj, 'direction');
    if (direction !== 'up' && direction !== 'down') {
      throw new CodedError('INVALID_INPUT', '移动方向无效');
    }
    const updated = await repository.update((state) => {
      const result = moveRuleInState(state, { ruleId, direction });
      return { state: result.state, meta: result.result };
    });
    return updated.meta;
  }

  async function moveTabs(payload: unknown): Promise<MoveSummary> {
    const obj = asRecord(payload, '移动参数无效');
    const tabIds = readStringArray(readOwn(obj, 'tabIds'), '待移动的记录无效');
    const categoryId = readNonEmptyString(readOwn(obj, 'categoryId'), '目标分类无效');
    const updated = await repository.update((state) => {
      const result = applyMove(state, { tabIds, targetCategoryId: categoryId });
      return { state: result.state, meta: result.summary };
    });
    return updated.meta;
  }

  async function reorderTabs(payload: unknown): Promise<ReorderResult> {
    const obj = asRecord(payload, '排序参数无效');
    const categoryId = readNonEmptyString(readOwn(obj, 'categoryId'), '分类参数无效');
    const tabId = readNonEmptyString(readOwn(obj, 'tabId'), '待排序的记录无效');
    const toIndex = readInteger(readOwn(obj, 'toIndex'), '目标位置无效');
    const updated = await repository.update((state) => {
      const result = applyReorder(state, { categoryId, tabId, toIndex });
      return { state: result.state, meta: { changed: result.changed } };
    });
    return updated.meta;
  }

  async function deleteTabs(payload: unknown): Promise<DeleteSummary> {
    const obj = asRecord(payload, '删除参数无效');
    const tabIds = readStringArray(readOwn(obj, 'tabIds'), '待删除的记录无效');
    const now = clock.now();
    const updated = await repository.update((state) => {
      const result = deleteTabsInState(state, { tabIds, now, newId: () => ids.newId() });
      return { state: result.state, meta: result.summary };
    });
    return updated.meta;
  }

  async function restoreRecycleItem(payload: unknown): Promise<RestoreSummary> {
    const obj = asRecord(payload, '恢复参数无效');
    const itemId = readNonEmptyString(readOwn(obj, 'itemId'), '回收站项参数无效');
    const now = clock.now();
    const updated = await repository.update((state) => {
      const result = restoreRecycleItemInState(state, {
        itemId,
        now,
        newId: () => ids.newId(),
      });
      return { state: result.state, meta: result.summary };
    });
    return updated.meta;
  }

  async function purgeRecycleItem(payload: unknown): Promise<PurgeSummary> {
    const obj = asRecord(payload, '删除参数无效');
    const itemId = readNonEmptyString(readOwn(obj, 'itemId'), '回收站项参数无效');
    const updated = await repository.update((state) => {
      const result = purgeRecycleItemInState(state, { itemId });
      return { state: result.state, meta: result.summary };
    });
    return updated.meta;
  }

  async function clearRecycle(): Promise<ClearRecycleSummary> {
    const updated = await repository.update((state) => {
      const result = clearRecycleInState(state);
      return { state: result.state, meta: result.summary };
    });
    return updated.meta;
  }

  async function resolveWindowGroups(
    windowId: number,
  ): Promise<{ groups: Map<number, OpenTabGroupInfo> | null; failed: boolean }> {
    try {
      const groups = await browser.queryTabGroups(windowId);
      if (groups === null) {
        return { groups: null, failed: true };
      }
      return {
        groups: new Map(
          groups.map((group) => [
            group.id,
            { id: group.id, title: group.title, color: group.color, collapsed: group.collapsed },
          ]),
        ),
        failed: false,
      };
    } catch {
      return { groups: null, failed: true };
    }
  }

  async function listOpenTabs(payload: unknown, context: RequestContext): Promise<ListOpenTabsResult> {
    const obj = asRecord(payload, '实时列表参数无效');
    const scope = readOwn(obj, 'scope');
    if (scope !== 'current' && scope !== 'all') {
      throw new CodedError('INVALID_INPUT', '查询范围无效');
    }
    if (scope === 'all') {
      const windows = await callBrowser(() => browser.getAllNormalWindows(), '无法查询窗口列表');
      let groupQueryFailed = false;
      const mappedWindows: ListOpenTabsResult['windows'] = [];
      for (const win of windows) {
        const resolved = await resolveWindowGroups(win.id);
        if (resolved.failed) {
          groupQueryFailed = true;
        }
        mappedWindows.push({
          windowId: win.id,
          focused: win.focused,
          tabs: sortTabs(win.tabs).map((tab) => mapOpenTab(tab, resolved.groups)),
        });
      }
      return { windows: mappedWindows, groupQueryFailed };
    }
    let windowId: number;
    if (context.source === 'manager') {
      windowId = requireManagerWindowId(context);
    } else {
      const focusedWindowId = await callBrowser(
        () => browser.getLastFocusedNormalWindowId(),
        '无法获取当前窗口',
      );
      if (focusedWindowId === null) {
        throw new CodedError('BROWSER_FAILED', '无法获取当前窗口');
      }
      windowId = focusedWindowId;
    }
    const tabs = await callBrowser(() => browser.getWindowTabs(windowId), '无法查询窗口标签页');
    const resolved = await resolveWindowGroups(windowId);
    return {
      windows: [
        {
          windowId,
          focused: true,
          tabs: sortTabs(tabs).map((tab) => mapOpenTab(tab, resolved.groups)),
        },
      ],
      groupQueryFailed: resolved.failed,
    };
  }

  async function openManager(): Promise<OpenManagerResult> {
    const refs = await callBrowser(() => browser.findManagerTabs(managerUrl), '无法查找管理页面');
    if (refs.length > 0) {
      const chosen = refs.slice().sort((left, right) => {
        if (left.active !== right.active) {
          return left.active ? -1 : 1;
        }
        return left.tabId - right.tabId;
      })[0];
      if (chosen) {
        await callBrowser(
          () => browser.activateTab(chosen.tabId, chosen.windowId),
          '无法聚焦管理页面',
        );
        return { focused: true };
      }
    }
    let windowId: number | undefined;
    try {
      const focused = await browser.getLastFocusedNormalWindowId();
      if (focused !== null) {
        windowId = focused;
      }
    } catch {
      windowId = undefined;
    }
    const createOptions = windowId === undefined
      ? { url: managerUrl, active: true }
      : { windowId, url: managerUrl, active: true };
    await callBrowser(() => browser.createTab(createOptions), '无法打开管理页面');
    return { focused: false };
  }

  return {
    saveTabs,
    saveAcrossWindows,
    discardTabs,
    openTabs,
    openCategory,
    createCategory,
    renameCategory,
    deleteCategory,
    createTag,
    renameTag,
    deleteTag,
    assignTags,
    unassignTags,
    createRule,
    updateRule,
    deleteRule,
    toggleRule,
    moveRule,
    moveTabs,
    reorderTabs,
    deleteTabs,
    restoreRecycleItem,
    purgeRecycleItem,
    clearRecycle,
    listOpenTabs,
    openManager,
  };
}
