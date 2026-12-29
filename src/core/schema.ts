import type { ErrorCode } from '../types/protocol';
import type {
  AutoRule,
  BackupData,
  Category,
  CategorySnapshot,
  LibraryState,
  RecycleBinItem,
  RuleMatchField,
  TabRecord,
  Tag,
} from '../types/index';
import { DEFAULT_TAG_COLOR, isTagColor } from '../utils/color';
import { DATA_VERSION, DEFAULT_CATEGORY_ID, DEFAULT_CATEGORY_NAME } from '../utils/id';
import { CodedError } from './errors';
import { classifyUrl, isHttpUrlString, normalizePattern } from './url';

function fail(code: ErrorCode, message: string): never {
  throw new CodedError(code, message);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function readProp(obj: Record<string, unknown>, key: string, path: string, code: ErrorCode): unknown {
  if (!hasOwn(obj, key)) {
    fail(code, `${path}.${key} 缺失`);
  }
  return obj[key];
}

function asObject(value: unknown, path: string, code: ErrorCode): Record<string, unknown> {
  if (!isPlainObject(value)) {
    fail(code, `${path} 必须为对象`);
  }
  return value;
}

function asArray(value: unknown, path: string, code: ErrorCode): unknown[] {
  if (!Array.isArray(value)) {
    fail(code, `${path} 必须为数组`);
  }
  return value;
}

function asString(value: unknown, path: string, code: ErrorCode): string {
  if (typeof value !== 'string') {
    fail(code, `${path} 必须为字符串`);
  }
  return value;
}

function asNonEmptyString(value: unknown, path: string, code: ErrorCode): string {
  const str = asString(value, path, code);
  if (str.trim() === '') {
    fail(code, `${path} 不能为空`);
  }
  return str;
}

function asBoolean(value: unknown, path: string, code: ErrorCode): boolean {
  if (typeof value !== 'boolean') {
    fail(code, `${path} 必须为布尔值`);
  }
  return value;
}

function asPositiveInt(value: unknown, path: string, code: ErrorCode): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    fail(code, `${path} 必须为正整数`);
  }
  return value;
}

function asNonNegativeInt(value: unknown, path: string, code: ErrorCode): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    fail(code, `${path} 必须为非负整数`);
  }
  return value;
}

export function validateVersion(value: unknown, typeErrorCode: ErrorCode): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    fail(typeErrorCode, '数据版本缺失或不是整数');
  }
  if (value !== DATA_VERSION) {
    if (value > DATA_VERSION) {
      fail('VERSION_UNSUPPORTED', `数据版本 ${value} 高于当前支持的版本 ${DATA_VERSION}`);
    }
    fail('VERSION_UNSUPPORTED', `不支持的数据版本 ${value}`);
  }
  return value;
}

function normalizeNameKey(name: string): string {
  return name.trim().toLowerCase();
}

interface ParseOptions {
  code: ErrorCode;
}

function parseCategory(value: unknown, path: string, opts: ParseOptions): Category {
  const obj = asObject(value, path, opts.code);
  const id = asNonEmptyString(readProp(obj, 'id', path, opts.code), `${path}.id`, opts.code);
  const name = asNonEmptyString(readProp(obj, 'name', path, opts.code), `${path}.name`, opts.code);
  const createdAt = asPositiveInt(readProp(obj, 'createdAt', path, opts.code), `${path}.createdAt`, opts.code);
  const updatedAt = asPositiveInt(readProp(obj, 'updatedAt', path, opts.code), `${path}.updatedAt`, opts.code);
  return { id, name, createdAt, updatedAt };
}

function parseTag(value: unknown, path: string, opts: ParseOptions): Tag {
  const obj = asObject(value, path, opts.code);
  const id = asNonEmptyString(readProp(obj, 'id', path, opts.code), `${path}.id`, opts.code);
  const name = asNonEmptyString(readProp(obj, 'name', path, opts.code), `${path}.name`, opts.code);
  const rawColor = hasOwn(obj, 'color') ? obj.color : DEFAULT_TAG_COLOR;
  if (!isTagColor(rawColor)) {
    fail(opts.code, `${path}.color 必须为 #RRGGBB 颜色`);
  }
  const createdAt = asPositiveInt(readProp(obj, 'createdAt', path, opts.code), `${path}.createdAt`, opts.code);
  const updatedAt = asPositiveInt(readProp(obj, 'updatedAt', path, opts.code), `${path}.updatedAt`, opts.code);
  return { id, name, color: rawColor.toLowerCase(), createdAt, updatedAt };
}

