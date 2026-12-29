import type {
  AutoRule,
  Category,
  CategoryDeleteResult,
  ClearRecycleSummary,
  DeleteSummary,
  DiscardSummary,
  ExportResult,
  ImportSummary,
  LibraryState,
  ListOpenTabsResult,
  MoveSummary,
  OpenCategoryResult,
  OpenCategoryTarget,
  OpenManagerResult,
  OpenTabsResult,
  PurgeSummary,
  ReorderResult,
  RestoreSummary,
  RuleDeleteResult,
  RuleInput,
  RuleMoveResult,
  SaveSummary,
  Tag,
  TagAssignResult,
  TagDeleteResult,
  TagUnassignResult,
  WindowTabIds,
} from './index';

export const ERROR_CODES = [
  'INVALID_INPUT',
  'INVALID_STATE',
  'NOT_FOUND',
  'CONFLICT',
  'STORAGE_FAILED',
  'BROWSER_FAILED',
  'VERSION_UNSUPPORTED',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface CommandErrorPayload {
  code: ErrorCode;
  message: string;
}

export interface CommandRequest {
  kind: 'cubbytab.command';
  name: string;
  payload?: unknown;
}

export type CommandResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: CommandErrorPayload };

export interface StateChangedEvent {
  kind: 'state.changed';
  state: LibraryState;
}

export type BackgroundEvent = StateChangedEvent;

export type CommandSource = 'background' | 'popup' | 'manager';

export interface RequestContext {
  source: CommandSource;
  windowId?: number;
}

export type CommandScope = 'current' | 'all';
export type SaveScope = 'selected' | 'all';
export type SaveMode = 'save' | 'saveAndClose';
export type RuleMoveDirection = 'up' | 'down';

export interface ListOpenTabsPayload {
  scope: CommandScope;
}

export interface SaveTabsPayload {
  scope: SaveScope;
  tabIds?: number[];
  categoryId: string;
  mode: SaveMode;
}

export interface SaveAcrossWindowsPayload {
  items: WindowTabIds[];
  categoryId: string;
}

export interface OpenSavedTabsPayload {
  tabIds: string[];
  background?: boolean;
  newWindow?: boolean;
}

export interface OpenCategoryPayload {
  categoryId: string;
  target: OpenCategoryTarget;
  background?: boolean;
}

export interface MoveTabsPayload {
  tabIds: string[];
  categoryId: string;
}

export interface ReorderTabPayload {
  categoryId: string;
  tabId: string;
  toIndex: number;
}

export interface DeleteTabsPayload {
  tabIds: string[];
}

export interface DiscardTabsPayload {
  items: WindowTabIds[];
}

export interface CategoryCreatePayload {
  name: string;
}

export interface CategoryRenamePayload {
  categoryId: string;
  name: string;
}

export interface CategoryDeletePayload {
  categoryId: string;
}

export interface TagCreatePayload {
  name: string;
  color?: string;
}

export interface TagRenamePayload {
  tagId: string;
  name: string;
  color?: string;
}

export interface TagDeletePayload {
  tagId: string;
}

export interface TagAssignPayload {
  tabIds: string[];
  tagIds: string[];
}

export interface TagUnassignPayload {
  tabIds: string[];
  tagIds: string[];
}

export interface RuleUpdatePayload {
  ruleId: string;
  name: string;
  enabled: boolean;
  matchField: AutoRule['matchField'];
  pattern: string;
  targetCategoryId: string;
  addTagIds: string[];
}

export interface RuleDeletePayload {
  ruleId: string;
}

export interface RuleTogglePayload {
  ruleId: string;
  enabled: boolean;
}

export interface RuleMovePayload {
  ruleId: string;
  direction: RuleMoveDirection;
}

export interface RecycleRestorePayload {
  itemId: string;
}

export interface RecyclePurgePayload {
  itemId: string;
}

export interface TransferPreviewImportPayload {
  json: string;
}

export interface TransferCommitImportPayload {
  json: string;
}

