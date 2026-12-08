import browser, { Menus, Tabs } from 'webextension-polyfill';

import { isValidBrowserTabId } from '../../lib/browser/tabs';
import { getMessage } from '../../lib/language';
import { summarizePage } from '../../requests/contentscript/summarizePage';

import { dispatchTabRequest } from './dispatchTabRequest';

export class SummarizePageContextMenu {
	private readonly menuId = 'summarizePage';
	private isEnabled = false;
	private isListenerAttached = false;
	private readonly whenReady?: () => Promise<void>;

	constructor(options?: { whenReady?: () => Promise<void> }) {
		this.whenReady = options?.whenReady;
	}

	public registerListener() {
		if (this.isListenerAttached) return;

		const contextMenus = browser.contextMenus as any;
		if (typeof contextMenus?.onClicked?.addListener !== 'function') return;

		contextMenus.onClicked.addListener(this.onClicked);
		this.isListenerAttached = true;
	}

	public unregisterListener() {
		if (!this.isListenerAttached) return;

		const contextMenus = browser.contextMenus as any;
		try {
			contextMenus?.onClicked?.removeListener?.(this.onClicked);
		} finally {
			this.isListenerAttached = false;
		}
	}

	public enable() {
		if (this.isEnabled) return;

		const contextMenus = browser.contextMenus as any;
		if (typeof contextMenus?.create !== 'function') return;

		this.isEnabled = true;

		try {
			this.registerListener();
			contextMenus.create({
				id: this.menuId,
				contexts: ['page', 'frame'],
				documentUrlPatterns: ['http://*/*', 'https://*/*'],
				title: getMessage('contextMenu_summarizePage'),
			});
		} catch (error) {
			this.isEnabled = false;
			this.unregisterListener();
			console.warn(
				'[SummarizePageContextMenu] failed to enable context menu',
				error,
			);
		}
	}

	public disable() {
		this.unregisterListener();
		if (!this.isEnabled) return;
		this.isEnabled = false;

		const contextMenus = browser.contextMenus as any;
		try {
			contextMenus?.remove?.(this.menuId);
		} catch (error) {
			console.warn(
				'[SummarizePageContextMenu] failed to disable context menu',
				error,
			);
		}
	}

	private readonly onClicked = (info: Menus.OnClickData, tab: Tabs.Tab | undefined) => {
		if (info.menuItemId !== this.menuId || !tab) return;
		const tabId = tab.id;
		if (!isValidBrowserTabId(tabId)) return;

		dispatchTabRequest({
			tab: { ...tab, id: tabId },
			whenReady: this.whenReady,
			send: () => Promise.resolve(summarizePage(tabId)),
		}).catch((error) => {
			console.warn('[SummarizePageContextMenu] failed to summarize page', error);
		});
	};
}
