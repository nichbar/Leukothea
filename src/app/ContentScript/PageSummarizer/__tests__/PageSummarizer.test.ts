import React from 'react';
import { render, unmountComponentAtNode } from 'react-dom';
import { act } from 'react-dom/test-utils';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createStore } from 'effector';

import * as extractModule from '../extractPageContent';
import { PageSummarizerManager } from '../PageSummarizerManager';
import { PageSummarizerPopup } from '../PageSummarizerPopup';

const { extractPageContent } = extractModule;

vi.mock('../../../../requests/backend/getConfig', () => ({
	getConfig: vi.fn().mockResolvedValue({
		translatorModule: 'LLMTranslator',
		llmTranslator: { model: 'test-model' },
	}),
}));
vi.mock('../../../../requests/backend/translators/getAvailableTranslators', () => ({
	getAvailableTranslators: vi.fn().mockResolvedValue({}),
}));
vi.mock('../../../../requests/backend/summarizePage', () => ({
	summarizePage: vi.fn().mockResolvedValue('**TL;DR:**\nSummary result.'),
}));

import { summarizePage } from '../../../../requests/backend/summarizePage';

describe('extractPageContent', () => {
	afterEach(() => {
		document.body.innerHTML = '';
		document.title = '';
	});

	it('prefers <main> over nav/footer/aside and strips hidden or script elements', () => {
		document.title = 'Test Page Title';
		document.body.innerHTML = `
			<nav>Home | About | Contact</nav>
			<main>
				<h1>Main Article Heading</h1>
				<p>${'This is the meaningful content of the article. '.repeat(6)}</p>
				<script>console.log("ignore me");</script>
				<style>.hidden { color: red; }</style>
				<div aria-hidden="true">Screen reader hidden text</div>
				<div hidden>Hidden attribute text</div>
				<div style="display: none">Display none text</div>
				<aside>Related links sidebar</aside>
			</main>
			<footer>Copyright 2026</footer>
		`;

		const extracted = extractPageContent(document);
		expect(extracted.title).toBe('Test Page Title');
		expect(extracted.truncated).toBe(false);
		expect(extracted.text).toContain('Main Article Heading');
		expect(extracted.text).toContain('meaningful content of the article');
		expect(extracted.text).not.toContain('Home | About');
		expect(extracted.text).not.toContain('ignore me');
		expect(extracted.text).not.toContain('Screen reader hidden');
		expect(extracted.text).not.toContain('Hidden attribute');
		expect(extracted.text).not.toContain('Display none');
		expect(extracted.text).not.toContain('Related links sidebar');
		expect(extracted.text).not.toContain('Copyright 2026');
	});

	it('falls back to single <article> when no <main> is present', () => {
		document.body.innerHTML = `
			<div class="sidebar">Sidebar noise</div>
			<article>
				<h2>Single Article</h2>
				<p>${'Detailed paragraph inside article element. '.repeat(6)}</p>
			</article>
		`;

		const extracted = extractPageContent(document);
		expect(extracted.text).toContain('Single Article');
		expect(extracted.text).not.toContain('Sidebar noise');
	});

	it('truncates long pages cleanly and sets truncated=true', () => {
		document.body.innerHTML = `<p>${'word '.repeat(200)}</p>`;
		const extracted = extractPageContent(document, 120);

		expect(extracted.truncated).toBe(true);
		expect(extracted.text.length).toBeLessThanOrEqual(120);
		expect(extracted.originalLength).toBeGreaterThan(120);
		expect(extracted.text.endsWith('word')).toBe(true);
	});

	it('returns empty text for pages with no readable content', () => {
		document.body.innerHTML = '<script>var x = 1;</script><style>body{}</style>';
		const extracted = extractPageContent(document);
		expect(extracted.text).toBe('');
		expect(extracted.truncated).toBe(false);
	});
});

