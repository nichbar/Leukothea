import React from 'react';
import { Store } from 'effector';

import { ShadowDOMContainerManager } from '../../../lib/ShadowDOMContainerManager';
import { AppConfigType } from '../../../types/runtime';

import { ExtractedPageContent, extractPageContent } from './extractPageContent';
import { PageSummarizerPopup } from './PageSummarizerPopup';

export class PageSummarizerManager {
	private readonly $state: Store<{
		themeMode: AppConfigType['themeMode'];
	}>;

	private readonly shadowRoot: ShadowDOMContainerManager;
	private config: {
		themeMode: AppConfigType['themeMode'];
	} | null = null;
	private isOpen = false;
	private requestId = 0;
	private pageContent: ExtractedPageContent | null = null;
	private extractionError: string | null = null;

	constructor(
		$state: Store<{
			themeMode: AppConfigType['themeMode'];
		}>,
	) {
		this.$state = $state;
		this.shadowRoot = new ShadowDOMContainerManager({
			styles: ['contentscript.css'],
		});
	}

	public start() {
		this.shadowRoot.createRootNode();
		this.shadowRoot.preloadStyles();

		this.$state.watch((state) => {
			this.config = state;
			if (this.isOpen) this.render();
		});

		this.shadowRoot.getRootNode()?.addEventListener('keydown', this.onShadowKeyDown);
	}

	public stop() {
		this.shadowRoot
			.getRootNode()
			?.removeEventListener('keydown', this.onShadowKeyDown);
		this.hide();
		this.shadowRoot.unmountComponent();
		this.shadowRoot.removeRootNode();
	}

	public readonly summarizeCurrentPage = () => {
		try {
			this.pageContent = extractPageContent(document);
			this.extractionError = null;
		} catch (error) {
			console.error(
				'[PageSummarizerManager] failed to extract page content:',
				error,
			);
			this.pageContent = {
				title: (typeof document !== 'undefined' ? document.title : '').trim(),
				url:
					typeof document !== 'undefined'
						? (document.location?.href ?? '')
						: '',
				text: '',
				truncated: false,
				originalLength: 0,
			};
			this.extractionError =
				error instanceof Error && error.message.trim().length > 0
					? error.message
					: 'Failed to extract page content';
		}
		this.requestId += 1;
		this.isOpen = true;
		this.render();
	};

	private readonly onShadowKeyDown = (evt: KeyboardEvent) => {
		if (evt.key === 'Escape' || evt.key === 'Esc') {
			evt.preventDefault();
			evt.stopImmediatePropagation();
			if (this.isOpen) this.hide();
			return;
		}
		evt.stopImmediatePropagation();
	};

	private readonly hide = () => {
		this.isOpen = false;
		this.pageContent = null;
		this.extractionError = null;
		this.shadowRoot.mountComponent();
	};

	private render() {
		if (!this.isOpen || this.pageContent === null) return;
		const themeMode = this.config?.themeMode ?? 'auto';
		this.shadowRoot.mountComponent(
			React.createElement(PageSummarizerPopup, {
				pageContent: this.pageContent,
				extractionError: this.extractionError,
				requestId: this.requestId,
				themeMode,
				closeHandler: this.hide,
			}),
		);
	}
}