function parseCanonicalIdList(
  value: unknown,
  path: string,
  opts: ParseOptions,
  allowed: ReadonlySet<string>,
): string[] {
  const arr = asArray(value, path, opts.code);
  const result: string[] = [];
  for (let i = 0; i < arr.length; i += 1) {
    const id = asNonEmptyString(arr[i], `${path}[${i}]`, opts.code);
    if (!allowed.has(id)) {
      fail(opts.code, `${path}[${i}] 引用了不存在的 Tag`);
    }
    if (result.length > 0 && !(result[result.length - 1] < id)) {
      fail(opts.code, `${path} 必须去重并按字符串升序`);
    }
    result.push(id);
  }
  return result;
}

function parseFavIconUrl(value: unknown, path: string, opts: ParseOptions): string | null {
  if (value === null) {
    return null;
  }
  if (typeof value !== 'string' || !isHttpUrlString(value)) {
    fail(opts.code, `${path} 必须为 http/https 地址或 null`);
  }
  return value;
}

interface ParsedTab {
  record: TabRecord;
  normalizedUrl: string;
}

function parseTabRecord(
  value: unknown,
  path: string,
  opts: ParseOptions,
  allowedTags: ReadonlySet<string>,
): ParsedTab {
  const obj = asObject(value, path, opts.code);
  const id = asNonEmptyString(readProp(obj, 'id', path, opts.code), `${path}.id`, opts.code);
  const title = asNonEmptyString(readProp(obj, 'title', path, opts.code), `${path}.title`, opts.code);
  const url = asString(readProp(obj, 'url', path, opts.code), `${path}.url`, opts.code);
  const validation = classifyUrl(url);
  if (!validation.ok) {
    fail(opts.code, `${path}.url 不是合法的 http/https 地址`);
  }
  const favIconUrl = parseFavIconUrl(readProp(obj, 'favIconUrl', path, opts.code), `${path}.favIconUrl`, opts);
  const categoryId = asNonEmptyString(
    readProp(obj, 'categoryId', path, opts.code),
    `${path}.categoryId`,
    opts.code,
  );
  const tagIds = parseCanonicalIdList(readProp(obj, 'tagIds', path, opts.code), `${path}.tagIds`, opts, allowedTags);
  const order = asNonNegativeInt(readProp(obj, 'order', path, opts.code), `${path}.order`, opts.code);
  const createdAt = asPositiveInt(readProp(obj, 'createdAt', path, opts.code), `${path}.createdAt`, opts.code);
  return {
    record: { id, title, url, favIconUrl, categoryId, tagIds, order, createdAt },
    normalizedUrl: validation.normalized,
  };
}

const MATCH_FIELDS: readonly RuleMatchField[] = ['domain', 'url', 'title'];

function parseMatchField(value: unknown, path: string, opts: ParseOptions): RuleMatchField {
  const str = asString(value, path, opts.code);
  if (!(MATCH_FIELDS as readonly string[]).includes(str)) {
    fail(opts.code, `${path} 必须为 domain、url 或 title`);
  }
  return str as RuleMatchField;
}

interface RuleParseOptions {
  patternMode: 'canonical' | 'accept';
  targetCategoryExists: (categoryId: string) => boolean;
}

