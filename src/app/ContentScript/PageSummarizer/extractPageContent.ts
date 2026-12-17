export const MAX_PAGE_SUMMARY_CHARS = 72000;

const MIN_MAIN_CONTENT_LENGTH = 200;

const SKIPPED_TAGS = new Set([
	'SCRIPT',
	'STYLE',
	'NOSCRIPT',
	'TEMPLATE',
	'SVG',
	'CANVAS',
	'IFRAME',
	'OBJECT',
	'EMBED',
	'NAV',
	'FOOTER',
	'ASIDE',
]);

const BLOCK_TAGS = new Set([
	'ADDRESS',
	'ARTICLE',
	'BLOCKQUOTE',
	'BR',
	'DD',
	'DIV',
	'DL',
	'DT',
	'FIGCAPTION',
	'FIGURE',
	'H1',
	'H2',
	'H3',
	'H4',
	'H5',
	'H6',
	'HEADER',
	'HR',
	'LI',
	'MAIN',
	'OL',
	'P',
	'PRE',
	'SECTION',
	'TABLE',
	'TR',
	'UL',
]);

const SKIPPED_ROLES = new Set(['navigation', 'banner', 'contentinfo']);

export type ExtractedPageContent = {
	title: string;
	url: string;
	text: string;
	truncated: boolean;
	originalLength: number;
};

const shouldSkipElement = (el: Element, isRoot: boolean): boolean => {
	if (isRoot) return false;
	if (SKIPPED_TAGS.has(el.tagName)) return true;
	if (el.hasAttribute('hidden')) return true;
	if (el.getAttribute('aria-hidden') === 'true') return true;

	const role = el.getAttribute('role')?.toLowerCase();
	if (role && SKIPPED_ROLES.has(role)) return true;

	if (el instanceof HTMLElement) {
		const { display, visibility } = el.style;
		if (display === 'none' || visibility === 'hidden') return true;
	}

	return false;
};

const serializeNodeText = (node: Node, isRoot: boolean, out: string[]): void => {
	if (node.nodeType === Node.TEXT_NODE) {
		const normalized = (node.textContent ?? '').replace(/\s+/g, ' ');
		if (normalized.trim().length > 0) {
			out.push(normalized);
		}
		return;
	}

	if (node.nodeType !== Node.ELEMENT_NODE) return;

	const el = node as Element;
	if (shouldSkipElement(el, isRoot)) return;

	const isBlock = BLOCK_TAGS.has(el.tagName);
	if (isBlock) {
		out.push('\n');
	}

	if (el.tagName === 'LI') {
		out.push('- ');
	}

	for (const child of Array.from(el.childNodes)) {
		serializeNodeText(child, false, out);
	}

	if (isBlock) {
		out.push('\n');
	}
};

const extractTextFromElement = (root: Element): string => {
	const out: string[] = [];
	serializeNodeText(root, true, out);

	return out
		.join('')
		.replace(/[ \t]+/g, ' ')
		.replace(/[ \t]*\n[ \t]*/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
};

const selectMainRoot = (doc: Document): Element | null => {
	const mainCandidate = doc.querySelector('main, [role="main"]');
	if (mainCandidate !== null) {
		const mainText = extractTextFromElement(mainCandidate);
		if (mainText.length >= MIN_MAIN_CONTENT_LENGTH) {
			return mainCandidate;
		}
	}

	const articles = doc.querySelectorAll('article');
	if (articles.length === 1) {
		const articleText = extractTextFromElement(articles[0]);
		if (articleText.length >= MIN_MAIN_CONTENT_LENGTH) {
			return articles[0];
		}
	}

	return doc.body ?? doc.documentElement ?? null;
};

export const extractPageContent = (
	doc: Document = document,
	maxLength: number = MAX_PAGE_SUMMARY_CHARS,
): ExtractedPageContent => {
	const title = (doc.title ?? '').trim();
	const url = doc.location?.href ?? '';

	const root = selectMainRoot(doc);
	const rawText = root !== null ? extractTextFromElement(root) : '';
	const originalLength = rawText.length;

	if (originalLength <= maxLength) {
		return {
			title,
			url,
			text: rawText,
			truncated: false,
			originalLength,
		};
	}

	let cutoff = maxLength;
	const searchStart = Math.max(0, maxLength - 200);
	const windowSlice = rawText.slice(searchStart, maxLength);
	const lastBreak = Math.max(
		windowSlice.lastIndexOf('\n'),
		windowSlice.lastIndexOf(' '),
	);
	if (lastBreak > 0) {
		cutoff = searchStart + lastBreak;
	}

	return {
		title,
		url,
		text: rawText.slice(0, cutoff).trimEnd(),
		truncated: true,
		originalLength,
	};
};
