import type {
  AutoRule,
  LibraryState,
  RuleDeleteResult,
  RuleInput,
  RuleMatchField,
  RuleMoveResult,
  RuleUpdateInput,
} from '../types/index';
import { CodedError } from './errors';
import { canonicalTagIds, type RuleMatchInput, type RuleMatchResult, type RuleMatcher } from './tab';
import { matchDomainSuffix, normalizePattern } from './url';

const MATCH_FIELDS: readonly RuleMatchField[] = ['domain', 'url', 'title'];

function normalizeMatchField(value: unknown): RuleMatchField {
  if (typeof value !== 'string' || !(MATCH_FIELDS as readonly string[]).includes(value)) {
    throw new CodedError('INVALID_INPUT', '规则匹配方式无效');
  }
  return value as RuleMatchField;
}

export function normalizeRuleName(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new CodedError('INVALID_INPUT', '规则名称不能为空');
  }
  return raw.trim();
}

export function normalizeRulePattern(matchField: RuleMatchField, rawPattern: unknown): string {
  const field = normalizeMatchField(matchField);
  const pattern = normalizePattern(field, rawPattern);
  if (pattern === null) {
    throw new CodedError('INVALID_INPUT', '规则匹配模式不能为空或格式不合法');
  }
  return pattern;
}

interface NormalizedRuleInput {
  name: string;
  enabled: boolean;
  matchField: RuleMatchField;
  pattern: string;
  targetCategoryId: string;
  addTagIds: string[];
}

function normalizeRuleInput(state: LibraryState, input: RuleInput): NormalizedRuleInput {
  if (typeof input !== 'object' || input === null) {
    throw new CodedError('INVALID_INPUT', '规则参数无效');
  }
  const name = normalizeRuleName(input.name);
  if (typeof input.enabled !== 'boolean') {
    throw new CodedError('INVALID_INPUT', '规则启用状态无效');
  }
  const matchField = normalizeMatchField(input.matchField);
  const pattern = normalizeRulePattern(matchField, input.pattern);
  if (typeof input.targetCategoryId !== 'string' || input.targetCategoryId.trim() === '') {
    throw new CodedError('INVALID_INPUT', '目标分类无效');
  }
  if (!state.categories.some((category) => category.id === input.targetCategoryId)) {
    throw new CodedError('NOT_FOUND', '目标分类不存在');
  }
  if (!Array.isArray(input.addTagIds)) {
    throw new CodedError('INVALID_INPUT', 'Tag 参数无效');
  }
  for (const tagId of input.addTagIds) {
    if (typeof tagId !== 'string' || tagId.trim() === '') {
      throw new CodedError('INVALID_INPUT', 'Tag 参数无效');
    }
  }
  const addTagIds = canonicalTagIds(input.addTagIds);
  const existingTags = new Set(state.tags.map((tag) => tag.id));
  for (const tagId of addTagIds) {
    if (!existingTags.has(tagId)) {
      throw new CodedError('NOT_FOUND', 'Tag 不存在');
    }
  }
  return {
    name,
    enabled: input.enabled,
    matchField,
    pattern,
    targetCategoryId: input.targetCategoryId,
    addTagIds,
  };
}

