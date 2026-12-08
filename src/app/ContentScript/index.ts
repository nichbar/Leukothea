import { ClientConfig } from './ClientConfig';
import { PageTranslationContext } from './PageTranslationContext';
import { requestHandlers } from './requestHandlers';

export const CONTENT_SCRIPT_ACTIVE_KEY = Symbol.for('linguist.contentScript.active');

const waitForMountTarget = (): Promise<boolean> => {
	if (document.body !== null || document.documentElement !== null) {
		return Promise.resolve(true);
	}

	return new Promise<boolean>((resolve) => {
		const onReady = () => {
			if (document.body !== null || document.documentElement !== null) {
				document.removeEventListener('DOMContentLoaded', onReady);
				document.removeEventListener('readystatechange', onReady);
				resolve(true);
				return;
			}
			if (document.readyState === 'complete') {
				document.removeEventListener('DOMContentLoaded', onReady);
				document.removeEventListener('readystatechange', onReady);
				resolve(false);
			}
		};

		document.addEventListener('DOMContentLoaded', onReady);
		document.addEventListener('readystatechange', onReady);
	});
};

export class ContentScript {
	public static async main() {
		const globalObj = globalThis as Record<PropertyKey, unknown>;
		if (globalObj[CONTENT_SCRIPT_ACTIVE_KEY]) {
			return;
		}
		globalObj[CONTENT_SCRIPT_ACTIVE_KEY] = true;

		try {
			const hasTarget = await waitForMountTarget();
			if (!hasTarget) {
				globalObj[CONTENT_SCRIPT_ACTIVE_KEY] = false;
				return;
			}

			const config = new ClientConfig();
			const contentscript = new ContentScript(config);

			await contentscript.start();
		} catch (error) {
			globalObj[CONTENT_SCRIPT_ACTIVE_KEY] = false;
			console.error('[ContentScript] startup failed:', error);
		}
	}

	private readonly config: ClientConfig;
	constructor(config: ClientConfig) {
		this.config = config;
	}

	private pageTranslationContext: PageTranslationContext | null = null;
	public async start() {
		// Skip for already started instances
		if (this.pageTranslationContext !== null) return;

		const $config = await this.config.getStore();

		const pageTranslationContext = new PageTranslationContext($config);
		this.pageTranslationContext = pageTranslationContext;

		await pageTranslationContext.start();

		requestHandlers.forEach((factory) => {
			factory({
				$config,
				pageTranslationContext,
			});
		});
	}
}
