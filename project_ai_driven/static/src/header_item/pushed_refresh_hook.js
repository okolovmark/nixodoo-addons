import { onWillDestroy, useListener, usePlugin } from "@odoo/owl";
import { BusPlugin } from "@bus/services/bus_plugin";
import { browser } from "@web/core/browser/browser";
import { useDebounced } from "@web/core/utils/timing";

/** One change may push several notifications: a timer started ends the one that ran. */
export const BURST_DELAY = 300;
/** A tab shown again loads data older than this, for the changes nothing is pushed for and a push lost on the way. */
export const MAX_AGE = 10 * 60 * 1000;
export const RETRY_DELAY = 60 * 1000;

/**
 * Keep the data of a header item up to date without asking the server on a clock: it is loaded when the
 * server pushes `notificationType`, and in a tab nobody looks at only once the tab is shown. Of loads that
 * overlap only the last one counts. A load that failed is tried again after RETRY_DELAY.
 *
 * @param {Object} params
 * @param {string} params.notificationType the bus notification that says the data changed
 * @param {() => Promise<Object>} params.fetch asks the server for the data
 * @param {(data: Object) => void} params.onLoaded
 * @param {() => void} params.onFailed the server did not answer a load the user waits for; after a failed load
 *  in the background the item keeps what it shows
 * @param {() => boolean} [params.isPaused] whether a load has to wait, as while the item's panel is open:
 *  call `loadIfStale` once it need not
 * @returns {{ load: () => Promise<void>, loadIfStale: () => Promise<void> }}
 */
export function usePushedRefresh({ notificationType, fetch, onLoaded, onFailed, isPaused = () => false }) {
    let isStale = false;
    let isDestroyed = false;
    let loadedAt = 0;
    let lastLoad = 0;
    let retryTimeout;

    async function load({ inBackground = false } = {}) {
        const thisLoad = ++lastLoad;
        browser.clearTimeout(retryTimeout);
        isStale = false;
        loadedAt = Date.now();
        let data;
        let hasFailed = false;
        try {
            data = await fetch();
        } catch {
            hasFailed = true;
        }
        if (thisLoad !== lastLoad || isDestroyed) {
            return;
        }
        if (!hasFailed) {
            onLoaded(data);
            return;
        }
        isStale = true;
        retryTimeout = browser.setTimeout(loadIfStale, RETRY_DELAY);
        if (!inBackground) {
            onFailed();
        }
    }

    async function loadIfStale() {
        if (isStale && document.visibilityState !== "hidden" && !isPaused()) {
            await load({ inBackground: true });
        }
    }

    const loadAfterBurst = useDebounced(loadIfStale, BURST_DELAY);
    const unsubscribe = usePlugin(BusPlugin).subscribe(notificationType, () => {
        isStale = true;
        loadAfterBurst();
    });
    useListener(document, "visibilitychange", () => {
        isStale ||= Date.now() - loadedAt > MAX_AGE;
        loadIfStale();
    });
    onWillDestroy(() => {
        isDestroyed = true;
        unsubscribe();
        browser.clearTimeout(retryTimeout);
    });

    return { load: () => load(), loadIfStale };
}
