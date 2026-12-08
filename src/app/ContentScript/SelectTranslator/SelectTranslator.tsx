import React from 'react';

import { isMobileBrowser } from '../../../lib/browser';
import { detectLanguage } from '../../../lib/language';
import { ShadowDOMContainerManager } from '../../../lib/ShadowDOMContainerManager';
import { getUserLanguagePreferences } from '../../../requests/backend/getUserLanguagePreferences';
import { translate } from '../../../requests/backend/translate';

import { TextTranslatorPopup } from './components/TextTranslatorPopup/TextTranslatorPopup';
import {
	AnchorRect,
	getSelectionAnchorRect,
} from './components/TextTranslatorPopup/TextTranslatorPopup.utils/getSelectionAnchorRect';

export interface Options {
	/**
	 * Key modifiers to activate translate of selected text
	 */
	modifiers: ('ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey')[];

	/**
	 * Skip when pointerdown not on the selected text
	 */
	strictSelection: boolean;

	/**
	 * Don't show translate button and translate at once
	 */
	quickTranslate: boolean;

	/**
	 * Page language for translate direction
	 */
	pageLanguage?: string;

	/**
	 * Detected language is firstly than page language
	 */
	detectedLangFirst: boolean;

	/**
	 * Use auto detection for `from` direction
	 */
	isUseAutoForDetectLang: boolean;

	/**
	 * Hide selection popup when detected language matches "Your language"
	 */
	skipWhenSameAsUserLanguage: boolean;

	/**
	 * Remember translate direction
	 */
	rememberDirection: boolean;

	/**
	 * CSS property for popup
	 */
	zIndex?: number;

	/**
	 * Hide translate button after delay when specified positive number
	 */
	timeoutForHideButton?: number;

	/**
	 * Useful for keyboard navigation
	 */
	focusOnTranslateButton?: boolean;

	/**
	 * Show translate block once for each text selection
	 */
	showOnceForSelection?: boolean;

	/**
	 * Opacity of the selection TextTranslator popup card (0–1)
	 */
	opacity?: number;

	/**
	 * UI theme: light / dark / auto (system)
	 */
	themeMode?: 'light' | 'dark' | 'auto';

	enableTranslateFromContextMenu?: boolean;
}

export const getSelectedTextOfInput = (elm: HTMLInputElement | HTMLTextAreaElement) => {
	const { selectionStart, selectionEnd } = elm;

	if (selectionStart === null || selectionEnd === null) return '';
	return elm.value.slice(selectionStart, selectionEnd);
};

export const getAbsolutePositionOfElement = (element: HTMLElement) => {
	const bounds = element.getBoundingClientRect();
	const { scrollX = 0, scrollY = 0 } = window;
	return {
		x: bounds.x + scrollX,
		y: bounds.y + scrollY,
	};
};

/**
 * This wrapper on component need to allow convenient manage state
 */
export class SelectTranslator {
	private readonly options: Options = {
		modifiers: ['ctrlKey'],
		detectedLangFirst: false,
		quickTranslate: false,
		strictSelection: false,
		rememberDirection: false,
		showOnceForSelection: true,
		isUseAutoForDetectLang: true,
		skipWhenSameAsUserLanguage: false,
		opacity: 0.95,
		themeMode: 'auto',
		enableTranslateFromContextMenu: false,
	};

	constructor(options?: Partial<Options>) {
		if (options !== undefined) {
			this.setOptions(options);
		}
	}

	/**
	 * Update options on a live instance without remounting the popup.
	 * Used when config/pageData changes while the translator is running
	 * (e.g. SW wake broadcasting the same appConfig, pageLanguage scan).
	 */
	public setOptions(options: Partial<Options>) {
		for (const key in options) {
			(this.options as any)[key] = (options as any)[key];
		}
	}

