import type {
  Category,
  CategoryDeleteResult,
  CategorySnapshot,
  LibraryState,
  RecycleBinItem,
} from '../types/index';
import { DEFAULT_CATEGORY_ID } from '../utils/id';
import { CodedError } from './errors';

function validateCategoryName(state: LibraryState, rawName: string, excludeId?: string): string {
  if (typeof rawName !== 'string') {
    throw new CodedError('INVALID_INPUT', '分类名称无效');
  }
  const trimmed = rawName.trim();
  if (trimmed === '') {
    throw new CodedError('INVALID_INPUT', '分类名称不能为空');
  }
  const nameKey = trimmed.toLowerCase();
  for (const category of state.categories) {
    if (category.id === excludeId) {
      continue;
    }
    if (category.name.trim().toLowerCase() === nameKey) {
      throw new CodedError('INVALID_INPUT', '分类名称已存在');
    }
  }
  return trimmed;
}

export interface CreateCategoryOptions {
  name: string;
  now: number;
  newId: () => string;
}

export interface CreateCategoryResult {
  state: LibraryState;
  category: Category;
}

export function createCategory(state: LibraryState, options: CreateCategoryOptions): CreateCategoryResult {
  const name = validateCategoryName(state, options.name);
  const next = structuredClone(state);
  const category: Category = {
    id: options.newId(),
    name,
    createdAt: options.now,
    updatedAt: options.now,
  };
  next.categories.push(category);
  return { state: next, category: structuredClone(category) };
}

export interface RenameCategoryOptions {
  categoryId: string;
  name: string;
  now: number;
}

export interface RenameCategoryResult {
  state: LibraryState;
  category: Category;
}

export function renameCategory(state: LibraryState, options: RenameCategoryOptions): RenameCategoryResult {
  const category = state.categories.find((item) => item.id === options.categoryId);
  if (!category) {
    throw new CodedError('NOT_FOUND', '分类不存在');
  }
  if (category.id === DEFAULT_CATEGORY_ID) {
    throw new CodedError('CONFLICT', '默认分类不可重命名');
  }
  const name = validateCategoryName(state, options.name, category.id);
  const next = structuredClone(state);
  const target = next.categories.find((item) => item.id === category.id);
  if (!target) {
    throw new CodedError('NOT_FOUND', '分类不存在');
  }
  target.name = name;
  target.updatedAt = options.now;
  return { state: next, category: structuredClone(target) };
}

export interface DeleteCategoryOptions {
  categoryId: string;
  now: number;
  newId: () => string;
}

export interface DeleteCategoryOutcome {
  state: LibraryState;
  result: CategoryDeleteResult;
  recycleItem: RecycleBinItem;
}

export function deleteCategory(state: LibraryState, options: DeleteCategoryOptions): DeleteCategoryOutcome {
  const category = state.categories.find((item) => item.id === options.categoryId);
  if (!category) {
    throw new CodedError('NOT_FOUND', '分类不存在');
  }
  if (category.id === DEFAULT_CATEGORY_ID) {
    throw new CodedError('CONFLICT', '默认分类不可删除');
  }
  const next = structuredClone(state);
  const snapshotTabs = next.tabs
    .filter((tab) => tab.categoryId === category.id)
    .sort((a, b) => a.order - b.order)
    .map((tab) => structuredClone(tab));
  const snapshotRules = next.rules
    .filter((rule) => rule.targetCategoryId === category.id)
    .sort((a, b) => a.order - b.order)
    .map((rule) => structuredClone(rule));
  const snapshot: CategorySnapshot = {
    category: structuredClone(category),
    tabs: snapshotTabs,
    rules: snapshotRules,
  };
  const recycleItem: RecycleBinItem = {
    id: options.newId(),
    type: 'category',
    originalId: category.id,
    deletedAt: options.now,
    snapshot,
  };

  next.categories = next.categories.filter((item) => item.id !== category.id);
  next.tabs = next.tabs.filter((tab) => tab.categoryId !== category.id);
  next.rules = next.rules.filter((rule) => rule.targetCategoryId !== category.id);
  next.rules.forEach((rule, index) => {
    rule.order = index;
  });
  next.recycleBin.push(recycleItem);

  const result: CategoryDeleteResult = {
    recycleItemId: recycleItem.id,
    tabCount: snapshotTabs.length,
    ruleCount: snapshotRules.length,
  };
  return { state: next, result, recycleItem: structuredClone(recycleItem) };
}
