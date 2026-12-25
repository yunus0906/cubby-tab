export const DEFAULT_CATEGORY_ID = 'default';
export const DEFAULT_CATEGORY_NAME = '默认分类';
export const DATA_VERSION = 1;

export function createId(): string {
  return crypto.randomUUID();
}
