import { deriveChatCompletionsUrl } from '../../lib/translators/llm/llmModels';
import {
	DEFAULT_LLM_API_KEY,
	DEFAULT_LLM_API_URL,
	DEFAULT_LLM_MODEL,
} from '../../lib/translators/llm/LLMTranslator';
import {
	buildSummarizePageSystemPrompt,
	DEFAULT_SUMMARIZE_PAGE_PROMPT,
	formatTargetLanguage,
	resolveLanguageLabel,
	SUMMARIZE_PAGE_SOURCE_LANGUAGE,
} from '../../lib/translators/llm/summarizePagePrompt';
import { type } from '../../lib/types';

import { buildBackendRequest } from '../utils/requestBuilder';

export {
	buildSummarizePageSystemPrompt,
	DEFAULT_SUMMARIZE_PAGE_PROMPT,
	formatTargetLanguage,
	SUMMARIZE_PAGE_SOURCE_LANGUAGE,
};

export type SummarizePagePayload = {
	text: string;
	title?: string;
	url?: string;
	truncated?: boolean;
	/**
	 * Language code for the summary, or `SUMMARIZE_PAGE_SOURCE_LANGUAGE` to keep
	 * the language of the page. Falls back to appConfig.language when omitted.
	 */
	language?: string;
};

const MAX_META_LENGTH = 500;
const MAX_LANGUAGE_LENGTH = 64;

export const buildSummarizePageUserMessage = ({
	text,
	title,
	url,
	truncated,
	language,
}: SummarizePagePayload): string => {
	const parts: string[] = [];
	const trimmedTitle = title?.trim().slice(0, MAX_META_LENGTH);
	const trimmedUrl = url?.trim().slice(0, MAX_META_LENGTH);

	if (trimmedTitle) {
		parts.push(`Title: ${trimmedTitle}`);
	}
	if (trimmedUrl) {
		parts.push(`URL: ${trimmedUrl}`);
	}
	if (truncated) {
		parts.push('[Note: page content was truncated to fit length limits.]');
	}

	parts.push(`<page_content>\n${text.trim()}\n</page_content>`);
	if (language) {
		parts.push(
			`\nWrite the entire summary in ${resolveLanguageLabel(language)}, including all headings.`,
		);
	}
	return parts.join('\n');
};

export const [summarizePageFactory, summarizePageRequest] = buildBackendRequest<
	SummarizePagePayload,
	string
>('summarizePage', {
	requestValidator: type.intersection([
		type.type({
			text: type.string,
		}),
		type.partial({
			title: type.string,
			url: type.string,
			truncated: type.boolean,
			language: type.string,
		}),
	]),
	responseValidator: type.string,

	factoryHandler:
		({ config }) =>
		async ({ text, title, url, truncated, language }) => {
			const trimmedText = text.trim();
			if (!trimmedText) {
				return '';
			}

			const appConfig = await config.get();
			const llmConfig = appConfig?.llmTranslator;
			const apiKey = llmConfig?.apiKey ?? DEFAULT_LLM_API_KEY;
			if (!apiKey) {
				throw new Error(
					'LLM API key is not set. Configure it in extension settings.',
				);
			}

			const rawApiUrl = llmConfig?.apiUrl || DEFAULT_LLM_API_URL;
			const apiUrl = deriveChatCompletionsUrl(rawApiUrl);
			const model = llmConfig?.model || DEFAULT_LLM_MODEL;
			const requestedLanguage =
				typeof language === 'string'
					? language.trim().slice(0, MAX_LANGUAGE_LENGTH)
					: '';
			const targetLanguage = requestedLanguage || appConfig?.language || 'en';
			const customPrompt = appConfig?.summarizePage?.prompt?.trim();
			// A custom prompt without the placeholder controls its own output language.
			const useLanguageReminder =
				!customPrompt || customPrompt.includes('{language}');

			const response = await fetch(apiUrl, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Authorization: `Bearer ${apiKey}`,
				},
				body: JSON.stringify({
					model,
					messages: [
						{
							role: 'system',
							content: buildSummarizePageSystemPrompt(
								targetLanguage,
								customPrompt,
							),
						},
						{
							role: 'user',
							content: buildSummarizePageUserMessage({
								text: trimmedText,
								title,
								url,
								truncated,
								language: useLanguageReminder
									? targetLanguage
									: undefined,
							}),
						},
					],
					temperature: 0.2,
				}),
			});

			if (!response.ok) {
				throw new Error(
					`LLM API error: ${response.status} ${response.statusText}`.trim(),
				);
			}

			const data = await response.json();
			const content = data?.choices?.[0]?.message?.content;
			if (typeof content !== 'string') {
				throw new Error('LLM returned an unexpected response');
			}

			return content.trim();
		},
});

export const summarizePage = (payload: SummarizePagePayload) =>
	summarizePageRequest(payload);
