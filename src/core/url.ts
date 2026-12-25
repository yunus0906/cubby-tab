import type { RuleMatchField, SkipReason } from '../types/index';

export interface ValidUrl {
  ok: true;
  url: string;
  normalized: string;
  hostname: string;
}

export interface InvalidUrl {
  ok: false;
  reason: SkipReason;
}

export type UrlValidation = ValidUrl | InvalidUrl;

const INTERNAL_PROTOCOLS = new Set([
  'chrome:',
  'edge:',
  'about:',
  'chrome-search:',
  'devtools:',
  'chrome-untrusted:',
]);

function reasonForProtocol(protocol: string): SkipReason {
  if (INTERNAL_PROTOCOLS.has(protocol)) {
    return 'BROWSER_INTERNAL';
  }
  if (protocol === 'file:') {
    return 'LOCAL_FILE';
  }
  if (protocol === 'javascript:') {
    return 'SCRIPT_URL';
  }
  if (protocol === 'data:') {
    return 'DATA_URL';
  }
  if (protocol === 'chrome-extension:') {
    return 'EXTENSION_PAGE';
  }
  return 'OTHER_UNSUPPORTED';
}

export function classifyUrl(raw: unknown): UrlValidation {
  if (typeof raw !== 'string') {
    return { ok: false, reason: 'OTHER_UNSUPPORTED' };
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { ok: false, reason: 'OTHER_UNSUPPORTED' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'OTHER_UNSUPPORTED' };
  }
  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'http:' && protocol !== 'https:') {
    return { ok: false, reason: reasonForProtocol(protocol) };
  }
  if (parsed.hostname === '') {
    return { ok: false, reason: 'OTHER_UNSUPPORTED' };
  }
  parsed.hash = '';
  const normalized = parsed.toString();
  const hostname = parsed.hostname.toLowerCase();
  return { ok: true, url: trimmed, normalized, hostname };
}

export function isAllowedUrl(raw: unknown): raw is string {
  return classifyUrl(raw).ok;
}

export function normalizeUrl(raw: unknown): string | null {
  const result = classifyUrl(raw);
  return result.ok ? result.normalized : null;
}

export function getDomain(raw: unknown): string {
  const result = classifyUrl(raw);
  return result.ok ? result.hostname : '';
}

export function isHttpUrlString(raw: unknown): raw is string {
  return classifyUrl(raw).ok;
}

export function normalizePattern(field: RuleMatchField, raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  if (field === 'domain') {
    let value = raw.trim().toLowerCase();
    if (value.startsWith('*.')) {
      value = value.slice(2);
    } else if (value.startsWith('.')) {
      value = value.slice(1);
    }
    if (value === '' || /[\s/:?#@\\*]/.test(value)) {
      return null;
    }
    let parsed: URL;
    try {
      parsed = new URL(`https://${value}`);
    } catch {
      return null;
    }
    if (parsed.hostname === '') {
      return null;
    }
    if (
      parsed.pathname !== '/' ||
      parsed.search !== '' ||
      parsed.hash !== '' ||
      parsed.port !== '' ||
      parsed.username !== '' ||
      parsed.password !== ''
    ) {
      return null;
    }
    return parsed.hostname;
  }
  const value = raw.trim().toLowerCase();
  return value === '' ? null : value;
}

export function matchDomainSuffix(hostname: string, pattern: string): boolean {
  const host = hostname.toLowerCase();
  const suffix = pattern.toLowerCase();
  if (suffix === '') {
    return false;
  }
  return host === suffix || host.endsWith(`.${suffix}`);
}
