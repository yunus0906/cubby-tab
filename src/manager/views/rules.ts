import type { PageClient } from '../../adapters/chrome';
import type { AutoRule, LibraryState, RuleInput, RuleMatchField } from '../../types/index';
import { DEFAULT_CATEGORY_ID } from '../../utils/id';
import { sortRules } from '../../core/rules';
import { sortTagsForDisplay } from '../../core/tag';
import { clear, el } from '../../ui/dom';
import { openFormDialog } from '../../ui/dialog';
import type { Feedback } from '../../ui/feedback';
import { extractErrorMessage } from '../../ui/format';
import { sortCategoriesForSidebar } from '../routes';

export interface RulesViewDeps {
  client: PageClient;
  feedback: Feedback;
  requestRender(): void;
}

export interface RulesView {
  render(container: HTMLElement, state: LibraryState): void;
}

export const RULE_MATCH_FIELD_LABELS: Record<RuleMatchField, string> = {
  domain: '域名后缀',
  url: 'URL 包含',
  title: '页面标题包含',
};

export const RULE_MATCH_FIELD_OPTIONS: ReadonlyArray<{
  value: RuleMatchField;
  label: string;
}> = [
  { value: 'domain', label: '域名' },
  { value: 'url', label: 'URL' },
  { value: 'title', label: '页面标题' },
];

export function describeRuleMatch(rule: Pick<AutoRule, 'matchField' | 'pattern'>): string {
  return `${RULE_MATCH_FIELD_LABELS[rule.matchField]}：${rule.pattern}`;
}

export function describeRuleAction(
  rule: Pick<AutoRule, 'targetCategoryId' | 'addTagIds'>,
  state: Pick<LibraryState, 'categories' | 'tags'>,
): string {
  const category = state.categories.find((item) => item.id === rule.targetCategoryId);
  const categoryLabel = category ? category.name : '未知分类';
  const tags = state.tags;
  const tagLabels = rule.addTagIds.map((tagId) => tags.find((tag) => tag.id === tagId)?.name ?? '未知 Tag');
  const tagLabel = tagLabels.length > 0 ? tagLabels.join('、') : '无';
  return `目标分类：${categoryLabel}；附加 Tag：${tagLabel}`;
}

type BusyAction = { kind: 'toggle' | 'move'; ruleId: string } | null;