function parseRule(
  value: unknown,
  path: string,
  opts: ParseOptions,
  allowedTags: ReadonlySet<string>,
  ruleOpts: RuleParseOptions,
): AutoRule {
  const obj = asObject(value, path, opts.code);
  const id = asNonEmptyString(readProp(obj, 'id', path, opts.code), `${path}.id`, opts.code);
  const name = asNonEmptyString(readProp(obj, 'name', path, opts.code), `${path}.name`, opts.code);
  const enabled = asBoolean(readProp(obj, 'enabled', path, opts.code), `${path}.enabled`, opts.code);
  const matchField = parseMatchField(readProp(obj, 'matchField', path, opts.code), `${path}.matchField`, opts);
  const pattern = asString(readProp(obj, 'pattern', path, opts.code), `${path}.pattern`, opts.code);
  const normalized = normalizePattern(matchField, pattern);
  if (normalized === null) {
    fail(opts.code, `${path}.pattern 不能为空或格式不合法`);
  }
  if (ruleOpts.patternMode === 'canonical' && normalized !== pattern) {
    fail(opts.code, `${path}.pattern 必须为规范化后的小写形式`);
  }
  const targetCategoryId = asNonEmptyString(
    readProp(obj, 'targetCategoryId', path, opts.code),
    `${path}.targetCategoryId`,
    opts.code,
  );
  if (!ruleOpts.targetCategoryExists(targetCategoryId)) {
    fail(opts.code, `${path}.targetCategoryId 引用了不存在的分类`);
  }
  const addTagIds = parseCanonicalIdList(
    readProp(obj, 'addTagIds', path, opts.code),
    `${path}.addTagIds`,
    opts,
    allowedTags,
  );
  const order = asNonNegativeInt(readProp(obj, 'order', path, opts.code), `${path}.order`, opts.code);
  const createdAt = asPositiveInt(readProp(obj, 'createdAt', path, opts.code), `${path}.createdAt`, opts.code);
  const updatedAt = asPositiveInt(readProp(obj, 'updatedAt', path, opts.code), `${path}.updatedAt`, opts.code);
  return {
    id,
    name,
    enabled,
    matchField,
    pattern: ruleOpts.patternMode === 'accept' ? pattern : normalized,
    targetCategoryId,
    addTagIds,
    order,
    createdAt,
    updatedAt,
  };
}

function parseCategorySnapshot(
  value: unknown,
  path: string,
  opts: ParseOptions,
  allowedTags: ReadonlySet<string>,
): CategorySnapshot {
  const obj = asObject(value, path, opts.code);
  const category = parseCategory(readProp(obj, 'category', path, opts.code), `${path}.category`, opts);
  if (category.id === DEFAULT_CATEGORY_ID) {
    fail(opts.code, `${path}.category 不能使用默认分类 ID`);
  }
  if (normalizeNameKey(category.name) === normalizeNameKey(DEFAULT_CATEGORY_NAME)) {
    fail(opts.code, `${path}.category 不能使用“${DEFAULT_CATEGORY_NAME}”名称`);
  }
  const tabsRaw = asArray(readProp(obj, 'tabs', path, opts.code), `${path}.tabs`, opts.code);
  const tabs: TabRecord[] = [];
  for (let i = 0; i < tabsRaw.length; i += 1) {
    const parsed = parseTabRecord(tabsRaw[i], `${path}.tabs[${i}]`, opts, allowedTags);
    if (parsed.record.categoryId !== category.id) {
      fail(opts.code, `${path}.tabs[${i}].categoryId 必须等于快照分类 ID`);
    }
    tabs.push(parsed.record);
  }
  const rulesRaw = asArray(readProp(obj, 'rules', path, opts.code), `${path}.rules`, opts.code);
  const rules: AutoRule[] = [];
  for (let i = 0; i < rulesRaw.length; i += 1) {
    const rule = parseRule(rulesRaw[i], `${path}.rules[${i}]`, opts, allowedTags, {
      patternMode: 'canonical',
      targetCategoryExists: (categoryId) => categoryId === category.id,
    });
    rules.push(rule);
  }
  return { category, tabs, rules };
}

function parseRecycleItem(
  value: unknown,
  path: string,
  opts: ParseOptions,
  allowedTags: ReadonlySet<string>,
): RecycleBinItem {
  const obj = asObject(value, path, opts.code);
  const id = asNonEmptyString(readProp(obj, 'id', path, opts.code), `${path}.id`, opts.code);
  const type = asString(readProp(obj, 'type', path, opts.code), `${path}.type`, opts.code);
  const originalId = asNonEmptyString(readProp(obj, 'originalId', path, opts.code), `${path}.originalId`, opts.code);
  const deletedAt = asPositiveInt(readProp(obj, 'deletedAt', path, opts.code), `${path}.deletedAt`, opts.code);
  const rawSnapshot = readProp(obj, 'snapshot', path, opts.code);
  if (type === 'tab') {
    const originalCategoryId = asNonEmptyString(
      readProp(obj, 'originalCategoryId', path, opts.code),
      `${path}.originalCategoryId`,
      opts.code,
    );
    const parsed = parseTabRecord(rawSnapshot, `${path}.snapshot`, opts, allowedTags);
    if (parsed.record.categoryId !== originalCategoryId) {
      fail(opts.code, `${path}.snapshot.categoryId 必须等于 originalCategoryId`);
    }
    return {
      id,
      type,
      originalId,
      deletedAt,
      originalCategoryId,
      snapshot: parsed.record,
    };
  }
  if (type === 'category') {
    const snapshot = parseCategorySnapshot(rawSnapshot, `${path}.snapshot`, opts, allowedTags);
    return { id, type, originalId, deletedAt, snapshot };
  }
  fail(opts.code, `${path}.type 必须为 tab 或 category`);
}