	/**
	 * Once the user engages the floating icon / card is translating, document-level
	 * `pointerdown` must not tear the popup down. LayerManager handles real
	 * outside clicks for the card; this flag also covers the first-engage race
	 * where a same-gesture or retargeted event would otherwise call hidePopup
	 * while the Loader is mounting (especially the first translation on a page
	 * when the service worker is cold).
	 */
	private suppressOutsidePointerClose = false;

	public setSuppressOutsidePointerClose = (suppress: boolean) => {
		this.suppressOutsidePointerClose = suppress;
	};

	/**
	 * Active selection session token used to discard stale async resolution
	 * (e.g. language detection delay after the user has already deselected text).
	 */
	private sessionToken: symbol | null = null;

	// Flag which set while every selection event and reset while button shown
	private unhandledSelection = false;
	private selectionTarget: HTMLElement | null = null;
	private mobileSelectionDebounceTimer: ReturnType<typeof setTimeout> | null = null;

	private readonly scheduleMobileSelectionCheck = () => {
		if (this.mobileSelectionDebounceTimer !== null) {
			clearTimeout(this.mobileSelectionDebounceTimer);
			this.mobileSelectionDebounceTimer = null;
		}

		if (
			this.options.enableTranslateFromContextMenu ||
			this.suppressOutsidePointerClose
		) {
			return;
		}

		this.mobileSelectionDebounceTimer = setTimeout(() => {
			this.mobileSelectionDebounceTimer = null;
			this.handleMobileSelectionChange();
		}, 300);
	};

	private readonly handleMobileSelectionChange = () => {
		if (
			this.options.enableTranslateFromContextMenu ||
			this.suppressOutsidePointerClose
		) {
			return;
		}

		const root = this.shadowRoot.getRootNode();
		const selection = window.getSelection();

		let text: string | null = null;
		let selectedSelection: Selection | null = null;

		if (
			selection !== null &&
			!selection.isCollapsed &&
			(root === null ||
				(!root.contains(selection.anchorNode) &&
					!root.contains(selection.focusNode)))
		) {
			const rawText = selection.toString().trim();
			if (rawText.length > 0) {
				text = rawText;
				selectedSelection = selection;
			}
		}

		if (
			text === null &&
			this.selectionTarget !== null &&
			(this.selectionTarget instanceof HTMLTextAreaElement ||
				this.selectionTarget instanceof HTMLInputElement) &&
			document.activeElement === this.selectionTarget
		) {
			const inputText = getSelectedTextOfInput(this.selectionTarget).trim();
			if (inputText.length > 0) {
				text = inputText;
			}
		}

		if (text === null) return;

		const sessionToken = Symbol('selection-session');
		this.sessionToken = sessionToken;

		this.showPopup(
			text,
			this.resolveAnchorRect({
				selection: selectedSelection,
				fallbackElement: this.selectionTarget,
			}),
			sessionToken,
		);
	};

	private readonly selectionFlagUpdater = (evt: Event) => {
		this.unhandledSelection = true;
		const root = this.shadowRoot.getRootNode();
		if (evt.target instanceof HTMLElement && !root?.contains(evt.target)) {
			this.selectionTarget = evt.target;
		} else if (
			document.activeElement instanceof HTMLInputElement ||
			document.activeElement instanceof HTMLTextAreaElement
		) {
			this.selectionTarget = document.activeElement;
		} else {
			const anchorNode = window.getSelection()?.anchorNode ?? null;
			const anchorEl =
				anchorNode instanceof HTMLElement
					? anchorNode
					: (anchorNode?.parentElement ?? null);
			this.selectionTarget =
				anchorEl !== null && !root?.contains(anchorEl) ? anchorEl : null;
		}

		// On mobile, native selection handles do not fire pointerup on document;
		// debounce selectionchange to display the floating button.
		// Also, do not dismiss on collapse because tapping the button collapses selection first.
		if (isMobileBrowser()) {
			this.scheduleMobileSelectionCheck();
			return;
		}

		// If the floating button is currently showing (not yet open translation card)
		// and selection collapses/clears (e.g. via keyboard Arrow/Esc or programmatic clear),
		// dismiss the button and invalidate pending session immediately.
		if (!this.suppressOutsidePointerClose && this.sessionToken !== null) {
			const selection = window.getSelection();
			const isCollapsed =
				selection === null ||
				selection.isCollapsed ||
				selection.toString().trim().length === 0;
			const isInputActive =
				(this.selectionTarget instanceof HTMLInputElement ||
					this.selectionTarget instanceof HTMLTextAreaElement) &&
				document.activeElement === this.selectionTarget &&
				getSelectedTextOfInput(this.selectionTarget).trim().length > 0;

			if (isCollapsed && !isInputActive) {
				this.hidePopup();
			}
		}
	};

