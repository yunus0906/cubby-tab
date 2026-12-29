import { createChromePageClient } from '../adapters/chrome';
import type { LibraryState } from '../types/index';
import { closeActiveActionMenu } from '../ui/actionMenu';
import { clear, el, requireQuery } from '../ui/dom';
import { createFeedback } from '../ui/feedback';
import { describeCommandError } from '../ui/format';
import {
  ROUTE_HASHES,
  categoryHash,
  countTabsByCategory,
  parseManagerRoute,
  sortCategoriesForSidebar,
  type ManagerRoute,
  type StaticRouteKind,
} from './routes';
import { createOpenTabsView, type OpenTabsScope } from './views/openTabs';
import { createRecycleView } from './views/recycle';
import { createRulesView } from './views/rules';
import { createSavedTabsView } from './views/savedTabs';
import { createTagsView } from './views/tags';
import { createTransferView } from './views/transfer';

const content = requireQuery<HTMLElement>('#manager-content');
const nav = requireQuery<HTMLElement>('#sidebar-nav');
const feedback = createFeedback(requireQuery<HTMLElement>('#feedback'));
const client = createChromePageClient();

let state: LibraryState | null = null;
let loading = true;
let loadError: string | null = null;
let activeOpenScope: OpenTabsScope | null = null;
let lastRenderedHash: string | null = null;

const STATIC_LINK_LABELS: Record<StaticRouteKind, string> = {
  all: '所有 Tab',
  tags: 'Tag',
  rules: '自动规则',
  current: '当前窗口',
  'all-windows': '所有窗口',
  recycle: '回收站',
  transfer: '导入 / 导出',
};

const PLACEHOLDER_MESSAGE = '未找到对应页面，请从左侧导航进入。';

const requestRender = (): void => {
  render();
};

const navigate = (hash: string): void => {
  window.location.hash = hash;
};

const savedTabsView = createSavedTabsView({
  client,
  feedback,
  requestRender,
  navigate,
});
const openTabsView = createOpenTabsView({ client, feedback, requestRender });
const recycleView = createRecycleView({ client, feedback, requestRender });
const tagsView = createTagsView({ client, feedback });
const rulesView = createRulesView({ client, feedback, requestRender });
const transferView = createTransferView({ client, feedback, requestRender });

function currentRoute(): ManagerRoute {
  return parseManagerRoute(window.location.hash);
}

function navLink(hash: string, label: string, active: boolean, count?: number): HTMLAnchorElement {
  const link = el('a', {
    className: active ? 'nav-link is-active' : 'nav-link',
    attrs: { href: hash },
  });
  if (active) {
    link.setAttribute('aria-current', 'page');
  }
  link.appendChild(el('span', { className: 'nav-label', text: label }));
  if (count !== undefined) {
    link.appendChild(el('span', { className: 'nav-count', text: String(count) }));
  }
  return link;
}

function renderSidebar(route: ManagerRoute): void {
  clear(nav);
  nav.appendChild(navLink(ROUTE_HASHES.all, STATIC_LINK_LABELS.all, route.kind === 'all'));

  const categorySection = el('div', { className: 'nav-section' });
  categorySection.appendChild(el('h2', { className: 'nav-heading', text: '分类' }));
  if (state !== null) {
    const counts = countTabsByCategory(state.categories, state.tabs);
    for (const category of sortCategoriesForSidebar(state.categories)) {
      const active = route.kind === 'category' && route.categoryId === category.id;
      categorySection.appendChild(
        navLink(categoryHash(category.id), category.name, active, counts.get(category.id) ?? 0),
      );
    }
  } else {
    const hint = loading ? '加载中…' : '暂时不可用';
    categorySection.appendChild(el('p', { className: 'nav-hint', text: hint }));
  }
  nav.appendChild(categorySection);

  for (const kind of ['tags', 'rules', 'current', 'all-windows', 'recycle', 'transfer'] as const) {
    nav.appendChild(navLink(ROUTE_HASHES[kind], STATIC_LINK_LABELS[kind], route.kind === kind));
  }
}

function renderErrorPanel(): HTMLElement {
  const panel = el('div', { className: 'error-panel', role: 'alert' });
  panel.appendChild(el('h2', { className: 'state-title', text: '加载失败' }));
  panel.appendChild(el('p', { className: 'state-message', text: loadError ?? '加载失败，请重试' }));
  const retry = el('button', { className: 'btn btn-primary', type: 'button', text: '重试' });
  retry.addEventListener('click', () => {
    void load();
  });
  panel.appendChild(retry);
  return panel;
}

function renderPlaceholder(): void {
  clear(content);
  const view = el('div', { className: 'view' });
  const header = el('header', { className: 'view-header' });
  header.appendChild(
    el('div', { className: 'view-heading' }, el('h2', { className: 'view-title', text: '页面不存在' })),
  );
  view.appendChild(header);
  view.appendChild(
    el('div', { className: 'empty-panel' }, el('p', { className: 'state-message', text: PLACEHOLDER_MESSAGE })),
  );
  content.appendChild(view);
}

function render(): void {
  const route = currentRoute();
  const currentHash = window.location.hash;
  if (lastRenderedHash !== null && currentHash !== lastRenderedHash) {
    content.scrollTop = 0;
  }
  lastRenderedHash = currentHash;
  closeActiveActionMenu();
  renderSidebar(route);
  if (route.kind !== 'current' && route.kind !== 'all-windows') {
    activeOpenScope = null;
  }
  if (loading) {
    clear(content);
    content.appendChild(el('div', { className: 'state-panel', role: 'status', text: '正在加载…' }));
    return;
  }
  if (loadError !== null || state === null) {
    clear(content);
    content.appendChild(renderErrorPanel());
    return;
  }
  if (route.kind === 'all' || route.kind === 'category') {
    savedTabsView.render(content, state, route);
    return;
  }
  if (route.kind === 'current' || route.kind === 'all-windows') {
    const scope: OpenTabsScope = route.kind === 'current' ? 'current' : 'all';
    if (activeOpenScope !== scope) {
      activeOpenScope = scope;
      openTabsView.enter(scope);
    }
    openTabsView.render(content, route, state);
    return;
  }
  if (route.kind === 'recycle') {
    recycleView.render(content, state);
    return;
  }
  if (route.kind === 'tags') {
    tagsView.render(content, state);
    return;
  }
  if (route.kind === 'rules') {
    rulesView.render(content, state);
    return;
  }
  if (route.kind === 'transfer') {
    transferView.render(content);
    return;
  }
  renderPlaceholder();
}

async function load(): Promise<void> {
  loading = true;
  loadError = null;
  render();
  try {
    const result = await client.sendCommand('state.get');
    if (state === null || result.state.revision > state.revision) {
      state = result.state;
    }
  } catch (error) {
    loadError = describeCommandError(error);
    feedback.clear();
  }
  loading = false;
  render();
}

client.subscribeStateChanged((next) => {
  if (state !== null && next.revision <= state.revision) {
    return;
  }
  state = next;
  loadError = null;
  loading = false;
  render();
});

window.addEventListener('hashchange', () => {
  render();
});

render();
void load();
