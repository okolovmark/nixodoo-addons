from datetime import timedelta

from lxml import etree, html
from markupsafe import Markup

from odoo import SUPERUSER_ID, _, api, fields, models
from odoo.exceptions import AccessError, UserError, ValidationError
from odoo.osv.expression import FALSE_DOMAIN
from odoo.tools import is_html_empty

from odoo.addons.base.models.ir_model import MODULE_UNINSTALL_FLAG
from odoo.addons.project_ai_driven.models.html_markdown import html_to_markdown

STATES = [("open", "Open Question"), ("decided", "Decided"), ("replaced", "Replaced")]
ADVISER_GROUP = "account.group_account_manager"
TO_READ_TYPE = "account_decision.mail_activity_type_to_read"
KEY_SEQUENCE = "account_decision.sequence_account_decision"
NOTED_FIELDS = ("question", "current_practice", "decision", "account_ids")
REQUIRED_FIELDS = {
    "open": ("question", "current_practice"),
    "decided": ("decision", "decided_by_id", "date_decided", "date_start"),
}
ADVISER_FIELDS = ("decision", "decided_by_id", "date_decided", "date_start")
DECIDED_FIXED_FIELDS = ("company_id", "decided_by_id", "date_decided", "date_start")
# Written by _replace_with only.
REPLACE_FIELDS = ("date_end", "replaced_by_id", "replaces_ids")


