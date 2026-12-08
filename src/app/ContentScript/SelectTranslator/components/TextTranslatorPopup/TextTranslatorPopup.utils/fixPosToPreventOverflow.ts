import { AnchorRect } from './getSelectionAnchorRect';

/**
 * Clamp an anchor rect so it stays within the current page/viewport.
 * Keeps width/height unchanged; only shifts origin when necessary.
 */
export const fixPosToPreventOverflow = (rect: AnchorRect): AnchorRect => {
	const viewportWidth = document.documentElement.clientWidth;
	const viewportHeight = document.documentElement.clientHeight;
	const pageWidth = Math.max(
		document.documentElement.scrollWidth,
		(window.scrollX || 0) + viewportWidth,
	);
	const pageHeight = Math.max(
		document.documentElement.scrollHeight,
		(window.scrollY || 0) + viewportHeight,
	);

	let { left, top } = rect;
	const { width, height } = rect;

	// Keep some of the anchor inside the horizontal page bounds
	if (left + width < 0) {
		left = 0;
	} else if (left > pageWidth) {
		left = Math.max(0, pageWidth - Math.max(width, 1));
	}

	// Keep some of the anchor inside the page vertically
	if (top + height < 0) {
		top = 0;
	} else if (top > pageHeight) {
		top = Math.max(0, pageHeight - Math.max(height, 1));
	}

	return { left, top, width, height };
};
