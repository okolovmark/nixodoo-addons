/** @odoo-module **/

import { ThreadService } from "@mail/core/common/thread_service";
import { patch } from "@web/core/utils/patch";

patch(ThreadService.prototype, {
    /**
     * A notification opens an employee's own AI Assistant conversation in the
     * app: its form is the administrators' review screen.
     *
     * @override
     */
    async open(thread) {
        if (thread.model === "ai.conversation") {
            const action = await this.orm.call("ai.conversation", "app_open_action", [[thread.id]]);
            if (action) {
                return this.env.services.action.doAction(action);
            }
        }
        return super.open(...arguments);
    },
});
