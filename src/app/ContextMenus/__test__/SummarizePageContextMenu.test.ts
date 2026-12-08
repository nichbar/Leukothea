import { vi, describe, it, expect, beforeEach } from 'vitest';
import browser from 'webextension-polyfill';

vi.mock('../../../requests/contentscript/summarizePage', () => ({
	summarizePage: vi.fn().mockResolvedValue(undefined),
}));

import { summarizePage } from '../../../requests/contentscript/summarizePage';
import { SummarizePageContextMenu } from '../SummarizePageContextMenu';

describe('SummarizePageContextMenu', () => {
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

	it('enables and registers the page summary context menu item', () => {
		const menu = new SummarizePageContextMenu();
		menu.enable();

		expect(browser.contextMenus.create).toHaveBeenCalledWith(
			expect.objectContaining({
				id: 'summarizePage',
				contexts: ['page', 'frame'],
				documentUrlPatterns: ['http://*/*', 'https://*/*'],
			}),
		);
		expect(browser.contextMenus.onClicked.addListener).toHaveBeenCalled();
	});

	it('disables and unregisters the page summary context menu item', () => {
		const menu = new SummarizePageContextMenu();
		menu.enable();
		menu.disable();

		expect(browser.contextMenus.remove).toHaveBeenCalledWith('summarizePage');
		expect(browser.contextMenus.onClicked.removeListener).toHaveBeenCalled();
	});

	it('triggers summarizePage for valid tab on click', () => {
		let clickListener: ((info: any, tab: any) => void) | null = null;
		vi.mocked(browser.contextMenus.onClicked.addListener).mockImplementation(
			(listener: any) => {
				clickListener = listener;
			},
		);

		const menu = new SummarizePageContextMenu();
		menu.enable();

		expect(clickListener).not.toBeNull();

		clickListener!({ menuItemId: 'summarizePage' }, { id: 42 });

		expect(summarizePage).toHaveBeenCalledWith(42);
	});

	it('ignores click events for other menu items or invalid tab', () => {
		let clickListener: ((info: any, tab: any) => void) | null = null;
		vi.mocked(browser.contextMenus.onClicked.addListener).mockImplementation(
			(listener: any) => {
				clickListener = listener;
			},
		);

		const menu = new SummarizePageContextMenu();
		menu.enable();

		clickListener!({ menuItemId: 'translateText' }, { id: 42 });
		expect(summarizePage).not.toHaveBeenCalled();

		clickListener!({ menuItemId: 'summarizePage' }, undefined);
		expect(summarizePage).not.toHaveBeenCalled();

		clickListener!({ menuItemId: 'summarizePage' }, { id: -1 });
		expect(summarizePage).not.toHaveBeenCalled();
	});

	it('gracefully handles missing contextMenus API', () => {
		(browser as any).contextMenus = undefined;
		const menu = new SummarizePageContextMenu();
		expect(() => menu.enable()).not.toThrow();
		expect(() => menu.disable()).not.toThrow();
	});

	it('gracefully catches errors thrown during create and stays disabled', () => {
		(browser as any).contextMenus.create = vi.fn().mockImplementation(() => {
			throw new Error('Unsupported context');
		});

		const menu = new SummarizePageContextMenu();
		expect(() => menu.enable()).not.toThrow();

		menu.disable();
		expect(browser.contextMenus.remove).not.toHaveBeenCalled();
	});

	it('supports early registerListener without double-binding on enable', () => {
		const menu = new SummarizePageContextMenu();
		menu.registerListener();
		menu.enable();

		expect(browser.contextMenus.onClicked.addListener).toHaveBeenCalledTimes(1);
	});
});
