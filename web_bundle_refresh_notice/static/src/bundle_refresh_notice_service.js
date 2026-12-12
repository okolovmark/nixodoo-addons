/** @odoo-module **/

import { browser } from "@web/core/browser/browser";
import { _t } from "@web/core/l10n/translation";
import { rpc } from "@web/core/network/rpc";
import { registry } from "@web/core/registry";
import { shallowEqual } from "@web/core/utils/objects";
import { session } from "@web/session";

const VERSIONS_ROUTE = "/web_bundle_refresh_notice/versions";

/**
 * @param {Object<string, string> | null | undefined} versions `{ file: version }`
 */
function hasVersions(versions) {
    return Boolean(versions && Object.keys(versions).length);
}

/**
 * Odoo's own refresh notice (`assetsWatchdog`) for a bundle change that keeps the server version,
 * a module deploy: the watchdog only speaks when the server version differs. The page carries the
 * bundle versions it was rendered with (`session.bundle_versions`), and the tab shows the notice
 * once the server gives others: any file in another version, gone or new.
 */
export const bundleRefreshNoticeService = {
    dependencies: ["bus_service", "notification"],

    start(env, { bus_service, notification }) {
        // A page rendered before this module was installed carries no baseline: its tab stays quiet.
        const baselineVersions = session.bundle_versions;
        if (!hasVersions(baselineVersions)) {
            return;
        }
        let isNoticeDisplayed = false;
        let checkTimeoutId = null;

        function displayNotice() {
            isNoticeDisplayed = true;
            notification.add(_t("The page appears to be out of date."), {
                title: _t("Refresh"),
                type: "warning",
                sticky: true,
                buttons: [
                    {
                        name: _t("Refresh"),
                        primary: true,
                        onClick: () => browser.location.reload(),
                    },
                ],
                onClose: () => {
                    isNoticeDisplayed = false;
                },
            });
        }

        async function checkBundleVersions() {
            let serverVersions;
            try {
                serverVersions = await rpc(VERSIONS_ROUTE, {}, { silent: true });
            } catch {
                return;
            }
            const isOutdated = hasVersions(serverVersions) && !shallowEqual(serverVersions, baselineVersions);
            if (isOutdated && !isNoticeDisplayed) {
                displayNotice();
            }
        }

        bus_service.subscribe("bundle_changed", ({ server_version }) => {
            if (server_version === session.server_version && !isNoticeDisplayed) {
                // The watchdog's random wait, so open tabs do not all ask, nor reload, at once.
                browser.clearTimeout(checkTimeoutId);
                checkTimeoutId = browser.setTimeout(
                    checkBundleVersions,
                    10000 + Math.floor(Math.random() * 50) * 1000
                );
            }
        });
        bus_service.start();
    },
};

registry.category("services").add("bundleRefreshNotice", bundleRefreshNoticeService);