describe('PageSummarizerPopup', () => {
	let container: HTMLDivElement;

	beforeEach(() => {
		vi.clearAllMocks();
		container = document.createElement('div');
		document.body.appendChild(container);
	});

	afterEach(() => {
		unmountComponentAtNode(container);
		container.remove();
	});

	const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));

	it('fetches and displays page summary on mount', async () => {
		vi.mocked(summarizePage).mockResolvedValueOnce(
			'**TL;DR:**\nShort summary.\n\n**Key points:**\n- First point',
		);

		await act(async () => {
			render(
				React.createElement(PageSummarizerPopup, {
					pageContent: {
						title: 'Example Page',
						url: 'https://example.com',
						text: 'Some article text to summarize.',
						truncated: false,
						originalLength: 31,
					},
					requestId: 1,
					themeMode: 'auto',
					closeHandler: () => undefined,
				}),
				container,
			);
			await flushPromises();
		});

		expect(summarizePage).toHaveBeenCalledWith({
			text: 'Some article text to summarize.',
			title: 'Example Page',
			url: 'https://example.com',
			truncated: false,
		});
		expect(container.textContent).toContain('Example Page');
		expect(container.textContent).toContain('Short summary.');
		expect(container.textContent).toContain('First point');
	});

	it('switches between Your language and the page language with the R key', async () => {
		vi.mocked(summarizePage)
			.mockResolvedValueOnce('First summary.')
			.mockResolvedValueOnce('Second summary.')
			.mockResolvedValueOnce('Third summary.');

		await act(async () => {
			render(
				React.createElement(PageSummarizerPopup, {
					pageContent: {
						title: 'Language Page',
						url: 'https://example.com',
						text: 'Some article text to summarize.',
						truncated: false,
						originalLength: 31,
					},
					requestId: 1,
					themeMode: 'auto',
					closeHandler: () => undefined,
				}),
				container,
			);
			await flushPromises();
		});

		// The first request relies on the configured user language
		expect(summarizePage).toHaveBeenCalledWith({
			text: 'Some article text to summarize.',
			title: 'Language Page',
			url: 'https://example.com',
			truncated: false,
		});
		expect(container.textContent).toContain('First summary.');
		expect(container.querySelector('.PageSummarizerPopup-Language')).not.toBeNull();
		// No clickable language control is rendered
		expect(container.querySelector('.PageSummarizerPopup-LanguageToggle')).toBeNull();

		const pressR = async () => {
			await act(async () => {
				document.dispatchEvent(
					new KeyboardEvent('keydown', { key: 'r', bubbles: true }),
				);
				await flushPromises();
			});
		};

		await pressR();

		expect(summarizePage).toHaveBeenLastCalledWith(
			expect.objectContaining({ language: 'source' }),
		);
		expect(container.textContent).toContain('Second summary.');

		await pressR();

		// Switching back to the user language lets the backend resolve it from config
		expect(summarizePage.mock.calls[2][0]).not.toHaveProperty('language');
		expect(container.textContent).toContain('Third summary.');

		// Typing `r` in a page form control must not trigger a re-summary
		const input = document.createElement('input');
		document.body.appendChild(input);
		await act(async () => {
			input.dispatchEvent(
				new KeyboardEvent('keydown', { key: 'r', bubbles: true }),
			);
			await flushPromises();
		});
		expect(summarizePage).toHaveBeenCalledTimes(3);
		input.remove();
	});

	it('shows empty page message and skips LLM call when extracted text is empty', async () => {
		await act(async () => {
			render(
				React.createElement(PageSummarizerPopup, {
					pageContent: {
						title: 'Empty Page',
						url: 'https://example.com',
						text: '   ',
						truncated: false,
						originalLength: 0,
					},
					requestId: 1,
					themeMode: 'light',
					closeHandler: () => undefined,
				}),
				container,
			);
			await flushPromises();
		});

		expect(summarizePage).not.toHaveBeenCalled();
		expect(container.textContent).toContain('summarizePage_emptyPage');
	});

	it('renders error and retries when retry button is clicked', async () => {
		vi.mocked(summarizePage)
			.mockRejectedValueOnce(new Error('Network down'))
			.mockResolvedValueOnce('**TL;DR:**\nRecovered summary.');

		await act(async () => {
			render(
				React.createElement(PageSummarizerPopup, {
					pageContent: {
						title: 'Retry Page',
						url: 'https://example.com',
						text: 'Content',
						truncated: false,
						originalLength: 7,
					},
					requestId: 1,
					themeMode: 'dark',
					closeHandler: () => undefined,
				}),
				container,
			);
			await flushPromises();
		});

		expect(container.textContent).toContain('Network down');

		const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
			b.textContent?.includes('common_retry'),
		);
		expect(retryBtn).toBeDefined();

		await act(async () => {
			retryBtn!.click();
			await flushPromises();
		});

		expect(summarizePage).toHaveBeenCalledTimes(2);
		expect(container.textContent).toContain('Recovered summary.');
	});

	it('closes on overlay click only when mousedown also originated on overlay', async () => {
		const closeHandler = vi.fn();
		await act(async () => {
			render(
				React.createElement(PageSummarizerPopup, {
					pageContent: {
						title: 'Test',
						url: 'https://example.com',
						text: 'Content',
						truncated: false,
						originalLength: 7,
					},
					requestId: 1,
					themeMode: 'auto',
					closeHandler,
				}),
				container,
			);
			await flushPromises();
		});

		const overlay = container.querySelector(
			'.PageSummarizerPopup-Overlay',
		) as HTMLDivElement | null;
		const card = container.querySelector(
			'.PageSummarizerPopup-Card',
		) as HTMLDivElement | null;
		expect(overlay).not.toBeNull();
		expect(card).not.toBeNull();

		act(() => {
			card?.dispatchEvent(
				new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
			);
			overlay?.dispatchEvent(
				new MouseEvent('click', { bubbles: true, cancelable: true }),
			);
		});
		expect(closeHandler).not.toHaveBeenCalled();

		act(() => {
			overlay?.dispatchEvent(
				new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
			);
			overlay?.dispatchEvent(
				new MouseEvent('click', { bubbles: true, cancelable: true }),
			);
		});
		expect(closeHandler).toHaveBeenCalledTimes(1);
	});
});

