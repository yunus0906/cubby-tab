import { classifyUrl } from '../core/url';

export const PLACEHOLDER_FAVICON_URL = '/icons/placeholder.svg';
const FAVICON_SIZE = 32;

export function faviconUrlFor(pageUrl: string | null): string {
  if (typeof pageUrl !== 'string') {
    return PLACEHOLDER_FAVICON_URL;
  }
  const trimmed = pageUrl.trim();
  if (trimmed === '' || !classifyUrl(trimmed).ok) {
    return PLACEHOLDER_FAVICON_URL;
  }
  return `/_favicon/?pageUrl=${encodeURIComponent(trimmed)}&size=${FAVICON_SIZE}`;
}

export function createFavicon(pageUrl: string | null): HTMLImageElement {
  const image = document.createElement('img');
  image.className = 'favicon';
  image.alt = '';
  image.width = 16;
  image.height = 16;
  image.referrerPolicy = 'no-referrer';
  const initial = faviconUrlFor(pageUrl);
  let usingPlaceholder = initial === PLACEHOLDER_FAVICON_URL;
  image.addEventListener('error', () => {
    if (usingPlaceholder) {
      return;
    }
    usingPlaceholder = true;
    image.src = PLACEHOLDER_FAVICON_URL;
  });
  image.src = initial;
  return image;
}