interface ParsedContent {
  categories: Category[];
  tabs: TabRecord[];
  tags: Tag[];
  rules: AutoRule[];
  recycleBin: RecycleBinItem[];
}

interface ContentOptions {
  rootName: string;
  patternMode: 'canonical' | 'accept';
  requireDefaultCategory: boolean;
}

function parseActiveContent(root: Record<string, unknown>, code: ErrorCode, options: ContentOptions): ParsedContent {
  const opts: ParseOptions = { code };
  const path = options.rootName;

  const categoriesRaw = asArray(readProp(root, 'categories', path, code), `${path}.categories`, code);
  const categories: Category[] = [];
  const categoryIds = new Set<string>();
  const categoryNameKeys = new Set<string>();
  let defaultCount = 0;
  for (let i = 0; i < categoriesRaw.length; i += 1) {
    const category = parseCategory(categoriesRaw[i], `${path}.categories[${i}]`, opts);
    if (categoryIds.has(category.id)) {
      fail(code, `${path}.categories[${i}].id 重复`);
    }
    const nameKey = normalizeNameKey(category.name);
    if (categoryNameKeys.has(nameKey)) {
      fail(code, `${path}.categories[${i}].name 与已有分类重名`);
    }
    if (category.id === DEFAULT_CATEGORY_ID) {
      if (category.name !== DEFAULT_CATEGORY_NAME) {
        fail(code, `${path}.categories[${i}] 的默认分类名称必须为“${DEFAULT_CATEGORY_NAME}”`);
      }
      defaultCount += 1;
    } else if (nameKey === normalizeNameKey(DEFAULT_CATEGORY_NAME)) {
      fail(code, `${path}.categories[${i}] 不能使用保留名称“${DEFAULT_CATEGORY_NAME}”`);
    }
    categoryIds.add(category.id);
    categoryNameKeys.add(nameKey);
    categories.push(category);
  }
  if (options.requireDefaultCategory && defaultCount !== 1) {
    fail(code, `分类中必须恰好包含一个 id 为 default、名称为“${DEFAULT_CATEGORY_NAME}”的默认分类`);
  }

  const tagsRaw = asArray(readProp(root, 'tags', path, code), `${path}.tags`, code);
  const tags: Tag[] = [];
  const tagIds = new Set<string>();
  const tagNameKeys = new Set<string>();
  for (let i = 0; i < tagsRaw.length; i += 1) {
    const tag = parseTag(tagsRaw[i], `${path}.tags[${i}]`, opts);
    if (tagIds.has(tag.id)) {
      fail(code, `${path}.tags[${i}].id 重复`);
    }
    const nameKey = normalizeNameKey(tag.name);
    if (tagNameKeys.has(nameKey)) {
      fail(code, `${path}.tags[${i}].name 与已有 Tag 重名`);
    }
    tagIds.add(tag.id);
    tagNameKeys.add(nameKey);
    tags.push(tag);
  }

  const tabsRaw = asArray(readProp(root, 'tabs', path, code), `${path}.tabs`, code);
  const tabs: TabRecord[] = [];
  const usedTabIds = new Set<string>();
  const tabsByCategory = new Map<string, ParsedTab[]>();
  for (let i = 0; i < tabsRaw.length; i += 1) {
    const parsed = parseTabRecord(tabsRaw[i], `${path}.tabs[${i}]`, opts, tagIds);
    const record = parsed.record;
    if (usedTabIds.has(record.id)) {
      fail(code, `${path}.tabs[${i}].id 重复`);
    }
    if (!categoryIds.has(record.categoryId)) {
      fail(code, `${path}.tabs[${i}].categoryId 引用了不存在的分类`);
    }
    usedTabIds.add(record.id);
    tabs.push(record);
    const bucket = tabsByCategory.get(record.categoryId);
    if (bucket) {
      bucket.push(parsed);
    } else {
      tabsByCategory.set(record.categoryId, [parsed]);
    }
  }
  for (const [categoryId, bucket] of tabsByCategory) {
    const seenOrders = new Set<number>();
    for (const item of bucket) {
      if (item.record.order >= bucket.length || seenOrders.has(item.record.order)) {
        fail(code, `分类 ${categoryId} 内 Tab 的 order 必须为从 0 开始的连续整数`);
      }
      seenOrders.add(item.record.order);
    }
    const seenUrls = new Set<string>();
    for (const item of bucket) {
      if (seenUrls.has(item.normalizedUrl)) {
        fail(code, `分类 ${categoryId} 内存在标准化 URL 重复的 Tab`);
      }
      seenUrls.add(item.normalizedUrl);
    }
  }

  const rulesRaw = asArray(readProp(root, 'rules', path, code), `${path}.rules`, code);
  const rules: AutoRule[] = [];
  const usedRuleIds = new Set<string>();
  const seenRuleOrders = new Set<number>();
  for (let i = 0; i < rulesRaw.length; i += 1) {
    const rule = parseRule(rulesRaw[i], `${path}.rules[${i}]`, opts, tagIds, {
      patternMode: options.patternMode,
      targetCategoryExists: (categoryId) => categoryIds.has(categoryId),
    });
    if (usedRuleIds.has(rule.id)) {
      fail(code, `${path}.rules[${i}].id 重复`);
    }
    if (rule.order >= rulesRaw.length || seenRuleOrders.has(rule.order)) {
      fail(code, `${path}.rules 的 order 必须为从 0 开始的连续整数`);
    }
    usedRuleIds.add(rule.id);
    seenRuleOrders.add(rule.order);
    rules.push(rule);
  }

  const recycleRaw = asArray(readProp(root, 'recycleBin', path, code), `${path}.recycleBin`, code);
  const recycleBin: RecycleBinItem[] = [];
  const usedRecycleIds = new Set<string>();
  for (let i = 0; i < recycleRaw.length; i += 1) {
    const item = parseRecycleItem(recycleRaw[i], `${path}.recycleBin[${i}]`, opts, tagIds);
    if (usedRecycleIds.has(item.id)) {
      fail(code, `${path}.recycleBin[${i}].id 重复`);
    }
    usedRecycleIds.add(item.id);
    recycleBin.push(item);
  }

  return { categories, tabs, tags, rules, recycleBin };
}

