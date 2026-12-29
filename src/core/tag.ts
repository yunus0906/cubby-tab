import type {
  CategorySnapshot,
  LibraryState,
  Tag,
  TagAssignResult,
  TagDeleteResult,
  TagUnassignResult,
  TabRecord,
} from '../types/index';
import { DEFAULT_TAG_COLOR, isTagColor } from '../utils/color';
import { CodedError } from './errors';
import { canonicalTagIds, mergeTagIds } from './tab';

export interface TagUsageCounts {
  tabCount: number;
  ruleCount: number;
  recycleTabCount: number;
  recycleRuleCount: number;
}

function normalizeTagName(rawName: unknown): string {
  if (typeof rawName !== 'string') {
    throw new CodedError('INVALID_INPUT', 'Tag 名称无效');
  }
  const trimmed = rawName.trim();
  if (trimmed === '') {
    throw new CodedError('INVALID_INPUT', 'Tag 名称不能为空');
  }
  return trimmed;
}

function normalizeTagColorInput(rawColor: unknown): string {
  if (!isTagColor(rawColor)) {
    throw new CodedError('INVALID_INPUT', 'Tag 颜色无效，需为 #RRGGBB 格式');
  }
  return rawColor.toLowerCase();
}

function assertUniqueName(state: LibraryState, name: string, excludeId?: string): void {
  const key = name.trim().toLowerCase();
  for (const tag of state.tags) {
    if (tag.id === excludeId) {
      continue;
    }
    if (tag.name.trim().toLowerCase() === key) {
      throw new CodedError('CONFLICT', 'Tag 名称已存在');
    }
  }
}

