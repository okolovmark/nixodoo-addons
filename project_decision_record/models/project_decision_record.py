import difflib
import functools

from markupsafe import Markup

from odoo import SUPERUSER_ID, _, api, fields, models
from odoo.exceptions import AccessError, UserError, ValidationError
from odoo.fields import Domain
from odoo.tools.misc import format_datetime

from odoo.addons.base.models.ir_model import MODULE_UNINSTALL_FLAG
from odoo.addons.project_ai_driven.models.html_markdown import html_to_markdown

STATES = [("draft", "Draft"), ("accepted", "Accepted"), ("superseded", "Superseded"), ("retired", "Retired")]
# Forward only: Superseded and Retired are final.
STATE_MOVES = {"draft": ("accepted",), "accepted": ("superseded", "retired")}
FINAL_STATES = ("superseded", "retired")
REPLACEMENT_STATES = ("accepted", "superseded")


def names_number(vals):
    """Whether vals gives a number of its own; 0 counts, to be refused."""
    number = vals.get("number")
    return number is not None and number is not False


class ProjectDecisionRecord(models.Model):
    """A decision record is found, read, written, deleted and created by whoever can read its
    project, archived or not, as a checklist item follows its task (project.task.access.mixin).
    Creating one in another state than Draft or with a number of its own, moving its state and
    changing it once Accepted take someone who manages the project's decision records.
    """

    _name = "project.decision.record"
    _description = "Decision Record"
    _inherit = ["mail.thread", "project.module.mixin"]
    _order = "project_id, number desc"
    _rec_names_search = ["key", "name"]
    _mail_post_access = "read"

    key = fields.Char(compute="_compute_key", store=True)
    # Not readonly: the Import dialog leaves readonly fields out, and an import keeps its numbers.
    number = fields.Integer(copy=False)
    name = fields.Char(string="Title", required=True, tracking=True)
    project_id = fields.Many2one("project.project", required=True, index=True, ondelete="restrict", tracking=True)
    state = fields.Selection(STATES, string="Status", required=True, default="draft", tracking=True, copy=False)
    body = fields.Html()
    body_markdown = fields.Text(string="Body in Markdown", compute="_compute_body_markdown", store=True)
    date_accepted = fields.Date(tracking=True, copy=False)
    task_ids = fields.Many2many(
        "project.task",
        "project_decision_record_project_task_rel",
        "decision_record_id",
        "task_id",
        string="Tasks",
    )
    # No field domain: it would filter the reads too, and a module uninstalled later stays on the record.
    module_ids = fields.Many2many(
        "ir.module.module",
        "project_decision_record_ir_module_module_rel",
        "decision_record_id",
        "module_id",
        string="Modules",
        copy=False,
        help="The installed modules the decision concerns. Only an installed module can be added.",
    )
    module_names = fields.Char(
        compute="_compute_module_names",
        compute_sudo=True,
        help="The technical names of the modules, sorted, separated by commas.",
    )
    superseded_by_id = fields.Many2one(
        "project.decision.record", index=True, ondelete="restrict", tracking=True, copy=False
    )
    supersede_ids = fields.One2many("project.decision.record", "superseded_by_id", string="Supersedes")
    amends_ids = fields.Many2many(
        "project.decision.record",
        "project_decision_record_amend_rel",
        "decision_record_id",
        "amended_record_id",
        string="Amends",
    )
    amended_by_ids = fields.Many2many(
        "project.decision.record",
        "project_decision_record_amend_rel",
        "amended_record_id",
        "decision_record_id",
        string="Amended By",
        readonly=True,
        copy=False,
    )
    is_manageable = fields.Boolean(
        string="Manageable by Me",
        compute="_compute_is_manageable",
        help="Whether you may accept, supersede and retire the record and change it once accepted.",
    )
    is_editable = fields.Boolean(
        string="Editable by Me",
        compute="_compute_is_editable",
        help="Whether you may change the title, body and links of the record now.",
    )

    _key_unique = models.Constraint("UNIQUE(key)", "A decision record key is given to one record only.")

    @api.depends("project_id.key", "number")
    def _compute_key(self):
        for record in self:
            project_key = record.project_id.key
            record.key = "%s-ADR-%s" % (project_key, record.number) if project_key and record.number else False

    @api.depends("body")
    def _compute_body_markdown(self):
        for record in self:
            record.body_markdown = html_to_markdown(record.body, base_url=record.get_base_url()) or False

    @api.depends("project_id")
    @api.depends_context("uid")
    def _compute_is_manageable(self):
        for record in self:
            record.is_manageable = bool(record.project_id) and record.project_id._may_manage_decision_records()

    @api.depends("state", "project_id", "create_uid")
    @api.depends_context("uid")
    def _compute_is_editable(self):
        """A saved Draft follows the write right and the write rules. A new one follows the create
        right and its project's _may_create_decision_records: another module may shape that hook by
        role. The form computes a saved record as a new record with that one as its origin.
        """
        may_create = self.browse().has_access("create")
        saved_drafts = self.filtered(lambda record: record._origin and record.state == "draft")._origin
        writable_drafts = saved_drafts.browse()
        if saved_drafts and self.browse().has_access("write"):
            writable_drafts = saved_drafts._filtered_access("write")
        for record in self:
            if record.state in FINAL_STATES:
                record.is_editable = False
            elif record.state == "accepted":
                record.is_editable = record.is_manageable
            elif not record._origin:
                record.is_editable = may_create and (
                    not record.project_id or record.project_id._may_create_decision_records()
                )
            else:
                record.is_editable = record._origin in writable_drafts

    @api.depends("key", "name")
    def _compute_display_name(self):
        return super()._compute_display_name()

    @api.constrains("project_id", "number")
    def _check_number(self):
        for record in self:
            if record.number <= 0:
                raise ValidationError(
                    _("Number %s cannot be given to a decision record: numbers start at 1. Leave it empty instead.")
                    % record.number
                )
            # Sudo: a number is free only if no record of the project holds it, one hidden by a read rule too.
            taking_record = self.sudo().search(
                [("project_id", "=", record.project_id.id), ("number", "=", record.number), ("id", "!=", record.id)],
                limit=1,
            )
            if taking_record:
                raise ValidationError(
                    _(
                        "Number %(number)s is already taken by %(key)s in the project %(project)s. Choose a free"
                        " number, or leave it empty to get the project's next one."
                    )
                    % {"number": record.number, "key": taking_record.key, "project": record.project_id.name}
                )

    @api.constrains("state", "superseded_by_id")
    def _check_superseded_by(self):
        state_labels = dict(self._fields["state"]._description_selection(self.env))
        # Sudo: a replacement of a project the writer cannot read is refused below with its reason.
        for record in self.sudo():
            replacement = record.superseded_by_id
            if record.state != "superseded":
                if replacement:
                    raise ValidationError(
                        _("%s is not Superseded, so no record supersedes it. Leave Superseded By empty.")
                        % record.display_name
                    )
                continue
            if not replacement:
                raise ValidationError(
                    _("%s is Superseded but names no record that supersedes it. Choose the record that replaces it.")
                    % record.display_name
                )
            if replacement == record:
                raise ValidationError(
                    _("%s cannot supersede itself. Choose another record of its project.") % record.display_name
                )
            if replacement.project_id != record.project_id:
                raise ValidationError(
                    _(
                        "%(record)s can only be superseded by a record of its own project, %(project)s. Choose a"
                        " record of that project."
                    )
                    % {"record": record.display_name, "project": record.project_id.name}
                )
            if replacement.state not in REPLACEMENT_STATES:
                raise ValidationError(
                    _(
                        "%(record)s can only be superseded by an Accepted or Superseded record, and %(replacement)s"
                        " is %(state)s. Accept it first, or choose another record."
                    )
                    % {
                        "record": record.display_name,
                        "replacement": replacement.display_name,
                        "state": state_labels[replacement.state],
                    }
                )
        if self._has_cycle("superseded_by_id"):
            raise ValidationError(
                _("Decision records cannot supersede each other in a loop. Choose a replacement outside the loop.")
            )

    @api.constrains("amends_ids", "amended_by_ids")
    def _check_amends_itself(self):
        for record in self:
            if record in record.amends_ids:
                raise ValidationError(_("%s cannot amend itself. Remove it from Amends.") % record.display_name)

    @api.model_create_multi
    def create(self, vals_list):
        # before _add_numbers: a number drawn is never given back, by a refused create neither
        self.browse().check_access("create")
        # core create adds the defaults (context, ir.default) after this override
        amended_by_default = self.default_get(["amended_by_ids"])
        for vals in vals_list:
            self._check_amended_by_not_written(vals.keys() | amended_by_default.keys())
        records = super().create(self._add_numbers(vals_list))
        records._check_modules_installed(records.module_ids)
        return records

    def write(self, vals):
        """Posting and following stay possible in every state: they write mail.thread fields only."""
        if set(vals) <= set(self.env["mail.thread"]._fields):
            return super().write(vals)
        self._check_amended_by_not_written(vals.keys())
        self._check_not_final()
        self._check_fixed_fields(vals)
        self._check_state_moves(vals)
        self._check_managed_change(vals)
        accepted_drafts = self._get_accepted_drafts_to_date(vals)
        former_markdowns = self._get_former_markdowns(vals)
        former_modules = self._get_former_modules(vals)
        result = super().write(vals)
        if accepted_drafts:
            super(ProjectDecisionRecord, accepted_drafts).write({"date_accepted": fields.Date.context_today(self)})
        self._check_modules_installed(self._get_added_modules(former_modules))
        self._post_body_changes(former_markdowns)
        return result

    @api.depends("key", "name")
    def _compute_display_name(self):
        for record in self:
            record.display_name = "%s - %s" % (record.key, record.name) if record.key else record.name

    # at_uninstall: a client can send the uninstall flag in its context; only a real uninstall, run as
    # the superuser (not sudo, which keeps the caller's context), skips the check
    @api.ondelete(at_uninstall=True)
    def _unlink_except_decided(self):
        if self.env.uid == SUPERUSER_ID and self.env.context.get(MODULE_UNINSTALL_FLAG):
            return
        decided_records = self.filtered(lambda record: record.state != "draft")
        if decided_records:
            raise UserError(
                _(
                    "%s cannot be deleted: only a Draft decision record can. A decision once accepted stays on"
                    " record; retire or supersede it instead."
                )
                % ", ".join(decided_records.mapped("display_name"))
            )

    def action_accept(self):
        self.write({"state": "accepted"})

    def action_supersede(self):
        self.ensure_one()
        return {
            "type": "ir.actions.act_window",
            "name": _("Supersede %s") % self.display_name,
            "res_model": "project.decision.record.supersede",
            "view_mode": "form",
            "target": "new",
            "context": {"default_decision_record_id": self.id},
        }

    def action_retire(self):
        self.write({"state": "retired"})

    def _search(self, domain, offset=0, limit=None, order=None, *, active_test=True, bypass_access=False):
        """The records of the projects the user reads, added as Odoo 19's _search adds the rules' domain;
        check_access does not come through here: see _check_access."""
        query = super()._search(domain, offset, limit, order, active_test=active_test, bypass_access=bypass_access)
        if self.env.su or bypass_access:
            return query
        # not a rule, so the search does not flush the field it filters on
        self.flush_model(["project_id"])
        readable_projects = self.env["project.project"].with_context(active_test=False)._search([], order="id")
        # Sudo, as core parses a rule: the domain of a rule is not filtered by the reader's rules again.
        self_sudo = self.sudo().with_context(active_test=False)
        project_domain = Domain("project_id", "in", readable_projects).optimize_full(self_sudo)
        query.add_where(project_domain._to_sql(self_sudo, self._table, query))
        return query

    def _check_access(self, operation):
        if self.env.su:
            return super()._check_access(operation)
        refusal = super(ProjectDecisionRecord, self.browse())._check_access(operation)
        if refusal:
            # the access rights of the model refuse them all
            return self, refusal[1]
        # a record deleted meanwhile cannot be read, by a rule or for its project: core lets it through
        existing_records = self.exists()
        result = super(ProjectDecisionRecord, existing_records)._check_access(operation)
        forbidden = result[0] if result else self.browse()
        # sudo: reading the project of a record as the user would check this access again
        allowed_records = (existing_records - forbidden).sudo()
        projects = self.env["project.project"].browse(allowed_records.project_id.ids)
        readable_project_ids = set(projects._filtered_access("read").ids)
        hidden_records = self.browse(
            allowed_records.filtered(lambda record: record.project_id.id not in readable_project_ids).ids
        )
        if not hidden_records:
            return result
        forbidden |= hidden_records
        return forbidden, functools.partial(self.env["ir.rule"]._make_access_error, operation, forbidden)

    @api.model
    def _add_numbers(self, vals_list):
        """Give each record the next number of its project, unless it names one (an import): that
        one moves the project's sequence past it when it is at or past the sequence, which never
        moves back. Naming a number or a state other than Draft takes a manager of the project's
        decision records.
        """
        defaults = self.default_get(["project_id", "state"])
        projects = [
            self.env["project.project"].browse(vals.get("project_id", defaults.get("project_id"))) for vals in vals_list
        ]
        # every record of the batch is checked before the first number is drawn
        for vals, project in zip(vals_list, projects):
            if not project:
                continue
            project._check_decision_record_key()
            project._check_may_create_decision_records()
            if (names_number(vals) or vals.get("state", defaults.get("state")) != "draft") and not (
                project._may_manage_decision_records()
            ):
                raise AccessError(
                    _(
                        "A new decision record in the project %s starts as a Draft with the project's next number:"
                        " another state or a number of your own takes someone who manages its decision records."
                        " Create a Draft instead."
                    )
                    % project.name
                )
        numbered_vals_list = []
        for vals, project in zip(vals_list, projects):
            if project and names_number(vals):
                project._reserve_decision_record_number(int(vals["number"]))
            elif project:
                vals = {**vals, "number": project._get_next_decision_record_number()}
            numbered_vals_list.append(vals)
        return numbered_vals_list

    def _check_amended_by_not_written(self, field_names):
        """The Amends link belongs to the amending record: written from the amended side, it would
        change the Amends of records the writer may not change, without writing them.
        """
        if "amended_by_ids" in field_names and not self.env.su:
            raise ValidationError(
                _(
                    "Amended By follows the Amends of other decision records and cannot be changed here. Change"
                    " the Amends of the amending record instead."
                )
            )

    def _check_not_final(self):
        final_states = set(self.mapped("state")) & set(FINAL_STATES)
        if "superseded" in final_states:
            raise ValidationError(_("A superseded decision record cannot be changed. Create a new record instead."))
        if "retired" in final_states:
            raise ValidationError(_("A retired decision record cannot be changed. Create a new record instead."))

    def _check_fixed_fields(self, vals):
        if "project_id" in vals and any(record.project_id.id != vals["project_id"] for record in self):
            raise ValidationError(
                _("A decision record stays in its project. Create a new record in the other project instead.")
            )
        if "number" in vals and any(record.number != vals["number"] for record in self):
            raise ValidationError(_("The number of a decision record cannot be changed. Create a new record instead."))

    def _check_state_moves(self, vals):
        if "state" not in vals:
            return
        state_labels = dict(self._fields["state"]._description_selection(self.env))
        for record in self:
            if record.state != vals["state"] and vals["state"] not in STATE_MOVES.get(record.state, ()):
                raise ValidationError(
                    _(
                        "%(record)s cannot move from %(former)s to %(new)s: a decision record moves only from Draft"
                        " to Accepted, then from Accepted to Superseded or Retired."
                    )
                    % {
                        "record": record.display_name,
                        "former": state_labels[record.state],
                        "new": state_labels.get(vals["state"], vals["state"]),
                    }
                )

    def _check_managed_change(self, vals):
        for record in self:
            is_moving = "state" in vals and vals["state"] != record.state
            if not (is_moving or record.state == "accepted") or record.project_id._may_manage_decision_records():
                continue
            if is_moving:
                raise AccessError(
                    _(
                        "Accepting, superseding or retiring %(record)s takes someone who manages the decision"
                        " records of the project %(project)s. Ask them to change its state."
                    )
                    % {"record": record.display_name, "project": record.project_id.name}
                )
            raise AccessError(
                _(
                    "%(record)s is Accepted: changing it takes someone who manages the decision records of the"
                    " project %(project)s. Ask them to make the change, or create a new record."
                )
                % {"record": record.display_name, "project": record.project_id.name}
            )

    def _get_accepted_drafts_to_date(self, vals):
        """A Draft is accepted today, whatever date it held, unless the accepting write names one."""
        if vals.get("state") != "accepted" or vals.get("date_accepted"):
            return self.browse()
        return self.filtered(lambda record: record.state == "draft")

    def _get_former_markdowns(self, vals):
        if "body" not in vals:
            return {}
        return {record.id: record.body_markdown or "" for record in self if record.state == "accepted"}

    def _post_body_changes(self, former_markdowns):
        """Core tracks no Html field: an Accepted record notes each change of its body as a diff."""
        for record in self.filtered(lambda record: record.id in former_markdowns):
            body_diff = "\n".join(
                difflib.unified_diff(
                    former_markdowns[record.id].splitlines(),
                    (record.body_markdown or "").splitlines(),
                    fromfile=_("before"),
                    tofile=_("after"),
                    lineterm="",
                )
            )
            if body_diff:
                record.message_post(body=record._get_body_change_note(body_diff), subtype_xmlid="mail.mt_note")

    def _get_body_change_note(self, body_diff):
        heading = _("Body changed by %(user)s on %(date)s:") % {
            "user": self.env.user.name,
            "date": format_datetime(self.env, fields.Datetime.now()),
        }
        return Markup("<p>%s</p><pre>%s</pre>") % (heading, body_diff)

    def _get_not_installed_modules_message(self):
        return _("Only an installed module can be added to a decision record. Not installed: %s")
