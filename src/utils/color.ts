export const DEFAULT_TAG_COLOR = '#7c3aed';

export const TAG_COLOR_PRESETS: readonly { value: string; label: string }[] = [
  { value: '#7c3aed', label: '紫色' },
  { value: '#2563eb', label: '蓝色' },
  { value: '#0891b2', label: '青色' },
  { value: '#059669', label: '绿色' },
  { value: '#ca8a04', label: '黄色' },
  { value: '#ea580c', label: '橙色' },
  { value: '#dc2626', label: '红色' },
  { value: '#db2777', label: '粉色' },
  { value: '#64748b', label: '灰色' },
  { value: '#111827', label: '黑色' },
];

const TAG_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

export function isTagColor(value: unknown): value is string {
  return typeof value === 'string' && TAG_COLOR_PATTERN.test(value);
}

export function normalizeTagColor(value: unknown): string {
  return isTagColor(value) ? value.toLowerCase() : DEFAULT_TAG_COLOR;
}

export function applyTagColor(element: HTMLElement, color: string): void {
  element.style.setProperty('--tag-color', normalizeTagColor(color));
}
