import os
import tempfile

from qgis.PyQt.QtCore import Qt
from qgis.PyQt.QtWidgets import (
    QApplication,
    QCheckBox,
    QComboBox,
    QCompleter,
    QDialog,
    QDoubleSpinBox,
    QFileDialog,
    QFormLayout,
    QGroupBox,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QMessageBox,
    QProgressBar,
    QPushButton,
    QScrollArea,
    QTabWidget,
    QTextBrowser,
    QVBoxLayout,
    QWidget,
)
from qgis.core import QgsProject, QgsRasterLayer, QgsWkbTypes

try:
    _MATCH_CONTAINS = Qt.MatchFlag.MatchContains
    _CASE_INSENSITIVE = Qt.CaseSensitivity.CaseInsensitive
    _POPUP_COMPLETION = QCompleter.CompletionMode.PopupCompletion
    _NO_INSERT = QComboBox.InsertPolicy.NoInsert
except AttributeError:
    _MATCH_CONTAINS = Qt.MatchContains
    _CASE_INSENSITIVE = Qt.CaseInsensitive
    _POPUP_COMPLETION = QCompleter.PopupCompletion
    _NO_INSERT = QComboBox.NoInsert


DIALOG_STYLE = """
QDialog {
    background-color: #f8fafc;
    color: #0f172a;
    font-family: "Segoe UI", Arial, sans-serif;
    font-size: 13px;
}
QLabel#HeaderTitle {
    font-size: 18px;
    font-weight: 700;
    color: #0f172a;
}
QLabel#HeaderSub {
    font-size: 12px;
    color: #475569;
}
QTabWidget::pane {
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    background: #ffffff;
    padding: 6px;
}
QTabBar::tab {
    background: #e2e8f0;
    color: #334155;
    padding: 9px 16px;
    margin-right: 4px;
    border-top-left-radius: 7px;
    border-top-right-radius: 7px;
    font-size: 13px;
    font-weight: 600;
}
QTabBar::tab:selected {
    background: #0284c7;
    color: #ffffff;
}
QGroupBox {
    font-size: 14px;
    font-weight: 700;
    color: #1e293b;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    margin-top: 14px;
    padding: 16px 12px 12px 12px;
    background-color: #ffffff;
}
QGroupBox::title {
    subcontrol-origin: margin;
    left: 12px;
    padding: 0 6px;
    color: #0369a1;
}
QLabel {
    font-size: 13px;
    color: #1e293b;
}
QComboBox, QLineEdit, QDoubleSpinBox {
    font-size: 13px;
    padding: 6px 10px;
    min-height: 22px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #ffffff;
    color: #0f172a;
}
QComboBox:focus, QLineEdit:focus, QDoubleSpinBox:focus {
    border: 1.5px solid #0284c7;
}
QCheckBox {
    font-size: 13px;
    color: #1e293b;
    spacing: 8px;
}
QPushButton {
    font-size: 13px;
    font-weight: 600;
    padding: 8px 16px;
    border-radius: 6px;
    border: 1px solid #cbd5e1;
    background: #ffffff;
    color: #1e293b;
}
QPushButton:hover {
    background: #f1f5f9;
}
QPushButton#PrimaryBtn {
    background: #0284c7;
    color: #ffffff;
    border: none;
    padding: 9px 22px;
}
QPushButton#PrimaryBtn:hover {
    background: #0369a1;
}
QProgressBar {
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    text-align: center;
    background: #e2e8f0;
    color: #0f172a;
    font-weight: 600;
    min-height: 22px;
}
QProgressBar::chunk {
    background-color: #0284c7;
    border-radius: 5px;
}
"""


def make_searchable(combo):
    combo.setEditable(True)
    combo.setInsertPolicy(_NO_INSERT)
    comp = combo.completer()
    if comp is not None:
        comp.setCompletionMode(_POPUP_COMPLETION)
        comp.setFilterMode(_MATCH_CONTAINS)
        comp.setCaseSensitivity(_CASE_INSENSITIVE)
    return combo


class SearchableLayerCombo(QComboBox):
    def __init__(self, geom_type=None, allow_raster=False, parent=None):
        super().__init__(parent)
        self.geom_type = geom_type
        self.allow_raster = allow_raster
        make_searchable(self)
        self.reload()

    def reload(self):
        self.clear()
        self.addItem("<None>", None)
        for lyr in QgsProject.instance().mapLayers().values():
            if self.allow_raster:
                if isinstance(lyr, QgsRasterLayer):
                    self.addItem(f"{lyr.name()} (Raster)", lyr.id())
                continue
            if not hasattr(lyr, "geometryType"):
                continue
            if self.geom_type is None or lyr.geometryType() == self.geom_type:
                self.addItem(f"{lyr.name()} ({lyr.featureCount()})", lyr.id())

    def currentLayer(self):
        idx = self.currentIndex()
        if idx < 0:
            return None
        lid = self.itemData(idx)
        return QgsProject.instance().mapLayer(lid) if lid else None

    def setLayer(self, layer):
        if layer is None:
            self.setCurrentIndex(0)
            return
        idx = self.findData(layer.id())
        if idx >= 0:
            self.setCurrentIndex(idx)


