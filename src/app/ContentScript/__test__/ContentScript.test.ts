import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'effector';

const getStoreMock = vi.fn();
const startMock = vi.fn();

vi.mock('../ClientConfig', () => ({
	ClientConfig: vi.fn().mockImplementation(() => ({
		getStore: getStoreMock,
	})),
}));

vi.mock('../PageTranslationContext', () => ({
	PageTranslationContext: vi.fn().mockImplementation(() => ({
		start: startMock,
	})),
}));

vi.mock('../requestHandlers', () => ({
	requestHandlers: [],
}));

import { CONTENT_SCRIPT_ACTIVE_KEY, ContentScript } from '../index';

describe('ContentScript.main', () => {
	const globalObj = globalThis as Record<PropertyKey, unknown>;

	beforeEach(() => {
		vi.clearAllMocks();
		delete globalObj[CONTENT_SCRIPT_ACTIVE_KEY];
		getStoreMock.mockResolvedValue(createStore({}));
		startMock.mockResolvedValue(undefined);
	});

	afterEach(() => {
		delete globalObj[CONTENT_SCRIPT_ACTIVE_KEY];
	});

	it('prevents duplicate initialization on repeated injection', async () => {
		await ContentScript.main();
		await ContentScript.main();

		expect(getStoreMock).toHaveBeenCalledTimes(1);
		expect(startMock).toHaveBeenCalledTimes(1);
	});

	it('resets active flag if startup fails so subsequent injection can retry', async () => {
		getStoreMock.mockRejectedValueOnce(new Error('Config failed'));
		const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

		await ContentScript.main();
		expect(globalObj[CONTENT_SCRIPT_ACTIVE_KEY]).toBe(false);

		getStoreMock.mockResolvedValueOnce(createStore({}));
		await ContentScript.main();

		expect(getStoreMock).toHaveBeenCalledTimes(2);
		expect(startMock).toHaveBeenCalledTimes(1);
		errSpy.mockRestore();
	});
});
