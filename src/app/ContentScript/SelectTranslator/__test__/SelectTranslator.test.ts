import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixPosToPreventOverflow } from '../components/TextTranslatorPopup/TextTranslatorPopup.utils/fixPosToPreventOverflow';
import { SelectTranslator } from '../SelectTranslator';
import { SelectTranslatorController } from '../SelectTranslatorController';
import { SelectTranslatorManager } from '../SelectTranslatorManager';

describe('SelectTranslatorController', () => {
	it('passes fallbackText to SelectTranslator.translateSelectedText when running', () => {
		const mockTranslateSelectedText = vi.fn();
		const mockSelectTranslator = {
			isRun: () => true,
			translateSelectedText: mockTranslateSelectedText,
		};
		const mockManager = {
			getSelectTranslator: () => mockSelectTranslator,
		} as unknown as SelectTranslatorManager;

		const controller = new SelectTranslatorController(mockManager);
		controller.translateSelectedText('fallback text sample');

		expect(mockTranslateSelectedText).toHaveBeenCalledWith('fallback text sample');
	});

	it('does not invoke translateSelectedText if not running or translator is null', () => {
		const mockTranslateSelectedText = vi.fn();
		const mockSelectTranslator = {
			isRun: () => false,
			translateSelectedText: mockTranslateSelectedText,
		};
		const mockManager = {
			getSelectTranslator: () => mockSelectTranslator,
		} as unknown as SelectTranslatorManager;

		const controller = new SelectTranslatorController(mockManager);
		controller.translateSelectedText('sample');
		expect(mockTranslateSelectedText).not.toHaveBeenCalled();

		const nullManager = {
			getSelectTranslator: () => null,
		} as unknown as SelectTranslatorManager;
		const controller2 = new SelectTranslatorController(nullManager);
		controller2.translateSelectedText('sample');
		expect(mockTranslateSelectedText).not.toHaveBeenCalled();
	});
});

describe('fixPosToPreventOverflow', () => {
	const originalScrollX = window.scrollX;
	const originalScrollY = window.scrollY;

	afterEach(() => {
		Object.defineProperty(window, 'scrollX', {
			value: originalScrollX,
			configurable: true,
		});
		Object.defineProperty(window, 'scrollY', {
			value: originalScrollY,
			configurable: true,
		});
	});

	it('preserves anchor coordinates on horizontally scrolled wide pages', () => {
		Object.defineProperty(document.documentElement, 'clientWidth', {
			value: 1000,
			configurable: true,
		});
		Object.defineProperty(document.documentElement, 'scrollWidth', {
			value: 3000,
			configurable: true,
		});
		Object.defineProperty(window, 'scrollX', {
			value: 1500,
			configurable: true,
		});

		const result = fixPosToPreventOverflow({
			left: 1800,
			top: 200,
			width: 80,
			height: 20,
		});

		expect(result.left).toBe(1800);
	});
});

describe('SelectTranslator selection and lifecycle safety', () => {
	let originalRaf: typeof window.requestAnimationFrame;

	beforeEach(() => {
		originalRaf = window.requestAnimationFrame;
		window.requestAnimationFrame = (cb: FrameRequestCallback) => {
			cb(0);
			return 0;
		};
	});

	afterEach(() => {
		window.requestAnimationFrame = originalRaf;
		document.body.innerHTML = '';
		vi.restoreAllMocks();
	});

	it('falls back to fallbackText when selection anchorNode is inside shadow host', async () => {
		const translator = new SelectTranslator();
		translator.start();

		const root = (translator as any).shadowRoot.getRootNode() as HTMLElement;
		const showSpy = vi
			.spyOn(translator as any, 'showPopup')
			.mockResolvedValue(undefined);

		vi.spyOn(window, 'getSelection').mockReturnValue({
			anchorNode: root,
			focusNode: root,
			isCollapsed: false,
			toString: () => 'ignored',
		} as unknown as Selection);

		translator.translateSelectedText('context menu fallback');
		await new Promise((resolve) => setTimeout(resolve, 10));

		expect(showSpy).toHaveBeenCalledWith(
			'context menu fallback',
			expect.any(Object),
			expect.any(Symbol),
			true,
		);

		translator.stop();
	});

	it('clears pending mobile debounce timer when stop() is called', () => {
		vi.useFakeTimers();
		const translator = new SelectTranslator();
		translator.start();

		const showSpy = vi.spyOn(translator as any, 'showPopup');
		(translator as any).scheduleMobileSelectionCheck();
		translator.stop();

		expect(() => vi.advanceTimersByTime(500)).not.toThrow();
		expect(showSpy).not.toHaveBeenCalled();

		vi.useRealTimers();
	});
});
