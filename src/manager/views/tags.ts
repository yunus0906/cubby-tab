import type { PageClient } from '../../adapters/chrome';
import type { LibraryState, Tag } from '../../types/index';
import { countTagUsage, sortTagsForDisplay } from '../../core/tag';
import { clear, el } from '../../ui/dom';
import { openFormDialog } from '../../ui/dialog';
import type { Feedback } from '../../ui/feedback';
import { extractErrorMessage } from '../../ui/format';
import { normalizeTagColor, TAG_COLOR_PRESETS } from '../../utils/color';
import { tagFilterHash } from '../routes';

export interface TagsViewDeps {
  client: PageClient;
  feedback: Feedback;
}

export interface TagsView {
  render(container: HTMLElement, state: LibraryState): void;
}

export interface TagViewCounts {
  activeTabs: number;
  activeRules: number;
  recycleTabs: number;
  recycleRules: number;
  countLabel: string;
  recycleLabel: string | null;
}

export function buildTagViewCounts(state: LibraryState, tag: Tag): TagViewCounts {
  const usage = countTagUsage(state, tag.id);
  const recycleTotal = usage.recycleTabCount + usage.recycleRuleCount;
  return {
    activeTabs: usage.tabCount,
    activeRules: usage.ruleCount,
    recycleTabs: usage.recycleTabCount,
    recycleRules: usage.recycleRuleCount,
    countLabel: `${usage.tabCount} 个 Tab`,
    recycleLabel:
      recycleTotal > 0
        ? `回收站引用：Tab 快照 ${usage.recycleTabCount} 个 · 规则快照 ${usage.recycleRuleCount} 条`
        : null,
  };
}

export function buildTagDeleteDetails(state: LibraryState, tag: Tag): string[] {
  const usage = countTagUsage(state, tag.id);
  const parts: string[] = [];
  if (usage.tabCount > 0) {
    parts.push(`活动 Tab ${usage.tabCount} 个`);
  }
  if (usage.recycleTabCount > 0) {
    parts.push(`回收站快照 Tab ${usage.recycleTabCount} 个`);
  }
  if (usage.ruleCount > 0) {
    parts.push(`活动自动规则 ${usage.ruleCount} 条`);
  }
  if (usage.recycleRuleCount > 0) {
    parts.push(`分类快照内自动规则 ${usage.recycleRuleCount} 条`);
  }
  const lines: string[] = [];
  if (parts.length === 0) {
    lines.push('当前没有 Tab 或自动规则引用该 Tag。');
  } else {
    lines.push(`将从以下位置移除该 Tag：${parts.join('、')}。`);
  }
  lines.push('删除后不可恢复；Tag 本身不会进入回收站，Tab 与自动规则记录会保留。');
  return lines;
}

