import { createEvent, createStore, Store } from 'effector';
import browser from 'webextension-polyfill';

import { getDefaultConfig } from '../config';
import { isChromium } from '../lib/browser';
import { getAllTabs } from '../lib/browser/tabs';
import { TextTranslatorStorage } from '../pages/popup/tabs/TextTranslator/TextTranslator.utils/TextTranslatorStorage';
import { clearCache } from '../requests/backend/clearCache';
import { sendAppConfigUpdateEvent } from '../requests/global/appConfigUpdate';
import { AppConfigType } from '../types/runtime';
import { Background } from './Background';
import { requestHandlers } from './Background/requestHandlers';
import { ConfigStorage, ObservableAsyncStorage } from './ConfigStorage/ConfigStorage';
import { SummarizePageContextMenu } from './ContextMenus/SummarizePageContextMenu';
import { TranslateSelectionContextMenu } from './ContextMenus/TranslateSelectionContextMenu';
import { migrateAll } from './migrations/migrationsList';

type OnInstalledData = null | browser.Runtime.OnInstalledDetailsType;

/**
 * Manage global states and application context
 */
export class App {
	/**
	 * Run application
	 */
	public static async main() {
		const onInstalled = createEvent<browser.Runtime.OnInstalledDetailsType>();
		browser.runtime.onInstalled.addListener(onInstalled);

		const $onInstalledData = createStore<OnInstalledData>(null);
		$onInstalledData.on(onInstalled, (_, onInstalledData) => onInstalledData);

		let resolveReady!: () => void;
		const readyPromise = new Promise<void>((resolve) => {
			resolveReady = resolve;
		});
		const whenReady = () => readyPromise;

		const translateSelectionContextMenu = new TranslateSelectionContextMenu({
			whenReady,
		});
		const summarizePageContextMenu = new SummarizePageContextMenu({
			whenReady,
		});
		// Register synchronously at top-level so MV3 service-worker wake-ups never miss contextMenus.onClicked.
		translateSelectionContextMenu.registerListener();
		summarizePageContextMenu.registerListener();

		try {
			// Migrate data
			await migrateAll();

			// Resolve defaults at startup so "Your language" matches the browser.
			const config = new ConfigStorage(getDefaultConfig());
			const observableConfig = new ObservableAsyncStorage(config);
			const background = new Background(observableConfig);

			const app = new App({
				config: observableConfig,
				background,
				$onInstalledData,
				translateSelectionContextMenu,
				summarizePageContextMenu,
			});
			await app.start();
		} finally {
			resolveReady();
		}
	}

	private readonly config: ObservableAsyncStorage<AppConfigType>;
	private readonly background: Background;
	private readonly $onInstalledData: Store<OnInstalledData>;
	private readonly translateSelectionContextMenu: TranslateSelectionContextMenu;
	private readonly summarizePageContextMenu: SummarizePageContextMenu;
	constructor({
		config,
		background,
		$onInstalledData,
		translateSelectionContextMenu = new TranslateSelectionContextMenu(),
		summarizePageContextMenu = new SummarizePageContextMenu(),
	}: {
		config: ObservableAsyncStorage<AppConfigType>;
		background: Background;
		$onInstalledData: Store<OnInstalledData>;
		translateSelectionContextMenu?: TranslateSelectionContextMenu;
		summarizePageContextMenu?: SummarizePageContextMenu;
	}) {
		this.config = config;
		this.background = background;
		this.$onInstalledData = $onInstalledData;
		this.translateSelectionContextMenu = translateSelectionContextMenu;
		this.summarizePageContextMenu = summarizePageContextMenu;
	}

	private isStarted = false;
	public async start() {
		if (this.isStarted) {
			throw new Error('Application already started');
		}

		this.isStarted = true;

		await this.setupOffscreenDocuments();
		await this.background.start();

		await this.setupRequestHandlers();
		await this.handleConfigUpdates();

		this.$onInstalledData.watch(this.onInstalled);
	}

	private async setupOffscreenDocuments() {
		// Setup sandboxed iframes
		if (isChromium()) {
			// Currently `offscreen` API is non standard, so we cast type
			const offscreen = (globalThis as any).chrome?.offscreen;
			if (typeof offscreen?.createDocument !== 'function') {
				return;
			}

			// We may have only one offscreen document, but we need more,
			// so we create only one "main" document, that creates embedded iframes
			try {
				await offscreen.createDocument({
					url: 'offscreen-documents/main/main.html',
					reasons: ['IFRAME_SCRIPTING', 'MATCH_MEDIA'],
					justification:
						'Main offscreen document, to run custom translators code in sandbox and listen theme media queries',
				});
			} catch (error) {
				if (
					error instanceof Error &&
					error.message.startsWith('Only a single offscreen')
				) {
					return;
				}
				console.warn(
					'[App] offscreen document unavailable; continuing without it',
					error,
				);
			}
		}
	}

	private async setupRequestHandlers() {
		// App is only instantiated in the background script, always register request handlers
		requestHandlers.forEach((factory) => {
			factory({
				config: this.config,
				backgroundContext: this.background,
			});
		});
	}

	private async handleConfigUpdates() {
		const $appConfig = await this.config.getObservableStore();

		// Send update event
		$appConfig.watch((config) => {
			sendAppConfigUpdateEvent(config);
		});

		// Clear cache while disable
		$appConfig
			.map((config) => config.scheduler.useCache)
			.watch((useCache) => {
				if (!useCache) {
					clearCache();
				}
			});

		// Clear TextTranslator state
		const textTranslatorStorage = new TextTranslatorStorage();
		$appConfig
			.map((config) => config.textTranslator.rememberText)
			.watch((rememberText) => {
				if (!rememberText) {
					textTranslatorStorage.forgetText();
				}
			});

		// Configure context menus
		$appConfig
			.map((config) => config.selectTranslator.enabled)
			.watch((isEnabled) => {
				if (isEnabled) {
					this.translateSelectionContextMenu.enable();
				} else {
					this.translateSelectionContextMenu.disable();
				}
			});

		$appConfig
			.map((config) => config.summarizePage.enabled)
			.watch((isEnabled) => {
				if (isEnabled) {
					this.summarizePageContextMenu.enable();
				} else {
					this.summarizePageContextMenu.disable();
				}
			});
	}

	private readonly onInstalled = async (details: OnInstalledData) => {
		if (details === null) return;

		// Inject content scripts for chrome, so selection translate works just after install
		if (isChromium() && typeof browser.scripting?.executeScript === 'function') {
			try {
				const tabs = await getAllTabs();
				tabs.forEach((tab) => {
					if (tab.status === 'unloaded') return;

					// Inject only into normal http(s) pages where content scripts can run
					if (
						!tab.url ||
						(!tab.url.startsWith('http://') &&
							!tab.url.startsWith('https://')) ||
						tab.url.startsWith('https://chrome.google.com/webstore') ||
						tab.url.startsWith('https://chromewebstore.google.com')
					)
						return;

					browser.scripting
						.executeScript({
							target: { tabId: tab.id },
							files: ['contentscript.js'],
						})
						.catch(() => {
							// Soft-fail for tabs that disallow injection (e.g. internal browser tabs on mobile)
						});
				});
			} catch (error) {
				console.warn('[App] failed to inject content script on install', error);
			}
		}
	};
}
