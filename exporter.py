import json
import math
import os
import shutil

try:
    from qgis.PyQt.QtCore import QMetaType
    _FT_INT = QMetaType.Type.Int
    _FT_DBL = QMetaType.Type.Double
    _FT_STR = QMetaType.Type.QString
except (ImportError, AttributeError):
    from qgis.PyQt.QtCore import QVariant
    _FT_INT = QVariant.Int
    _FT_DBL = QVariant.Double
    _FT_STR = QVariant.String

from qgis.core import (
    QgsCategorizedSymbolRenderer,
    QgsCoordinateReferenceSystem,
    QgsCoordinateTransform,
    QgsFeature,
    QgsFeatureRequest,
    QgsField,
    QgsGeometry,
    QgsMarkerSymbol,
    QgsPointXY,
    QgsProject,
    QgsRendererCategory,
    QgsVectorLayer,
    QgsWkbTypes,
)


def _safe_float(val, default=None):
    if val is None or val == "":
        return default
    try:
        f = float(val)
        return default if math.isnan(f) else f
    except (TypeError, ValueError):
        return default


def _safe_int(val, default=None):
    f = _safe_float(val, None)
    return int(round(f)) if f is not None else default


def _safe_str(val, default=""):
    if val is None:
        return default
    s = str(val).strip()
    return default if s in ("NULL", "None", "nan") else s


def _classify_camera_type(raw_type):
    t = (raw_type or "").lower()
    if any(k in t for k in ("360", "pano", "fisheye", "omni")):
        return "pano", "360° Panoramic"
    if "ptz" in t:
        return "dome", "PTZ Camera"
    if "dome" in t:
        return "dome", "Dome Camera"
    if "anpr" in t:
        return "bullet", "ANPR Camera"
    if "bullet" in t:
        return "bullet", "Bullet Camera"
    return "bullet", (raw_type or "CCTV Camera")