	private readonly shadowRoot = new ShadowDOMContainerManager({
		styles: ['contentscript.css'],
	});

	public start() {
		if (this.shadowRoot.getRootNode() !== null) {
			throw new Error('Already started');
		}

		this.shadowRoot.createRootNode();
		// Preload contentscript.css so the first selection popup does not flash unstyled.
		this.shadowRoot.preloadStyles();
		const root = this.shadowRoot.getRootNode()!;

		// Add event listeners
		root.addEventListener('keydown', this.keyDown);
		document.addEventListener('selectionchange', this.selectionFlagUpdater);

		if (typeof window !== 'undefined' && 'PointerEvent' in window) {
			document.addEventListener('pointerdown', this.pointerDown);
			document.addEventListener('pointerup', this.pointerUp);
		} else {
			document.addEventListener('touchstart', this.pointerDown);
			document.addEventListener('touchend', this.pointerUp);
		}

		document.addEventListener('contextmenu', this.contextMenuListener);

		this.mountEmptyComponent();
	}

	public stop() {
		const root = this.shadowRoot.getRootNode();
		if (root === null) {
			throw new Error('Not started');
		}

		if (this.mobileSelectionDebounceTimer !== null) {
			clearTimeout(this.mobileSelectionDebounceTimer);
			this.mobileSelectionDebounceTimer = null;
		}
		this.sessionToken = null;
		this.suppressOutsidePointerClose = false;

		// Remove event listeners
		root.removeEventListener('keydown', this.keyDown);
		document.removeEventListener('selectionchange', this.selectionFlagUpdater);

		if (typeof window !== 'undefined' && 'PointerEvent' in window) {
			document.removeEventListener('pointerdown', this.pointerDown);
			document.removeEventListener('pointerup', this.pointerUp);
		} else {
			document.removeEventListener('touchstart', this.pointerDown);
			document.removeEventListener('touchend', this.pointerUp);
		}

		document.removeEventListener('contextmenu', this.contextMenuListener);

		// Unmount component and remove root node
		this.shadowRoot.unmountComponent();
		this.shadowRoot.removeRootNode();
	}

	public isRun() {
		return this.shadowRoot.getRootNode() !== null;
	}

	public translateSelectedText = (fallbackText?: string) => {
		this.hidePopup();

		const sessionToken = Symbol('selection-session');
		this.sessionToken = sessionToken;

		this.getSelectedText(sessionToken)
			.then(async (selection) => {
				if (this.sessionToken !== sessionToken) return;

				let text: string | null = null;
				let selectedSelection: Selection | null = null;

				// TODO: #refactor move this logic to one method `getSelectedText(target?: Node)`
				if (selection !== null) {
					text = selection.text;
					selectedSelection = selection.selection;
				} else {
					const targetElement =
						this.selectionTarget ??
						(document.activeElement instanceof HTMLElement
							? document.activeElement
							: null);

					if (
						targetElement instanceof HTMLTextAreaElement ||
						targetElement instanceof HTMLInputElement
					) {
						const inputText = getSelectedTextOfInput(targetElement);
						if (inputText.length > 0) {
							text = inputText;
						}
					}
				}

				if (
					text === null &&
					fallbackText !== undefined &&
					fallbackText.trim().length > 0
				) {
					text = fallbackText.trim();
				}

				if (text !== null) {
					await this.showPopup(
						text,
						this.resolveAnchorRect({
							selection: selectedSelection,
							fallbackElement:
								this.selectionTarget ??
								(document.activeElement instanceof HTMLElement
									? document.activeElement
									: null),
						}),
						sessionToken,
						true,
					);
				}
			})
			.catch((error) => {
				console.error('[SelectTranslator] translateSelectedText failed:', error);
			});
	};