class SearchableFieldCombo(QComboBox):
    def __init__(self, parent=None):
        super().__init__(parent)
        make_searchable(self)
        self.addItem("<None>")

    def populate(self, layer, candidates):
        self.clear()
        self.addItem("<None>")
        if layer is None:
            return
        fields = [f.name() for f in layer.fields()]
        self.addItems(fields)
        for cand in candidates:
            for fn in fields:
                if cand in fn.lower():
                    self.setCurrentText(fn)
                    return


GUIDE_HTML = """
<div style="font-family:Segoe UI,Arial,sans-serif; font-size:13px; color:#0f172a;">
<h2 style="color:#0369a1; margin-top:4px;">3D City Master Schema — Data &amp; Attribute Guide</h2>
<p>Every layer can be in <b>any CRS</b> (auto-reprojected to local UTM meters). Select a <b>DTM Raster</b> to sample ground elevation automatically. All dropdowns are searchable—just type to filter.</p>
<table border="1" cellspacing="0" cellpadding="7" width="100%" style="border-collapse:collapse; font-size:12px; border-color:#cbd5e1;">
<tr style="background:#0369a1; color:#ffffff;">
  <th>Asset Category</th><th>Geometry</th><th>Attributes</th><th>3D Purpose</th>
</tr>
<tr><td><b>1. CCTV &amp; Security</b></td><td>PointZ</td><td><code>cam_id</code>, <code>cam_type</code> (bullet/dome/ptz/anpr/360), <code>mount_height</code>, <code>azimuth</code>, <code>tilt_angle</code>, <code>h_fov</code>, <code>v_fov</code>, <code>max_range</code></td><td>3D camera models, FOV cones, Camera POV &amp; obstruction</td></tr>
<tr><td><b>2. Vegetation &amp; Trees</b></td><td>PointZ</td><td><code>tree_species</code> (deciduous/palm/conifer), <code>tree_height</code>, <code>canopy_width</code>, <code>trunk_height</code></td><td>3D trees, shadows &amp; CCTV line-of-sight blocking</td></tr>
<tr><td><b>3. Buildings &amp; Structures</b></td><td>Polygon</td><td><code>bldg_id</code>, <code>base_elev</code>, <code>height</code>, <code>floors</code> (×3.2m), <code>roof_type</code> (flat/gabled/hipped), <code>roof_height</code>, <code>bldg_use</code></td><td>3D extrusion, pitched roofs &amp; occupancy colors</td></tr>
<tr><td><b>4. Terrain &amp; Relief</b></td><td>Raster (GeoTIFF)</td><td>DTM (Bare Earth)</td><td>Samples real ground Z for all city assets</td></tr>
<tr><td><b>5. Parks &amp; Water Bodies</b></td><td>PolygonZ</td><td><code>Name</code> (parks), <code>water_type</code>, <code>surface_elev</code>, <code>depth</code></td><td>Extruded green parks &amp; reflective water</td></tr>
<tr><td><b>6. Transportation</b></td><td>PolylineZ</td><td><code>road_class</code> (highway/street/rail), <code>width</code>, <code>lanes</code>, <code>z_level</code> (-1/0/1), <code>deck_height</code></td><td>Roads, rail tracks, tunnels &amp; elevated bridges</td></tr>
<tr><td><b>7. Street Lighting</b></td><td>PointZ</td><td><code>pole_id</code>, <code>pole_type</code>, <code>pole_height</code>, <code>azimuth</code>, <code>arm_length</code>, <code>beam_angle</code>, <code>throw_radius</code>, <code>wattage_kelvin</code></td><td>Light poles &amp; night-mode illumination</td></tr>
<tr><td><b>8. City Furniture</b></td><td>PointZ</td><td><code>furniture_type</code> (signal/bus_stop/ev_charger/bench), <code>height</code>, <code>rotation_z</code>, <code>scale_factor</code></td><td>Traffic signals, bus shelters, EV chargers &amp; benches</td></tr>
<tr><td><b>9. Utilities &amp; Energy</b></td><td>PointZ / PolylineZ</td><td><code>utility_type</code> (pylon/wire/pipe), <code>z_offset</code> (+15m/-1.5m), <code>diameter</code>, <code>material</code></td><td>Overhead power lines &amp; underground pipes</td></tr>
</table>
</div>
"""