export function createTagsView(deps: TagsViewDeps): TagsView {
  function openCreateTagDialog(): void {
    void openFormDialog({
      title: '新建 Tag',
      description: '创建一个可用于已保存 Tab 与自动规则的 Tag。',
      fields: [
        {
          name: 'name',
          label: 'Tag 名称',
          type: 'text',
          placeholder: '输入 Tag 名称',
        },
        {
          name: 'color',
          label: '颜色',
          type: 'color',
          value: normalizeTagColor(undefined),
          options: TAG_COLOR_PRESETS,
          hint: '选择预设颜色，或点击色块自定义任意颜色。',
        },
      ],
      confirmLabel: '创建 Tag',
      cancelLabel: '取消',
      onSubmit: async (values) => {
        const name = typeof values.name === 'string' ? values.name : '';
        const color = typeof values.color === 'string' ? values.color : '';
        try {
          const result = await deps.client.sendCommand('tag.create', { name, color });
          deps.feedback.clear();
          deps.feedback.status(`已创建 Tag「${result.tag.name}」`, 'success');
          return { close: true };
        } catch (error) {
          return { close: false, error: extractErrorMessage(error) };
        }
      },
    });
  }

  function openEditTagDialog(tag: Tag): void {
    void openFormDialog({
      title: '编辑 Tag',
      description: `修改「${tag.name}」的名称与颜色。`,
      fields: [
        {
          name: 'name',
          label: 'Tag 名称',
          type: 'text',
          value: tag.name,
        },
        {
          name: 'color',
          label: '颜色',
          type: 'color',
          value: normalizeTagColor(tag.color),
          options: TAG_COLOR_PRESETS,
          hint: '选择预设颜色，或点击色块自定义任意颜色。',
        },
      ],
      confirmLabel: '保存修改',
      cancelLabel: '取消',
      onSubmit: async (values) => {
        const name = typeof values.name === 'string' ? values.name : '';
        const color = typeof values.color === 'string' ? values.color : '';
        try {
          const result = await deps.client.sendCommand('tag.rename', { tagId: tag.id, name, color });
          deps.feedback.clear();
          deps.feedback.status(`已更新 Tag「${result.tag.name}」`, 'success');
          return { close: true };
        } catch (error) {
          return { close: false, error: extractErrorMessage(error) };
        }
      },
    });
  }

  function openDeleteTagDialog(tag: Tag, state: LibraryState): void {
    void openFormDialog({
      title: '删除 Tag',
      description: `确定删除 Tag「${tag.name}」吗？`,
      details: buildTagDeleteDetails(state, tag),
      confirmLabel: '删除 Tag',
      cancelLabel: '取消',
      danger: true,
      onSubmit: async () => {
        try {
          const result = await deps.client.sendCommand('tag.delete', { tagId: tag.id });
          deps.feedback.clear();
          deps.feedback.summary(
            '已删除 Tag',
            [
              `Tag「${tag.name}」已删除。`,
              `已从 ${result.affectedTabs} 个 Tab 记录、${result.affectedRules} 条自动规则中移除引用。`,
            ],
            'success',
          );
          return { close: true };
        } catch (error) {
          return { close: false, error: extractErrorMessage(error) };
        }
      },
    });
  }

  function createTagRow(tag: Tag, state: LibraryState): HTMLElement {
    const counts = buildTagViewCounts(state, tag);
    const row = el('li', { className: 'tag-item' });
    row.style.setProperty('--tag-color', normalizeTagColor(tag.color));
    const info = el('div', { className: 'tag-info' });
    const link = el('a', {
      className: 'tag-name-link',
      attrs: { href: tagFilterHash(tag.id) },
      title: '跳转到“所有 Tab”并按该 Tag 筛选',
    });
    link.appendChild(el('span', { className: 'tag-swatch', ariaHidden: true }));
    link.appendChild(el('span', { className: 'tag-name', text: tag.name }));
    link.appendChild(el('span', { className: 'count-badge', text: counts.countLabel }));
    info.appendChild(link);
    if (counts.activeRules > 0) {
      info.appendChild(el('span', { className: 'tag-meta', text: `活动自动规则 ${counts.activeRules} 条` }));
    }
    if (counts.recycleLabel !== null) {
      info.appendChild(el('span', { className: 'tag-meta tag-meta-muted', text: counts.recycleLabel }));
    }
    row.appendChild(info);

    const actions = el('div', { className: 'tag-actions' });
    const editButton = el('button', {
      className: 'btn btn-secondary btn-small',
      type: 'button',
      text: '编辑',
      ariaLabel: `编辑 Tag ${tag.name}`,
    });
    editButton.addEventListener('click', () => {
      openEditTagDialog(tag);
    });
    actions.appendChild(editButton);

    const deleteButton = el('button', {
      className: 'btn btn-danger btn-small',
      type: 'button',
      text: '删除',
      ariaLabel: `删除 Tag ${tag.name}`,
    });
    deleteButton.addEventListener('click', () => {
      openDeleteTagDialog(tag, state);
    });
    actions.appendChild(deleteButton);
    row.appendChild(actions);
    return row;
  }

  return {
    render(container, state) {
      clear(container);
      const tags = sortTagsForDisplay(state.tags);
      const view = el('div', { className: 'view tags-view' });
      const header = el('header', { className: 'view-header' });
      const heading = el(
        'div',
        { className: 'view-heading' },
        el('h2', { className: 'view-title', text: 'Tag' }),
        el('span', { className: 'view-count', text: `共 ${tags.length} 个` }),
      );
      const createButton = el('button', {
        className: 'btn btn-primary btn-small',
        type: 'button',
        text: '新建 Tag',
      });
      createButton.addEventListener('click', openCreateTagDialog);
      header.appendChild(heading);
      header.appendChild(el('div', { className: 'view-toolbar' }, createButton));
      view.appendChild(header);

      if (tags.length === 0) {
        const panel = el('div', { className: 'empty-panel' });
        panel.appendChild(el('p', { className: 'state-message', text: '还没有 Tag。' }));
        panel.appendChild(
          el('p', {
            className: 'empty-guidance',
            text: '点击“新建 Tag”创建标签，之后可在已保存 Tab 上分配。',
          }),
        );
        view.appendChild(panel);
      } else {
        const list = el('ul', { className: 'tag-list' });
        for (const tag of tags) {
          list.appendChild(createTagRow(tag, state));
        }
        view.appendChild(list);
      }
      container.appendChild(view);
    },
  };
}
