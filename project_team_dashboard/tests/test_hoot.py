import logging
import re

import odoo.tests
from odoo.tools import file_open

from odoo.addons.web.tests import test_js

MODULE = "project_team_dashboard"


class HootSummary(logging.Handler):
    """The count of passed tests in the summary Hoot logs at the end of a run, which reports a filter
    that selects no test as a success."""

    passed_count = 0

    def emit(self, record):
        if match := re.match(r"\[HOOT\] Passed (\d+) tests", record.getMessage()):
            self.passed_count = int(match[1])


class HootCase(test_js.HOOTCommon):
    """This module's Hoot tests, in a run of this module's tests: web's own suites run only in a run
    of web's."""

    def _run_hoot(self, url):
        summary = HootSummary()
        browser_logger = self._logger.getChild("browser")
        browser_logger.addHandler(summary)
        self.addCleanup(browser_logger.removeHandler, summary)
        if not browser_logger.isEnabledFor(logging.RUNBOT):
            self.addCleanup(browser_logger.setLevel, browser_logger.level)
            browser_logger.setLevel(logging.RUNBOT)
        self.browser_js(
            f"{url}&id={self._generate_hash(f'@{MODULE}')}",
            "",
            "",
            login="admin",
            timeout=1800,
            success_signal="[HOOT] Test suite succeeded",
            error_checker=test_js.unit_test_error_checker,
        )
        self.assertGreater(summary.passed_count, 0, f"Hoot finds no test of {MODULE} under its filter")


@odoo.tests.tagged("post_install", "-at_install")
class TestHootDesktop(HootCase):
    @odoo.tests.no_retry
    def test_hoot_desktop(self):
        self._run_hoot("/web/tests?headless&loglevel=2&preset=desktop&timeout=15000")


@odoo.tests.tagged("post_install", "-at_install")
class TestHootMobile(HootCase):
    # A phone's window, as web's own mobile suite opens: the stylesheet's breakpoints read it, not the preset
    browser_size = "375x667"
    touch_enabled = True

    @odoo.tests.no_retry
    def test_hoot_mobile(self):
        self._run_hoot("/web/tests?headless&loglevel=2&preset=mobile&tag=-headless&timeout=15000")


@odoo.tests.tagged("post_install", "-at_install")
class TestGanttLibrary(odoo.tests.HttpCase):
    def test_the_vis_timeline_script_the_gantt_loads_is_served(self):
        with file_open(f"{MODULE}/static/src/gantt/vis_timeline.js") as loader:
            lib_url = re.search(r'const LIB_URL = "([^"]+)"', loader.read())[1]
        response = self.url_open(lib_url)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.content)
