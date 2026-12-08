import browser, { Tabs } from 'webextension-polyfill';

import { ping, pingReq } from '../../requests/contentscript/ping';

const isInjectableUrl = (url?: string): boolean => {
	if (!url) return false;
	return (
		(url.startsWith('http://') || url.startsWith('https://')) &&
		!url.startsWith('https://chrome.google.com/webstore') &&
		!url.startsWith('https://chromewebstore.google.com')
	);
};

/**
 * Send a tab RPC request from a context menu click, ensuring background readiness
 * and falling back to on-demand content-script injection + ping wait if the tab
 * has no active listener yet.
 */
export const dispatchTabRequest = async ({
	tab,
	send,
	whenReady,
}: {
	tab: Tabs.Tab & { id: number };
	send: () => Promise<unknown>;
	whenReady?: () => Promise<void>;
}): Promise<void> => {
	if (whenReady !== undefined) {
		await whenReady();
	}

	try {
		await send();
		return;
	} catch (firstError) {
		const isTabReady = await pingReq(tab.id)
			.then((res) => res === 'pong')
			.catch(() => false);

		if (
			!isTabReady &&
			typeof browser.scripting?.executeScript === 'function' &&
			isInjectableUrl(tab.url)
		) {
			try {
				await browser.scripting.executeScript({
					target: { tabId: tab.id },
					files: ['contentscript.js'],
				});
			} catch {
				// Soft-fail on restricted tabs; retry check below surfaces original error.
			}
		}

		const ready =
			isTabReady || (await ping({ tabId: tab.id, timeout: 2500, delay: 50 }));
		if (!ready) {
			throw firstError;
		}

		await send();
	}
};
