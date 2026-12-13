from odoo import http
from odoo.http import request


class BundleRefreshNoticeController(http.Controller):
    @http.route("/web_bundle_refresh_notice/versions", type="jsonrpc", auth="user", readonly=True)
    def get_bundle_versions(self):
        """The bundle versions a web client page rendered now carries as its baseline (`session.bundle_versions`)."""
        return request.env["ir.http"]._get_bundle_versions()
