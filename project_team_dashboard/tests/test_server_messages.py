import base64
import io
from datetime import timedelta
from unittest.mock import patch

import openpyxl

from odoo import Command, fields
from odoo.tests import tagged
from odoo.tools.translate import code_translations

from odoo.addons.project_team_dashboard.models.res_users import GANTT_COLUMN_KEYS

from .common import TeamDashboardCommon

EVERY_CHART_COLUMN = ("priority",) + GANTT_COLUMN_KEYS
FRENCH = {
    "Project not found": "Projet introuvable",
    "Unassigned": "Non assigné",
    "No projects selected": "Aucun projet sélectionné",
    "No tasks with planned dates": "Aucune tâche planifiée",
    "Gantt Chart": "Diagramme de Gantt",
    "Key": "Clé",
    "Task": "Tâche",
    "Project": "Projet",
    "Parent": "Parent",
    "Priority": "Priorité",
    "Assignees": "Responsables",
    "Start": "Début",
    "End": "Fin",
    "Estimate h": "Estimé h",
    "Spent h": "Passé h",
    "Progress": "Avancement",
    "Stage": "Étape",
    "Size": "Taille",
    "Task Type": "Type de tâche",
    "Tags": "Étiquettes",
    "Baseline Start": "Début de référence",
    "Baseline End": "Fin de référence",
    "User not found": "Utilisateur introuvable",
    "No employee record found for this user": "Aucun employé pour cet utilisateur",
    "Department not found": "Département introuvable",
    "No employee record found for this user in the selected companies": "Aucun employé dans les sociétés choisies",
    "Department not in the selected companies": "Département hors des sociétés choisies",
}


@tagged("post_install", "-at_install")
class TestServerMessagesTranslated(TeamDashboardCommon):
    """The messages and labels the server sends to the screen are in the user's language."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.env["res.lang"]._activate_lang("fr_FR")
        cls.startClassPatcher(
            patch.dict(code_translations.python_translations, {("project_team_dashboard", "fr_FR"): FRENCH})
        )
        cls.Project = cls.env["project.project"].with_context(lang="fr_FR")
        now = fields.Datetime.now()
        cls.task = cls.env["project.task"].create(
            {
                "name": "Nobody's task",
                "project_id": cls.project.id,
                "stage_id": cls.stage_backlog.id,
                "user_ids": [Command.set([])],
                "planned_date_start": now,
                "planned_date_end": now + timedelta(days=2),
            }
        )

    def test_dashboard_errors_and_the_unassigned_card(self):
        with self.subTest(case="unknown project"):
            self.assertEqual(self.Project.get_team_dashboard_data(999999)["error"], "Projet introuvable")
        with self.subTest(case="unassigned card"):
            members = self.Project.get_team_dashboard_data(self.project.id)["members"]
            self.assertEqual(next(m for m in members if m["user_id"] is False)["user_name"], "Non assigné")
        with self.subTest(case="unknown manager"):
            self.assertEqual(self.Project.get_team_dashboard_by_manager(999999)["error"], "Utilisateur introuvable")
        with self.subTest(case="manager without employee"):
            no_employee = self.env["res.users"].create({"name": "No Employee", "login": "no_employee_fr"})
            self.assertEqual(
                self.Project.get_team_dashboard_by_manager(no_employee.id)["error"],
                "Aucun employé pour cet utilisateur",
            )
        with self.subTest(case="unknown department"):
            self.assertEqual(self.Project.get_team_dashboard_by_department(999999)["error"], "Département introuvable")

    def test_messages_about_a_team_in_a_company_the_user_may_select(self):
        company_b = self.env["res.company"].create({"name": "Company B"})
        approver = self.env["res.users"].create(
            {
                "name": "Approver in A and B",
                "login": "approver_a_b_fr",
                "group_ids": [
                    Command.set(
                        (
                            self.env.ref("project.group_project_user")
                            | self.env.ref("hr_timesheet.group_hr_timesheet_approver")
                        ).ids
                    )
                ],
                "company_ids": [Command.set((self.env.company | company_b).ids)],
            }
        )
        user_b = self.env["res.users"].create(
            {
                "name": "Manager in B",
                "login": "manager_b_fr",
                "company_id": company_b.id,
                "company_ids": [Command.set(company_b.ids)],
            }
        )
        department_b = self.env["hr.department"].create({"name": "Department in B", "company_id": company_b.id})
        self.env["hr.employee"].create({"name": "Manager in B", "user_id": user_b.id, "company_id": company_b.id})
        Project = self.Project.with_user(approver).with_context(allowed_company_ids=self.env.company.ids)
        self.assertEqual(
            Project.get_team_dashboard_by_manager(user_b.id)["error"], "Aucun employé dans les sociétés choisies"
        )
        self.assertEqual(
            Project.get_team_dashboard_by_department(department_b.id)["error"],
            "Département hors des sociétés choisies",
        )

    def _export(self, project_ids, rows):
        days = [{"start_day": day, "label": day[-2:], "group": "novembre 2026"} for day in ("2026-11-16", "2026-11-17")]
        options = {"scale": "day", "columns": days, "chart_columns": list(EVERY_CHART_COLUMN), "show_baseline": True}
        return self.Project.export_gantt_excel(project_ids, rows, options)

    def _export_sheet(self):
        row = {"kind": "task", "task_id": self.task.id, "start_day": "2026-11-16", "end_day": "2026-11-17"}
        result = self._export([self.project.id], [row])
        return openpyxl.load_workbook(io.BytesIO(base64.b64decode(result["data"]))).active

    def test_export_errors_sheet_and_column_titles(self):
        self.assertEqual(self._export([], [])["error"], "Aucun projet sélectionné")
        self.assertEqual(self._export([self.project.id], [])["error"], "Aucune tâche planifiée")
        sheet = self._export_sheet()
        self.assertEqual(sheet.title, "Diagramme de Gantt")
        self.assertEqual(
            [cell.value for cell in sheet[1]][:17],
            [
                "Clé",
                "Tâche",
                "Projet",
                "Parent",
                "Priorité",
                "Responsables",
                "Début",
                "Fin",
                "Estimé h",
                "Passé h",
                "Avancement",
                "Étape",
                "Taille",
                "Type de tâche",
                "Étiquettes",
                "Début de référence",
                "Fin de référence",
            ],
        )

    def test_a_sheet_title_too_long_or_with_characters_excel_refuses_is_cut_to_one_it_takes(self):
        """Odoo's patched `add_worksheet` (odoo/_monkeypatches/xlsxwriter.py) makes the translated title fit,
        but for an apostrophe at either end."""
        for translation, sheet_title in (
            ("Diagramme de Gantt des tâches planifiées du projet", "Diagramme de Gantt des tâches p"),
            ("Gantt: [tâches] / jalons *?\\", "Gantt tâches  jalons "),
            ("'Gantt' des jalons'", "Gantt' des jalons"),
            ("Gantt des tâches de l'équipe d'achat", "Gantt des tâches de l'équipe d"),
            ("'*'", "Gantt Chart"),
        ):
            with (
                self.subTest(translation=translation),
                patch.dict(
                    code_translations.python_translations,
                    {("project_team_dashboard", "fr_FR"): {**FRENCH, "Gantt Chart": translation}},
                ),
            ):
                self.assertEqual(self._export_sheet().title, sheet_title)
