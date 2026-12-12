/** @odoo-module **/
import { Component } from "@odoo/owl";

/** A removable tag, drawn as Odoo 17's tags list draws one: its text, or the content of its default slot. */
export class GanttBadge extends Component {
    static template = "project_team_dashboard.GanttBadge";
    static props = {
        text: { type: String, optional: true },
        crossTooltip: String,
        onDelete: Function,
        slots: { type: Object, optional: true },
    };
}
