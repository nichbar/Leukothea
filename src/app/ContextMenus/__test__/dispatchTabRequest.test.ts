import { beforeEach, describe, expect, it, vi } from 'vitest';
import browser from 'webextension-polyfill';

vi.mock('../../../requests/contentscript/ping', () => ({
	pingReq: vi.fn(),
	ping: vi.fn(),
}));

import { ping, pingReq } from '../../../requests/contentscript/ping';
import { dispatchTabRequest } from '../dispatchTabRequest';

describe('dispatchTabRequest', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		(browser as any).scripting = {
			executeScript: vi.fn().mockResolvedValue([]),
		};
	});

	it('awaits whenReady and sends once on success', async () => {
		let ready = false;
		const whenReady = vi.fn(async () => {
			ready = true;
		});
		const send = vi.fn(async () => {
			expect(ready).toBe(true);
		});

		await dispatchTabRequest({
			tab: { id: 10, url: 'https://example.com' } as any,
			whenReady,
			send,
		});

		expect(whenReady).toHaveBeenCalledTimes(1);
		expect(send).toHaveBeenCalledTimes(1);
		expect(browser.scripting.executeScript).not.toHaveBeenCalled();
	});

	it('injects contentscript.js and retries when receiving end does not exist on http(s) tab', async () => {
		vi.mocked(pingReq).mockRejectedValueOnce(new Error('No receiver'));
		vi.mocked(ping).mockResolvedValueOnce(true);

		const send = vi
			.fn()
			.mockRejectedValueOnce(new Error('Could not establish connection'))
			.mockResolvedValueOnce(undefined);

		await dispatchTabRequest({
			tab: { id: 22, url: 'https://example.com/article' } as any,
			send,
		});

		expect(browser.scripting.executeScript).toHaveBeenCalledWith({
			target: { tabId: 22 },
			files: ['contentscript.js'],
		});
		expect(ping).toHaveBeenCalledWith(expect.objectContaining({ tabId: 22 }));
		expect(send).toHaveBeenCalledTimes(2);
	});

	it('does not inject on non-injectable URLs like chrome:// or webstore', async () => {
		vi.mocked(pingReq).mockRejectedValue(new Error('No receiver'));
		vi.mocked(ping).mockResolvedValue(false);

		const send = vi.fn().mockRejectedValue(new Error('No receiver'));

		await expect(
			dispatchTabRequest({
				tab: { id: 33, url: 'chrome://settings' } as any,
				send,
			}),
		).rejects.toThrow('No receiver');

		expect(browser.scripting.executeScript).not.toHaveBeenCalled();

		await expect(
			dispatchTabRequest({
				tab: {
					id: 34,
					url: 'https://chromewebstore.google.com/detail/xyz',
				} as any,
				send,
			}),
		).rejects.toThrow('No receiver');

		expect(browser.scripting.executeScript).not.toHaveBeenCalled();
	});
});
