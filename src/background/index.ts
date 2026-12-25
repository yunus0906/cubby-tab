import { createChromeBackgroundBridge } from '../adapters/chrome';
import { createRepository, STORAGE_KEY } from '../core/storage';
import { createLibraryService } from '../services/library';
import { createTransferService } from '../services/transfer';
import { createId } from '../utils/id';
import { createRouter } from './router';
import type { CommandHandlers } from './router';

const bridge = createChromeBackgroundBridge();
const clock = { now: () => Date.now() };

const repository = createRepository({
  storage: bridge.storage,
  clock,
  key: STORAGE_KEY,
  onStateChanged: (state) => bridge.broadcaster.broadcast({ kind: 'state.changed', state }),
});

const ids = { newId: () => createId() };

const service = createLibraryService({
  repository,
  browser: bridge.browser,
  clock,
  ids,
  managerUrl: bridge.managerUrl,
});

const transferService = createTransferService({
  repository,
  clock,
  ids,
});

const handlers: CommandHandlers = {
  'state.get': async () => ({ state: await repository.get() }),
  'app.openManager': () => service.openManager(),
  'browser.listOpenTabs': (payload, context) => service.listOpenTabs(payload, context),
  'tabs.save': (payload, context) => service.saveTabs(payload, context),
  'tabs.saveAcrossWindows': (payload) => service.saveAcrossWindows(payload),
  'tabs.discard': (payload) => service.discardTabs(payload),
  'tabs.open': (payload, context) => service.openTabs(payload, context),
  'tabs.openCategory': (payload, context) => service.openCategory(payload, context),
  'tabs.move': (payload) => service.moveTabs(payload),
  'tabs.reorder': (payload) => service.reorderTabs(payload),
  'category.create': (payload) => service.createCategory(payload),
  'category.rename': (payload) => service.renameCategory(payload),
  'category.delete': (payload) => service.deleteCategory(payload),
  'tag.create': (payload) => service.createTag(payload),
  'tag.rename': (payload) => service.renameTag(payload),
  'tag.delete': (payload) => service.deleteTag(payload),
  'tag.assign': (payload) => service.assignTags(payload),
  'tag.unassign': (payload) => service.unassignTags(payload),
  'rule.create': (payload) => service.createRule(payload),
  'rule.update': (payload) => service.updateRule(payload),
  'rule.delete': (payload) => service.deleteRule(payload),
  'rule.toggle': (payload) => service.toggleRule(payload),
  'rule.move': (payload) => service.moveRule(payload),
  'tabs.delete': (payload) => service.deleteTabs(payload),
  'recycle.restore': (payload) => service.restoreRecycleItem(payload),
  'recycle.purge': (payload) => service.purgeRecycleItem(payload),
  'recycle.clear': () => service.clearRecycle(),
  'transfer.export': () => transferService.exportBackup(),
  'transfer.previewImport': (payload) => transferService.previewImport(payload),
  'transfer.commitImport': (payload) => transferService.commitImport(payload),
};

const router = createRouter(handlers);

bridge.registerMessageHandler((request, context) => router.handle(request, context));

bridge.registerInstalledHandler(async () => {
  await repository.get();
});