export function sortRules(rules: readonly AutoRule[]): AutoRule[] {
  return rules.slice().sort((left, right) => {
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

export interface CreateRuleOptions {
  input: RuleInput;
  now: number;
  newId: () => string;
}

export interface CreateRuleOutcome {
  state: LibraryState;
  rule: AutoRule;
}

export function createRule(state: LibraryState, options: CreateRuleOptions): CreateRuleOutcome {
  const input = normalizeRuleInput(state, options.input);
  const next = structuredClone(state);
  const rule: AutoRule = {
    id: options.newId(),
    name: input.name,
    enabled: input.enabled,
    matchField: input.matchField,
    pattern: input.pattern,
    targetCategoryId: input.targetCategoryId,
    addTagIds: input.addTagIds,
    order: next.rules.length,
    createdAt: options.now,
    updatedAt: options.now,
  };
  next.rules.push(rule);
  return { state: next, rule: structuredClone(rule) };
}

export interface UpdateRuleOptions {
  ruleId: string;
  input: RuleUpdateInput;
  now: number;
}

export interface UpdateRuleOutcome {
  state: LibraryState;
  rule: AutoRule;
}

export function updateRule(state: LibraryState, options: UpdateRuleOptions): UpdateRuleOutcome {
  const index = state.rules.findIndex((rule) => rule.id === options.ruleId);
  if (index === -1) {
    throw new CodedError('NOT_FOUND', '规则不存在');
  }
  const input = normalizeRuleInput(state, options.input);
  const next = structuredClone(state);
  const target = next.rules.find((rule) => rule.id === options.ruleId);
  if (!target) {
    throw new CodedError('NOT_FOUND', '规则不存在');
  }
  target.name = input.name;
  target.enabled = input.enabled;
  target.matchField = input.matchField;
  target.pattern = input.pattern;
  target.targetCategoryId = input.targetCategoryId;
  target.addTagIds = input.addTagIds;
  target.updatedAt = options.now;
  return { state: next, rule: structuredClone(target) };
}

export interface DeleteRuleOptions {
  ruleId: string;
}

export interface DeleteRuleOutcome {
  state: LibraryState;
  result: RuleDeleteResult;
}

export function deleteRule(state: LibraryState, options: DeleteRuleOptions): DeleteRuleOutcome {
  if (!state.rules.some((rule) => rule.id === options.ruleId)) {
    throw new CodedError('NOT_FOUND', '规则不存在');
  }
  const next = structuredClone(state);
  const remaining = sortRules(next.rules.filter((rule) => rule.id !== options.ruleId));
  remaining.forEach((rule, index) => {
    rule.order = index;
  });
  next.rules = remaining;
  return { state: next, result: { deleted: true } };
}

export interface ToggleRuleOptions {
  ruleId: string;
  enabled: boolean;
  now: number;
}

export interface ToggleRuleOutcome {
  state: LibraryState;
  rule: AutoRule;
  changed: boolean;
}

export function toggleRule(state: LibraryState, options: ToggleRuleOptions): ToggleRuleOutcome {
  if (typeof options.enabled !== 'boolean') {
    throw new CodedError('INVALID_INPUT', '规则启用状态无效');
  }
  const current = state.rules.find((rule) => rule.id === options.ruleId);
  if (!current) {
    throw new CodedError('NOT_FOUND', '规则不存在');
  }
  if (current.enabled === options.enabled) {
    return { state, rule: structuredClone(current), changed: false };
  }
  const next = structuredClone(state);
  const target = next.rules.find((rule) => rule.id === options.ruleId);
  if (!target) {
    throw new CodedError('NOT_FOUND', '规则不存在');
  }
  target.enabled = options.enabled;
  target.updatedAt = options.now;
  return { state: next, rule: structuredClone(target), changed: true };
}

export interface MoveRuleOptions {
  ruleId: string;
  direction: 'up' | 'down';
}

export interface MoveRuleOutcome {
  state: LibraryState;
  result: RuleMoveResult;
}

export function moveRule(state: LibraryState, options: MoveRuleOptions): MoveRuleOutcome {
  if (options.direction !== 'up' && options.direction !== 'down') {
    throw new CodedError('INVALID_INPUT', '移动方向无效');
  }
  const ordered = sortRules(state.rules);
  const fromIndex = ordered.findIndex((rule) => rule.id === options.ruleId);
  if (fromIndex === -1) {
    throw new CodedError('NOT_FOUND', '规则不存在');
  }
  const toIndex = options.direction === 'up' ? fromIndex - 1 : fromIndex + 1;
  if (toIndex < 0 || toIndex >= ordered.length) {
    return { state, result: { moved: false } };
  }
  const next = structuredClone(state);
  const nextOrdered = sortRules(next.rules);
  const [moved] = nextOrdered.splice(fromIndex, 1);
  if (!moved) {
    throw new CodedError('INVALID_STATE', '规则列表状态异常');
  }
  nextOrdered.splice(toIndex, 0, moved);
  nextOrdered.forEach((rule, index) => {
    rule.order = index;
  });
  next.rules = nextOrdered;
  return { state: next, result: { moved: true } };
}

export function matchesRule(rule: AutoRule, input: RuleMatchInput): boolean {
  switch (rule.matchField) {
    case 'domain':
      return matchDomainSuffix(input.hostname, rule.pattern);
    case 'url':
      return input.url.toLowerCase().includes(rule.pattern.toLowerCase());
    case 'title':
      return input.title.toLowerCase().includes(rule.pattern.toLowerCase());
    default:
      return false;
  }
}

export function evaluateRules(
  rules: readonly AutoRule[],
  input: RuleMatchInput,
): RuleMatchResult | null {
  for (const rule of sortRules(rules)) {
    if (!rule.enabled) {
      continue;
    }
    if (matchesRule(rule, input)) {
      return {
        targetCategoryId: rule.targetCategoryId,
        addTagIds: canonicalTagIds(rule.addTagIds),
      };
    }
  }
  return null;
}

export function createRuleMatcher(rules: readonly AutoRule[]): RuleMatcher {
  const ordered = sortRules(rules);
  return (input) => {
    for (const rule of ordered) {
      if (!rule.enabled) {
        continue;
      }
      if (matchesRule(rule, input)) {
        return {
          targetCategoryId: rule.targetCategoryId,
          addTagIds: canonicalTagIds(rule.addTagIds),
        };
      }
    }
    return null;
  };
}
