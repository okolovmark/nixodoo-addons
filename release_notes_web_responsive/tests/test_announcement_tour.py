from odoo import Command, fields
from odoo.tests import HttpCase, new_test_user, tagged

# A given action, not the user's home: the action web_responsive closes its menu after has to be in
# before the tour opens the menu, and the home differs with the modules installed.
ACTION_URL = "/odoo/action-release_notes.release_note_action"


@tagged("post_install", "-at_install")
class TestAnnouncementInWebResponsive(HttpCase):
    def setUp(self):
        super().setUp()
        self.user = new_test_user(self.env, "rnwr_tour_user", groups="base.group_user", password="rnwr_tour_user")
        # older than the note: a note is announced only to users created before it was published
        self.env.cr.execute(
            "UPDATE res_users SET create_date = create_date - interval '1 hour' WHERE id = %s", [self.user.id]
        )
        self.user.invalidate_recordset(["create_date"])
        self.env["release.note"].search([("is_published", "=", True)])._mark_seen_by(self.user)
        self.note = self.env["release.note"].create(
            {
                "key": "TOUR-RESPONSIVE",
                "name": "Responsive tour note",
                "is_published": True,
                "published_date": fields.Datetime.now(),
                "model_ids": [Command.set(self.env["ir.model"]._get("res.partner").ids)],
            }
        )

    def test_web_responsive_menu_announces_and_skip_marks_seen(self):
        self.start_tour(ACTION_URL, "release_notes_web_responsive_tour", login="rnwr_tour_user")
        self.note.invalidate_recordset(["seen_user_ids"])
        self.assertIn(self.user, self.note.seen_user_ids)


@tagged("post_install", "-at_install")
class TestAnnouncementInWebResponsiveOnPhone(TestAnnouncementInWebResponsive):
    browser_size = "375x667"
    touch_enabled = True

    def test_web_responsive_menu_announces_and_skip_marks_seen(self):
        """The desktop tour is the parent's: on a phone the navbar shows one counter, not the sidebar's too."""
        self.start_tour(ACTION_URL, "release_notes_web_responsive_phone_tour", login="rnwr_tour_user")