describe('PageSummarizerManager', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	afterEach(() => {
		document.body.innerHTML = '';
	});

	it('extracts page content and opens popup when summarizeCurrentPage is called', async () => {
		const $state = createStore<{ themeMode: 'auto' | 'light' | 'dark' }>({
			themeMode: 'auto',
		});
		const manager = new PageSummarizerManager($state as any);
		manager.start();

		document.title = 'Manager Test';
		document.body.innerHTML = '<main><p>Page body text</p></main>';

		await act(async () => {
			manager.summarizeCurrentPage();
			await new Promise((resolve) => setTimeout(resolve, 0));
		});

		expect(summarizePage).toHaveBeenCalledWith(
			expect.objectContaining({
				title: 'Manager Test',
				text: 'Page body text',
			}),
		);

		manager.stop();
	});

	it('still opens popup with error message when extractPageContent throws', async () => {
		const $state = createStore<{ themeMode: 'auto' | 'light' | 'dark' }>({
			themeMode: 'auto',
		});
		const manager = new PageSummarizerManager($state as any);
		manager.start();

		const spy = vi
			.spyOn(extractModule, 'extractPageContent')
			.mockImplementation(() => {
				throw new Error('DOM extraction failed');
			});
		const mountSpy = vi.spyOn((manager as any).shadowRoot, 'mountComponent');

		await act(async () => {
			expect(() => manager.summarizeCurrentPage()).not.toThrow();
			await new Promise((resolve) => setTimeout(resolve, 0));
		});

		expect(summarizePage).not.toHaveBeenCalled();
		expect(mountSpy).toHaveBeenCalledWith(
			expect.objectContaining({
				props: expect.objectContaining({
					extractionError: 'DOM extraction failed',
				}),
			}),
		);

		spy.mockRestore();
		manager.stop();
	});
});