	private readonly getSelectedText = (sessionToken?: symbol) =>
		new Promise<{ selection: Selection; text: string } | null>((res) => {
			const root = this.shadowRoot.getRootNode();

			this.context = Symbol('context');
			const context = this.context;

			// Get selected text in next frame
			requestAnimationFrame(() => {
				if (context !== this.context) {
					res(null);
					return;
				}
				if (sessionToken && this.sessionToken !== sessionToken) {
					res(null);
					return;
				}
				this.context = Symbol('context');

				const selection = window.getSelection();

				// Skip empty selection
				if (selection === null) {
					res(null);
					return;
				}

				// Skip if selected a text inside root node
				if (
					root === null ||
					root.contains(selection.anchorNode) ||
					root.contains(selection.focusNode)
				) {
					res(null);
					return;
				}

				const selectedText = selection.toString();
				res(selectedText.length > 0 ? { selection, text: selectedText } : null);
			});
		});

	// Prevent handle keys by page. It important for search language on pages like youtube where F key can open fullscreen mode
	private readonly keyDown = (evt: KeyboardEvent) => {
		evt.stopImmediatePropagation();
	};

	/**
	 * True when the event originates inside our shadow host / root.
	 * Prefer composedPath so closed-shadow retargeting and nested hosts are covered.
	 */
	private readonly isEventInsideRoot = (evt: Event) => {
		const root = this.shadowRoot.getRootNode();
		if (root === null) return false;

		if (typeof evt.composedPath === 'function') {
			const path = evt.composedPath();
			if (path.includes(root)) return true;
			// react-shadow host is a child of root; path often ends at host for
			// retargeted events depending on browser / listener attachment.
			for (const node of path) {
				if (node instanceof Node && root.contains(node)) return true;
			}
		}

		return evt.target instanceof Node && root.contains(evt.target);
	};

	/**
	 * Close popup by click outside the root.
	 * Skipped while a translate session is engaged — LayerManager owns outside
	 * close for the card, and false positives here were killing the first Loader.
	 */
	private readonly pointerDown = (evt: PointerEvent | TouchEvent) => {
		if (this.isEventInsideRoot(evt)) return;
		if (this.suppressOutsidePointerClose) return;

		this.hidePopup();
	};

	private context = Symbol('context');

	private lastPointerPosition: { x: number; y: number } | null = null;

	private readonly contextMenuListener = (evt: MouseEvent) => {
		this.lastPointerPosition = {
			x: evt.pageX,
			y: evt.pageY,
		};
		if (evt.target instanceof HTMLElement) {
			this.selectionTarget = evt.target;
		}
	};