def _deg2num(lat_deg, lon_deg, zoom):
    lat_rad = math.radians(max(-85.0, min(85.0, lat_deg)))
    n = 2.0 ** zoom
    xtile = int((lon_deg + 180.0) / 360.0 * n)
    ytile = int((1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n)
    return xtile, ytile


def _num2deg(xtile, ytile, zoom):
    n = 2.0 ** zoom
    lon_deg = xtile / n * 360.0 - 180.0
    lat_rad = math.atan(math.sinh(math.pi * (1 - 2 * ytile / n)))
    return math.degrees(lat_rad), lon_deg


def _get_field_val(feat, field_name):
    if not field_name or field_name == "<None>":
        return None
    idx = feat.fields().indexFromName(field_name)
    if idx < 0:
        return None
    v = feat.attribute(idx)
    if hasattr(v, "isNull") and v.isNull():
        return None
    return v


def _iter_points(geom):
    if geom is None or geom.isEmpty():
        return
    flat = QgsWkbTypes.flatType(geom.wkbType())
    if flat == QgsWkbTypes.Type.Point:
        yield geom.asPoint()
    elif flat == QgsWkbTypes.Type.MultiPoint:
        for pt in geom.asMultiPoint():
            yield pt
    else:
        yield geom.centroid().asPoint()


def _extract_polygons(geom_utm, cx_m, cy_m):
    polys = geom_utm.asMultiPolygon() if geom_utm.isMultipart() else [geom_utm.asPolygon()]
    rings_list = []
    for poly in polys:
        if not poly:
            continue
        ext = [[round(p.x() - cx_m, 3), round(-(p.y() - cy_m), 3)] for p in poly[0]]
        holes = [
            [[round(p.x() - cx_m, 3), round(-(p.y() - cy_m), 3)] for p in ring]
            for ring in poly[1:]
        ]
        rings_list.append({"exterior": ext, "holes": holes})
    return rings_list


def _extract_lines(geom_utm, cx_m, cy_m):
    lines = geom_utm.asMultiPolyline() if geom_utm.isMultipart() else [geom_utm.asPolyline()]
    out = []
    for line in lines:
        if line and len(line) >= 2:
            out.append([[round(p.x() - cx_m, 3), round(-(p.y() - cy_m), 3)] for p in line])
    return out


class _DTMSampler:
    """Samples a QGIS DTM RasterLayer at any UTM coordinate, returning relative Z."""

    def __init__(self, dtm_layer, crs_utm, ctx):
        self.layer = dtm_layer
        self.xform = None
        self.ref_z = 0.0
        if dtm_layer is not None:
            self.xform = QgsCoordinateTransform(crs_utm, dtm_layer.crs(), ctx)

    def set_origin(self, cx_m, cy_m):
        if self.layer is None:
            return
        z0 = self._sample_raw(cx_m, cy_m)
        if z0 is not None:
            self.ref_z = z0

    def _sample_raw(self, utm_x, utm_y):
        if self.layer is None:
            return None
        pt = self.xform.transform(QgsPointXY(utm_x, utm_y))
        val, ok = self.layer.dataProvider().sample(pt, 1)
        if ok and val is not None and not math.isnan(val):
            return float(val)
        return None

    def rel_z(self, utm_x, utm_y, explicit_z=None):
        if explicit_z is not None:
            return round(explicit_z - self.ref_z, 3)
        z = self._sample_raw(utm_x, utm_y)
        return round(z - self.ref_z, 3) if z is not None else 0.0


def export_to_3d_twin(config, plugin_dir, progress_cb=None):
    def report(pct, msg):
        if progress_cb is not None:
            progress_cb(pct, msg)

    report(2, "Initializing coordinate transforms...")
    project = QgsProject.instance()
    ctx = project.transformContext()
    crs_wgs84 = QgsCoordinateReferenceSystem("EPSG:4326")

    extent_rect = config.get("extent_rect")
    extent_crs = config.get("extent_crs")

    def make_req(lyr):
        if extent_rect is not None and extent_crs is not None:
            xform = QgsCoordinateTransform(extent_crs, lyr.crs(), ctx)
            return QgsFeatureRequest().setFilterRect(xform.transformBoundingBox(extent_rect))
        return QgsFeatureRequest()

    layer_keys = [
        "parks_layer", "buildings_layer", "water_layer",
        "roads_layer", "bridges_layer", "walls_layer",
        "trees_layer", "cctv_layer", "gates_layer",
        "poles_layer", "furniture_layer", "utilities_layer",
    ]
    all_layers = [config.get(k) for k in layer_keys if config.get(k) is not None]
    if not all_layers:
        raise ValueError("Please select at least one vector layer to export.")

    # 1. Combined WGS84 extent -> auto local UTM zone (uses zoomed canvas extent if enabled)
    if extent_rect is not None and extent_crs is not None:
        xform_ext = QgsCoordinateTransform(extent_crs, crs_wgs84, ctx)
        rect_wgs = xform_ext.transformBoundingBox(extent_rect)
        min_lon, min_lat = rect_wgs.xMinimum(), rect_wgs.yMinimum()
        max_lon, max_lat = rect_wgs.xMaximum(), rect_wgs.yMaximum()
    else:
        min_lon, min_lat = 180.0, 90.0
        max_lon, max_lat = -180.0, -90.0
        for lyr in all_layers:
            if lyr.featureCount() == 0:
                continue
            xform = QgsCoordinateTransform(lyr.crs(), crs_wgs84, ctx)
            rect = xform.transformBoundingBox(lyr.extent())
            min_lon = min(min_lon, rect.xMinimum())
            min_lat = min(min_lat, rect.yMinimum())
            max_lon = max(max_lon, rect.xMaximum())
            max_lat = max(max_lat, rect.yMaximum())

    report(8, "Computing local UTM projection & sampling terrain...")

    if min_lon > max_lon:
        raise ValueError("Selected layers contain no valid geometries.")

    origin_lon = (min_lon + max_lon) / 2.0
    origin_lat = (min_lat + max_lat) / 2.0
    utm_zone = int((origin_lon + 180.0) // 6.0) + 1
    utm_epsg = (32600 + utm_zone) if origin_lat >= 0 else (32700 + utm_zone)
    crs_utm = QgsCoordinateReferenceSystem(f"EPSG:{utm_epsg}")

    wgs_to_utm = QgsCoordinateTransform(crs_wgs84, crs_utm, ctx)
    origin_utm = wgs_to_utm.transform(QgsPointXY(origin_lon, origin_lat))
    cx_m, cy_m = origin_utm.x(), origin_utm.y()

    dtm = _DTMSampler(config.get("dtm_layer"), crs_utm, ctx)
    dtm.set_origin(cx_m, cy_m)

    def wgs_pt_to_local(lon, lat):
        p = wgs_to_utm.transform(QgsPointXY(lon, lat))
        return round(p.x() - cx_m, 3), round(-(p.y() - cy_m), 3)

    # 2. Parks / Boundaries
    report(14, "Exporting parks & boundaries...")
    parks = []
    parks_layer = config.get("parks_layer")
    if parks_layer is not None:
        to_utm = QgsCoordinateTransform(parks_layer.crs(), crs_utm, ctx)
        name_fld = config.get("park_name_field")
        for idx, feat in enumerate(parks_layer.getFeatures(make_req(parks_layer))):
            g = QgsGeometry(feat.geometry())
            if g.isEmpty():
                continue
            g.transform(to_utm)
            cent = g.centroid().asPoint()
            parks.append({
                "id": idx + 1,
                "name": _safe_str(_get_field_val(feat, name_fld), f"Area {idx + 1}"),
                "area_acres": round(g.area() / 4046.8564224, 2),
                "base_elev": dtm.rel_z(cent.x(), cent.y()),
                "centroid": [round(cent.x() - cx_m, 3), round(-(cent.y() - cy_m), 3)],
                "polygons": _extract_polygons(g, cx_m, cy_m),
            })

    # 3. Buildings & Structures (Master Schema: bldg_id, base_elev, height, floors, roof_type, roof_height, bldg_use)
    report(24, "Exporting buildings & 3D roofs...")
    buildings = []
    bldg_layer = config.get("buildings_layer")
    if bldg_layer is not None:
        to_utm = QgsCoordinateTransform(bldg_layer.crs(), crs_utm, ctx)
        f_bid = config.get("bldg_id_field")
        f_be = config.get("bldg_base_elev_field")
        f_bh = config.get("bldg_height_field")
        f_bf = config.get("bldg_floors_field")
        f_rt = config.get("bldg_roof_type_field")
        f_rh = config.get("bldg_roof_height_field")
        f_bu = config.get("bldg_use_field")
        f_bn = config.get("bldg_name_field")
        f_bc = config.get("bldg_color_field")
        def_bh = float(config.get("default_bldg_height", 12.0))

        for idx, feat in enumerate(bldg_layer.getFeatures(make_req(bldg_layer))):
            g = QgsGeometry(feat.geometry())
            if g.isEmpty():
                continue
            g.transform(to_utm)
            cent = g.centroid().asPoint()
            h_val = _safe_float(_get_field_val(feat, f_bh))
            fl_val = _safe_int(_get_field_val(feat, f_bf))
            if h_val is None and fl_val is not None:
                h_val = round(fl_val * 3.2, 2)
            if h_val is None or h_val <= 0:
                h_val = def_bh
            base_z = dtm.rel_z(cent.x(), cent.y(), _safe_float(_get_field_val(feat, f_be)))
            roof_type = _safe_str(_get_field_val(feat, f_rt), "flat").lower()
            roof_h = _safe_float(_get_field_val(feat, f_rh), 3.0 if roof_type in ("gabled", "gable", "hipped", "hip") else 0.0)
            buildings.append({
                "id": idx + 1,
                "bldg_id": _safe_str(_get_field_val(feat, f_bid), f"B-{idx + 1}"),
                "name": _safe_str(_get_field_val(feat, f_bn), f"Building {idx + 1}"),
                "base_elev": base_z,
                "height_m": h_val,
                "floors": fl_val,
                "roof_type": roof_type,
                "roof_height": roof_h,
                "building_use": _safe_str(_get_field_val(feat, f_bu), "Residential"),
                "color": _safe_str(_get_field_val(feat, f_bc), ""),
                "polygons": _extract_polygons(g, cx_m, cy_m),
            })

    # 4. Water Bodies (Master Schema: water_type, surface_elev, depth)
    water = []
    water_layer = config.get("water_layer")
    if water_layer is not None:
        to_utm = QgsCoordinateTransform(water_layer.crs(), crs_utm, ctx)
        f_wt = config.get("water_type_field")
        f_ws = config.get("water_elev_field")
        f_wd = config.get("water_depth_field")
        f_wn = config.get("water_name_field")
        for idx, feat in enumerate(water_layer.getFeatures(make_req(water_layer))):
            g = QgsGeometry(feat.geometry())
            if g.isEmpty():
                continue
            g.transform(to_utm)
            cent = g.centroid().asPoint()
            water.append({
                "id": idx + 1,
                "name": _safe_str(_get_field_val(feat, f_wn), f"Water {idx + 1}"),
                "water_type": _safe_str(_get_field_val(feat, f_wt), "lake").lower(),
                "surface_elev": dtm.rel_z(cent.x(), cent.y(), _safe_float(_get_field_val(feat, f_ws))),
                "depth": _safe_float(_get_field_val(feat, f_wd), 2.5),
                "polygons": _extract_polygons(g, cx_m, cy_m),
            })

    # 5. Transportation (Master Schema: road_class, width, lanes, z_level, deck_height)
    roads, bridges = [], []
    roads_layer = config.get("roads_layer")
    if roads_layer is not None:
        to_utm = QgsCoordinateTransform(roads_layer.crs(), crs_utm, ctx)
        f_rc = config.get("road_class_field")
        f_rw = config.get("road_width_field")
        f_rl = config.get("road_lanes_field")
        f_rz = config.get("road_zlevel_field")
        f_rd = config.get("road_deck_field")
        f_rn = config.get("road_name_field")
        def_rw = float(config.get("default_road_width", 7.0))
        for idx, feat in enumerate(roads_layer.getFeatures(make_req(roads_layer))):
            g = QgsGeometry(feat.geometry())
            if g.isEmpty():
                continue
            g.transform(to_utm)
            w_val = _safe_float(_get_field_val(feat, f_rw))
            lanes_val = _safe_int(_get_field_val(feat, f_rl))
            if w_val is None and lanes_val is not None:
                w_val = round(lanes_val * 3.5, 1)
            if w_val is None or w_val <= 0:
                w_val = def_rw
            z_lvl = _safe_int(_get_field_val(feat, f_rz), 0)
            deck_h = _safe_float(_get_field_val(feat, f_rd), 7.0 if z_lvl > 0 else 0.0)
            rec = {
                "id": idx + 1,
                "name": _safe_str(_get_field_val(feat, f_rn), f"Road {idx + 1}"),
                "road_class": _safe_str(_get_field_val(feat, f_rc), "street").lower(),
                "width_m": w_val,
                "lanes": lanes_val,
                "z_level": z_lvl,
                "deck_height": deck_h,
                "lines": _extract_lines(g, cx_m, cy_m),
            }
            if z_lvl > 0:
                rec["elevation_m"] = deck_h
                bridges.append(rec)
            else:
                roads.append(rec)

    bridges_layer = config.get("bridges_layer")
    if bridges_layer is not None:
        to_utm = QgsCoordinateTransform(bridges_layer.crs(), crs_utm, ctx)
        f_be = config.get("bridge_elev_field")
        f_bw = config.get("bridge_width_field")
        for idx, feat in enumerate(bridges_layer.getFeatures(make_req(bridges_layer))):
            g = QgsGeometry(feat.geometry())
            if g.isEmpty():
                continue
            g.transform(to_utm)
            bridges.append({
                "id": len(bridges) + 1,
                "elevation_m": _safe_float(_get_field_val(feat, f_be), 7.0),
                "width_m": _safe_float(_get_field_val(feat, f_bw), 10.0),
                "lines": _extract_lines(g, cx_m, cy_m),
            })

    # 6. Boundary Walls
    walls = []
    walls_layer = config.get("walls_layer")
    if walls_layer is not None:
        to_utm = QgsCoordinateTransform(walls_layer.crs(), crs_utm, ctx)
        f_wh = config.get("wall_height_field")
        for idx, feat in enumerate(walls_layer.getFeatures(make_req(walls_layer))):
            g = QgsGeometry(feat.geometry())
            if g.isEmpty():
                continue
            g.transform(to_utm)
            walls.append({
                "id": idx + 1,
                "height_m": _safe_float(_get_field_val(feat, f_wh), 2.2),
                "lines": _extract_lines(g, cx_m, cy_m),
            })

    # 7. Vegetation & Trees (Master Schema: tree_species, tree_height, canopy_width, trunk_height)
    report(48, "Exporting trees & vegetation...")
    trees = []
    trees_layer = config.get("trees_layer")
    if trees_layer is not None:
        to_utm = QgsCoordinateTransform(trees_layer.crs(), crs_utm, ctx)
        f_ts = config.get("tree_species_field")
        f_th = config.get("tree_height_field")
        f_tc = config.get("tree_canopy_field")
        f_tt = config.get("tree_trunk_field")
        def_cr = float(config.get("canopy_radius", 2.5))
        tid = 1
        for feat in trees_layer.getFeatures(make_req(trees_layer)):
            g = QgsGeometry(feat.geometry())
            if g.isEmpty():
                continue
            g.transform(to_utm)
            species = _safe_str(_get_field_val(feat, f_ts), "deciduous").lower()
            th = _safe_float(_get_field_val(feat, f_th))
            cw = _safe_float(_get_field_val(feat, f_tc))
            tr_h = _safe_float(_get_field_val(feat, f_tt))
            for pt in _iter_points(g):
                trees.append({
                    "id": tid,
                    "species": species,
                    "tree_height": th,
                    "canopy_radius": round(cw / 2.0, 2) if cw else def_cr,
                    "trunk_height": tr_h,
                    "base_elev": dtm.rel_z(pt.x(), pt.y()),
                    "x": round(pt.x() - cx_m, 3),
                    "z": round(-(pt.y() - cy_m), 3),
                })
                tid += 1

    # 8. CCTV & Security (Master Schema: cam_id, cam_type, mount_height, azimuth, tilt_angle, h_fov, v_fov, max_range)
    report(60, "Exporting CCTV cameras...")
    cameras = []
    cctv_layer = config.get("cctv_layer")
    if cctv_layer is not None:
        to_wgs_c = QgsCoordinateTransform(cctv_layer.crs(), crs_wgs84, ctx)
        to_utm_c = QgsCoordinateTransform(cctv_layer.crs(), crs_utm, ctx)
        f_no = config.get("cctv_no_field")
        f_type = config.get("cctv_type_field")
        f_mh = config.get("cctv_mount_field")
        f_bearing = config.get("cctv_bearing_field")
        f_tilt = config.get("cctv_tilt_field")
        f_fov = config.get("cctv_fov_field")
        f_vfov = config.get("cctv_vfov_field")
        f_range = config.get("cctv_range_field")
        f_park = config.get("cctv_park_field")
        def_fov = float(config.get("default_fov", 110.0))
        def_range = float(config.get("default_range", 30.0))

        cid = 1
        for feat in cctv_layer.getFeatures(make_req(cctv_layer)):
            g_wgs = QgsGeometry(feat.geometry())
            g_utm = QgsGeometry(feat.geometry())
            if g_wgs.isEmpty():
                continue
            g_wgs.transform(to_wgs_c)
            g_utm.transform(to_utm_c)
            pts_wgs = list(_iter_points(g_wgs))
            pts_utm = list(_iter_points(g_utm))
            if not pts_utm:
                continue
            pt_u, pt_w = pts_utm[0], pts_wgs[0]
            raw_type = _safe_str(_get_field_val(feat, f_type), "Bullet Camera")
            type_key, camera_type = _classify_camera_type(raw_type)
            cam_no = _safe_str(_get_field_val(feat, f_no), str(cid))
            mh = _safe_float(_get_field_val(feat, f_mh), 6.0 if type_key == "pano" else 5.0)
            cameras.append({
                "id": cid,
                "camera_no": cam_no,
                "type_key": type_key,
                "camera_type": camera_type,
                "status": "planned",
                "park_name": _safe_str(_get_field_val(feat, f_park), ""),
                "mount_height": mh,
                "base_elev": dtm.rel_z(pt_u.x(), pt_u.y()),
                "fov_deg": _safe_float(_get_field_val(feat, f_fov), 360.0 if type_key == "pano" else def_fov),
                "v_fov": _safe_float(_get_field_val(feat, f_vfov), 55.0),
                "tilt_angle": _safe_float(_get_field_val(feat, f_tilt), -20.0),
                "range_m": _safe_float(_get_field_val(feat, f_range), def_range),
                "bearing_deg": _safe_float(_get_field_val(feat, f_bearing), 0.0),
                "resolution": _safe_str(_get_field_val(feat, "resolution"), "—"),
                "ir": _safe_str(_get_field_val(feat, "ir"), "Yes"),
                "connectivity": _safe_str(_get_field_val(feat, "connectivi"), "—"),
                "mii_oem": _safe_str(_get_field_val(feat, "mii_oem"), "—"),
                "non_mii_oem": _safe_str(_get_field_val(feat, "non_mii_oe"), "—"),
                "price_min": _safe_float(_get_field_val(feat, "price_min_")),
                "price_max": _safe_float(_get_field_val(feat, "price_max_")),
                "coverage_m2": _safe_float(_get_field_val(feat, "coverage_m")),
                "lat": round(pt_w.y(), 7),
                "lon": round(pt_w.x(), 7),
                "x": round(pt_u.x() - cx_m, 3),
                "z": round(-(pt_u.y() - cy_m), 3),
            })
            cid += 1

    # 9. Gates & Street Lighting (Master Schema: pole_id, pole_type, pole_height, azimuth, arm_length, beam_angle, throw_radius, wattage_kelvin)
    gates = []
    if config.get("gates_layer") is not None:
        lyr = config["gates_layer"]
        to_utm = QgsCoordinateTransform(lyr.crs(), crs_utm, ctx)
        gid = 1
        for feat in lyr.getFeatures(make_req(lyr)):
            g = QgsGeometry(feat.geometry())
            if g.isEmpty():
                continue
            g.transform(to_utm)
            for pt in _iter_points(g):
                gates.append({
                    "id": gid,
                    "name": _safe_str(_get_field_val(feat, "Name"), f"Gate {gid}"),
                    "park_name": _safe_str(_get_field_val(feat, "Park_Name"), ""),
                    "base_elev": dtm.rel_z(pt.x(), pt.y()),
                    "x": round(pt.x() - cx_m, 3),
                    "z": round(-(pt.y() - cy_m), 3),
                })
                gid += 1

    poles = []
    if config.get("poles_layer") is not None:
        lyr = config["poles_layer"]
        to_utm = QgsCoordinateTransform(lyr.crs(), crs_utm, ctx)
        f_pid = config.get("pole_id_field")
        f_pt = config.get("pole_type_field")
        f_ph = config.get("pole_height_field")
        f_pa = config.get("pole_azimuth_field")
        f_pal = config.get("pole_arm_field")
        f_pba = config.get("pole_beam_field")
        f_ptr = config.get("pole_throw_field")
        f_pwk = config.get("pole_kelvin_field")
        pid = 1
        for feat in lyr.getFeatures(make_req(lyr)):
            g = QgsGeometry(feat.geometry())
            if g.isEmpty():
                continue
            g.transform(to_utm)
            ptype = _safe_str(_get_field_val(feat, f_pt), "high_mast").lower()
            pheight = _safe_float(_get_field_val(feat, f_ph), 14.0 if "mast" in ptype else 9.0)
            for pt in _iter_points(g):
                poles.append({
                    "id": pid,
                    "pole_id": _safe_str(_get_field_val(feat, f_pid), f"P-{pid}"),
                    "name": _safe_str(_get_field_val(feat, "Name"), f"Light Pole {pid}"),
                    "pole_type": ptype,
                    "pole_height": pheight,
                    "azimuth": _safe_float(_get_field_val(feat, f_pa), 0.0),
                    "arm_length": _safe_float(_get_field_val(feat, f_pal), 1.8),
                    "beam_angle": _safe_float(_get_field_val(feat, f_pba), 120.0),
                    "throw_radius": _safe_float(_get_field_val(feat, f_ptr), 22.0),
                    "wattage_kelvin": _safe_str(_get_field_val(feat, f_pwk), "4000K"),
                    "remarks": _safe_str(_get_field_val(feat, "Remarks"), ""),
                    "park_name": _safe_str(_get_field_val(feat, "Park_Name"), ""),
                    "base_elev": dtm.rel_z(pt.x(), pt.y()),
                    "x": round(pt.x() - cx_m, 3),
                    "z": round(-(pt.y() - cy_m), 3),
                })
                pid += 1

    # 10. City Furniture & Traffic (Master Schema: furniture_type, height, rotation_z, scale_factor)
    furniture = []
    if config.get("furniture_layer") is not None:
        lyr = config["furniture_layer"]
        to_utm = QgsCoordinateTransform(lyr.crs(), crs_utm, ctx)
        f_ft = config.get("furn_type_field")
        f_fh = config.get("furn_height_field")
        f_fb = config.get("furn_bearing_field")
        f_fs = config.get("furn_scale_field")
        f_fn = config.get("furn_name_field")
        fid = 1
        for feat in lyr.getFeatures(make_req(lyr)):
            g = QgsGeometry(feat.geometry())
            if g.isEmpty():
                continue
            g.transform(to_utm)
            for pt in _iter_points(g):
                furniture.append({
                    "id": fid,
                    "furniture_type": _safe_str(_get_field_val(feat, f_ft), "signal"),
                    "height": _safe_float(_get_field_val(feat, f_fh)),
                    "bearing_deg": _safe_float(_get_field_val(feat, f_fb), 0.0),
                    "scale_factor": _safe_float(_get_field_val(feat, f_fs), 1.0),
                    "name": _safe_str(_get_field_val(feat, f_fn), f"Asset {fid}"),
                    "base_elev": dtm.rel_z(pt.x(), pt.y()),
                    "x": round(pt.x() - cx_m, 3),
                    "z": round(-(pt.y() - cy_m), 3),
                })
                fid += 1

    # 11. Utilities & Energy (Master Schema: utility_type, z_offset, diameter, material)
    utilities = []
    if config.get("utilities_layer") is not None:
        lyr = config["utilities_layer"]
        to_utm = QgsCoordinateTransform(lyr.crs(), crs_utm, ctx)
        f_ut = config.get("util_type_field")
        f_uz = config.get("util_zoffset_field")
        f_ud = config.get("util_diam_field")
        f_um = config.get("util_mat_field")
        uid = 1
        is_line = lyr.geometryType() == QgsWkbTypes.GeometryType.LineGeometry
        for feat in lyr.getFeatures(make_req(lyr)):
            g = QgsGeometry(feat.geometry())
            if g.isEmpty():
                continue
            g.transform(to_utm)
            utype = _safe_str(_get_field_val(feat, f_ut), "pipe" if is_line else "pylon").lower()
            z_off = _safe_float(_get_field_val(feat, f_uz), -1.5 if "pipe" in utype else (15.0 if "wire" in utype or "cable" in utype else 0.0))
            diam = _safe_float(_get_field_val(feat, f_ud), 0.4)
            mat = _safe_str(_get_field_val(feat, f_um), "steel")
            if is_line:
                utilities.append({
                    "id": uid,
                    "geom": "line",
                    "utility_type": utype,
                    "z_offset": z_off,
                    "diameter": diam,
                    "material": mat,
                    "lines": _extract_lines(g, cx_m, cy_m),
                })
            else:
                for pt in _iter_points(g):
                    utilities.append({
                        "id": uid,
                        "geom": "point",
                        "utility_type": utype,
                        "z_offset": z_off,
                        "diameter": diam,
                        "material": mat,
                        "base_elev": dtm.rel_z(pt.x(), pt.y()),
                        "x": round(pt.x() - cx_m, 3),
                        "z": round(-(pt.y() - cy_m), 3),
                    })
            uid += 1

    # 12. Tree Obstruction Analysis (spatial grid indexed for lightweight O(1) lookup)
    report(75, "Running CCTV tree-obstruction analysis...")
    def_cr = float(config.get("canopy_radius", 2.5))
    sev_counts = {"Severe": 0, "Moderate": 0, "Minor": 0, "Clear": 0}
    cell_size = 20.0
    tree_grid = {}
    for t in trees:
        key = (int(math.floor(t["x"] / cell_size)), int(math.floor(t["z"] / cell_size)))
        tree_grid.setdefault(key, []).append(t)

    for c in cameras:
        cx, cz = c["x"], c["z"]
        fov, rng, brg = c["fov_deg"], c["range_m"], c["bearing_deg"] or 0.0
        half_fov = fov / 2.0
        is_360 = fov >= 359.0
        blocking, intervals = [], []

        cr_cells = int(math.ceil(rng / cell_size)) + 1
        gx0, gz0 = int(math.floor(cx / cell_size)), int(math.floor(cz / cell_size))
        nearby_trees = []
        for gx in range(gx0 - cr_cells, gx0 + cr_cells + 1):
            for gz in range(gz0 - cr_cells, gz0 + cr_cells + 1):
                if (gx, gz) in tree_grid:
                    nearby_trees.extend(tree_grid[(gx, gz)])

        for t in nearby_trees:
            dx, dz = t["x"] - cx, t["z"] - cz
            dist = math.hypot(dx, dz)
            if dist > rng:
                continue
            cr = t.get("canopy_radius") or def_cr
            ang = math.degrees(math.atan2(dx, -dz)) % 360.0
            rel = (ang - brg + 180.0) % 360.0 - 180.0
            half_span = math.degrees(math.asin(min(1.0, cr / max(dist, 0.1))))
            if is_360 or (abs(rel) - half_span <= half_fov):
                blocking.append({"tree_id": t["id"], "dist_m": round(dist, 1), "x": t["x"], "z": t["z"]})
                if is_360:
                    a_lo, a_hi = (ang - half_span) % 360.0, (ang + half_span) % 360.0
                    if a_lo <= a_hi:
                        intervals.append((a_lo, a_hi))
                    else:
                        intervals.append((a_lo, 360.0))
                        intervals.append((0.0, a_hi))
                else:
                    lo, hi = max(-half_fov, rel - half_span), min(half_fov, rel + half_span)
                    if hi > lo:
                        intervals.append((lo, hi))
        intervals.sort()
        merged = []
        for lo, hi in intervals:
            if not merged or lo > merged[-1][1]:
                merged.append([lo, hi])
            else:
                merged[-1][1] = max(merged[-1][1], hi)
        occ_pct = round(100.0 * sum(hi - lo for lo, hi in merged) / max(fov, 1.0), 1)
        blocking.sort(key=lambda b: b["dist_m"])
        nearest = blocking[0]["dist_m"] if blocking else None
        if occ_pct >= 50 or (nearest is not None and nearest <= 6.0):
            severity = "Severe"
        elif occ_pct >= 20 or len(blocking) >= 4:
            severity = "Moderate"
        elif len(blocking) > 0:
            severity = "Minor"
        else:
            severity = "Clear"
        sev_counts[severity] += 1
        c["obstruction"] = {
            "severity": severity,
            "trees_in_fov": len(blocking),
            "nearest_tree_m": nearest,
            "fov_blocked_pct": occ_pct,
            "blocking_trees": blocking,
        }

    # 13. Base map tile grid
    report(86, "Generating georeferenced base map tile grid...")
    sw_m = wgs_to_utm.transform(QgsPointXY(min_lon, min_lat))
    ne_m = wgs_to_utm.transform(QgsPointXY(max_lon, max_lat))
    span_m = max(abs(ne_m.x() - sw_m.x()), abs(ne_m.y() - sw_m.y()), 200.0)
    zoom = 18 if span_m <= 1100 else (17 if span_m <= 2200 else (16 if span_m <= 4500 else 15))
    pad_lon = max(0.0025, (max_lon - min_lon) * 0.25)
    pad_lat = max(0.0020, (max_lat - min_lat) * 0.25)
    x_min, y_max = _deg2num(min_lat - pad_lat, min_lon - pad_lon, zoom)
    x_max, y_min = _deg2num(max_lat + pad_lat, max_lon + pad_lon, zoom)
    while (x_max - x_min + 1) * (y_max - y_min + 1) > 225 and zoom > 12:
        zoom -= 1
        x_min, y_max = _deg2num(min_lat - pad_lat, min_lon - pad_lon, zoom)
        x_max, y_min = _deg2num(max_lat + pad_lat, max_lon + pad_lon, zoom)

    basemap_tiles = []
    for tx in range(x_min, x_max + 1):
        for ty in range(y_min, y_max + 1):
            nw_lat, nw_lon = _num2deg(tx, ty, zoom)
            se_lat, se_lon = _num2deg(tx + 1, ty + 1, zoom)
            basemap_tiles.append({
                "z": zoom, "x": tx, "y": ty,
                "nw": wgs_pt_to_local(nw_lon, nw_lat),
                "ne": wgs_pt_to_local(se_lon, nw_lat),
                "se": wgs_pt_to_local(se_lon, se_lat),
                "sw": wgs_pt_to_local(nw_lon, se_lat),
            })

    out_dir = config["output_dir"]
    os.makedirs(out_dir, exist_ok=True)
    web_src = os.path.join(plugin_dir, "web")
    for fname in ("index.html", "style.css", "app.js", "delhi_parks_catalog.json"):
        src_f = os.path.join(web_src, fname)
        if os.path.exists(src_f):
            shutil.copy2(src_f, os.path.join(out_dir, fname))

    data_out = {
        "meta": {
            "crs_source": "EPSG:4326",
            "crs_metric": f"EPSG:{utm_epsg}",
            "origin_lat": round(origin_lat, 7),
            "origin_lon": round(origin_lon, 7),
            "scene_span": round(span_m, 1),
            "default_basemap": config.get("default_basemap", "satellite"),
            "counts": {
                "parks": len(parks),
                "buildings": len(buildings),
                "water": len(water),
                "roads": len(roads),
                "bridges": len(bridges),
                "walls": len(walls),
                "trees": len(trees),
                "cameras": len(cameras),
                "gates": len(gates),
                "poles": len(poles),
                "furniture": len(furniture),
                "utilities": len(utilities),
                "tiles": len(basemap_tiles),
            },
        },
        "basemap_tiles": basemap_tiles,
        "parks": parks,
        "buildings": buildings,
        "water": water,
        "roads": roads,
        "bridges": bridges,
        "walls": walls,
        "trees": trees,
        "cameras": cameras,
        "gates": gates,
        "poles": poles,
        "furniture": furniture,
        "utilities": utilities,
    }

    report(94, "Writing 3D scene data & web assets...")
    with open(os.path.join(out_dir, "park_3d_data.json"), "w", encoding="utf-8") as f:
        json.dump(data_out, f, indent=2)

    if config.get("add_qgis_layer", True) and cameras:
        _create_qgis_obstruction_layer(cameras, crs_wgs84)

    report(100, "Done!")

    return out_dir, {"utm_epsg": utm_epsg, "counts": data_out["meta"]["counts"], "severity": sev_counts}


def _create_qgis_obstruction_layer(cameras, crs_wgs84):
    layer = QgsVectorLayer("Point?crs=EPSG:4326", "CCTV Tree Obstruction", "memory")
    prov = layer.dataProvider()
    prov.addAttributes([
        QgsField("camera_no", _FT_STR),
        QgsField("type_key", _FT_STR),
        QgsField("severity", _FT_STR),
        QgsField("trees_fov", _FT_INT),
        QgsField("nearest_m", _FT_DBL),
        QgsField("blocked_pct", _FT_DBL),
        QgsField("park_name", _FT_STR),
    ])
    layer.updateFields()
    feats = []
    for c in cameras:
        o = c["obstruction"]
        f = QgsFeature(layer.fields())
        f.setGeometry(QgsGeometry.fromPointXY(QgsPointXY(c["lon"], c["lat"])))
        f.setAttributes([
            str(c["camera_no"]), c["type_key"], o["severity"], o["trees_in_fov"],
            o["nearest_tree_m"] if o["nearest_tree_m"] is not None else -1.0,
            o["fov_blocked_pct"], c["park_name"],
        ])
        feats.append(f)
    prov.addFeatures(feats)
    layer.updateExtents()
    cats = []
    for label, hex_c in {"Severe": "#ef4444", "Moderate": "#f59e0b", "Minor": "#38bdf8", "Clear": "#22c55e"}.items():
        sym = QgsMarkerSymbol.createSimple({"name": "circle", "color": hex_c, "size": "4"})
        cats.append(QgsRendererCategory(label, sym, label))
    layer.setRenderer(QgsCategorizedSymbolRenderer("severity", cats))
    QgsProject.instance().addMapLayer(layer)
