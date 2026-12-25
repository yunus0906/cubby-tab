import { CodedError } from '../core/errors';
import type {
  BrowserPort,
  BrowserTab,
  BrowserWindow,
  Broadcaster,
  ManagerTabRef,
  StoragePort,
} from '../core/ports';
import type { LibraryState } from '../types/index';
import type {
  BackgroundEvent,
  CommandErrorPayload,
  CommandMap,
  CommandName,
  CommandRequest,
  CommandResponse,
  ErrorCode,
  RequestContext,
  StateChangedEvent,
} from '../types/protocol';
import { ERROR_CODES } from '../types/protocol';

export type ChromeApi = typeof chrome;

export interface BackgroundMessageHandler {
  (request: CommandRequest, context: RequestContext): Promise<CommandResponse>;
}

export interface ChromeBackgroundBridge {
  browser: BrowserPort;
  storage: StoragePort;
  broadcaster: Broadcaster;
  managerUrl: string;
  extensionOrigin: string;
  registerMessageHandler(handler: BackgroundMessageHandler): void;
  registerInstalledHandler(handler: () => void | Promise<void>): void;
}

export class PageCommandError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'PageCommandError';
    this.code = code;
  }
}

export interface PageClient {
  sendCommand<N extends CommandName>(
    name: N,
    payload?: CommandMap[N]['payload'],
  ): Promise<CommandMap[N]['result']>;
  subscribeStateChanged(handler: (state: LibraryState) => void): () => void;
}

