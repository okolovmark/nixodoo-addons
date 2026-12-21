import { Component, onMounted, onWillStart, onWillUnmount, useState } from "@odoo/owl";
import { _t } from "@web/core/l10n/translation";
import { rpc } from "@web/core/network/rpc";
import { registry } from "@web/core/registry";
import { user } from "@web/core/user";
import { useService } from "@web/core/utils/hooks";

export class TimesheetSystray extends Component {
    static template = "project_timesheet_systray.TimesheetSystray";
    static props = {};

    setup() {
        this.actionService = useService("action");
        this.notification = useService("notification");

        this.state = useState({
            available: true,
            running: false,
            timesheet: false,
            tasks: [],
            totalTasks: 0,
            showAll: false,
            message: "",
            elapsed: 0,
            isOpen: false,
            loading: true,
        });

        this._timerInterval = null;
        this._refreshInterval = null;

        onWillStart(async () => {
            await this._fetchData();
        });

        onMounted(() => {
            if (!this.state.available) {
                return;
            }
            this._onDocClick = (ev) => {
                if (this.state.isOpen && !ev.target.closest(".o_timesheet_systray")) {
                    this.state.isOpen = false;
                }
            };
            document.addEventListener("click", this._onDocClick, true);
            this._refreshInterval = setInterval(() => {
                if (!this.state.isOpen) {
                    this._fetchData();
                }
            }, 60000);
        });

        onWillUnmount(() => {
            this._clearTimer();
            if (this._refreshInterval) {
                clearInterval(this._refreshInterval);
                this._refreshInterval = null;
            }
            if (this._onDocClick) {
                document.removeEventListener("click", this._onDocClick, true);
            }
        });
    }

    _callRoute(route, params = {}) {
        // The tab's companies, not the cookie the browser's tabs share: they decide whether the task opens.
        return rpc(route, { ...params, company_ids: user.activeCompanies.map((company) => company.id) });
    }

    async _fetchData() {
        this.state.loading = true;
        try {
            const result = await this._callRoute("/project_timesheet_systray/systray");
            this._applyResult(result);
        } catch (e) {
            this.state.running = false;
            this.state.timesheet = false;
            this.state.message = _t("Error loading data");
        }
        this.state.loading = false;
    }

    _applyResult(result) {
        this.state.available = result.available !== false;
        this.state.running = result.running;
        this.state.timesheet = result.timesheet;
        this.state.tasks = result.tasks || [];
        this.state.totalTasks = result.total_tasks || 0;
        this.state.showAll = false;
        this.state.message = result.message || "";
        this._clearTimer();
        if (result.running && result.timesheet) {
            this.state.elapsed = Math.floor(result.timesheet.elapsed_seconds || 0);
            this._startClientTimer();
        } else {
            this.state.elapsed = 0;
        }
    }

    _startClientTimer() {
        this._clearTimer();
        this._timerInterval = setInterval(() => {
            this.state.elapsed += 1;
        }, 1000);
    }

    _clearTimer() {
        if (this._timerInterval) {
            clearInterval(this._timerInterval);
            this._timerInterval = null;
        }
    }

    get elapsedFormatted() {
        const total = this.state.elapsed;
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const s = total % 60;
        const pad = (n) => String(n).padStart(2, "0");
        return `${pad(h)}:${pad(m)}:${pad(s)}`;
    }

    get visibleTasks() {
        if (this.state.showAll) {
            return this.state.tasks;
        }
        return this.state.tasks.slice(0, 5);
    }

    get hasMoreTasks() {
        return this.state.totalTasks > 5 && !this.state.showAll;
    }

    get remainingTaskCount() {
        return this.state.totalTasks - 5;
    }

    get iconClass() {
        if (this.state.running) {
            return "o_ts_icon_running";
        }
        return "o_ts_icon_idle";
    }

    get iconTitle() {
        return this.state.running ? _t("Timer running") : _t("Timesheet timer");
    }

    toggleDropdown(ev) {
        ev.preventDefault();
        ev.stopPropagation();
        this.state.isOpen = !this.state.isOpen;
        if (this.state.isOpen) {
            this._fetchData();
        }
    }

    async onStopTimer(ev) {
        ev.preventDefault();
        ev.stopPropagation();
        if (!this.state.timesheet) return;
        this.state.loading = true;
        try {
            const result = await this._callRoute("/project_timesheet_systray/stop", {
                timesheet_id: this.state.timesheet.id,
            });
            if (result.error) {
                this.notification.add(result.error, { type: "warning" });
            }
            await this._fetchData();
        } catch (e) {
            this.notification.add(_t("Error stopping timer"), { type: "danger" });
        }
        this.state.loading = false;
    }

    async onStartTaskTimer(taskId, ev) {
        if (ev) {
            ev.preventDefault();
            ev.stopPropagation();
        }
        await this._startTimerForTask(taskId);
    }

    async _startTimerForTask(taskId) {
        this.state.loading = true;
        try {
            const result = await this._callRoute("/project_timesheet_systray/start", {
                task_id: taskId,
            });
            if (result.error) {
                this.notification.add(result.error, { type: "warning" });
                this.state.loading = false;
                return;
            }
            this._applyResult(result);
        } catch (e) {
            this.notification.add(_t("Error starting timer"), { type: "danger" });
        }
        this.state.loading = false;
    }

    onOpenTask(ev) {
        ev.preventDefault();
        ev.stopPropagation();
        if (!this.state.timesheet) return;
        this._openTaskForm(this.state.timesheet.task_id);
    }

    onOpenTaskById(taskId, ev) {
        if (ev) {
            ev.preventDefault();
            ev.stopPropagation();
        }
        this._openTaskForm(taskId);
    }

    _openTaskForm(taskId) {
        this.state.isOpen = false;
        this.actionService.doAction({
            type: "ir.actions.act_window",
            res_model: "project.task",
            res_id: taskId,
            views: [[false, "form"]],
            target: "current",
        });
    }

    async onShowMore(ev) {
        ev.preventDefault();
        ev.stopPropagation();
        this.state.loading = true;
        try {
            const result = await this._callRoute("/project_timesheet_systray/systray", { limit: 0 });
            this.state.tasks = result.tasks || [];
            this.state.totalTasks = result.total_tasks || 0;
            this.state.showAll = true;
        } catch (e) {
            this.notification.add(_t("Error loading tasks"), { type: "danger" });
        }
        this.state.loading = false;
    }

}

registry.category("systray").add("project_timesheet_systray.TimesheetSystray", {
    Component: TimesheetSystray,
}, { sequence: 5 });