	/**
	 * Open popup by text selection on the page
	 */
	private readonly pointerUp = async (evt: PointerEvent | TouchEvent) => {
		await new Promise((res) => setTimeout(res, 10));

		const getIsTouchEvt = (evt: Event): evt is TouchEvent =>
			evt.type === 'touchstart' || evt.type === 'touchend';
		const isTouchEvt = getIsTouchEvt(evt);

		// Reject if press not left button or not just touch
		// Codes list: https://www.w3.org/TR/pointerevents1/#h5_chorded-button-interactions
		if (!isTouchEvt && evt.button !== 0) return;

		const { pageX, pageY } = isTouchEvt ? evt.changedTouches[0] : evt;
		this.lastPointerPosition = {
			x: pageX,
			y: pageY,
		};

		// Skip when enabled translation with context menu
		if (this.options.enableTranslateFromContextMenu) return;

		// Check modifier keys
		const requiredModifierKeys = this.options.modifiers;
		if (
			requiredModifierKeys.length > 0 &&
			!requiredModifierKeys.every((value) => evt[value])
		)
			return;

		const target = evt.target;
		const root = this.shadowRoot.getRootNode();

		// Skip events inside root node (icon / card clicks)
		if (root === null || this.isEventInsideRoot(evt)) return;

		const sessionToken = Symbol('selection-session');
		this.sessionToken = sessionToken;

		this.getSelectedText(sessionToken)
			.then(async (selectedTextObj) => {
				if (this.sessionToken !== sessionToken) return;

				let text: string | null = null;
				let selectedSelection: Selection | null = null;

				if (selectedTextObj !== null) {
					// Use selected text on page
					text = selectedTextObj.text;
					selectedSelection = selectedTextObj.selection;

					const { selection } = selectedTextObj;

					// Skip when pointerdown not on the selected text
					if (
						this.options.strictSelection &&
						selection.focusNode instanceof Text
					) {
						const parent = selection.focusNode.parentElement;
						if (parent !== null && parent !== target) return;
					}

					// Skip if it shown not first time
					if (this.options.showOnceForSelection && !this.unhandledSelection)
						return;
				} else if (
					this.selectionTarget !== null &&
					(this.selectionTarget instanceof HTMLTextAreaElement ||
						this.selectionTarget instanceof HTMLInputElement) &&
					(target === this.selectionTarget ||
						document.activeElement === this.selectionTarget)
				) {
					// Use selected text in input
					const inputText = getSelectedTextOfInput(this.selectionTarget);
					if (inputText.length > 0) {
						text = inputText;
					}
				}

				if (text !== null) {
					await this.showPopup(
						text,
						this.resolveAnchorRect({
							selection: selectedSelection,
							fallbackElement: this.selectionTarget,
							pointer: { x: pageX, y: pageY },
						}),
						sessionToken,
					);
				}
			})
			.catch((error) => {
				console.error('[SelectTranslator] pointerUp failed:', error);
			});
	};

	/**
	 * Verify that expected text is still actively selected in the DOM or target input.
	 */
	private readonly isSelectionStillActive = (expectedText: string): boolean => {
		const trimmedExpected = expectedText.trim();
		if (trimmedExpected.length === 0) return false;

		const selection = window.getSelection();
		if (
			selection !== null &&
			!selection.isCollapsed &&
			selection.toString().trim() === trimmedExpected
		) {
			return true;
		}

		if (
			this.selectionTarget instanceof HTMLInputElement ||
			this.selectionTarget instanceof HTMLTextAreaElement
		) {
			if (document.activeElement === this.selectionTarget) {
				return (
					getSelectedTextOfInput(this.selectionTarget).trim() ===
					trimmedExpected
				);
			}
		}

		return false;
	};

	/**
	 * Resolve a page-coordinate rect for the selection popup.
	 * Prefer selected range bounds (Google Translate style).
	 */
	private readonly resolveAnchorRect = ({
		selection,
		fallbackElement,
		pointer = this.lastPointerPosition,
	}: {
		selection?: Selection | null;
		fallbackElement?: HTMLElement | null;
		pointer?: { x: number; y: number } | null;
	}): AnchorRect =>
		getSelectionAnchorRect({
			selection,
			fallbackElement,
			pointer,
		});

