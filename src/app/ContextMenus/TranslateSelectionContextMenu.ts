import browser, { Menus, Tabs } from 'webextension-polyfill';

import { isValidBrowserTabId } from '../../lib/browser/tabs';
import { getMessage } from '../../lib/language';
import { translateSelectedText } from '../../requests/contentscript/translateSelectedText';

import { dispatchTabRequest } from './dispatchTabRequest';

export class TranslateSelectionContextMenu {
	private readonly menuId = 'translateText';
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
				contexts: ['selection'],
				documentUrlPatterns: ['http://*/*', 'https://*/*'],
				title: getMessage('contextMenu_translateSelectedText'),
			});
		} catch (error) {
			this.isEnabled = false;
			this.unregisterListener();
			console.warn(
				'[TranslateSelectionContextMenu] failed to enable context menu',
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
				'[TranslateSelectionContextMenu] failed to disable context menu',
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
			send: () =>
				Promise.resolve(
					translateSelectedText(tabId, { text: info.selectionText }),
				),
		}).catch((error) => {
			console.warn(
				'[TranslateSelectionContextMenu] failed to translate selected text',
				error,
			);
		});
	};
}