class Park3DCCTVDialog(QDialog):
    def __init__(self, iface=None, parent=None):
        super().__init__(parent)
        self.iface = iface
        self.plugin_dir = os.path.dirname(__file__)
        self.result_out_dir = None
        self.result_summary = None
        self.setWindowTitle("3D City & Park Twin Builder")
        self.setMinimumWidth(720)
        self.setMinimumHeight(750)
        self.setStyleSheet(DIALOG_STYLE)
        self._build_ui()
        self._auto_select_layers()

    def _wrap_scroll(self, widget):
        sc = QScrollArea()
        sc.setWidgetResizable(True)
        sc.setFrameShape(QScrollArea.Shape.NoFrame if hasattr(QScrollArea, "Shape") else QScrollArea.NoFrame)
        sc.setWidget(widget)
        return sc

    def _new_form(self, title):
        grp = QGroupBox(title)
        form = QFormLayout(grp)
        form.setLabelAlignment(Qt.AlignmentFlag.AlignRight if hasattr(Qt, "AlignmentFlag") else Qt.AlignRight)
        form.setVerticalSpacing(10)
        form.setHorizontalSpacing(14)
        return grp, form

    def _build_ui(self):
        layout = QVBoxLayout(self)
        layout.setSpacing(12)
        layout.setContentsMargins(16, 14, 16, 14)

        # Header
        hdr = QLabel("3D City & Park Twin Builder")
        hdr.setObjectName("HeaderTitle")
        sub = QLabel("Select your QGIS layers and map attributes individually. Type inside any dropdown to search.")
        sub.setObjectName("HeaderSub")
        layout.addWidget(hdr)
        layout.addWidget(sub)

        tabs = QTabWidget()

        # --- TAB 1: CCTV & Trees ---
        t1 = QWidget()
        l1 = QVBoxLayout(t1)
        g_c, fc = self._new_form("CCTV & Security (PointZ)")
        self.cb_cctv = SearchableLayerCombo(QgsWkbTypes.PointGeometry)
        self.f_no = SearchableFieldCombo()
        self.f_type = SearchableFieldCombo()
        self.f_mh = SearchableFieldCombo()
        self.f_bearing = SearchableFieldCombo()
        self.f_tilt = SearchableFieldCombo()
        self.f_fov = SearchableFieldCombo()
        self.sp_fov = QDoubleSpinBox()
        self.sp_fov.setRange(10, 360)
        self.sp_fov.setValue(110)
        self.sp_fov.setSuffix(" °")
        self.f_vfov = SearchableFieldCombo()
        self.f_range = SearchableFieldCombo()
        self.sp_range = QDoubleSpinBox()
        self.sp_range.setRange(5, 300)
        self.sp_range.setValue(30)
        self.sp_range.setSuffix(" m")
        self.f_park = SearchableFieldCombo()

        fc.addRow("CCTV Layer (Point):", self.cb_cctv)
        fc.addRow("Camera ID (cam_id):", self.f_no)
        fc.addRow("Camera Type (bullet / dome / ptz / 360):", self.f_type)
        fc.addRow("Mount Height (mount_height):", self.f_mh)
        fc.addRow("Azimuth / Bearing (°):", self.f_bearing)
        fc.addRow("Tilt Angle (°):", self.f_tilt)
        fc.addRow("Horizontal FOV Field (h_fov):", self.f_fov)
        fc.addRow("Default Horizontal FOV (if empty):", self.sp_fov)
        fc.addRow("Vertical FOV Field (v_fov):", self.f_vfov)
        fc.addRow("Max Range Field (max_range):", self.f_range)
        fc.addRow("Default Range (if empty):", self.sp_range)
        fc.addRow("Park / Zone Name Field:", self.f_park)
        l1.addWidget(g_c)

        g_t, ft = self._new_form("Vegetation & Trees (PointZ)")
        self.cb_trees = SearchableLayerCombo(QgsWkbTypes.PointGeometry)
        self.f_ts = SearchableFieldCombo()
        self.f_th = SearchableFieldCombo()
        self.f_tc = SearchableFieldCombo()
        self.f_tt = SearchableFieldCombo()
        self.sp_canopy = QDoubleSpinBox()
        self.sp_canopy.setRange(0.5, 15.0)
        self.sp_canopy.setSingleStep(0.5)
        self.sp_canopy.setValue(2.5)
        self.sp_canopy.setSuffix(" m")

        ft.addRow("Trees Layer (Point):", self.cb_trees)
        ft.addRow("Tree Species (tree_species):", self.f_ts)
        ft.addRow("Tree Height (tree_height):", self.f_th)
        ft.addRow("Canopy Width (canopy_width):", self.f_tc)
        ft.addRow("Trunk Clearance (trunk_height):", self.f_tt)
        ft.addRow("Default Canopy Radius (Obstruction):", self.sp_canopy)
        l1.addWidget(g_t)
        l1.addStretch()
        tabs.addTab(self._wrap_scroll(t1), "1. CCTV & Trees")

        # --- TAB 2: Terrain, Buildings, Parks & Water ---
        t2 = QWidget()
        l2 = QVBoxLayout(t2)
        g_d, fd = self._new_form("Terrain & Relief (Raster GeoTIFF)")
        self.cb_dtm = SearchableLayerCombo(allow_raster=True)
        fd.addRow("DTM Bare Earth Raster:", self.cb_dtm)
        l2.addWidget(g_d)

        g_b, fb = self._new_form("Buildings & Structures (Polygon)")
        self.cb_bldg = SearchableLayerCombo(QgsWkbTypes.PolygonGeometry)
        self.f_bid = SearchableFieldCombo()
        self.f_bn = SearchableFieldCombo()
        self.f_be = SearchableFieldCombo()
        self.f_bh = SearchableFieldCombo()
        self.sp_bh = QDoubleSpinBox()
        self.sp_bh.setRange(2, 500)
        self.sp_bh.setValue(12)
        self.sp_bh.setSuffix(" m")
        self.f_bf = SearchableFieldCombo()
        self.f_rt = SearchableFieldCombo()
        self.f_rh = SearchableFieldCombo()
        self.f_bu = SearchableFieldCombo()
        self.f_bc = SearchableFieldCombo()

        fb.addRow("Buildings Layer (Polygon):", self.cb_bldg)
        fb.addRow("Building ID (bldg_id):", self.f_bid)
        fb.addRow("Building Name:", self.f_bn)
        fb.addRow("Base Elevation (base_elev):", self.f_be)
        fb.addRow("Building Height (height):", self.f_bh)
        fb.addRow("Default Height (if empty):", self.sp_bh)
        fb.addRow("Floors (fallback × 3.2m):", self.f_bf)
        fb.addRow("Roof Type (flat / gabled / hipped):", self.f_rt)
        fb.addRow("Roof Height (roof_height):", self.f_rh)
        fb.addRow("Building Use (bldg_use):", self.f_bu)
        fb.addRow("Custom Color (#hex):", self.f_bc)
        l2.addWidget(g_b)

        g_p, fp = self._new_form("Parks / Boundaries (Polygon)")
        self.cb_parks = SearchableLayerCombo(QgsWkbTypes.PolygonGeometry)
        self.f_park_name = SearchableFieldCombo()
        fp.addRow("Parks / Boundary Layer:", self.cb_parks)
        fp.addRow("Park / Area Name Field:", self.f_park_name)
        l2.addWidget(g_p)

        g_w, fw = self._new_form("Water Bodies (PolygonZ)")
        self.cb_water = SearchableLayerCombo(QgsWkbTypes.PolygonGeometry)
        self.f_wn = SearchableFieldCombo()
        self.f_wt = SearchableFieldCombo()
        self.f_ws = SearchableFieldCombo()
        self.f_wd = SearchableFieldCombo()
        fw.addRow("Water Bodies Layer:", self.cb_water)
        fw.addRow("Water Name:", self.f_wn)
        fw.addRow("Water Type (river / lake / canal):", self.f_wt)
        fw.addRow("Surface Elevation (surface_elev):", self.f_ws)
        fw.addRow("Depth (depth):", self.f_wd)
        l2.addWidget(g_w)
        l2.addStretch()
        tabs.addTab(self._wrap_scroll(t2), "2. Terrain, Buildings & Water")

        # --- TAB 3: Transportation, Lighting, Furniture & Utilities ---
        t3 = QWidget()
        l3 = QVBoxLayout(t3)
        g_r, fr = self._new_form("Transportation — Roads, Bridges & Rail (PolylineZ)")
        self.cb_roads = SearchableLayerCombo(QgsWkbTypes.LineGeometry)
        self.f_rn = SearchableFieldCombo()
        self.f_rc = SearchableFieldCombo()
        self.f_rw = SearchableFieldCombo()
        self.sp_rw = QDoubleSpinBox()
        self.sp_rw.setRange(1, 80)
        self.sp_rw.setValue(7)
        self.sp_rw.setSuffix(" m")
        self.f_rl = SearchableFieldCombo()
        self.f_rz = SearchableFieldCombo()
        self.f_rd = SearchableFieldCombo()
        self.cb_bridges = SearchableLayerCombo(QgsWkbTypes.LineGeometry)
        self.f_bre = SearchableFieldCombo()
        self.f_brw = SearchableFieldCombo()
        self.cb_walls = SearchableLayerCombo(QgsWkbTypes.LineGeometry)
        self.f_wh = SearchableFieldCombo()

        fr.addRow("Roads / Rail Layer (Line):", self.cb_roads)
        fr.addRow("Road Name:", self.f_rn)
        fr.addRow("Road Class (highway / street / rail):", self.f_rc)
        fr.addRow("Width Field (width):", self.f_rw)
        fr.addRow("Default Width (if empty):", self.sp_rw)
        fr.addRow("Lanes Field (lanes):", self.f_rl)
        fr.addRow("Z-Level (-1 tunnel, 0 ground, 1 bridge):", self.f_rz)
        fr.addRow("Deck Height (deck_height):", self.f_rd)
        fr.addRow("Separate Bridges Layer (Line):", self.cb_bridges)
        fr.addRow("Bridge Elevation Field:", self.f_bre)
        fr.addRow("Bridge Width Field:", self.f_brw)
        fr.addRow("Boundary Walls Layer (Line):", self.cb_walls)
        fr.addRow("Wall Height Field (height):", self.f_wh)
        l3.addWidget(g_r)

        g_lt, flt = self._new_form("Street Lighting & Gates (PointZ)")
        self.cb_poles = SearchableLayerCombo(QgsWkbTypes.PointGeometry)
        self.f_pid = SearchableFieldCombo()
        self.f_pt = SearchableFieldCombo()
        self.f_ph = SearchableFieldCombo()
        self.f_pa = SearchableFieldCombo()
        self.f_pal = SearchableFieldCombo()
        self.f_pba = SearchableFieldCombo()
        self.f_ptr = SearchableFieldCombo()
        self.f_pwk = SearchableFieldCombo()
        self.cb_gates = SearchableLayerCombo(QgsWkbTypes.PointGeometry)

        flt.addRow("Light Poles Layer (Point):", self.cb_poles)
        flt.addRow("Pole ID (pole_id):", self.f_pid)
        flt.addRow("Pole Type (pole_type):", self.f_pt)
        flt.addRow("Pole Height (pole_height):", self.f_ph)
        flt.addRow("Azimuth (°):", self.f_pa)
        flt.addRow("Arm Length (arm_length):", self.f_pal)
        flt.addRow("Beam Angle (beam_angle):", self.f_pba)
        flt.addRow("Throw Radius (throw_radius):", self.f_ptr)
        flt.addRow("Wattage / Kelvin:", self.f_pwk)
        flt.addRow("Gates Layer (Point):", self.cb_gates)
        l3.addWidget(g_lt)

        g_f, ff = self._new_form("City Furniture & Traffic (PointZ)")
        self.cb_furn = SearchableLayerCombo(QgsWkbTypes.PointGeometry)
        self.f_fn = SearchableFieldCombo()
        self.f_ft = SearchableFieldCombo()
        self.f_fh = SearchableFieldCombo()
        self.f_fb = SearchableFieldCombo()
        self.f_fs = SearchableFieldCombo()

        ff.addRow("City Furniture Layer (Point):", self.cb_furn)
        ff.addRow("Asset Name:", self.f_fn)
        ff.addRow("Furniture Type (signal / bus / ev / bench):", self.f_ft)
        ff.addRow("Height (height):", self.f_fh)
        ff.addRow("Rotation Z / Bearing (°):", self.f_fb)
        ff.addRow("Scale Factor (scale_factor):", self.f_fs)
        l3.addWidget(g_f)

        g_u, fu = self._new_form("Utilities & Energy (PointZ / PolylineZ)")
        self.cb_util = SearchableLayerCombo(None)
        self.f_ut = SearchableFieldCombo()
        self.f_uz = SearchableFieldCombo()
        self.f_ud = SearchableFieldCombo()
        self.f_um = SearchableFieldCombo()

        fu.addRow("Utilities Layer (Point / Line):", self.cb_util)
        fu.addRow("Utility Type (pylon / wire / pipe):", self.f_ut)
        fu.addRow("Z Offset (+15m wire, -1.5m pipe):", self.f_uz)
        fu.addRow("Diameter (diameter):", self.f_ud)
        fu.addRow("Material (material):", self.f_um)
        l3.addWidget(g_u)
        l3.addStretch()
        tabs.addTab(self._wrap_scroll(t3), "3. Roads, Lights & Utilities")

        # --- TAB 4: Master Schema Guide ---
        t4 = QWidget()
        l4 = QVBoxLayout(t4)
        guide = QTextBrowser()
        guide.setHtml(GUIDE_HTML)
        l4.addWidget(guide)
        tabs.addTab(t4, "4. Schema Guide")

        layout.addWidget(tabs, 1)

        # Output & Base Map footer
        g_out, fo = self._new_form("Output & Launch Settings")
        self.cb_basemap = make_searchable(QComboBox())
        self.cb_basemap.addItem("Satellite (Esri World Imagery)", "satellite")
        self.cb_basemap.addItem("Street Map (OpenStreetMap)", "street")
        self.cb_basemap.addItem("Dark Map (CartoDB Dark)", "dark")
        self.cb_basemap.addItem("Grid Only (Offline)", "none")
        fo.addRow("Default Base Map:", self.cb_basemap)

        out_row = QHBoxLayout()
        self.txt_out = QLineEdit(os.path.join(tempfile.gettempdir(), "qgis_city_3d_twin"))
        btn_browse = QPushButton("Browse...")
        btn_browse.clicked.connect(self._browse_out)
        out_row.addWidget(self.txt_out)
        out_row.addWidget(btn_browse)
        fo.addRow("Output Folder:", out_row)

        self.chk_extent = QCheckBox("Export current zoomed map extent only (Fast & Lightweight)")
        self.chk_extent.setChecked(True)
        self.chk_qgis_layer = QCheckBox("Add 'CCTV Tree Obstruction' analysis layer to QGIS")
        self.chk_qgis_layer.setChecked(True)
        self.chk_open_browser = QCheckBox("Launch 3D Twin in web browser after export")
        self.chk_open_browser.setChecked(True)
        fo.addRow("", self.chk_extent)
        fo.addRow("", self.chk_qgis_layer)
        fo.addRow("", self.chk_open_browser)
        layout.addWidget(g_out)

        # Bottom Progress Bar & Status
        self.lbl_status = QLabel("Ready to build 3D scene.")
        self.lbl_status.setStyleSheet("color: #475569; font-size: 12px;")
        self.progress_bar = QProgressBar()
        self.progress_bar.setRange(0, 100)
        self.progress_bar.setValue(0)
        self.progress_bar.setVisible(False)
        self.lbl_status.setVisible(False)
        layout.addWidget(self.lbl_status)
        layout.addWidget(self.progress_bar)

        btn_row = QHBoxLayout()
        btn_row.addStretch()
        self.btn_cancel = QPushButton("Cancel")
        self.btn_cancel.clicked.connect(self.reject)
        self.btn_run = QPushButton("Build 3D City Twin & Analyze")
        self.btn_run.setObjectName("PrimaryBtn")
        self.btn_run.setDefault(True)
        self.btn_run.clicked.connect(self._on_run_clicked)
        btn_row.addWidget(self.btn_cancel)
        btn_row.addWidget(self.btn_run)
        layout.addLayout(btn_row)

        # Signals
        self.cb_cctv.currentIndexChanged.connect(self._refresh_cctv)
        self.cb_trees.currentIndexChanged.connect(self._refresh_trees)
        self.cb_parks.currentIndexChanged.connect(self._refresh_parks)
        self.cb_water.currentIndexChanged.connect(self._refresh_water)
        self.cb_bldg.currentIndexChanged.connect(self._refresh_bldg)
        self.cb_roads.currentIndexChanged.connect(self._refresh_roads)
        self.cb_bridges.currentIndexChanged.connect(self._refresh_bridges)
        self.cb_walls.currentIndexChanged.connect(self._refresh_walls)
        self.cb_poles.currentIndexChanged.connect(self._refresh_poles)
        self.cb_furn.currentIndexChanged.connect(self._refresh_furn)
        self.cb_util.currentIndexChanged.connect(self._refresh_util)

    def _browse_out(self):
        d = QFileDialog.getExistingDirectory(self, "Select Output Folder", self.txt_out.text())
        if d:
            self.txt_out.setText(d)

    def _auto_select_layers(self):
        for lyr in QgsProject.instance().mapLayers().values():
            name = lyr.name().lower()
            if isinstance(lyr, QgsRasterLayer):
                if any(k in name for k in ("dem", "dtm", "elev", "terrain")):
                    self.cb_dtm.setLayer(lyr)
                continue
            if not hasattr(lyr, "geometryType"):
                continue
            gt = lyr.geometryType()
            if gt == QgsWkbTypes.PolygonGeometry:
                if any(k in name for k in ("bldg", "build", "house", "struct")):
                    self.cb_bldg.setLayer(lyr)
                elif any(k in name for k in ("water", "river", "lake", "pond", "canal")):
                    self.cb_water.setLayer(lyr)
                elif any(k in name for k in ("park", "bound", "zone", "green")):
                    self.cb_parks.setLayer(lyr)
            elif gt == QgsWkbTypes.LineGeometry:
                if any(k in name for k in ("bridge", "flyover", "viaduct")):
                    self.cb_bridges.setLayer(lyr)
                elif any(k in name for k in ("wall", "fence")):
                    self.cb_walls.setLayer(lyr)
                elif any(k in name for k in ("util", "pipe", "cable", "wire", "sewer")):
                    self.cb_util.setLayer(lyr)
                elif any(k in name for k in ("road", "street", "highway", "rail", "transport")):
                    self.cb_roads.setLayer(lyr)
            elif gt == QgsWkbTypes.PointGeometry:
                if "tree" in name:
                    self.cb_trees.setLayer(lyr)
                elif any(k in name for k in ("cctv", "camera", "proposed", "bullet", "dome", "360", "ptz")):
                    if "proposed" in name or "cctv" in name or self.cb_cctv.currentLayer() is None:
                        self.cb_cctv.setLayer(lyr)
                elif "gate" in name:
                    self.cb_gates.setLayer(lyr)
                elif "pole" in name or "light" in name:
                    self.cb_poles.setLayer(lyr)
                elif any(k in name for k in ("signal", "bus", "bench", "furniture", "ev")):
                    self.cb_furn.setLayer(lyr)
                elif any(k in name for k in ("pylon", "transformer", "manhole", "util")):
                    self.cb_util.setLayer(lyr)

        for fn in (
            self._refresh_cctv, self._refresh_trees, self._refresh_parks,
            self._refresh_water, self._refresh_bldg, self._refresh_roads,
            self._refresh_bridges, self._refresh_walls, self._refresh_poles,
            self._refresh_furn, self._refresh_util,
        ):
            fn()

    def _refresh_cctv(self):
        lyr = self.cb_cctv.currentLayer()
        self.f_no.populate(lyr, ["cam_id", "camera_no", "cam_no", "sr_no", "id"])
        self.f_type.populate(lyr, ["cam_type", "type_key", "camera_typ", "type"])
        self.f_mh.populate(lyr, ["mount_height", "mount_h", "height"])
        self.f_bearing.populate(lyr, ["azimuth", "bearing", "angle", "dir"])
        self.f_tilt.populate(lyr, ["tilt_angle", "tilt", "pitch"])
        self.f_fov.populate(lyr, ["h_fov", "fov_deg", "fov"])
        self.f_vfov.populate(lyr, ["v_fov", "vfov"])
        self.f_range.populate(lyr, ["max_range", "range_m", "range"])
        self.f_park.populate(lyr, ["park_name", "park", "zone", "site"])

    def _refresh_trees(self):
        lyr = self.cb_trees.currentLayer()
        self.f_ts.populate(lyr, ["tree_species", "species", "type"])
        self.f_th.populate(lyr, ["tree_height", "height_m", "height"])
        self.f_tc.populate(lyr, ["canopy_width", "canopy", "crown"])
        self.f_tt.populate(lyr, ["trunk_height", "trunk"])

    def _refresh_parks(self):
        self.f_park_name.populate(self.cb_parks.currentLayer(), ["name", "park_name", "title"])

    def _refresh_water(self):
        lyr = self.cb_water.currentLayer()
        self.f_wn.populate(lyr, ["name", "water_name"])
        self.f_wt.populate(lyr, ["water_type", "type"])
        self.f_ws.populate(lyr, ["surface_elev", "elev", "z"])
        self.f_wd.populate(lyr, ["depth"])

    def _refresh_bldg(self):
        lyr = self.cb_bldg.currentLayer()
        self.f_bid.populate(lyr, ["bldg_id", "id"])
        self.f_be.populate(lyr, ["base_elev", "base_z", "elev"])
        self.f_bh.populate(lyr, ["height", "height_m", "ht"])
        self.f_bf.populate(lyr, ["floors", "stories", "levels"])
        self.f_rt.populate(lyr, ["roof_type", "roof"])
        self.f_rh.populate(lyr, ["roof_height", "roof_h"])
        self.f_bu.populate(lyr, ["bldg_use", "building_use", "use", "landuse"])
        self.f_bn.populate(lyr, ["name", "bldg_name"])
        self.f_bc.populate(lyr, ["color", "colour"])

    def _refresh_roads(self):
        lyr = self.cb_roads.currentLayer()
        self.f_rn.populate(lyr, ["name", "road_name", "street"])
        self.f_rc.populate(lyr, ["road_class", "class", "type"])
        self.f_rw.populate(lyr, ["width", "width_m"])
        self.f_rl.populate(lyr, ["lanes", "lane"])
        self.f_rz.populate(lyr, ["z_level", "level", "layer"])
        self.f_rd.populate(lyr, ["deck_height", "deck_h", "elev"])

    def _refresh_bridges(self):
        lyr = self.cb_bridges.currentLayer()
        self.f_bre.populate(lyr, ["deck_height", "elevation_m", "elev", "height"])
        self.f_brw.populate(lyr, ["width", "width_m"])

    def _refresh_walls(self):
        self.f_wh.populate(self.cb_walls.currentLayer(), ["height", "height_m"])

    def _refresh_poles(self):
        lyr = self.cb_poles.currentLayer()
        self.f_pid.populate(lyr, ["pole_id", "id"])
        self.f_pt.populate(lyr, ["pole_type", "type"])
        self.f_ph.populate(lyr, ["pole_height", "height"])
        self.f_pa.populate(lyr, ["azimuth", "bearing"])
        self.f_pal.populate(lyr, ["arm_length", "arm"])
        self.f_pba.populate(lyr, ["beam_angle", "beam"])
        self.f_ptr.populate(lyr, ["throw_radius", "throw", "radius"])
        self.f_pwk.populate(lyr, ["wattage_kelvin", "kelvin", "wattage"])

    def _refresh_furn(self):
        lyr = self.cb_furn.currentLayer()
        self.f_fn.populate(lyr, ["name", "label"])
        self.f_ft.populate(lyr, ["furniture_type", "type"])
        self.f_fh.populate(lyr, ["height", "height_m"])
        self.f_fb.populate(lyr, ["rotation_z", "bearing", "azimuth"])
        self.f_fs.populate(lyr, ["scale_factor", "scale"])

    def _refresh_util(self):
        lyr = self.cb_util.currentLayer()
        self.f_ut.populate(lyr, ["utility_type", "type"])
        self.f_uz.populate(lyr, ["z_offset", "offset", "depth"])
        self.f_ud.populate(lyr, ["diameter", "diam"])
        self.f_um.populate(lyr, ["material", "mat"])

    def _update_progress(self, pct, msg):
        self.progress_bar.setValue(int(pct))
        self.lbl_status.setText(msg)
        QApplication.processEvents()

    def _on_run_clicked(self):
        cfg = self.get_config()
        if not cfg["output_dir"]:
            QMessageBox.warning(self, "3D City Twin", "Please specify an output folder.")
            return

        if self.chk_extent.isChecked() and self.iface is not None:
            canvas = self.iface.mapCanvas()
            cfg["extent_rect"] = canvas.extent()
            cfg["extent_crs"] = canvas.mapSettings().destinationCrs()

        self.btn_run.setEnabled(False)
        self.btn_cancel.setEnabled(False)
        self.lbl_status.setVisible(True)
        self.progress_bar.setVisible(True)
        self._update_progress(1, "Starting 3D export...")

        try:
            from .exporter import export_to_3d_twin
            out_dir, summary = export_to_3d_twin(cfg, self.plugin_dir, progress_cb=self._update_progress)
            self.result_out_dir = out_dir
            self.result_summary = summary
            self.result_config = cfg
            self.accept()
        except Exception as exc:
            self.btn_run.setEnabled(True)
            self.btn_cancel.setEnabled(True)
            self.lbl_status.setText(f"Error: {exc}")
            QMessageBox.critical(self, "Export Error", str(exc))

    def get_config(self):
        return {
            "dtm_layer": self.cb_dtm.currentLayer(),
            "cctv_layer": self.cb_cctv.currentLayer(),
            "trees_layer": self.cb_trees.currentLayer(),
            "parks_layer": self.cb_parks.currentLayer(),
            "buildings_layer": self.cb_bldg.currentLayer(),
            "water_layer": self.cb_water.currentLayer(),
            "roads_layer": self.cb_roads.currentLayer(),
            "bridges_layer": self.cb_bridges.currentLayer(),
            "walls_layer": self.cb_walls.currentLayer(),
            "gates_layer": self.cb_gates.currentLayer(),
            "poles_layer": self.cb_poles.currentLayer(),
            "furniture_layer": self.cb_furn.currentLayer(),
            "utilities_layer": self.cb_util.currentLayer(),
            "cctv_no_field": self.f_no.currentText(),
            "cctv_type_field": self.f_type.currentText(),
            "cctv_mount_field": self.f_mh.currentText(),
            "cctv_bearing_field": self.f_bearing.currentText(),
            "cctv_tilt_field": self.f_tilt.currentText(),
            "cctv_fov_field": self.f_fov.currentText(),
            "cctv_vfov_field": self.f_vfov.currentText(),
            "cctv_range_field": self.f_range.currentText(),
            "cctv_park_field": self.f_park.currentText(),
            "tree_species_field": self.f_ts.currentText(),
            "tree_height_field": self.f_th.currentText(),
            "tree_canopy_field": self.f_tc.currentText(),
            "tree_trunk_field": self.f_tt.currentText(),
            "park_name_field": self.f_park_name.currentText(),
            "water_name_field": self.f_wn.currentText(),
            "water_type_field": self.f_wt.currentText(),
            "water_elev_field": self.f_ws.currentText(),
            "water_depth_field": self.f_wd.currentText(),
            "bldg_id_field": self.f_bid.currentText(),
            "bldg_base_elev_field": self.f_be.currentText(),
            "bldg_height_field": self.f_bh.currentText(),
            "bldg_floors_field": self.f_bf.currentText(),
            "bldg_roof_type_field": self.f_rt.currentText(),
            "bldg_roof_height_field": self.f_rh.currentText(),
            "bldg_use_field": self.f_bu.currentText(),
            "bldg_name_field": self.f_bn.currentText(),
            "bldg_color_field": self.f_bc.currentText(),
            "default_bldg_height": self.sp_bh.value(),
            "road_class_field": self.f_rc.currentText(),
            "road_width_field": self.f_rw.currentText(),
            "road_lanes_field": self.f_rl.currentText(),
            "road_zlevel_field": self.f_rz.currentText(),
            "road_deck_field": self.f_rd.currentText(),
            "road_name_field": self.f_rn.currentText(),
            "default_road_width": self.sp_rw.value(),
            "bridge_elev_field": self.f_bre.currentText(),
            "bridge_width_field": self.f_brw.currentText(),
            "wall_height_field": self.f_wh.currentText(),
            "pole_id_field": self.f_pid.currentText(),
            "pole_type_field": self.f_pt.currentText(),
            "pole_height_field": self.f_ph.currentText(),
            "pole_azimuth_field": self.f_pa.currentText(),
            "pole_arm_field": self.f_pal.currentText(),
            "pole_beam_field": self.f_pba.currentText(),
            "pole_throw_field": self.f_ptr.currentText(),
            "pole_kelvin_field": self.f_pwk.currentText(),
            "furn_type_field": self.f_ft.currentText(),
            "furn_height_field": self.f_fh.currentText(),
            "furn_bearing_field": self.f_fb.currentText(),
            "furn_scale_field": self.f_fs.currentText(),
            "furn_name_field": self.f_fn.currentText(),
            "util_type_field": self.f_ut.currentText(),
            "util_zoffset_field": self.f_uz.currentText(),
            "util_diam_field": self.f_ud.currentText(),
            "util_mat_field": self.f_um.currentText(),
            "canopy_radius": self.sp_canopy.value(),
            "default_fov": self.sp_fov.value(),
            "default_range": self.sp_range.value(),
            "default_basemap": self.cb_basemap.currentData(),
            "add_qgis_layer": self.chk_qgis_layer.isChecked(),
            "open_browser": self.chk_open_browser.isChecked(),
            "output_dir": self.txt_out.text().strip(),
        }