export function sortTagsForDisplay(tags: readonly Tag[]): Tag[] {
  return [...tags].sort((left, right) => {
    if (left.createdAt !== right.createdAt) {
      return left.createdAt - right.createdAt;
    }
    const byName = left.name.localeCompare(right.name, 'zh-CN');
    if (byName !== 0) {
      return byName;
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

export interface CreateTagOptions {
  name: string;
  color?: string;
  now: number;
  newId: () => string;
}

export interface CreateTagResult {
  state: LibraryState;
  tag: Tag;
}

export function createTag(state: LibraryState, options: CreateTagOptions): CreateTagResult {
  const name = normalizeTagName(options.name);
  assertUniqueName(state, name);
  const color = options.color === undefined ? DEFAULT_TAG_COLOR : normalizeTagColorInput(options.color);
  const next = structuredClone(state);
  const tag: Tag = {
    id: options.newId(),
    name,
    color,
    createdAt: options.now,
    updatedAt: options.now,
  };
  next.tags.push(tag);
  return { state: next, tag: structuredClone(tag) };
}

export interface RenameTagOptions {
  tagId: string;
  name: string;
  color?: string;
  now: number;
}

export interface RenameTagResult {
  state: LibraryState;
  tag: Tag;
}

export function renameTag(state: LibraryState, options: RenameTagOptions): RenameTagResult {
  const tag = state.tags.find((item) => item.id === options.tagId);
  if (!tag) {
    throw new CodedError('NOT_FOUND', 'Tag 不存在');
  }
  const name = normalizeTagName(options.name);
  assertUniqueName(state, name, tag.id);
  const color = options.color === undefined ? undefined : normalizeTagColorInput(options.color);
  const next = structuredClone(state);
  const target = next.tags.find((item) => item.id === tag.id);
  if (!target) {
    throw new CodedError('NOT_FOUND', 'Tag 不存在');
  }
  target.name = name;
  if (color !== undefined) {
    target.color = color;
  }
  target.updatedAt = options.now;
  return { state: next, tag: structuredClone(target) };
}

export function countTagUsage(state: LibraryState, tagId: string): TagUsageCounts {
  let tabCount = 0;
  let ruleCount = 0;
  let recycleTabCount = 0;
  let recycleRuleCount = 0;
  for (const tab of state.tabs) {
    if (tab.tagIds.includes(tagId)) {
      tabCount += 1;
    }
  }
  for (const rule of state.rules) {
    if (rule.addTagIds.includes(tagId)) {
      ruleCount += 1;
    }
  }
  for (const item of state.recycleBin) {
    if (item.type === 'tab') {
      const snapshot = item.snapshot as TabRecord;
      if (Array.isArray(snapshot.tagIds) && snapshot.tagIds.includes(tagId)) {
        recycleTabCount += 1;
      }
      continue;
    }
    if (item.type === 'category') {
      const snapshot = item.snapshot as CategorySnapshot;
      for (const tab of snapshot.tabs) {
        if (tab.tagIds.includes(tagId)) {
          recycleTabCount += 1;
        }
      }
      for (const rule of snapshot.rules) {
        if (rule.addTagIds.includes(tagId)) {
          recycleRuleCount += 1;
        }
      }
    }
  }
  return { tabCount, ruleCount, recycleTabCount, recycleRuleCount };
}

function stripTag(tagIds: readonly string[], tagId: string): { tagIds: string[]; removed: boolean } {
  if (!tagIds.includes(tagId)) {
    return { tagIds: canonicalTagIds(tagIds), removed: false };
  }
  return {
    tagIds: canonicalTagIds(tagIds.filter((id) => id !== tagId)),
    removed: true,
  };
}

export interface DeleteTagOptions {
  tagId: string;
}

export interface DeleteTagOutcome {
  state: LibraryState;
  result: TagDeleteResult;
  tag: Tag;
}

export function deleteTag(state: LibraryState, options: DeleteTagOptions): DeleteTagOutcome {
  const tag = state.tags.find((item) => item.id === options.tagId);
  if (!tag) {
    throw new CodedError('NOT_FOUND', 'Tag 不存在');
  }
  const next = structuredClone(state);
  let activeTabs = 0;
  let activeRules = 0;
  let recycleTabs = 0;
  let recycleRules = 0;

  for (const tab of next.tabs) {
    const stripped = stripTag(tab.tagIds, tag.id);
    tab.tagIds = stripped.tagIds;
    if (stripped.removed) {
      activeTabs += 1;
    }
  }
  for (const rule of next.rules) {
    const stripped = stripTag(rule.addTagIds, tag.id);
    rule.addTagIds = stripped.tagIds;
    if (stripped.removed) {
      activeRules += 1;
    }
  }
  for (const item of next.recycleBin) {
    if (item.type === 'tab') {
      const snapshot = item.snapshot as TabRecord;
      if (Array.isArray(snapshot.tagIds)) {
        const stripped = stripTag(snapshot.tagIds, tag.id);
        snapshot.tagIds = stripped.tagIds;
        if (stripped.removed) {
          recycleTabs += 1;
        }
      }
      continue;
    }
    if (item.type === 'category') {
      const snapshot = item.snapshot as CategorySnapshot;
      for (const tab of snapshot.tabs) {
        const stripped = stripTag(tab.tagIds, tag.id);
        tab.tagIds = stripped.tagIds;
        if (stripped.removed) {
          recycleTabs += 1;
        }
      }
      for (const rule of snapshot.rules) {
        const stripped = stripTag(rule.addTagIds, tag.id);
        rule.addTagIds = stripped.tagIds;
        if (stripped.removed) {
          recycleRules += 1;
        }
      }
    }
  }
  next.tags = next.tags.filter((item) => item.id !== tag.id);
  return {
    state: next,
    result: { affectedTabs: activeTabs + recycleTabs, affectedRules: activeRules + recycleRules },
    tag: structuredClone(tag),
  };
}

function ensureTagsExist(state: LibraryState, tagIds: readonly string[]): void {
  const existing = new Set(state.tags.map((tag) => tag.id));
  for (const tagId of tagIds) {
    if (!existing.has(tagId)) {
      throw new CodedError('NOT_FOUND', 'Tag 不存在');
    }
  }
}

export interface AssignTagsOptions {
  tabIds: readonly string[];
  tagIds: readonly string[];
}

export interface AssignTagsOutcome {
  state: LibraryState;
  result: TagAssignResult;
}

export function assignTags(state: LibraryState, options: AssignTagsOptions): AssignTagsOutcome {
  ensureTagsExist(state, options.tagIds);
  const next = structuredClone(state);
  const byId = new Map(next.tabs.map((tab) => [tab.id, tab]));
  const requestedTags = canonicalTagIds(options.tagIds);
  const seenExisting = new Set<string>();
  let assignedCount = 0;
  let skippedCount = 0;
  for (const tabId of options.tabIds) {
    if (seenExisting.has(tabId)) {
      continue;
    }
    const tab = byId.get(tabId);
    if (!tab) {
      skippedCount += 1;
      continue;
    }
    seenExisting.add(tabId);
    if (requestedTags.length === 0) {
      continue;
    }
    const merged = mergeTagIds(tab.tagIds, requestedTags);
    if (merged.changed) {
      tab.tagIds = merged.tagIds;
      assignedCount += 1;
    }
  }
  return {
    state: next,
    result: { assignedCount, skippedCount, changed: assignedCount > 0 },
  };
}

export interface UnassignTagsOptions {
  tabIds: readonly string[];
  tagIds: readonly string[];
}

export interface UnassignTagsOutcome {
  state: LibraryState;
  result: TagUnassignResult;
}

export function unassignTags(state: LibraryState, options: UnassignTagsOptions): UnassignTagsOutcome {
  ensureTagsExist(state, options.tagIds);
  const next = structuredClone(state);
  const byId = new Map(next.tabs.map((tab) => [tab.id, tab]));
  const removed = new Set(options.tagIds);
  const seenExisting = new Set<string>();
  let unassignedCount = 0;
  let skippedCount = 0;
  for (const tabId of options.tabIds) {
    if (seenExisting.has(tabId)) {
      continue;
    }
    const tab = byId.get(tabId);
    if (!tab) {
      skippedCount += 1;
      continue;
    }
    seenExisting.add(tabId);
    if (removed.size === 0) {
      continue;
    }
    const before = tab.tagIds;
    const remaining = canonicalTagIds(before.filter((id) => !removed.has(id)));
    const changed =
      before.length !== remaining.length || before.some((id, index) => id !== remaining[index]);
    if (changed) {
      tab.tagIds = remaining;
      unassignedCount += 1;
    }
  }
  return {
    state: next,
    result: { unassignedCount, skippedCount, changed: unassignedCount > 0 },
  };
}
