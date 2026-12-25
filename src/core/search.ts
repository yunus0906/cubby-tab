import type { Category, LibraryState, TabRecord, Tag } from '../types/index';

export interface SearchFilters {
  keyword: string;
  categoryId: string | null;
  tagIds: string[];
}

export interface SearchOutcome {
  filters: SearchFilters;
  tabs: TabRecord[];
  totalCount: number;
  matchCount: number;
  keywordActive: boolean;
  tagFilterActive: boolean;
  categoryFilterActive: boolean;
  narrowed: boolean;
  isEmptyLibrary: boolean;
  hasNoMatches: boolean;
}

export function normalizeKeyword(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

export function matchesKeyword(
  tab: Pick<TabRecord, 'title' | 'url'>,
  rawKeyword: unknown,
): boolean {
  const keyword = normalizeKeyword(rawKeyword);
  if (keyword === '') {
    return true;
  }
  return (
    tab.title.toLowerCase().includes(keyword) || tab.url.toLowerCase().includes(keyword)
  );
}

export function sanitizeSelectedTagIds(tags: readonly Tag[], rawTagIds: unknown): string[] {
  if (!Array.isArray(rawTagIds)) {
    return [];
  }
  const existing = new Set(tags.map((tag) => tag.id));
  const selected = new Set<string>();
  for (const value of rawTagIds) {
    if (typeof value === 'string' && existing.has(value)) {
      selected.add(value);
    }
  }
  return [...selected].sort();
}

export function normalizeSearchFilters(
  state: LibraryState,
  filters: Partial<SearchFilters> | undefined,
): SearchFilters {
  const keyword = typeof filters?.keyword === 'string' ? filters.keyword : '';
  const rawCategoryId = filters?.categoryId;
  const categoryId =
    typeof rawCategoryId === 'string' &&
    state.categories.some((category) => category.id === rawCategoryId)
      ? rawCategoryId
      : null;
  return {
    keyword,
    categoryId,
    tagIds: sanitizeSelectedTagIds(state.tags, filters?.tagIds),
  };
}

function compareCategories(left: Category, right: Category): number {
  if (left.id === 'default' && right.id !== 'default') {
    return -1;
  }
  if (right.id === 'default' && left.id !== 'default') {
    return 1;
  }
  if (left.createdAt !== right.createdAt) {
    return left.createdAt - right.createdAt;
  }
  if (left.id < right.id) {
    return -1;
  }
  if (left.id > right.id) {
    return 1;
  }
  return 0;
}

function sortFilteredTabs(tabs: readonly TabRecord[], categories: readonly Category[]): TabRecord[] {
  const sortedCategories = categories.slice().sort(compareCategories);
  const rank = new Map<string, number>();
  sortedCategories.forEach((category, index) => {
    rank.set(category.id, index);
  });
  const categoryRank = (categoryId: string): number => rank.get(categoryId) ?? sortedCategories.length;
  return tabs.slice().sort((left, right) => {
    const leftRank = categoryRank(left.categoryId);
    const rightRank = categoryRank(right.categoryId);
    if (leftRank !== rightRank) {
      return leftRank - rightRank;
    }
    if (left.categoryId !== right.categoryId) {
      return left.categoryId < right.categoryId ? -1 : 1;
    }
    if (left.order !== right.order) {
      return left.order - right.order;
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

export function searchSavedTabs(
  state: LibraryState,
  rawFilters: Partial<SearchFilters> = {},
): SearchOutcome {
  const filters = normalizeSearchFilters(state, rawFilters);
  const keywordActive = normalizeKeyword(filters.keyword) !== '';
  const tagFilterActive = filters.tagIds.length > 0;
  const categoryFilterActive = filters.categoryId !== null;
  const selectedTags = new Set(filters.tagIds);

  const matched = state.tabs.filter((tab) => {
    if (filters.categoryId !== null && tab.categoryId !== filters.categoryId) {
      return false;
    }
    if (!matchesKeyword(tab, filters.keyword)) {
      return false;
    }
    for (const tagId of selectedTags) {
      if (!tab.tagIds.includes(tagId)) {
        return false;
      }
    }
    return true;
  });

  const tabs = sortFilteredTabs(matched, state.categories);
  const totalCount = state.tabs.length;
  return {
    filters,
    tabs,
    totalCount,
    matchCount: tabs.length,
    keywordActive,
    tagFilterActive,
    categoryFilterActive,
    narrowed: keywordActive || tagFilterActive,
    isEmptyLibrary: totalCount === 0,
    hasNoMatches: totalCount > 0 && tabs.length === 0,
  };
}
