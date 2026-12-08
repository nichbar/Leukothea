import { createEvent, createStore, Store } from 'effector';

import { updateNotEqualProps } from '../../lib/effector/reducers';
import { getConfig } from '../../requests/backend/getConfig';
import { ping } from '../../requests/backend/ping';
import { onAppConfigUpdated } from '../../requests/global/appConfigUpdate';
import { AppConfigType } from '../../types/runtime';

export class ClientConfig {
	private store: Store<AppConfigType> | null = null;
	private readonly updateData = createEvent<AppConfigType>();

	private readonly cleanupCallbacks: (() => void)[] = [];
	public async getStore() {
		if (this.store === null) {
			// Wait for background script with a finite deadline so content script startup cannot hang forever.
			const isReady = await ping({ timeout: 15000, delay: 100 });
			if (!isReady) {
				console.warn(
					'[ClientConfig] background ping timed out; attempting getConfig',
				);
			}

			const state = await getConfig();
			this.store = createStore(state);
			this.store.on(this.updateData, updateNotEqualProps);

			const unsubscribeRequestHandler = onAppConfigUpdated((config) => {
				this.updateData(config);
			});

			this.cleanupCallbacks.push(unsubscribeRequestHandler);
		}

		return this.store;
	}

	public disconnect() {
		if (this.store === null) return;

		this.cleanupCallbacks.forEach((cleanup) => {
			cleanup();
		});
		this.store = null;
	}
}