function stripQueryAndHash(url: string): string {
  const index = url.search(/[?#]/);
  return index === -1 ? url : url.slice(0, index);
}

function mapChromeTab(tab: chrome.tabs.Tab, fallbackWindowId?: number): BrowserTab {
  return {
    id: typeof tab.id === 'number' ? tab.id : -1,
    windowId: typeof tab.windowId === 'number' ? tab.windowId : (fallbackWindowId ?? -1),
    index: typeof tab.index === 'number' ? tab.index : 0,
    title: typeof tab.title === 'string' ? tab.title : '',
    url: typeof tab.url === 'string' ? tab.url : typeof tab.pendingUrl === 'string' ? tab.pendingUrl : '',
    favIconUrl: typeof tab.favIconUrl === 'string' ? tab.favIconUrl : null,
    active: tab.active === true,
    pinned: tab.pinned === true,
    discarded: tab.discarded === true,
    groupId: typeof tab.groupId === 'number' ? tab.groupId : -1,
  };
}

function mapChromeWindow(win: chrome.windows.Window): BrowserWindow {
  const id = typeof win.id === 'number' ? win.id : -1;
  const tabs = (win.tabs ?? []).map((tab) => mapChromeTab(tab, id)).sort((a, b) => a.index - b.index);
  return { id, focused: win.focused === true, tabs };
}

function createChromeBrowser(api: ChromeApi): BrowserPort {
  return {
    async getLastFocusedNormalWindowId(): Promise<number | null> {
      try {
        const win = await api.windows.getLastFocused({ windowTypes: ['normal'] });
        return typeof win.id === 'number' ? win.id : null;
      } catch {
        throw new CodedError('BROWSER_FAILED', '无法获取当前窗口');
      }
    },
    async getWindowTabs(windowId: number): Promise<BrowserTab[]> {
      try {
        const tabs = await api.tabs.query({ windowId });
        return tabs.map((tab) => mapChromeTab(tab, windowId)).sort((a, b) => a.index - b.index);
      } catch {
        throw new CodedError('BROWSER_FAILED', '无法查询窗口标签页');
      }
    },
    async getAllNormalWindows(): Promise<BrowserWindow[]> {
      try {
        const windows = await api.windows.getAll({ windowTypes: ['normal'], populate: true });
        return windows.filter((win) => win.incognito !== true).map(mapChromeWindow);
      } catch {
        throw new CodedError('BROWSER_FAILED', '无法查询窗口列表');
      }
    },
    async createTab(options): Promise<BrowserTab> {
      const props: chrome.tabs.CreateProperties = {
        url: options.url,
        active: options.active,
      };
      if (typeof options.windowId === 'number') {
        props.windowId = options.windowId;
      }
      try {
        const created = await api.tabs.create(props);
        return mapChromeTab(created, options.windowId);
      } catch {
        throw new CodedError('BROWSER_FAILED', '无法创建标签页');
      }
    },
    async removeTab(tabId: number): Promise<void> {
      try {
        await api.tabs.remove(tabId);
      } catch {
        throw new CodedError('BROWSER_FAILED', '无法关闭标签页');
      }
    },
    async discardTab(tabId: number): Promise<void> {
      try {
        await api.tabs.discard(tabId);
      } catch {
        throw new CodedError('BROWSER_FAILED', '无法休眠标签页');
      }
    },
    async createWindow(urls: string[]): Promise<BrowserWindow> {
      try {
        const win = await api.windows.create({ url: urls, focused: true });
        if (!win) {
          throw new Error('window not created');
        }
        return mapChromeWindow(win);
      } catch {
        throw new CodedError('BROWSER_FAILED', '无法创建新窗口');
      }
    },
    async groupTabs(tabIds: number[], windowId: number): Promise<number> {
      try {
        const groupId: unknown = await api.tabs.group({
          tabIds: tabIds as [number, ...number[]],
          createProperties: { windowId },
        });
        if (typeof groupId !== 'number') {
          throw new Error('group id missing');
        }
        return groupId;
      } catch {
        throw new CodedError('BROWSER_FAILED', '无法创建标签组');
      }
    },
    async updateTabGroup(groupId: number, patch: { title: string }): Promise<void> {
      try {
        await api.tabGroups.update(groupId, { title: patch.title });
      } catch {
        throw new CodedError('BROWSER_FAILED', '无法更新标签组标题');
      }
    },
    async queryTabGroups(
      windowId: number,
    ): Promise<Array<{ id: number; title: string; color: string; collapsed: boolean }> | null> {
      try {
        const groups = await api.tabGroups.query({ windowId });
        return groups.map((group) => ({
          id: group.id,
          title: typeof group.title === 'string' ? group.title : '',
          color: typeof group.color === 'string' ? group.color : 'grey',
          collapsed: group.collapsed === true,
        }));
      } catch {
        return null;
      }
    },
    async findManagerTabs(managerUrl: string): Promise<ManagerTabRef[]> {
      try {
        const tabs = await api.tabs.query({});
        const target = stripQueryAndHash(managerUrl);
        const refs: ManagerTabRef[] = [];
        for (const tab of tabs) {
          const url = typeof tab.url === 'string' ? tab.url : '';
          if (
            stripQueryAndHash(url) === target &&
            typeof tab.id === 'number' &&
            typeof tab.windowId === 'number'
          ) {
            refs.push({ tabId: tab.id, windowId: tab.windowId, active: tab.active === true });
          }
        }
        return refs;
      } catch {
        throw new CodedError('BROWSER_FAILED', '无法查询已打开的标签页');
      }
    },
    async activateTab(tabId: number, windowId: number): Promise<void> {
      try {
        await api.tabs.update(tabId, { active: true });
        await api.windows.update(windowId, { focused: true });
      } catch {
        throw new CodedError('BROWSER_FAILED', '无法聚焦管理页面');
      }
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCommandRequest(value: unknown): value is CommandRequest {
  return isRecord(value) && value.kind === 'cubbytab.command' && typeof value.name === 'string';
}

function isStateChangedEvent(value: unknown): value is StateChangedEvent {
  return isRecord(value) && value.kind === 'state.changed' && isRecord(value.state);
}

function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}

function isCommandResponse(value: unknown): value is CommandResponse<unknown> {
  if (!isRecord(value) || typeof value.ok !== 'boolean') {
    return false;
  }
  if (value.ok) {
    return Object.prototype.hasOwnProperty.call(value, 'data');
  }
  const error = value.error;
  return isRecord(error) && isErrorCode(error.code) && typeof error.message === 'string';
}

export function createChromeBackgroundBridge(api: ChromeApi = chrome): ChromeBackgroundBridge {
  const extensionOrigin = api.runtime.getURL('');
  const managerUrl = api.runtime.getURL('manager/index.html');

  const storage: StoragePort = {
    async get(key: string): Promise<unknown> {
      const result = await api.storage.local.get(key);
      if (isRecord(result) && Object.prototype.hasOwnProperty.call(result, key)) {
        return result[key];
      }
      return undefined;
    },
    async set(key: string, value: unknown): Promise<void> {
      await api.storage.local.set({ [key]: value });
    },
  };

  const broadcaster: Broadcaster = {
    async broadcast(event: BackgroundEvent): Promise<void> {
      try {
        await api.runtime.sendMessage(event);
      } catch {
        // 无扩展页面接收广播时忽略错误
      }
    },
  };

  function isExtensionSender(sender: chrome.runtime.MessageSender): boolean {
    if (sender.id !== api.runtime.id) {
      return false;
    }
    return typeof sender.url === 'string' && sender.url.startsWith(extensionOrigin);
  }

  function deriveContext(sender: chrome.runtime.MessageSender): RequestContext {
    const url = typeof sender.url === 'string' ? sender.url : '';
    if (url.startsWith(`${extensionOrigin}manager/`)) {
      const windowId =
        sender.tab && typeof sender.tab.windowId === 'number' ? sender.tab.windowId : undefined;
      return { source: 'manager', windowId };
    }
    if (url.startsWith(`${extensionOrigin}popup/`)) {
      return { source: 'popup' };
    }
    return { source: 'background' };
  }

  return {
    browser: createChromeBrowser(api),
    storage,
    broadcaster,
    managerUrl,
    extensionOrigin,
    registerMessageHandler(handler: BackgroundMessageHandler): void {
      api.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
        if (!isCommandRequest(message) || !isExtensionSender(sender)) {
          return false;
        }
        const context = deriveContext(sender);
        handler(message, context).then(
          (response) => {
            sendResponse(response);
          },
          () => {
            const payload: CommandErrorPayload = {
              code: 'INVALID_STATE',
              message: '后台处理失败，请重试',
            };
            sendResponse({ ok: false, error: payload });
          },
        );
        return true;
      });
    },
    registerInstalledHandler(handler: () => void | Promise<void>): void {
      api.runtime.onInstalled.addListener(() => {
        void Promise.resolve(handler()).catch(() => {
          console.error('[CubbyTab] 初始化失败');
        });
      });
    },
  };
}

export function createChromePageClient(api: ChromeApi = chrome): PageClient {
  return {
    async sendCommand<N extends CommandName>(
      name: N,
      payload?: CommandMap[N]['payload'],
    ): Promise<CommandMap[N]['result']> {
      const request: CommandRequest = { kind: 'cubbytab.command', name, payload };
      let response: unknown;
      try {
        response = await api.runtime.sendMessage(request);
      } catch {
        throw new PageCommandError('BROWSER_FAILED', '无法连接后台服务，请重试');
      }
      if (!isCommandResponse(response)) {
        throw new PageCommandError('INVALID_STATE', '后台响应格式错误');
      }
      if (!response.ok) {
        throw new PageCommandError(response.error.code, response.error.message);
      }
      return response.data as CommandMap[N]['result'];
    },
    subscribeStateChanged(handler: (state: LibraryState) => void): () => void {
      const listener = (message: unknown): void => {
        if (isStateChangedEvent(message)) {
          handler(message.state);
        }
      };
      api.runtime.onMessage.addListener(listener);
      return () => {
        api.runtime.onMessage.removeListener(listener);
      };
    },
  };
}
