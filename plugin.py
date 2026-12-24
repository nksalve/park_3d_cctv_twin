import functools
import http.server
import os
import socketserver
import threading
import webbrowser

from qgis.PyQt.QtGui import QIcon
from qgis.PyQt.QtWidgets import QAction, QMessageBox
from qgis.core import Qgis, QgsMessageLog

from .dialog import Park3DCCTVDialog
from .exporter import export_to_3d_twin


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


class _ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


class Park3DCCTVPlugin:
    def __init__(self, iface):
        self.iface = iface
        self.plugin_dir = os.path.dirname(__file__)
        self.action = None
        self._server = None
        self._server_dir = None

    def initGui(self):
        icon_path = os.path.join(self.plugin_dir, "icon.png")
        self.action = QAction(QIcon(icon_path), "3D City and CCTV Planner", self.iface.mainWindow())
        self.action.setToolTip("Export layers to 3D Park & CCTV Twin with Tree Obstruction Analysis")
        self.action.triggered.connect(self.run)
        self.iface.addToolBarIcon(self.action)
        self.iface.addPluginToWebMenu("&3D City and CCTV Planner", self.action)

    def unload(self):
        if self.action is not None:
            self.iface.removeToolBarIcon(self.action)
            self.iface.removePluginWebMenu("&3D City and CCTV Planner", self.action)
        self._stop_server()

    def _stop_server(self):
        if self._server is not None:
            try:
                self._server.shutdown()
                self._server.server_close()
            except (OSError, RuntimeError) as exc:
                QgsMessageLog.logMessage(
                    f"Server shutdown warning: {exc}",
                    "3D City and CCTV Planner",
                    Qgis.MessageLevel.Warning,
                )
            self._server = None
            self._server_dir = None

    def _serve_and_open(self, directory):
        self._stop_server()
        handler = functools.partial(_QuietHandler, directory=directory)
        self._server = _ThreadingHTTPServer(("127.0.0.1", 0), handler)
        port = self._server.server_address[1]
        self._server_dir = directory
        t = threading.Thread(target=self._server.serve_forever, daemon=True)
        t.start()
        webbrowser.open(f"http://127.0.0.1:{port}/")

    def run(self):
        dlg = Park3DCCTVDialog(self.iface, self.iface.mainWindow())
        if not dlg.exec():
            return

        out_dir = dlg.result_out_dir
        summary = dlg.result_summary
        cfg = dlg.result_config
        if not out_dir or not summary:
            return

        sev = summary["severity"]
        cnt = summary["counts"]
        msg = (
            f"Exported {cnt['cameras']} CCTV, {cnt['trees']} Trees, {cnt['buildings']} Buildings "
            f"(UTM EPSG:{summary['utm_epsg']}) | Obstruction: {sev['Severe']} Severe, "
            f"{sev['Moderate']} Moderate, {sev['Clear']} Clear"
        )
        self.iface.messageBar().pushMessage("3D City and CCTV Planner", msg, level=Qgis.MessageLevel.Success, duration=8)

        if cfg.get("open_browser", True):
            self._serve_and_open(out_dir)