export interface StateGetResult {
  state: LibraryState;
}

export interface CategoryMutationResult {
  category: Category;
}

export interface TagMutationResult {
  tag: Tag;
}

export interface RuleMutationResult {
  rule: AutoRule;
}

export interface RuleCreateResult {
  rule: AutoRule;
}

export interface RuleUpdateResult {
  rule: AutoRule;
}

export interface RuleToggleResult {
  rule: AutoRule;
}

export interface CommandMap {
  'state.get': { payload: undefined; result: StateGetResult };
  'app.openManager': { payload: undefined; result: OpenManagerResult };
  'browser.listOpenTabs': { payload: ListOpenTabsPayload; result: ListOpenTabsResult };
  'tabs.save': { payload: SaveTabsPayload; result: SaveSummary };
  'tabs.saveAcrossWindows': { payload: SaveAcrossWindowsPayload; result: SaveSummary };
  'tabs.open': { payload: OpenSavedTabsPayload; result: OpenTabsResult };
  'tabs.openCategory': { payload: OpenCategoryPayload; result: OpenCategoryResult };
  'tabs.move': { payload: MoveTabsPayload; result: MoveSummary };
  'tabs.reorder': { payload: ReorderTabPayload; result: ReorderResult };
  'tabs.delete': { payload: DeleteTabsPayload; result: DeleteSummary };
  'tabs.discard': { payload: DiscardTabsPayload; result: DiscardSummary };
  'category.create': { payload: CategoryCreatePayload; result: CategoryMutationResult };
  'category.rename': { payload: CategoryRenamePayload; result: CategoryMutationResult };
  'category.delete': { payload: CategoryDeletePayload; result: CategoryDeleteResult };
  'tag.create': { payload: TagCreatePayload; result: TagMutationResult };
  'tag.rename': { payload: TagRenamePayload; result: TagMutationResult };
  'tag.delete': { payload: TagDeletePayload; result: TagDeleteResult };
  'tag.assign': { payload: TagAssignPayload; result: TagAssignResult };
  'tag.unassign': { payload: TagUnassignPayload; result: TagUnassignResult };
  'rule.create': { payload: RuleInput; result: RuleCreateResult };
  'rule.update': { payload: RuleUpdatePayload; result: RuleUpdateResult };
  'rule.delete': { payload: RuleDeletePayload; result: RuleDeleteResult };
  'rule.toggle': { payload: RuleTogglePayload; result: RuleToggleResult };
  'rule.move': { payload: RuleMovePayload; result: RuleMoveResult };
  'recycle.restore': { payload: RecycleRestorePayload; result: RestoreSummary };
  'recycle.purge': { payload: RecyclePurgePayload; result: PurgeSummary };
  'recycle.clear': { payload: undefined; result: ClearRecycleSummary };
  'transfer.export': { payload: undefined; result: ExportResult };
  'transfer.previewImport': { payload: TransferPreviewImportPayload; result: ImportSummary };
  'transfer.commitImport': { payload: TransferCommitImportPayload; result: ImportSummary };
}

export type CommandName = keyof CommandMap;

export const COMMAND_NAMES: readonly CommandName[] = [
  'state.get',
  'app.openManager',
  'browser.listOpenTabs',
  'tabs.save',
  'tabs.saveAcrossWindows',
  'tabs.open',
  'tabs.openCategory',
  'tabs.move',
  'tabs.reorder',
  'tabs.delete',
  'tabs.discard',
  'category.create',
  'category.rename',
  'category.delete',
  'tag.create',
  'tag.rename',
  'tag.delete',
  'tag.assign',
  'tag.unassign',
  'rule.create',
  'rule.update',
  'rule.delete',
  'rule.toggle',
  'rule.move',
  'recycle.restore',
  'recycle.purge',
  'recycle.clear',
  'transfer.export',
  'transfer.previewImport',
  'transfer.commitImport',
];

export function isCommandName(value: unknown): value is CommandName {
  return typeof value === 'string' && (COMMAND_NAMES as readonly string[]).includes(value);
}
