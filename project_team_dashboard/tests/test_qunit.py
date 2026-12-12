import logging
import re
from unittest.mock import patch

from odoo.tests import HttpCase, tagged
from odoo.tests.common import ChromeBrowser
from odoo.tools import file_open

from odoo.addons.web.tests.test_js import qunit_error_checker

MODULE = "project_team_dashboard"
# The suites read stored UTC datetimes on luxon's clock, which Odoo 17's tests set an hour ahead of UTC, and
# vis-timeline draws them on the browser's: Brussels is an hour ahead in the November of the suites.
BROWSER_TIME_ZONE = "Europe/Brussels"


class PassedTests(logging.Handler):
    """The tests of this module's QUnit suites the browser reports as passed: a filter that selects no test
    reports a success too."""

    passed_count = 0

    def emit(self, record):
        if match := re.match(rf'"{MODULE}: .+" passed (\d+) tests\.$', record.getMessage()):
            self.passed_count += int(match[1])


class QunitCase(HttpCase):
    url = ""

    def setUp(self):
        super().setUp()
        banner = self.env.ref("web.neutralize_banner", raise_if_not_found=False)
        if banner:
            banner.active = False

    def _run_suite(self):
        passed = PassedTests()
        browser_logger = self._logger.getChild("browser")
        browser_logger.addHandler(passed)
        self.addCleanup(browser_logger.removeHandler, passed)
        init = ChromeBrowser.__init__

        def init_in_time_zone(browser, *args, **kwargs):
            init(browser, *args, **kwargs)
            browser._websocket_request("Emulation.setTimezoneOverride", params={"timezoneId": BROWSER_TIME_ZONE})

        with patch.object(ChromeBrowser, "__init__", init_in_time_zone):
            self.browser_js(
                f"{self.url}?filter={MODULE}",
                "",
                "",
                login="admin",
                timeout=1800,
                error_checker=qunit_error_checker,
            )
        self.assertGreater(passed.passed_count, 0, f"QUnit finds no test of {MODULE} under its filter")


@tagged("post_install", "-at_install")
class TestDesktopQunit(QunitCase):
    url = "/web/tests"

    def test_desktop_suite(self):
        self._run_suite()


@tagged("post_install", "-at_install")
class TestMobileQunit(QunitCase):
    url = "/web/tests/mobile"
    browser_size = "375x667"
    touch_enabled = True

    def test_mobile_suite(self):
        self._run_suite()


@tagged("post_install", "-at_install")
class TestGanttLibrary(HttpCase):
    def test_the_vis_timeline_script_the_gantt_loads_is_served(self):
        with file_open(f"{MODULE}/static/src/gantt/vis_timeline.js") as loader:
            lib_url = re.search(r'const LIB_URL = "([^"]+)"', loader.read())[1]
        response = self.url_open(lib_url)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.content)
