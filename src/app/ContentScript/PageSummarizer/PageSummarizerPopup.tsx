import '../../../themes/presets/dark/desktop';
import '../../../themes/presets/default/desktop';

import React, { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@bem-react/classname';

import { Button } from '../../../components/primitives/Button/Button.bundle/desktop';
import { Loader } from '../../../components/primitives/Loader/Loader';
import { getMessage } from '../../../lib/language';
import { SimpleMarkdown } from '../../../lib/simpleMarkdown/SimpleMarkdown';
import { getThemeByMode, ThemeMode } from '../../../lib/theme/themeMode';
import { getTranslatorProviderName } from '../../../lib/translators/getTranslatorProviderName';
import { getConfig } from '../../../requests/backend/getConfig';
import { summarizePage } from '../../../requests/backend/summarizePage';
import { getAvailableTranslators } from '../../../requests/backend/translators/getAvailableTranslators';

import { ExtractedPageContent } from './extractPageContent';

import './PageSummarizerPopup.css';

const cnTheme = cn('Theme');
const cnPageSummarizerPopup = cn('PageSummarizerPopup');

export interface PageSummarizerPopupProps {
	pageContent: ExtractedPageContent;
	extractionError?: string | null;
	requestId: number;
	themeMode: ThemeMode;
	closeHandler: () => void;
	zIndex?: number;
}

const formatError = (reason: unknown): string => {
	if (typeof reason === 'string' && reason.trim().length > 0) return reason;
	if (reason instanceof Error && reason.message.trim().length > 0)
		return reason.message;
	return getMessage('message_unknownError');
};

export const PageSummarizerPopup: FC<PageSummarizerPopupProps> = ({
	pageContent,
	extractionError = null,
	requestId,
	themeMode,
	closeHandler,
	zIndex = 2147483647,
}) => {
	const theme = useMemo(() => getThemeByMode(themeMode), [themeMode]);
	const [result, setResult] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [isLoading, setIsLoading] = useState(false);
	const [providerName, setProviderName] = useState<string | null>(null);

	const summaryContext = useRef(Symbol('ctx'));
	const isOverlayMouseDownRef = useRef(false);

	const handleOverlayMouseDown = useCallback((evt: React.MouseEvent) => {
		isOverlayMouseDownRef.current = evt.target === evt.currentTarget;
	}, []);

	const handleOverlayClick = useCallback(
		(evt: React.MouseEvent) => {
			const wasMouseDownOnOverlay = isOverlayMouseDownRef.current;
			isOverlayMouseDownRef.current = false;
			if (wasMouseDownOnOverlay && evt.target === evt.currentTarget) {
				closeHandler();
			}
		},
		[closeHandler],
	);

	const resetOverlayMouseDown = useCallback(() => {
		isOverlayMouseDownRef.current = false;
	}, []);

	useEffect(() => {
		let cancelled = false;
		Promise.all([getConfig(), getAvailableTranslators()])
			.then(([config, translators]) => {
				if (cancelled) return;
				setProviderName(getTranslatorProviderName(config, translators));
			})
			.catch(() => {
				// ignore
			});
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		const onKey = (evt: KeyboardEvent) => {
			if (evt.key === 'Escape') {
				evt.stopPropagation();
				closeHandler();
			}
		};
		document.addEventListener('keydown', onKey);
		return () => document.removeEventListener('keydown', onKey);
	}, [closeHandler]);

	const runSummarize = useCallback((content: ExtractedPageContent) => {
		const trimmed = content.text.trim();
		if (trimmed.length === 0) {
			summaryContext.current = Symbol('ctx');
			setResult(null);
			setError(null);
			setIsLoading(false);
			return;
		}

		const ctx = (summaryContext.current = Symbol('ctx'));
		setIsLoading(true);
		setError(null);
		setResult(null);

		summarizePage({
			text: trimmed,
			title: content.title,
			url: content.url,
			truncated: content.truncated,
		})
			.then((res) => {
				if (ctx !== summaryContext.current) return;
				if (typeof res !== 'string' || res.trim().length === 0) {
					throw new Error(getMessage('message_unknownError'));
				}
				setResult(res);
				setError(null);
			})
			.catch((reason) => {
				if (ctx !== summaryContext.current) return;
				setResult(null);
				setError(formatError(reason));
			})
			.finally(() => {
				if (ctx !== summaryContext.current) return;
				setIsLoading(false);
			});
	}, []);

	useEffect(() => {
		if (extractionError !== null) {
			summaryContext.current = Symbol('ctx');
			setResult(null);
			setError(extractionError);
			setIsLoading(false);
		} else {
			runSummarize(pageContent);
		}

		return () => {
			// Invalidate any in-flight request so unmounted state updates are skipped.
			summaryContext.current = Symbol('ctx');
		};
	}, [pageContent, extractionError, requestId, runSummarize]);

	const handleRetry = useCallback(() => {
		runSummarize(pageContent);
	}, [pageContent, runSummarize]);

	const hasEmptyPage = pageContent.text.trim().length === 0;

	return (
		<div className={cnPageSummarizerPopup({}, [cnTheme(theme)])} style={{ zIndex }}>
			<div
				className={cnPageSummarizerPopup('Overlay')}
				onMouseDown={handleOverlayMouseDown}
				onClick={handleOverlayClick}
			>
				<div
					className={cnPageSummarizerPopup('Card')}
					role="dialog"
					aria-modal="true"
					onClick={(evt) => evt.stopPropagation()}
					onMouseDown={resetOverlayMouseDown}
					onMouseUp={resetOverlayMouseDown}
				>
					<div className={cnPageSummarizerPopup('Header')}>
						<div className={cnPageSummarizerPopup('TitleGroup')}>
							<span className={cnPageSummarizerPopup('TitleText')}>
								{getMessage('summarizePage_title')}
							</span>
							{pageContent.title && (
								<span
									className={cnPageSummarizerPopup('PageTitle')}
									title={pageContent.title}
								>
									{pageContent.title}
								</span>
							)}
						</div>
					</div>

					<div className={cnPageSummarizerPopup('Result')}>
						{isLoading ? (
							<div className={cnPageSummarizerPopup('LoaderWrap')}>
								<Loader className={cnPageSummarizerPopup('Loader')} />
								<div className={cnPageSummarizerPopup('Placeholder')}>
									{getMessage('summarizePage_loading')}
								</div>
							</div>
						) : error !== null ? (
							<div className={cnPageSummarizerPopup('ErrorWrap')}>
								<div className={cnPageSummarizerPopup('Error')}>
									{error}
								</div>
								{!hasEmptyPage && (
									<Button view="action" size="s" onPress={handleRetry}>
										{getMessage('common_retry')}
									</Button>
								)}
							</div>
						) : hasEmptyPage ? (
							<div className={cnPageSummarizerPopup('Placeholder')}>
								{getMessage('summarizePage_emptyPage')}
							</div>
						) : result !== null ? (
							<div className={cnPageSummarizerPopup('ResultText')}>
								<SimpleMarkdown text={result} />
							</div>
						) : null}
					</div>

					<div className={cnPageSummarizerPopup('Footer')}>
						<span className={cnPageSummarizerPopup('Hint')}>
							{pageContent.truncated
								? `${getMessage('summarizePage_truncatedNote')} · ${getMessage('summarizePage_footerHint')}`
								: getMessage('summarizePage_footerHint')}
						</span>
						{providerName &&
							result !== null &&
							!isLoading &&
							error === null && (
								<span
									className={cnPageSummarizerPopup('Provider')}
									title={providerName}
								>
									{getMessage('summarizePage_poweredBy', [
										providerName,
									])}
								</span>
							)}
					</div>
				</div>
			</div>
		</div>
	);
};
