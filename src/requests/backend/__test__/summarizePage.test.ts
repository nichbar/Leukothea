import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

import {
	DEFAULT_LLM_API_KEY,
	DEFAULT_LLM_API_URL,
	DEFAULT_LLM_MODEL,
} from '../../../lib/translators/llm/LLMTranslator';
import {
	buildSummarizePageSystemPrompt,
	DEFAULT_SUMMARIZE_PAGE_PROMPT,
	SUMMARIZE_PAGE_SOURCE_LANGUAGE,
	summarizePage,
	summarizePageFactory,
} from '../summarizePage';

describe('summarizePage backend request', () => {
	const originalFetch = globalThis.fetch;
	let cleanup: (() => void) | null = null;

	beforeEach(() => {
		vi.restoreAllMocks();
	});

	afterEach(() => {
		if (cleanup) {
			cleanup();
			cleanup = null;
		}
		globalThis.fetch = originalFetch;
	});

	const setupFactory = (
		llmConfigOverrides = {},
		appConfigOverrides: Record<string, unknown> = {},
	) => {
		const configData = {
			language: 'en',
			...appConfigOverrides,
			llmTranslator: {
				apiKey: DEFAULT_LLM_API_KEY,
				apiUrl: DEFAULT_LLM_API_URL,
				model: DEFAULT_LLM_MODEL,
				...llmConfigOverrides,
			},
		};
		const mockConfig = {
			get: vi.fn().mockResolvedValue(configData),
		} as any;

		cleanup = summarizePageFactory({
			config: mockConfig,
			backgroundContext: {} as any,
		});

		return { mockConfig };
	};

	it('returns empty string when text is empty or only whitespace', async () => {
		const mockFetch = vi.fn();
		globalThis.fetch = mockFetch;

		setupFactory();

		const result = await summarizePage({ text: '   \n\t ' });
		expect(result).toBe('');
		expect(mockFetch).not.toHaveBeenCalled();
	});

	it('calls LLM API with target language prompt, page metadata, and returns markdown summary', async () => {
		const mockResponse = {
			choices: [
				{
					message: {
						content:
							'**TL;DR:**\nA concise summary.\n\n**Key points:**\n- Point one.',
					},
				},
			],
		};

		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			json: vi.fn().mockResolvedValue(mockResponse),
		});
		globalThis.fetch = mockFetch;

		setupFactory({}, { language: 'ja' });

		const result = await summarizePage({
			text: 'Article body content here.',
			title: 'Example Article',
			url: 'https://example.com/article',
			truncated: true,
		});

		expect(result).toBe(
			'**TL;DR:**\nA concise summary.\n\n**Key points:**\n- Point one.',
		);

		expect(mockFetch).toHaveBeenCalledTimes(1);
		const [url, requestInit] = mockFetch.mock.calls[0];
		expect(url).toBe('https://opencode.ai/zen/v1/chat/completions');
		expect(requestInit.method).toBe('POST');
		expect(requestInit.headers).toEqual({
			'Content-Type': 'application/json',
			Authorization: `Bearer ${DEFAULT_LLM_API_KEY}`,
		});

		const body = JSON.parse(requestInit.body);
		expect(body.model).toBe(DEFAULT_LLM_MODEL);
		expect(body.temperature).toBe(0.2);
		expect(body.messages[0]).toEqual({
			role: 'system',
			content: buildSummarizePageSystemPrompt('ja'),
		});
		expect(body.messages[0].content).toContain(
			'You MUST write the entire response in Japanese (ja), including all headings and bullet points.',
		);
		expect(body.messages[0].content).toMatch(/entire response in Japanese \(ja\)\.$/);
		expect(body.messages[1].role).toBe('user');
		expect(body.messages[1].content).toContain('Title: Example Article');
		expect(body.messages[1].content).toContain('URL: https://example.com/article');
		expect(body.messages[1].content).toContain('truncated');
		expect(body.messages[1].content).toContain(
			'<page_content>\nArticle body content here.\n</page_content>\n\nWrite the entire summary in Japanese (ja), including all headings.',
		);
	});

	it('uses custom summarizePage.prompt with {language} placeholder and falls back when blank', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			json: vi.fn().mockResolvedValue({
				choices: [{ message: { content: 'Custom summary.' } }],
			}),
		});
		globalThis.fetch = mockFetch;

		setupFactory(
			{},
			{
				language: 'zh',
				summarizePage: {
					enabled: true,
					prompt: 'Give 3 bullet points in {language}.',
				},
			},
		);

		await summarizePage({ text: 'Hello world' });
		const bodyCustom = JSON.parse(mockFetch.mock.calls[0][1].body);
		expect(bodyCustom.messages[0].content).toBe(
			'Give 3 bullet points in Chinese (zh).',
		);

		expect(bodyCustom.messages[1].content).toContain(
			'Write the entire summary in Chinese (zh), including all headings.',
		);

		// Blank custom prompt should fall back to DEFAULT_SUMMARIZE_PAGE_PROMPT
		cleanup?.();
		cleanup = null;
		setupFactory(
			{},
			{
				language: 'zh',
				summarizePage: {
					enabled: true,
					prompt: '   ',
				},
			},
		);

		await summarizePage({ text: 'Hello world' });
		const bodyDefault = JSON.parse(mockFetch.mock.calls[1][1].body);
		expect(bodyDefault.messages[0].content).toBe(
			DEFAULT_SUMMARIZE_PAGE_PROMPT.replaceAll('{language}', 'Chinese (zh)'),
		);
		expect(bodyDefault.messages[1].content).toBe(bodyCustom.messages[1].content);
	});

	it('does not override a custom prompt without a language placeholder', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({ choices: [{ message: { content: 'Résumé.' } }] }),
		});
		globalThis.fetch = mockFetch;
		const prompt = 'Always summarize in French.';
		setupFactory({}, { summarizePage: { enabled: true, prompt } });

		await summarizePage({ text: 'Hello world', language: 'de' });
		const { messages } = JSON.parse(mockFetch.mock.calls[0][1].body);
		expect(messages[0].content).toBe(prompt);
		expect(messages[1].content).toBe('<page_content>\nHello world\n</page_content>');
	});

	it('uses payload language over appConfig language and supports source language sentinel', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: true,
			json: vi.fn().mockResolvedValue({
				choices: [{ message: { content: 'Summary.' } }],
			}),
		});
		globalThis.fetch = mockFetch;

		setupFactory({}, { language: 'de' });

		await summarizePage({ text: 'Hello world', language: 'fr' });
		const bodyExplicit = JSON.parse(mockFetch.mock.calls[0][1].body);
		expect(bodyExplicit.messages[0].content).toBe(
			DEFAULT_SUMMARIZE_PAGE_PROMPT.replaceAll('{language}', 'French (fr)'),
		);

		await summarizePage({
			text: 'Hello world',
			language: SUMMARIZE_PAGE_SOURCE_LANGUAGE,
		});
		const bodySource = JSON.parse(mockFetch.mock.calls[1][1].body);
		expect(bodySource.messages[0].content).toBe(
			DEFAULT_SUMMARIZE_PAGE_PROMPT.replaceAll(
				'{language}',
				'the same language as the source page content',
			),
		);

		expect(bodySource.messages[1].content).toContain(
			'Write the entire summary in the same language as the source page content, including all headings.',
		);

		// Blank payload language falls back to appConfig language
		await summarizePage({ text: 'Hello world', language: '   ' });
		const bodyBlank = JSON.parse(mockFetch.mock.calls[2][1].body);
		expect(bodyBlank.messages[0].content).toBe(
			DEFAULT_SUMMARIZE_PAGE_PROMPT.replaceAll('{language}', 'German (de)'),
		);
	});

	it('buildSummarizePageSystemPrompt keeps the page language for the source sentinel', () => {
		expect(buildSummarizePageSystemPrompt(SUMMARIZE_PAGE_SOURCE_LANGUAGE)).toBe(
			DEFAULT_SUMMARIZE_PAGE_PROMPT.replaceAll(
				'{language}',
				'the same language as the source page content',
			),
		);
	});

	it('throws error when API returns non-ok status', async () => {
		const mockFetch = vi.fn().mockResolvedValue({
			ok: false,
			status: 500,
			statusText: 'Internal Server Error',
		});
		globalThis.fetch = mockFetch;

		setupFactory();

		await expect(summarizePage({ text: 'Some content' })).rejects.toThrow(
			'LLM API error: 500 Internal Server Error',
		);
	});

	it('throws error when API key is missing/empty', async () => {
		setupFactory({ apiKey: '' });

		await expect(summarizePage({ text: 'Some content' })).rejects.toThrow(
			'LLM API key is not set',
		);
	});
});
