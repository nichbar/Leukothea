import { vi, describe, it, expect, beforeEach } from 'vitest';
import browser from 'webextension-polyfill';

vi.mock('../../../requests/contentscript/translateSelectedText', () => ({
	translateSelectedText: vi.fn(),
}));

import { translateSelectedText } from '../../../requests/contentscript/translateSelectedText';
import { TranslateSelectionContextMenu } from '../TranslateSelectionContextMenu';

describe('TranslateSelectionContextMenu', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		(browser as any).tabs = {
			...(browser.tabs ?? {}),
			TAB_ID_NONE: -1,
		};
		(browser as any).contextMenus = {
			create: vi.fn(),
			remove: vi.fn(),
			onClicked: {
				addListener: vi.fn(),
				removeListener: vi.fn(),
			},
		};
	});

	it('enables and registers the selection context menu item', () => {
		const menu = new TranslateSelectionContextMenu();
		menu.enable();

		expect(browser.contextMenus.create).toHaveBeenCalledWith(
			expect.objectContaining({
				id: 'translateText',
				contexts: ['selection'],
			}),
		);
		expect(browser.contextMenus.onClicked.addListener).toHaveBeenCalled();
	});

	it('disables and unregisters the selection context menu item', () => {
		const menu = new TranslateSelectionContextMenu();
		menu.enable();
		menu.disable();

		expect(browser.contextMenus.remove).toHaveBeenCalledWith('translateText');
		expect(browser.contextMenus.onClicked.removeListener).toHaveBeenCalled();
	});

	it('forwards selectionText on click to translateSelectedText', () => {
		let clickListener: ((info: any, tab: any) => void) | null = null;
		vi.mocked(browser.contextMenus.onClicked.addListener).mockImplementation(
			(listener: any) => {
				clickListener = listener;
			},
		);

		const menu = new TranslateSelectionContextMenu();
		menu.enable();

		expect(clickListener).not.toBeNull();

		clickListener!(
			{ menuItemId: 'translateText', selectionText: 'test selection' },
			{ id: 123 },
		);

		expect(translateSelectedText).toHaveBeenCalledWith(123, {
			text: 'test selection',
		});
	});

	it('ignores click events for other menu items or invalid tab', () => {
		let clickListener: ((info: any, tab: any) => void) | null = null;
		vi.mocked(browser.contextMenus.onClicked.addListener).mockImplementation(
			(listener: any) => {
				clickListener = listener;
			},
		);

		const menu = new TranslateSelectionContextMenu();
		menu.enable();

		// Different menu item
		clickListener!({ menuItemId: 'otherMenu', selectionText: 'text' }, { id: 123 });
		expect(translateSelectedText).not.toHaveBeenCalled();

		// Invalid tab
		clickListener!({ menuItemId: 'translateText', selectionText: 'text' }, undefined);
		expect(translateSelectedText).not.toHaveBeenCalled();

		clickListener!(
			{ menuItemId: 'translateText', selectionText: 'text' },
			{ id: -1 },
		);
		expect(translateSelectedText).not.toHaveBeenCalled();
	});

	it('gracefully handles missing contextMenus API', () => {
		(browser as any).contextMenus = undefined;
		const menu = new TranslateSelectionContextMenu();
		expect(() => menu.enable()).not.toThrow();
		expect(() => menu.disable()).not.toThrow();
	});

	it('gracefully catches errors thrown during create and stays disabled', () => {
		(browser as any).contextMenus.create = vi.fn().mockImplementation(() => {
			throw new Error('Unsupported context selection');
		});

		const menu = new TranslateSelectionContextMenu();
		expect(() => menu.enable()).not.toThrow();

		// Since enable failed, disable should not attempt to remove
		menu.disable();
		expect(browser.contextMenus.remove).not.toHaveBeenCalled();
	});

	it('supports early registerListener without double-binding on enable', () => {
		const menu = new TranslateSelectionContextMenu();
		menu.registerListener();
		menu.enable();

		expect(browser.contextMenus.onClicked.addListener).toHaveBeenCalledTimes(1);
	});
});
