import type { BackgroundEvent } from '../types/protocol';

export interface StoragePort {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

export interface Clock {
  now(): number;
}

export interface IdGenerator {
  newId(): string;
}

export interface BrowserTab {
  id: number;
  windowId: number;
  index: number;
  title: string;
  url: string;
  favIconUrl: string | null;
  active: boolean;
  pinned: boolean;
  discarded: boolean;
  groupId: number;
}

export interface BrowserWindow {
  id: number;
  focused: boolean;
  tabs: BrowserTab[];
}

export interface TabGroupInfo {
  id: number;
  title: string;
  color: string;
  collapsed: boolean;
}

export interface ManagerTabRef {
  tabId: number;
  windowId: number;
  active: boolean;
}

export interface CreateTabOptions {
  windowId?: number;
  url: string;
  active: boolean;
}

export interface BrowserPort {
  getLastFocusedNormalWindowId(): Promise<number | null>;
  getWindowTabs(windowId: number): Promise<BrowserTab[]>;
  getAllNormalWindows(): Promise<BrowserWindow[]>;
  createTab(options: CreateTabOptions): Promise<BrowserTab>;
  removeTab(tabId: number): Promise<void>;
  discardTab(tabId: number): Promise<void>;
  createWindow(urls: string[]): Promise<BrowserWindow>;
  groupTabs(tabIds: number[], windowId: number): Promise<number>;
  updateTabGroup(groupId: number, patch: { title: string }): Promise<void>;
  queryTabGroups(windowId: number): Promise<TabGroupInfo[] | null>;
  findManagerTabs(managerUrl: string): Promise<ManagerTabRef[]>;
  activateTab(tabId: number, windowId: number): Promise<void>;
}

export interface Broadcaster {
  broadcast(event: BackgroundEvent): Promise<void>;
}