export function createDefaultLibraryState(now: number): LibraryState {
  if (!Number.isSafeInteger(now) || now <= 0) {
    fail('INVALID_INPUT', '默认播种时间必须为正整数');
  }
  return {
    version: DATA_VERSION,
    revision: 1,
    categories: [
      {
        id: DEFAULT_CATEGORY_ID,
        name: DEFAULT_CATEGORY_NAME,
        createdAt: now,
        updatedAt: now,
      },
    ],
    tabs: [],
    tags: [],
    rules: [],
    recycleBin: [],
  };
}

export function validateLibraryState(value: unknown): LibraryState {
  const code: ErrorCode = 'INVALID_STATE';
  const root = asObject(value, 'library', code);
  const version = validateVersion(readProp(root, 'version', 'library', code), code);
  const revision = asPositiveInt(readProp(root, 'revision', 'library', code), 'library.revision', code);
  const content = parseActiveContent(root, code, {
    rootName: 'library',
    patternMode: 'canonical',
    requireDefaultCategory: true,
  });
  return {
    version,
    revision,
    categories: content.categories,
    tabs: content.tabs,
    tags: content.tags,
    rules: content.rules,
    recycleBin: content.recycleBin,
  };
}

export function validateBackupData(value: unknown): BackupData {
  const code: ErrorCode = 'INVALID_INPUT';
  const root = asObject(value, 'backup', code);
  const version = validateVersion(readProp(root, 'version', 'backup', code), code);
  const exportedAt = asPositiveInt(readProp(root, 'exportedAt', 'backup', code), 'backup.exportedAt', code);
  const content = parseActiveContent(root, code, {
    rootName: 'backup',
    patternMode: 'accept',
    requireDefaultCategory: true,
  });
  return {
    version,
    exportedAt,
    categories: content.categories,
    tabs: content.tabs,
    tags: content.tags,
    rules: content.rules,
    recycleBin: content.recycleBin,
  };
}
