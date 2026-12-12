/** @odoo-module **/
import { Component, useState } from "@odoo/owl";

/** Lag and removal of one dependency, opened from its arrow. */
export class GanttDependencyPopover extends Component {
    static template = "project_team_dashboard.GanttDependencyPopover";
    static props = {
        title: String,
        lag: Number,
        isViolated: Boolean,
        canWrite: Boolean,
        onSave: Function,
        onRemove: Function,
        close: Function,
    };

    setup() {
        this.state = useState({ lag: String(this.props.lag) });
    }

    save() {
        this.props.onSave(this.state.lag);
    }
}
