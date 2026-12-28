import { Component, onWillStart, onWillUnmount, proxy } from "@odoo/owl";
import { usePushedRefresh } from "@project_ai_driven/header_item/pushed_refresh_hook";
import { Dropdown } from "@web/core/dropdown/dropdown";
import { useDropdownState } from "@web/core/dropdown/dropdown_hooks";
import { _t } from "@web/core/l10n/translation";
import { rpc } from "@web/core/network/rpc";
import { registry } from "@web/core/registry";
import { user } from "@web/core/user";
import { useService } from "@web/core/utils/hooks";

const PAGE_SIZE = 5;

/** The Timelog item of the header: the user's running timer, else their open tasks to start one on. */
export class TimesheetSystray extends Component {
    static components = { Dropdown };
    static template = "project_timesheet_systray.TimesheetSystray";

    setup() {
        this.action = useService("action");
        this.notification = useService("notification");
        this.dropdown = useDropdownState({ onClose: () => this.refresh.loadIfStale() });
        this.state = proxy({
            available: false,
            running: false,
            timesheet: false,
            tasks: [],
            totalTasks: 0,
            showAll: false,
            message: "",
            elapsed: 0,
            loading: false,
        });
        this.clockInterval = null;
        this.hasTimesheets = true;
        this.refresh = usePushedRefresh({
            notificationType: "project_timesheet_systray/timer_changed",
            fetch: () => {
                this.state.loading = true;
                return this.callRoute("/project_timesheet_systray/systray");
            },
            onLoaded: (result) => {
                this.applyResult(result);
                this.state.loading = false;
            },
            onFailed: () => {
                this.state.running = false;
                this.state.timesheet = false;
                this.state.message = _t("Error loading data");
                this.state.loading = false;
            },
            isPaused: () => this.dropdown.isOpen || !this.hasTimesheets,
        });

        // Not awaited: the header does not wait for the item.
        onWillStart(() => {
            this.fetchData();
        });
        onWillUnmount(() => this.stopClock());
    }

    callRoute(route, params = {}) {
        // The tab's companies, not the cookie the browser's tabs share: they decide whether the task opens.
        return rpc(route, { ...params, company_ids: user.activeCompanies.map((company) => company.id) });
    }

    fetchData() {
        return this.refresh.load();
    }

    applyResult(result) {
        this.hasTimesheets = result.available !== false;
        this.state.available = this.hasTimesheets;
        this.state.running = result.running;
        this.state.timesheet = result.timesheet;
        this.state.tasks = result.tasks || [];
        this.state.totalTasks = result.total_tasks || 0;
        this.state.showAll = false;
        this.state.message = result.message || "";
        this.stopClock();
        if (result.running && result.timesheet) {
            const loadedAt = Date.now();
            const loadedElapsed = Math.floor(result.timesheet.elapsed_seconds || 0);
            this.state.elapsed = loadedElapsed;
            // By the clock, not one more a tick: a browser slows the ticks of a hidden tab. Rounded, as a tick
            // comes a little before or after its second.
            this.clockInterval = setInterval(() => {
                this.state.elapsed = loadedElapsed + Math.round((Date.now() - loadedAt) / 1000);
            }, 1000);
        } else {
            this.state.elapsed = 0;
        }
    }

    stopClock() {
        clearInterval(this.clockInterval);
        this.clockInterval = null;
    }

    get elapsedFormatted() {
        const total = this.state.elapsed;
        const pad = (number) => String(number).padStart(2, "0");
        return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
    }

    get visibleTasks() {
        return this.state.showAll ? this.state.tasks : this.state.tasks.slice(0, PAGE_SIZE);
    }

    get hasMoreTasks() {
        return this.state.totalTasks > PAGE_SIZE && !this.state.showAll;
    }

    get remainingTaskCount() {
        return this.state.totalTasks - PAGE_SIZE;
    }

    get itemTitle() {
        return this.state.running ? _t("Timer running") : _t("Timesheet timer");
    }

    onBeforeOpen() {
        return this.fetchData();
    }

    async onStopTimer() {
        if (!this.state.timesheet) {
            return;
        }
        this.state.loading = true;
        try {
            const result = await this.callRoute("/project_timesheet_systray/stop", {
                timesheet_id: this.state.timesheet.id,
            });
            if (result.error) {
                this.notification.add(result.error, { type: "warning" });
            }
            await this.fetchData();
        } catch {
            this.notification.add(_t("Error stopping timer"), { type: "danger" });
        }
        this.state.loading = false;
    }

    async onStartTimer(taskId) {
        this.state.loading = true;
        try {
            const result = await this.callRoute("/project_timesheet_systray/start", { task_id: taskId });
            if (result.error) {
                this.notification.add(result.error, { type: "warning" });
            } else {
                this.applyResult(result);
            }
        } catch {
            this.notification.add(_t("Error starting timer"), { type: "danger" });
        }
        this.state.loading = false;
    }

    openTask(taskId) {
        this.dropdown.close();
        this.action.doAction({
            type: "ir.actions.act_window",
            res_model: "project.task",
            res_id: taskId,
            views: [[false, "form"]],
            target: "current",
        });
    }

    async onShowMore() {
        this.state.loading = true;
        try {
            const result = await this.callRoute("/project_timesheet_systray/systray", { limit: 0 });
            this.state.tasks = result.tasks || [];
            this.state.totalTasks = result.total_tasks || 0;
            this.state.showAll = true;
        } catch {
            this.notification.add(_t("Error loading tasks"), { type: "danger" });
        }
        this.state.loading = false;
    }
}

registry
    .category("systray")
    .add("project_timesheet_systray.TimesheetSystray", { Component: TimesheetSystray }, { sequence: 5 });