	private readonly showPopup = async (
		text: string,
		anchorRect: AnchorRect,
		sessionToken?: symbol,
		forceTranslate = false,
	) => {
		const trimmedText = text.trim();

		if (trimmedText.length === 0) return;

		// Discard if session was invalidated before showPopup starts
		if (sessionToken && this.sessionToken !== sessionToken) return;

		const pageTitle = (typeof document !== 'undefined' ? document.title : '').trim();

		// Update selection value
		this.unhandledSelection = false;

		const {
			pageLanguage,
			quickTranslate,
			detectedLangFirst,
			isUseAutoForDetectLang,
			skipWhenSameAsUserLanguage,
			rememberDirection,
			zIndex,
			timeoutForHideButton,
			focusOnTranslateButton,
			opacity,
			themeMode,
			enableTranslateFromContextMenu,
		} = this.options;

		const isForceQuickTranslate = enableTranslateFromContextMenu || forceTranslate;
		const immediateTranslate = isForceQuickTranslate || quickTranslate;

		// Optional skip: hide selection UI when text is already in "Your language".
		// Context-menu translate always shows.
		// Use best-effort detection (reliableOnly=false). Chrome often marks short
		// CJK selections as "unreliable" while still returning the correct top
		// language (e.g. zh); requiring isReliable made the toggle look broken.
		if (skipWhenSameAsUserLanguage && !isForceQuickTranslate) {
			try {
				const [userLanguage, detectedLanguage] = await Promise.all([
					getUserLanguagePreferences(),
					detectLanguage(trimmedText, false),
				]);

				// Discard if session was invalidated (e.g. user clicked away) during await
				if (sessionToken && this.sessionToken !== sessionToken) return;

				const normalizeLang = (lang: string) => lang.toLowerCase().split('-')[0];
				if (
					detectedLanguage !== null &&
					normalizeLang(detectedLanguage) === normalizeLang(userLanguage)
				) {
					return;
				}
			} catch (reason) {
				// Detection / config failures must not block the popup.
				console.error(
					'[SelectTranslator] skipWhenSameAsUserLanguage check failed:',
					reason,
				);
			}
		}

		// Discard if session was invalidated or selection is no longer active
		if (sessionToken && this.sessionToken !== sessionToken) return;
		if (!immediateTranslate && !this.isSelectionStillActive(trimmedText)) return;

		// Quick-translate opens the card immediately — suppress document
		// pointerdown hide for the whole session until the popup is closed.
		this.suppressOutsidePointerClose = immediateTranslate;

		const rootNode = this.shadowRoot.getRootNode();
		if (!rootNode) throw new Error('Root node is not found');

		// Convert page coords to root-relative coords so positioning stays
		// correct when the host node is shifted (e.g. body resize). See #529
		const rootPosition = getAbsolutePositionOfElement(rootNode);
		const fixedAnchor = {
			left: anchorRect.left - rootPosition.x,
			top: anchorRect.top - rootPosition.y,
			width: anchorRect.width,
			height: anchorRect.height,
		};

		this.shadowRoot.mountComponent(
			<TextTranslatorPopup
				closeHandler={this.hidePopup}
				onTranslateEngage={() => {
					this.setSuppressOutsidePointerClose(true);
				}}
				quickTranslate={immediateTranslate}
				pageTitle={pageTitle}
				themeMode={themeMode}
				{...{
					translate,
					pageLanguage,
					detectedLangFirst,
					isUseAutoForDetectLang,
					rememberDirection,
					zIndex,
					timeoutForHideButton,
					focusOnTranslateButton,
					opacity,
					text: trimmedText,
					anchor: fixedAnchor,
				}}
			/>,
		);
	};

	private readonly hidePopup = () => {
		if (this.mobileSelectionDebounceTimer !== null) {
			clearTimeout(this.mobileSelectionDebounceTimer);
			this.mobileSelectionDebounceTimer = null;
		}
		this.sessionToken = null;
		this.suppressOutsidePointerClose = false;
		this.mountEmptyComponent();
	};

	private readonly mountEmptyComponent = () => {
		this.shadowRoot.mountComponent();
	};
}
