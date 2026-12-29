export type CategoryId = string;
export type TabId = string;
export type TagId = string;
export type RuleId = string;
export type RecycleItemId = string;

export interface Category {
  id: CategoryId;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface TabRecord {
  id: TabId;
  title: string;
  url: string;
  favIconUrl: string | null;
  categoryId: CategoryId;
  tagIds: TagId[];
  order: number;
  createdAt: number;
}

export interface Tag {
  id: TagId;
  name: string;
  color: string;
  createdAt: number;
  updatedAt: number;
}

export type RuleMatchField = 'domain' | 'url' | 'title';

export interface AutoRule {
  id: RuleId;
  name: string;
  enabled: boolean;
  matchField: RuleMatchField;
  pattern: string;
  targetCategoryId: CategoryId;
  addTagIds: TagId[];
  order: number;
  createdAt: number;
  updatedAt: number;
}

export interface CategorySnapshot {
  category: Category;
  tabs: TabRecord[];
  rules: AutoRule[];
}

export type RecycleItemType = 'tab' | 'category';

export interface RecycleBinItem {
  id: RecycleItemId;
  type: RecycleItemType;
  originalId: string;
  deletedAt: number;
  originalCategoryId?: CategoryId;
  snapshot: TabRecord | CategorySnapshot;
}

export interface BackupData {
  version: number;
  exportedAt: number;
  categories: Category[];
  tabs: TabRecord[];
  tags: Tag[];
  rules: AutoRule[];
  recycleBin: RecycleBinItem[];
}

export interface LibraryState {
  version: number;
  revision: number;
  categories: Category[];
  tabs: TabRecord[];
  tags: Tag[];
  rules: AutoRule[];
  recycleBin: RecycleBinItem[];
}

export const SKIP_REASONS = [
  'BROWSER_INTERNAL',
  'LOCAL_FILE',
  'SCRIPT_URL',
  'DATA_URL',
  'EXTENSION_PAGE',
  'OTHER_UNSUPPORTED',
] as const;

export type SkipReason = (typeof SKIP_REASONS)[number];

export type SkipCounts = Record<SkipReason, number>;

export function createEmptySkipCounts(): SkipCounts {
  return {
    BROWSER_INTERNAL: 0,
    LOCAL_FILE: 0,
    SCRIPT_URL: 0,
    DATA_URL: 0,
    EXTENSION_PAGE: 0,
    OTHER_UNSUPPORTED: 0,
  };
}

export interface TabCandidate {
  sourceTabId: number;
  title: string;
  url: string;
  favIconUrl: string | null;
}

export interface SaveSummary {
  newCount: number;
  mergedCount: number;
  autoRoutedCount: number;
  skipped: SkipCounts;
  closedCount: number;
  keptCount: number;
  closeFailures: number;
}

export interface OpenFailure {
  tabId: string;
  message: string;
}

export interface OpenTabsResult {
  openedCount: number;
  failedCount: number;
  failures: OpenFailure[];
}

export type OpenCategoryTarget = 'currentWindow' | 'newWindow' | 'nativeTabGroup';

export interface OpenCategoryResult {
  target: OpenCategoryTarget;
  openedCount: number;
  failedCount: number;
  failures: OpenFailure[];
  grouped: boolean;
  titleSet: boolean;
  groupError: string | null;
}

export interface MoveSummary {
  movedCount: number;
  mergedCount: number;
  skippedCount: number;
}

export interface DeleteSummary {
  deletedCount: number;
  skippedCount: number;
}

export interface ReorderResult {
  changed: boolean;
}

export interface RestoreTabSummary {
  kind: 'tab';
  action: 'restored' | 'merged';
  targetCategoryId: CategoryId;
  idRemapped: boolean;
  tagsMerged: boolean;
}

export interface RestoreCategorySummary {
  kind: 'category';
  newCategoryId: CategoryId;
  name: string;
  nameSuffixed: boolean;
  idRemapped: boolean;
  tabsAdded: number;
  tabsMerged: number;
  rulesRestored: number;
}

export type RestoreSummary = RestoreTabSummary | RestoreCategorySummary;

export interface PurgeSummary {
  purgedCount: number;
}

export interface ClearRecycleSummary {
  clearedCount: number;
}

export interface CategoryDeleteResult {
  recycleItemId: RecycleItemId;
  tabCount: number;
  ruleCount: number;
}

export interface TagDeleteResult {
  affectedTabs: number;
  affectedRules: number;
}

export interface TagAssignResult {
  assignedCount: number;
  skippedCount: number;
  changed: boolean;
}

export interface TagUnassignResult {
  unassignedCount: number;
  skippedCount: number;
  changed: boolean;
}

export interface RuleInput {
  name: string;
  enabled: boolean;
  matchField: RuleMatchField;
  pattern: string;
  targetCategoryId: CategoryId;
  addTagIds: TagId[];
}

export interface RuleUpdateInput extends RuleInput {
  ruleId: RuleId;
}

export interface RuleMoveResult {
  moved: boolean;
}

export interface RuleDeleteResult {
  deleted: boolean;
}

export interface OpenTabGroupInfo {
  id: number;
  title: string;
  color: string;
  collapsed: boolean;
}

export interface OpenTabInfo {
  windowId: number;
  sourceTabId: number;
  index: number;
  title: string;
  url: string;
  domain: string;
  favIconUrl: string | null;
  eligible: boolean;
  skipReason: SkipReason | null;
  active: boolean;
  pinned: boolean;
  discarded: boolean;
  group: OpenTabGroupInfo | null;
}

export interface OpenWindowTabs {
  windowId: number;
  focused: boolean;
  tabs: OpenTabInfo[];
}

export interface ListOpenTabsResult {
  windows: OpenWindowTabs[];
  groupQueryFailed: boolean;
}

export interface WindowTabIds {
  windowId: number;
  tabIds: number[];
}

export type DiscardSkipReason = 'ACTIVE_TAB' | 'ALREADY_DISCARDED' | 'NOT_FOUND';

export type DiscardSkipCounts = Record<DiscardSkipReason, number>;

export interface DiscardFailure {
  tabId: number;
  message: string;
}

export interface DiscardSummary {
  discardedCount: number;
  skipped: DiscardSkipCounts;
  failedCount: number;
  failures: DiscardFailure[];
}

export interface OpenManagerResult {
  focused: boolean;
}

export interface ExportResult {
  filename: string;
  json: string;
}

export interface ImportSummary {
  added: {
    categories: number;
    tags: number;
    rules: number;
    tabs: number;
    recycleItems: number;
  };
  merged: {
    categories: number;
    tags: number;
    rules: number;
    tabs: number;
  };
  skipped: {
    recycleItems: number;
  };
  totalAdded: number;
  totalMerged: number;
  totalSkipped: number;
}