class AccountDecision(models.Model):
    """An accounting decision starts as an open question of the accountants, or is filed by an
    Adviser (Billing Administrator) as already decided. It is never deleted once decided, only
    replaced by another decision of its company.
    """

    _name = "account.decision"
    _description = "Accounting Decision"
    _inherit = ["mail.thread", "mail.activity.mixin"]
    _order = "id desc"
    _rec_names_search = ["key", "name"]
    _mail_post_access = "read"
    _check_company_auto = True

    key = fields.Char(readonly=True, copy=False)
    name = fields.Char(string="Title", required=True, tracking=True)
    company_id = fields.Many2one(
        "res.company", required=True, index=True, default=lambda self: self.env.company, tracking=True
    )
    state = fields.Selection(STATES, string="Status", required=True, default="open", tracking=True, copy=False)
    question = fields.Html()
    current_practice = fields.Html(help="What is done today, and until a decision is made.")
    decision = fields.Html(copy=False)
    body_markdown = fields.Text(
        string="Decision in Markdown",
        compute="_compute_body_markdown",
        store=True,
        help="The whole decision as one text that can be read on its own, for example by an AI agent.",
    )
    decided_by_id = fields.Many2one(
        "res.partner",
        string="Decided by",
        ondelete="restrict",
        tracking=True,
        copy=False,
        help="The contact who made the decision, for example an outside adviser.",
    )
    date_decided = fields.Date(string="Decision Date", tracking=True, copy=False)
    date_start = fields.Date(
        string="Start Date",
        tracking=True,
        copy=False,
        help="The decision applies to documents dated from this day.",
    )
    date_end = fields.Date(
        string="Valid Until",
        readonly=True,
        tracking=True,
        copy=False,
        help="The last day the decision applies to: the day before its replacement starts.",
    )
    account_ids = fields.Many2many(
        "account.account",
        "account_decision_account_account_rel",
        "decision_id",
        "account_id",
        string="Accounts",
        ondelete="restrict",
        check_company=True,
    )
    example_move_id = fields.Many2one(
        "account.move",
        string="Example Entry",
        ondelete="restrict",
        check_company=True,
        tracking=True,
        help="A journal entry or invoice booked as the decision says.",
    )
    task_ids = fields.Many2many(
        "project.task",
        "account_decision_project_task_rel",
        "decision_id",
        "task_id",
        string="Tasks",
        groups="project.group_project_user",
        context={"active_test": False},
        copy=False,
    )
    replaced_by_id = fields.Many2one(
        "account.decision",
        string="Replaced by",
        index=True,
        ondelete="restrict",
        readonly=True,
        tracking=True,
        copy=False,
    )
    replaces_ids = fields.One2many("account.decision", "replaced_by_id", string="Replaces", readonly=True)
    former_ids = fields.Many2many(
        "account.decision",
        string="Former Decisions",
        compute="_compute_former_ids",
        recursive=True,
        help="The decisions this one replaces. Behind a decision that never applied come those it replaced itself.",
    )
    is_never_applied = fields.Boolean(
        string="Never Applied",
        compute="_compute_is_never_applied",
        help="Whether the decision was replaced from its Start Date or an earlier day.",
    )
    is_already_decided = fields.Boolean(
        string="Already Decided",
        compute="_compute_is_already_decided",
        readonly=False,
        help="Tick to record a decision that was already made. It is saved as Decided, and Question and Current"
        " Practice may stay empty.",
    )
    is_question_shown = fields.Boolean(string="Question Shown", compute="_compute_is_text_shown")
    is_current_practice_shown = fields.Boolean(string="Current Practice Shown", compute="_compute_is_text_shown")
    is_manageable = fields.Boolean(
        string="Manageable by Me",
        compute="_compute_is_manageable",
        help="Whether you may decide and replace the decision and change it once decided.",
    )
    is_editable = fields.Boolean(
        string="Editable by Me",
        compute="_compute_is_editable",
        help="Whether you may change the title, texts and links of the decision now.",
    )
    is_to_read = fields.Boolean(
        string="To Read by Me",
        compute="_compute_is_to_read",
        search="_search_is_to_read",
        help="Whether you were asked to read the decision and have not marked it as read yet.",
    )

    _sql_constraints = [("key_unique", "UNIQUE(key)", "The key of an accounting decision is given only once.")]

    @api.depends(
        "key",
        "name",
        "state",
        "company_id.name",
        "question",
        "current_practice",
        "decision",
        "decided_by_id.display_name",
        "date_decided",
        "date_start",
        "date_end",
        "account_ids.code",
        "account_ids.name",
        "replaced_by_id.key",
        "replaced_by_id.name",
        "replaces_ids.key",
        "replaces_ids.name",
        "replaces_ids.date_start",
        "replaces_ids.date_end",
    )
    def _compute_body_markdown(self):
        for record in self:
            record.body_markdown = record._get_markdown()

    @api.depends(
        "replaces_ids.date_start",
        "replaces_ids.date_end",
        "replaces_ids.former_ids",
    )
    def _compute_former_ids(self):
        for record in self:
            former_decisions = self.browse()
            for replaced in record.replaces_ids.sorted("id"):
                former_decisions |= replaced
                if replaced.is_never_applied:
                    former_decisions |= replaced.former_ids
            record.former_ids = former_decisions

    @api.depends("date_start", "date_end")
    def _compute_is_never_applied(self):
        for record in self:
            record.is_never_applied = bool(
                record.date_end and record.date_start and record.date_end < record.date_start
            )

    @api.depends("state")
    def _compute_is_already_decided(self):
        for record in self:
            record.is_already_decided = record.state in ("decided", "replaced")

    @api.depends("state", "question", "current_practice")
    def _compute_is_text_shown(self):
        """An empty text of a saved decision is hidden; what is typed now does not hide its own field."""
        for record in self:
            is_asked = record.state == "open" or not record._origin
            record.is_question_shown = is_asked or not is_html_empty(record._origin.question)
            record.is_current_practice_shown = is_asked or not is_html_empty(record._origin.current_practice)

    # state: a compute without dependency is not run on a new record
    @api.depends("state")
    @api.depends_context("uid")
    def _compute_is_manageable(self):
        self.is_manageable = self._is_adviser()

    @api.depends("state")
    @api.depends_context("uid")
    def _compute_is_editable(self):
        may_write = self.check_access_rights("write", raise_exception=False)
        may_create = self.check_access_rights("create", raise_exception=False)
        for record in self:
            if record.state == "open":
                record.is_editable = may_write if record._origin else may_create
            else:
                record.is_editable = record.state == "decided" and record.is_manageable

    @api.depends("activity_ids.user_id", "activity_ids.activity_type_id")
    @api.depends_context("uid")
    def _compute_is_to_read(self):
        to_read_ids = set(self._get_open_readings(self.env.user).mapped("res_id"))
        for record in self:
            record.is_to_read = record._origin.id in to_read_ids

    @api.model
    def _search_is_to_read(self, operator, value):
        if operator not in ("=", "!="):
            raise UserError(_("To Read by Me can only be compared with Yes or No."))
        readings = self.env["mail.activity"].search(self._get_readings_domain(self.env.user))
        is_asked = (operator == "=") == bool(value)
        return [("id", "in" if is_asked else "not in", readings.mapped("res_id"))]

    @api.depends("key", "name")
    def _compute_display_name(self):
        return super()._compute_display_name()

    @api.constrains("state", *REQUIRED_FIELDS["open"], *REQUIRED_FIELDS["decided"])
    def _check_required_fields(self):
        for record in self:
            missing_labels = [
                self._fields[field_name]._description_string(self.env)
                for field_name in REQUIRED_FIELDS.get(record.state, ())
                if record._is_empty_value(field_name, record[field_name])
            ]
            if not missing_labels:
                continue
            if record.state == "open":
                message = _(
                    "The open question %(title)s cannot be saved without: %(fields)s. Fill them in and save again."
                )
            else:
                message = _("%(title)s cannot be Decided without: %(fields)s. Fill them in and try again.")
            raise ValidationError(message % {"title": record.display_name, "fields": ", ".join(missing_labels)})

    @api.onchange("is_already_decided")
    def _onchange_is_already_decided(self):
        self.state = "decided" if self.is_already_decided else "open"

    @api.model_create_multi
    def create(self, vals_list):
        self.check_access_rights("create")
        vals_list = self._get_vals_with_state(vals_list)
        self._check_created_values(vals_list)
        sequence = self.env.ref(KEY_SEQUENCE).sudo()
        records = super().create([{**vals, "key": sequence.next_by_id()} for vals in vals_list])
        records._invalidate_task_decisions()
        return records

    def write(self, vals):
        """Posting, following and activities stay possible in every state: they write mail fields only."""
        if set(vals) <= {*self.env["mail.thread"]._fields, *self.env["mail.activity.mixin"]._fields}:
            return super().write(vals)
        self = self._with_tracking()
        self.check_access_rights("write")
        self.check_access_rule("write")
        self._check_not_replaced()
        self._check_body_not_written(vals)
        self._check_fixed_fields(vals)
        self._check_state_move(vals)
        self._check_already_decided(vals)
        self._check_adviser_change(vals)
        former_contents = self._get_former_contents(vals)
        former_tasks = {record.id: record.sudo().task_ids for record in self if "task_ids" in vals}
        result = super().write(vals)
        if "company_id" in vals:
            # core checks the rules before a write only
            self.check_access_rule("write")
        if {"company_id", "task_ids"} & set(vals):
            self._invalidate_task_decisions()
        if "name" in vals:
            self._refresh_markdown(self._get_older_decisions())
        self._post_content_changes(former_contents)
        self._post_task_changes(former_tasks)
        return result

    def copy(self, default=None):
        self._check_may_copy(default or {})
        return super().copy(default)

    def name_get(self):
        return [(record.id, "%s - %s" % (record.key, record.name) if record.key else record.name) for record in self]

    # at_uninstall: a client can send the uninstall flag in its context; only a real uninstall, run as
    # the superuser (not sudo, which keeps the caller's context), skips the check
    @api.ondelete(at_uninstall=True)
    def _unlink_except_decided(self):
        if self.env.uid == SUPERUSER_ID and self.env.context.get(MODULE_UNINSTALL_FLAG):
            return
        decided_records = self.filtered(lambda record: record.state != "open")
        if decided_records:
            raise UserError(
                _(
                    "%s cannot be deleted: only an open question can. A decision once made stays on record;"
                    " replace it with another decision instead."
                )
                % ", ".join(decided_records.mapped("display_name"))
            )

    def action_decide(self):
        self.write({"state": "decided"})

    def action_replace(self):
        self.ensure_one()
        return self._get_wizard_action(_("Replace %s") % self.display_name, "account.decision.replace")

    def action_ask_to_read(self):
        self.ensure_one()
        return self._get_wizard_action(_("Ask to Read %s") % self.display_name, "account.decision.ask.to.read")

    def action_mark_as_read(self):
        readings = self._get_open_readings(self.env.user)
        if not readings:
            raise UserError(_("Nobody is waiting for you to read this decision, so there is nothing to mark as read."))
        readings.action_feedback()

    def _get_wizard_action(self, title, wizard_model):
        return {
            "type": "ir.actions.act_window",
            "name": title,
            "res_model": wizard_model,
            "view_mode": "form",
            "target": "new",
            "context": {"default_decision_id": self.id},
        }

    @api.model
    def _is_adviser(self):
        return self.env.su or self.env.user.has_group(ADVISER_GROUP)

    @api.model
    def _is_empty_value(self, field_name, value):
        return is_html_empty(value) if self._fields[field_name].type == "html" else not value

    def _is_changed(self, field_name, value):
        self.ensure_one()
        field = self._fields[field_name]
        new_value = field.convert_to_cache(value, self)
        former_value = field.convert_to_cache(self[field_name], self)
        if self._is_empty_value(field_name, new_value) and self._is_empty_value(field_name, former_value):
            return False
        return new_value != former_value

    def _with_tracking(self):
        """An import turns tracking off by default; a change of a decision is noted all the same."""
        return self.with_context(tracking_disable=False, mail_notrack=False)

    @api.model
    def _get_vals_with_state(self, vals_list):
        """Already Decided is not stored: a client that sends it without its form gets the status it stands for."""
        default_flag = self.default_get(["is_already_decided"]).get("is_already_decided")
        return [
            {**vals, "state": "decided"}
            if vals.get("state", "open") == "open"
            and vals.get("is_already_decided", default_flag and "state" not in vals)
            else vals
            for vals in vals_list
        ]

    @api.model
    def _check_created_values(self, vals_list):
        # core create adds the defaults (context, ir.default) after this override
        defaults = self.default_get(["state", *ADVISER_FIELDS, *REPLACE_FIELDS])
        is_adviser = self._is_adviser()
        for vals in vals_list:
            if vals.get("key"):
                raise ValidationError(
                    _("The key of an accounting decision is given by Odoo and cannot be chosen. Leave it empty.")
                )
            vals = {**defaults, **vals}
            if not vals.get("state"):
                raise ValidationError(
                    _("The status of a new accounting decision cannot be empty. Choose Open Question or Decided.")
                )
            if vals.get("state") == "replaced" or any(vals.get(field_name) for field_name in REPLACE_FIELDS):
                raise ValidationError(
                    _(
                        "A new accounting decision cannot be Replaced or replace another one yet. Create it first,"
                        " then use Replace on the older decision."
                    )
                )
            if is_adviser:
                continue
            if vals.get("state") == "decided" or any(
                not self._is_empty_value(field_name, vals.get(field_name)) for field_name in ADVISER_FIELDS
            ):
                raise AccessError(
                    _(
                        "Only an Adviser (Billing Administrator) can record what was decided. Create an open"
                        " question without a Decision, Decided by, Decision Date and Start Date instead."
                    )
                )

    def _check_may_copy(self, default):
        self.ensure_one()
        if default.get("state", "open") != "open":
            return
        missing_labels = [
            self._fields[field_name]._description_string(self.env)
            for field_name in REQUIRED_FIELDS["open"]
            if self._is_empty_value(field_name, default.get(field_name, self[field_name]))
        ]
        if missing_labels:
            raise UserError(
                _(
                    "%(decision)s cannot be duplicated, because the copy is an open question and these texts are"
                    " empty: %(fields)s. Create a new question instead."
                )
                % {"decision": self.display_name, "fields": ", ".join(missing_labels)}
            )

    def _check_body_not_written(self, vals):
        if "body_markdown" in vals:
            raise ValidationError(
                _(
                    "The Decision in Markdown is written by Odoo and cannot be changed by hand. Change the fields of"
                    " the decision instead."
                )
            )

    def _check_not_replaced(self):
        replaced_records = self.filtered(lambda record: record.state == "replaced")
        if replaced_records:
            raise ValidationError(
                _("%s is Replaced and can no longer be changed. Change the decision that replaces it instead.")
                % ", ".join(replaced_records.mapped("display_name"))
            )

    def _check_fixed_fields(self, vals):
        for record in self:
            if "key" in vals and record._is_changed("key", vals["key"]):
                raise ValidationError(_("The key of %s is given by Odoo and cannot be changed.") % record.display_name)
            if vals.get("replaces_ids") or any(
                field_name in vals and record._is_changed(field_name, vals[field_name])
                for field_name in ("date_end", "replaced_by_id")
            ):
                raise ValidationError(
                    _(
                        "Valid Until, Replaced by and Replaces of %s cannot be changed by hand. Use Replace on the"
                        " older decision instead."
                    )
                    % record.display_name
                )
            if record.state != "decided":
                continue
            changed_labels = [
                self._fields[field_name]._description_string(self.env)
                for field_name in DECIDED_FIXED_FIELDS
                if field_name in vals and record._is_changed(field_name, vals[field_name])
            ]
            if changed_labels:
                raise ValidationError(
                    _(
                        "%(decision)s is Decided, so these fields can no longer be changed: %(fields)s. Create a new"
                        " decision and replace this one with it instead."
                    )
                    % {"decision": record.display_name, "fields": ", ".join(changed_labels)}
                )

    def _check_state_move(self, vals):
        if "state" not in vals:
            return
        if not vals["state"]:
            raise ValidationError(
                _("The status of %s cannot be empty. Leave it as it is, or use Decide or Replace.")
                % ", ".join(self.mapped("display_name"))
            )
        for record in self:
            if vals["state"] == record.state or (record.state, vals["state"]) == ("open", "decided"):
                continue
            if vals["state"] == "replaced":
                raise ValidationError(
                    _("%s cannot be set to Replaced by hand. Use Replace on a Decided decision and choose the new one.")
                    % record.display_name
                )
            raise ValidationError(
                _(
                    "%s is Decided and cannot go back to an open question. Create a new decision and replace this"
                    " one with it instead."
                )
                % record.display_name
            )

    def _check_already_decided(self, vals):
        if not vals.get("is_already_decided"):
            return
        open_records = self.filtered(lambda record: vals.get("state", record.state) == "open")
        if open_records:
            raise ValidationError(
                _(
                    "%s cannot be saved with Already Decided ticked, because it is an open question. Use Decide, or"
                    " set its Status to Decided."
                )
                % ", ".join(open_records.mapped("display_name"))
            )

    def _check_adviser_change(self, vals):
        if self._is_adviser():
            return
        for record in self:
            if record.state == "decided":
                raise AccessError(
                    _("%s is Decided: only an Adviser (Billing Administrator) can change it. Ask one to do it.")
                    % record.display_name
                )
            if vals.get("state", record.state) != record.state or any(
                field_name in vals and record._is_changed(field_name, vals[field_name]) for field_name in ADVISER_FIELDS
            ):
                raise AccessError(
                    _(
                        "Only an Adviser (Billing Administrator) can record what was decided on %s. Ask one to fill"
                        " in Decision, Decided by, Decision Date and Start Date and to use Decide."
                    )
                    % record.display_name
                )

    def _replace_with(self, replacement):
        """The only way to Replaced: past the write of this model, which refuses the fields it sets."""
        self.ensure_one()
        self = self._with_tracking()
        if not self._is_adviser():
            raise AccessError(
                _("Only an Adviser (Billing Administrator) can replace %s. Ask one to do it.") % self.display_name
            )
        self.check_access_rights("write")
        self.check_access_rule("write")
        self._lock_for_replacement(replacement)
        self._check_replacement(replacement)
        date_end = self._get_date_end(replacement)
        corrected_decisions = self._get_decisions_to_correct(replacement)
        result = super().write(
            {
                "state": "replaced",
                "replaced_by_id": replacement.id,
                "date_end": date_end,
            }
        )
        if corrected_decisions:
            super(AccountDecision, corrected_decisions).write({"date_end": date_end})
            corrected_decisions._track_set_log_message(
                Markup("<p>%s</p>")
                % _(
                    "Valid Until moved to an earlier day because %(replacement)s replaced %(decision)s and starts"
                    " before it."
                )
                % {"replacement": replacement.display_name, "decision": self.display_name}
            )
        self._refresh_markdown(replacement | replacement._get_older_decisions())
        return result

    def _lock_for_replacement(self, replacement):
        """Two replacements at once cannot form a loop: the later one waits here, then reads the states anew.

        A decision changed while waiting raises a serialization error, on which Odoo runs the request again.
        """
        decisions = (self | replacement).sudo()
        decisions |= decisions._get_older_decisions()
        decisions.flush_recordset()
        self.env.cr.execute(
            "SELECT id FROM %s WHERE id IN %%s ORDER BY id FOR UPDATE" % self._table, [tuple(decisions.ids)]
        )
        decisions.invalidate_recordset()

    def _get_older_decisions(self):
        """Every decision replaced by one of these, directly or through other decisions."""
        older_decisions = self.browse()
        next_decisions = self.replaces_ids
        while next_decisions:
            older_decisions |= next_decisions
            next_decisions = next_decisions.replaces_ids - older_decisions
        return older_decisions

    def _get_decisions_to_correct(self, replacement):
        """The older decisions that would still apply on or after the day the replacement starts."""
        return self._get_older_decisions().filtered(lambda older: older.date_end >= replacement.date_start)

    def _get_applying_successor(self):
        """The decision that applies after this one: a replacement that never applied leads to its own one."""
        successor = self.replaced_by_id
        visited_decisions = successor
        while successor.is_never_applied and successor.replaced_by_id not in visited_decisions:
            successor = successor.replaced_by_id
            visited_decisions |= successor
        return successor

    @api.model
    def _refresh_markdown(self, decisions):
        """The text names decisions further along the chain, which its dependencies cannot reach."""
        self.env.add_to_compute(self._fields["body_markdown"], decisions)

    def _invalidate_task_decisions(self):
        self.env["project.task"].invalidate_model(["accounting_decision_ids"])

    def _check_replacement(self, replacement):
        # Sudo: a replacement the user cannot read is refused below with its reason.
        replacement = replacement.sudo()
        if self.state == "replaced":
            raise ValidationError(
                _("%s cannot be replaced: only a Decided decision can, and this one is already Replaced.")
                % self.display_name
            )
        if self.state != "decided":
            raise ValidationError(
                _("%s cannot be replaced: only a Decided decision can. Decide it first, or choose another one.")
                % self.display_name
            )
        if replacement == self:
            raise ValidationError(_("%s cannot replace itself. Choose another decision.") % self.display_name)
        if replacement.company_id != self.company_id:
            raise ValidationError(
                _(
                    "%(decision)s can only be replaced by a decision of its own company, %(company)s. Choose a"
                    " decision of that company."
                )
                % {"decision": self.display_name, "company": self.company_id.name}
            )
        if replacement.state == "replaced":
            raise ValidationError(
                _(
                    "%(decision)s can only be replaced by a Decided decision, and %(replacement)s is already"
                    " Replaced. Choose another decision."
                )
                % {"decision": self.display_name, "replacement": replacement.display_name}
            )
        if replacement.state != "decided":
            raise ValidationError(
                _(
                    "%(decision)s can only be replaced by a Decided decision, and %(replacement)s is not one. Decide"
                    " it first, or choose another decision."
                )
                % {"decision": self.display_name, "replacement": replacement.display_name}
            )

    @api.model
    def _get_date_end(self, replacement):
        return replacement.date_start - timedelta(days=1)

    @api.model
    def _get_readings_domain(self, users):
        to_read_type = self.env.ref(TO_READ_TYPE, raise_if_not_found=False)
        if not to_read_type:
            return FALSE_DOMAIN
        return [
            ("res_model", "=", self._name),
            ("activity_type_id", "=", to_read_type.id),
            ("user_id", "in", users.ids),
        ]

    def _get_open_readings(self, users):
        return self.env["mail.activity"].search([*self._get_readings_domain(users), ("res_id", "in", self.ids)])

    def _ask_to_read(self, users):
        """One To Read activity per user who has none open on the decision yet; returns the users asked now."""
        self.ensure_one()
        self.check_access_rights("write")
        self.check_access_rule("write")
        activity_type = self.env.ref(TO_READ_TYPE, raise_if_not_found=False)
        if not activity_type:
            raise UserError(
                _(
                    "Nobody can be asked to read, because the activity type To Read is missing. Ask an administrator"
                    " to update the Accounting Decisions module, which creates it again."
                )
            )
        if not users:
            raise UserError(_("Choose at least one reader, then ask again."))
        self._check_may_read(users)
        asked_users = users - self._get_open_readings(users).user_id
        Activity = self.env["mail.activity"]
        Activity.create(
            [
                {
                    "activity_type_id": activity_type.id,
                    "summary": activity_type.summary,
                    "note": activity_type.default_note,
                    "date_deadline": Activity._calculate_date_deadline(activity_type),
                    "res_model_id": self.env["ir.model"]._get_id(self._name),
                    "res_id": self.id,
                    "user_id": user.id,
                }
                for user in asked_users
            ]
        )
        return asked_users

    def _check_may_read(self, users):
        # Sudo: a refused user may be one the asker cannot read.
        reasons = [
            _("- %(user)s: %(reason)s") % {"user": user.name, "reason": reason}
            for user in users.sudo()
            for reason in [self._get_unreadable_reason(user)]
            if reason
        ]
        if reasons:
            raise UserError(
                _(
                    "Nobody was asked to read %(decision)s, because these users cannot open it:\n%(reasons)s\n"
                    "Remove them or have their access changed, then ask again."
                )
                % {"decision": self.display_name, "reasons": "\n".join(reasons)}
            )

    def _get_unreadable_reason(self, user):
        if not user.active:
            return _("the user is archived")
        as_reader = self.with_user(user).with_context(allowed_company_ids=user.company_ids.ids)
        if not as_reader.check_access_rights("read", raise_exception=False):
            return _("no right to read accounting decisions")
        if self.company_id not in user.company_ids:
            return _("no access to the company %s") % self.company_id.name
        if not as_reader._filter_access_rules_python("read"):
            return _("an access rule hides this decision")
        return False

    def _get_former_contents(self, vals):
        return {
            record.id: {
                field_name: record._get_content(field_name) for field_name in NOTED_FIELDS if field_name in vals
            }
            for record in self
        }

    def _get_content(self, field_name):
        return self._get_account_names() if field_name == "account_ids" else self[field_name]

    def _post_content_changes(self, former_contents):
        for record in self:
            for field_name, former_content in former_contents[record.id].items():
                note = record._get_content_change_note(field_name, former_content)
                if note:
                    record.message_post(body=note, subtype_xmlid="mail.mt_note")

    def _post_task_changes(self, former_tasks):
        """No task is named: readers of a decision may have no right to its tasks."""
        for record in self:
            if record.id in former_tasks and record.sudo().task_ids != former_tasks[record.id]:
                record.message_post(body=record._get_change_heading("task_ids"), subtype_xmlid="mail.mt_note")

    def _get_content_change_note(self, field_name, former_content):
        content = self._get_content(field_name)
        is_empty = [self._is_empty_value(field_name, value) for value in (former_content, content)]
        if content == former_content or all(is_empty):
            return False
        return Markup("%s%s%s") % (
            self._get_change_heading(field_name),
            self._get_change_block(_("Before"), former_content),
            self._get_change_block(_("After"), content),
        )

    def _get_change_heading(self, field_name):
        label = self._fields[field_name]._description_string(self.env)
        return Markup("<p><strong>%s</strong></p>") % (_("%s changed") % label)

    @api.model
    def _get_change_block(self, label, content):
        if isinstance(content, list):
            items = Markup().join(Markup("<li>%s</li>") % name for name in content)
            shown_content = items and Markup("<ul>%s</ul>") % items
        else:
            shown_content = not is_html_empty(content) and self._get_unfolded_html(content)
        return Markup('<div class="small fw-bold">%s</div><div class="border rounded p-2 mb-2">%s</div>') % (
            label,
            shown_content or _("(empty)"),
        )

    @api.model
    def _get_unfolded_html(self, text):
        """The chatter folds every quote behind "...": here a quote becomes an indented block, which stays in sight."""
        root = html.fragment_fromstring(text, create_parent="div")
        for element in root.iter(etree.Element):
            for attribute in ("data-o-mail-quote", "data-o-mail-quote-node"):
                element.attrib.pop(attribute, None)
            if element.tag == "blockquote":
                element.tag = "div"
                element.set("class", "ms-4")
        return Markup(html.tostring(root, encoding="unicode"))

    @api.model
    def _get_text_markdown(self, text):
        # level 3: the texts sit under the level 2 headings of _get_markdown
        return html_to_markdown(text, heading_level=3, base_url=self.get_base_url())

    def _get_markdown(self):
        """The stored text is the same for every reader: English, and no day it was written on."""
        self.ensure_one()
        details = [
            ("Status", dict(STATES)[self.state]),
            ("Company", self.company_id.name),
            ("Accounts", self._get_accounts_markdown()),
        ]
        if self.state == "open":
            practice_heading = "Current Practice"
        else:
            practice_heading = "Practice Before the Decision"
            details += [
                ("Decided by", self.decided_by_id.display_name),
                ("Decision Date", fields.Date.to_string(self.date_decided)),
                ("Start Date", fields.Date.to_string(self.date_start)),
                ("Valid Until", fields.Date.to_string(self.date_end)),
            ]
        blocks = [
            "# %s" % self._get_markdown_title(),
            "\n".join("- %s: %s" % (label, value) for label, value in details if value),
            "## What Applies",
            *self._get_applicability_markdown(),
        ]
        sections = [("Question", "question"), (practice_heading, "current_practice")]
        if self.state != "open":
            sections.insert(0, ("Decision", "decision"))
        for heading, field_name in sections:
            text = self._get_text_markdown(self[field_name])
            if text:
                blocks += ["## %s" % heading, text]
        return "\n\n".join(blocks)

    def _get_markdown_title(self):
        return "%s - %s" % (self.key, self.name) if self.key else self.name or ""

    def _get_accounts_markdown(self):
        return ", ".join(self._get_account_names())

    def _get_account_names(self):
        # lang: a module may make the name of an account translatable
        accounts = self.account_ids.with_context(lang=None).sorted("code")
        return ["%s %s" % (account.code, account.name) for account in accounts]

    def _get_applicability_markdown(self):
        if self.state == "open":
            return ["Nothing is decided yet. The current practice below applies until a decision is made."]
        date_start = fields.Date.to_string(self.date_start)
        date_end = fields.Date.to_string(self.date_end)
        blocks = []
        if self.state == "decided":
            blocks.append("This decision applies to documents dated from %s." % date_start)
        elif self.is_never_applied:
            blocks.append(
                "This decision never applied: %s replaces it and starts on or before its Start Date. Read that"
                " decision instead." % self._get_applying_successor()._get_markdown_title()
            )
        else:
            successor = self._get_applying_successor()
            blocks.append(
                "This decision is replaced. It still applies to documents dated from %s through %s. For later"
                " documents read %s, which replaces it." % (date_start, date_end, successor._get_markdown_title())
            )
            if successor != self.replaced_by_id:
                blocks.append(
                    "%s replaced this decision but never applied." % self.replaced_by_id._get_markdown_title()
                )
        replaced_lines = [
            "- %s: %s"
            % (
                replaced._get_markdown_title(),
                "never applied"
                if replaced.is_never_applied
                else "still applies to documents dated up to %s" % fields.Date.to_string(replaced.date_end),
            )
            for replaced in self.former_ids
        ]
        if replaced_lines:
            blocks += ["It replaces:", "\n".join(replaced_lines)]
        return blocks
