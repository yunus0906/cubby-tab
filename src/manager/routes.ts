import type { Category } from '../types/index';

export type ManagerRoute =
  | { kind: 'all'; tagId?: string }
  | { kind: 'category'; categoryId: string }
  | { kind: 'tags' }
  | { kind: 'rules' }
  | { kind: 'current' }
  | { kind: 'all-windows' }
  | { kind: 'recycle' }
  | { kind: 'transfer' }
  | { kind: 'unknown'; raw: string };

export const ROUTE_HASHES = {
  all: '#/all',
  tags: '#/tags',
  rules: '#/rules',
  current: '#/current',
  'all-windows': '#/all-windows',
  recycle: '#/recycle',
  transfer: '#/transfer',
} as const;

export type StaticRouteKind = keyof typeof ROUTE_HASHES;

export function categoryHash(categoryId: string): string {
  return `#/category/${encodeURIComponent(categoryId)}`;
}

export function tagFilterHash(tagId: string): string {
  return `${ROUTE_HASHES.all}?tag=${encodeURIComponent(tagId)}`;
}

function parseTagQuery(query: string): string | undefined {
  if (query === '') {
    return undefined;
  }
  const value = new URLSearchParams(query).get('tag');
  if (value === null || value.trim() === '') {
    return undefined;
  }
  return value;
}

function allRoute(query: string): ManagerRoute {
  const tagId = parseTagQuery(query);
  return tagId === undefined ? { kind: 'all' } : { kind: 'all', tagId };
}

export function parseManagerRoute(hash: string): ManagerRoute {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const queryIndex = raw.indexOf('?');
  const pathPart = queryIndex === -1 ? raw : raw.slice(0, queryIndex);
  const query = queryIndex === -1 ? '' : raw.slice(queryIndex + 1);
  if (pathPart === '' || pathPart === '/') {
    return allRoute(query);
  }
  const segments = pathPart.split('/').filter((segment) => segment !== '');
  const first = segments[0];
  if (first === undefined) {
    return allRoute(query);
  }
  if (first === 'category') {
    if (segments.length !== 2) {
      return { kind: 'unknown', raw };
    }
    try {
      return { kind: 'category', categoryId: decodeURIComponent(segments[1] as string) };
    } catch {
      return { kind: 'unknown', raw };
    }
  }
  if (segments.length !== 1) {
    return { kind: 'unknown', raw };
  }
  switch (first) {
    case 'all':
      return allRoute(query);
    case 'tags':
      return { kind: 'tags' };
    case 'rules':
      return { kind: 'rules' };
    case 'current':
      return { kind: 'current' };
    case 'all-windows':
      return { kind: 'all-windows' };
    case 'recycle':
      return { kind: 'recycle' };
    case 'transfer':
      return { kind: 'transfer' };
    default:
      return { kind: 'unknown', raw };
  }
}

export function sortCategoriesForSidebar(categories: readonly Category[]): Category[] {
  return [...categories].sort((left, right) => {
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
  });
}

export function countTabsByCategory(categories: readonly Category[], tabs: readonly { categoryId: string }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const category of categories) {
    counts.set(category.id, 0);
  }
  for (const tab of tabs) {
    counts.set(tab.categoryId, (counts.get(tab.categoryId) ?? 0) + 1);
  }
  return counts;
}