export function createRulesView(deps: RulesViewDeps): RulesView {
  let busyAction: BusyAction = null;

  function isBusy(): boolean {
    return busyAction !== null;
  }

  function buildRuleInput(
    values: Record<string, string | boolean>,
    tags: readonly { id: string }[],
  ): RuleInput {
    const name = typeof values.name === 'string' ? values.name : '';
    const pattern = typeof values.pattern === 'string' ? values.pattern : '';
    const targetCategoryId =
      typeof values.targetCategoryId === 'string' ? values.targetCategoryId : '';
    const rawField = values.matchField;
    const matchField: RuleMatchField =
      rawField === 'url' || rawField === 'title' ? rawField : 'domain';
    const addTagIds = tags
      .filter((_tag, index) => values[`tag_${index}`] === true)
      .map((tag) => tag.id);
    return {
      name,
      enabled: values.enabled === true,
      matchField,
      pattern,
      targetCategoryId,
      addTagIds,
    };
  }

  function openRuleDialog(state: LibraryState, editing: AutoRule | null): void {
    const categories = sortCategoriesForSidebar(state.categories);
    const tags = sortTagsForDisplay(state.tags);
    const fields = [
      {
        name: 'name',
        label: '规则名称',
        type: 'text' as const,
        value: editing?.name ?? '',
        placeholder: '输入规则名称',
      },
      {
        name: 'matchField',
        label: '匹配依据',
        type: 'radio' as const,
        value: editing?.matchField ?? 'domain',
        options: RULE_MATCH_FIELD_OPTIONS,
        hint: '页面标题指浏览器标签页上显示的标题文本；URL 和页面标题均为不区分大小写的包含匹配。',
      },
      {
        name: 'pattern',
        label: '匹配内容',
        type: 'text' as const,
        value: editing?.pattern ?? '',
        placeholder: '例如 example.com、/docs 或 产品文档',
        hint: '域名只填主机名，可写 example.com 或 *.example.com；URL 填网址中包含的文字；页面标题填标题中包含的文字。',
      },
      {
        name: 'targetCategoryId',
        label: '目标分类',
        type: 'select' as const,
        value: editing?.targetCategoryId ?? DEFAULT_CATEGORY_ID,
        options: categories.map((category) => ({
          value: category.id,
          label: category.name,
        })),
      },
      {
        name: 'enabled',
        label: '启用',
        type: 'checkbox' as const,
        value: editing?.enabled ?? true,
      },
      ...tags.map((tag, index) => ({
        name: `tag_${index}`,
        label: `附加 Tag：${tag.name}`,
        color: tag.color,
        type: 'checkbox' as const,
        value: editing?.addTagIds.includes(tag.id) ?? false,
      })),
    ];

    void openFormDialog({
      title: editing ? '编辑规则' : '新建规则',
      description: editing
        ? '修改后仅影响后续保存，已保存的 Tab 不会自动重新分类。'
        : '保存到默认分类且命中首条启用规则时自动归类并追加所选 Tag；手动选择非默认分类或移动/恢复 Tab 不触发规则。',
      fields,
      confirmLabel: editing ? '保存规则' : '创建规则',
      cancelLabel: '取消',
      onSubmit: async (values) => {
        const input = buildRuleInput(values, tags);
        try {
          const result = editing
            ? await deps.client.sendCommand('rule.update', { ...input, ruleId: editing.id })
            : await deps.client.sendCommand('rule.create', input);
          deps.feedback.clear();
          deps.feedback.status(
            editing ? `已更新规则「${result.rule.name}」` : `已创建规则「${result.rule.name}」`,
            'success',
          );
          return { close: true };
        } catch (error) {
          return { close: false, error: extractErrorMessage(error) };
        }
      },
    });
  }

  function openDeleteRuleDialog(rule: AutoRule): void {
    void openFormDialog({
      title: '删除规则',
      description: `确定删除规则「${rule.name}」吗？`,
      details: [
        '规则将被永久删除，不会进入回收站。',
        '已保存的 Tab 不会因此移动或修改。',
      ],
      confirmLabel: '删除规则',
      cancelLabel: '取消',
      danger: true,
      onSubmit: async () => {
        try {
          await deps.client.sendCommand('rule.delete', { ruleId: rule.id });
          deps.feedback.clear();
          deps.feedback.summary(
            '已删除规则',
            [`规则「${rule.name}」已永久删除，不会进入回收站。`],
            'success',
          );
          return { close: true };
        } catch (error) {
          return { close: false, error: extractErrorMessage(error) };
        }
      },
    });
  }

  async function toggleRuleState(rule: AutoRule, enabled: boolean): Promise<void> {
    if (isBusy()) {
      return;
    }
    busyAction = { kind: 'toggle', ruleId: rule.id };
    deps.requestRender();
    try {
      const result = await deps.client.sendCommand('rule.toggle', {
        ruleId: rule.id,
        enabled,
      });
      deps.feedback.clear();
      deps.feedback.status(
        result.rule.enabled
          ? `已启用规则「${result.rule.name}」`
          : `已停用规则「${result.rule.name}」`,
        'success',
      );
    } catch (error) {
      deps.feedback.clear();
      deps.feedback.error(`更新规则状态失败：${extractErrorMessage(error)}`);
    } finally {
      busyAction = null;
      deps.requestRender();
    }
  }

  async function moveRuleBy(rule: AutoRule, direction: 'up' | 'down'): Promise<void> {
    if (isBusy()) {
      return;
    }
    busyAction = { kind: 'move', ruleId: rule.id };
    deps.requestRender();
    try {
      const result = await deps.client.sendCommand('rule.move', {
        ruleId: rule.id,
        direction,
      });
      deps.feedback.clear();
      if (result.moved) {
        deps.feedback.status(
          direction === 'up' ? `已上移规则「${rule.name}」` : `已下移规则「${rule.name}」`,
          'success',
        );
      } else {
        deps.feedback.status(
          direction === 'up' ? `规则「${rule.name}」已在最前。` : `规则「${rule.name}」已在最后。`,
          'info',
        );
      }
    } catch (error) {
      deps.feedback.clear();
      deps.feedback.error(`移动规则失败：${extractErrorMessage(error)}`);
    } finally {
      busyAction = null;
      deps.requestRender();
    }
  }

  function createRuleRow(
    rule: AutoRule,
    index: number,
    total: number,
    state: LibraryState,
  ): HTMLElement {
    const busy = isBusy();
    const row = el('li', { className: 'rule-item' });

    const info = el('div', { className: 'rule-info' });
    const titleRow = el('div', { className: 'rule-title-row' });
    titleRow.appendChild(el('span', { className: 'rule-order', text: `#${index + 1}` }));
    titleRow.appendChild(el('span', { className: 'rule-name', text: rule.name }));
    titleRow.appendChild(
      el('span', {
        className: rule.enabled ? 'tab-badge' : 'tab-badge tab-badge-muted',
        text: rule.enabled ? '启用' : '停用',
      }),
    );
    info.appendChild(titleRow);
    info.appendChild(el('span', { className: 'rule-meta', text: describeRuleMatch(rule) }));
    info.appendChild(el('span', { className: 'rule-meta', text: describeRuleAction(rule, state) }));
    row.appendChild(info);

    const actions = el('div', { className: 'rule-actions' });

    const toggleInput = el('input', {
      type: 'checkbox',
      checked: rule.enabled,
      disabled: busy,
      ariaLabel: `启用规则 ${rule.name}`,
    });
    toggleInput.addEventListener('change', () => {
      void toggleRuleState(rule, toggleInput.checked);
    });
    actions.appendChild(
      el('label', { className: 'toolbar-checkbox' }, toggleInput, el('span', { text: '启用' })),
    );

    const upButton = el('button', {
      className: 'btn btn-secondary btn-small',
      type: 'button',
      text: '上移',
      ariaLabel: `上移规则 ${rule.name}`,
    });
    upButton.disabled = busy || index === 0;
    upButton.addEventListener('click', () => {
      void moveRuleBy(rule, 'up');
    });
    actions.appendChild(upButton);

    const downButton = el('button', {
      className: 'btn btn-secondary btn-small',
      type: 'button',
      text: '下移',
      ariaLabel: `下移规则 ${rule.name}`,
    });
    downButton.disabled = busy || index === total - 1;
    downButton.addEventListener('click', () => {
      void moveRuleBy(rule, 'down');
    });
    actions.appendChild(downButton);

    const editButton = el('button', {
      className: 'btn btn-secondary btn-small',
      type: 'button',
      text: '编辑',
      ariaLabel: `编辑规则 ${rule.name}`,
    });
    editButton.disabled = busy;
    editButton.addEventListener('click', () => {
      openRuleDialog(state, rule);
    });
    actions.appendChild(editButton);

    const deleteButton = el('button', {
      className: 'btn btn-danger btn-small',
      type: 'button',
      text: '删除',
      ariaLabel: `删除规则 ${rule.name}`,
    });
    deleteButton.disabled = busy;
    deleteButton.addEventListener('click', () => {
      openDeleteRuleDialog(rule);
    });
    actions.appendChild(deleteButton);

    row.appendChild(actions);
    return row;
  }

  return {
    render(container, state) {
      clear(container);
      const rules = sortRules(state.rules);
      const view = el('div', { className: 'view rules-view' });
      const header = el('header', { className: 'view-header' });
      const heading = el(
        'div',
        { className: 'view-heading' },
        el('h2', { className: 'view-title', text: '自动规则' }),
        el('span', { className: 'view-count', text: `共 ${rules.length} 条` }),
      );
      const createButton = el('button', {
        className: 'btn btn-primary btn-small',
        type: 'button',
        text: '新建规则',
      });
      createButton.disabled = isBusy();
      createButton.addEventListener('click', () => {
        openRuleDialog(state, null);
      });
      header.appendChild(heading);
      header.appendChild(el('div', { className: 'view-toolbar' }, createButton));
      view.appendChild(header);

      if (rules.length === 0) {
        const panel = el('div', { className: 'empty-panel' });
        panel.appendChild(el('p', { className: 'state-message', text: '还没有自动规则。' }));
        panel.appendChild(
          el('p', {
            className: 'empty-guidance',
            text: '点击“新建规则”配置域名、URL 或标题匹配，将保存到默认分类的 Tab 自动归类。',
          }),
        );
        view.appendChild(panel);
      } else {
        const list = el('ul', { className: 'rule-list' });
        rules.forEach((rule, index) => {
          list.appendChild(createRuleRow(rule, index, rules.length, state));
        });
        view.appendChild(list);
      }
      container.appendChild(view);
    },
  };
}
