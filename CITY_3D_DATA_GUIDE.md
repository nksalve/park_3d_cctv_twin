# City 3D Digital Twin — Data & Attribute Requirements Guide

This guide lists every **Asset Class**, its **GIS Geometry Type**, and the **Required / Optional Attributes** supported by the **Park & City 3D Twin** QGIS plugin.

> **CRS Note:** Your layers can be in **any coordinate system** (EPSG:4326, UTM, State Plane, etc.). The plugin automatically reprojects all layers to the exact local **UTM zone (`EPSG:326xx` / `327xx`)** so **1 unit = 1 meter** anywhere on Earth.

---

## 1. CCTV Cameras (`Point`)
Used for 3D camera models (Bullet, Dome, 360° Panoramic, PTZ), 3D FOV coverage cones, Camera POV, and Tree-Obstruction analysis.

| Attribute | Requirement | Type / Unit | Example / Notes |
| :--- | :--- | :--- | :--- |
| **Geometry** | **Required** | `Point` | Camera mounting location |
| `camera_no` | Optional | Integer / Text | `1`, `2`, `19` (auto-numbered if missing) |
| `type_key` / `camera_typ` | Optional | Text | `bullet`, `dome`, `360` / `pano`, `ptz` (defaults to `bullet`) |
| `bearing_de` / `azimuth` | Recommended | Degrees (`0–360°`) | `0` = North, `90` = East, `180` = South, `270` = West |
| `fov_deg` | Recommended | Degrees (`10–360°`) | `110` for Bullet/Dome, `360` for Panoramic (default `110°`) |
| `range_m` | Recommended | Meters | `50` for Bullet, `30` for Dome/360° (default `30 m`) |
| `Park_Name` | Optional | Text | `"Nature Park, Sec-J"` |
| `resolution`, `ir`, `connectivi` | Optional | Text | `"2–8 MP"`, `"Yes"`, `"Wired / Wireless"` |
| `price_min_`, `price_max_` | Optional | Number | Estimated unit cost |

---

## 2. Trees & Vegetation (`Point`)
Used for instanced 3D trees and automatic line-of-sight obstruction analysis against CCTV FOV cones.

| Attribute | Requirement | Type / Unit | Example / Notes |
| :--- | :--- | :--- | :--- |
| **Geometry** | **Required** | `Point` | Tree trunk center |
| `height_m` | Optional | Meters | Total tree height (randomized 5–11 m if omitted) |
| `canopy_radius_m` | Optional | Meters | Canopy radius (default `2.5 m` used for obstruction check) |

---

## 3. Buildings & Structures (`Polygon`)
Extruded into 3D buildings, color-coded by use or custom hex color, and clickable in the 3D Inspector.

| Attribute | Requirement | Type / Unit | Example / Notes |
| :--- | :--- | :--- | :--- |
| **Geometry** | **Required** | `Polygon` / `MultiPolygon` | Building footprint |
| `height_m` | Recommended | Meters | Building height (e.g., `15.5`). Falls back to `floors × 3.2 m` or default `12 m` |
| `floors` | Optional | Integer | Number of floors (used if `height_m` is empty) |
| `building_use` | Optional | Text | `residential`, `commercial`, `industrial`, `govt`, `hospital`, `school` |
| `name` | Optional | Text | `"City Mall"`, `"Block A"` |
| `color` | Optional | Hex Text | `"#38bdf8"` (overrides use-based color) |

---

## 4. Parks, Green Belts & Boundaries (`Polygon`)
Extruded green turf surfaces with a bold yellow perimeter boundary and floating area labels.

| Attribute | Requirement | Type / Unit | Example / Notes |
| :--- | :--- | :--- | :--- |
| **Geometry** | **Required** | `Polygon` / `MultiPolygon` | Park or zone boundary |
| `Name` | Optional | Text | `"Nature Park, Sec-J"` |

---

## 5. Water Bodies (`Polygon`)
Rivers, canals, lakes, and ponds rendered with glossy reflective water material.

| Attribute | Requirement | Type / Unit | Example / Notes |
| :--- | :--- | :--- | :--- |
| **Geometry** | **Required** | `Polygon` / `MultiPolygon` | Water body polygon |
| `name` | Optional | Text | `"Yamuna River"`, `"Central Lake"` |

---

## 6. Roads & Highways (`LineString`)
Rendered as 3D asphalt ribbons with dashed center lane markings on wider roads (`≥ 6.5 m`).

| Attribute | Requirement | Type / Unit | Example / Notes |
| :--- | :--- | :--- | :--- |
| **Geometry** | **Required** | `LineString` / `MultiLineString` | Road centerline |
| `width_m` | Recommended | Meters | Carriageway width (falls back to `lanes × 3.5 m` or default `7 m`) |
| `lanes` | Optional | Integer | Number of lanes (used if `width_m` is empty) |
| `name` | Optional | Text | `"MG Road"` |

---

## 7. Bridges, Flyovers & Metro Viaducts (`LineString`)
Elevated 3D deck structures with automatic support piers down to ground level.

| Attribute | Requirement | Type / Unit | Example / Notes |
| :--- | :--- | :--- | :--- |
| **Geometry** | **Required** | `LineString` | Bridge/flyover centerline |
| `elevation_m` | Recommended | Meters | Deck height above ground (default `7.0 m`) |
| `width_m` | Optional | Meters | Deck width (default `10.0 m`) |

---

## 8. Boundary Walls & Fences (`LineString`)
Extruded perimeter walls around campuses, parks, or plots.

| Attribute | Requirement | Type / Unit | Example / Notes |
| :--- | :--- | :--- | :--- |
| **Geometry** | **Required** | `LineString` | Wall alignment |
| `height_m` | Optional | Meters | Wall height (default `2.2 m`) |

---

## 9. Gates & Light Poles (`Point`)
- **Gates (`Point`)**: 3D entrance archways (`Name`, `Park_Name`).
- **Light Poles (`Point`)**: 14 m high-mast floodlight towers that illuminate the 3D scene in **Night** mode (`Name`, `Remarks`, `Park_Name`).

---

## 10. Traffic Signals & Street Furniture (`Point`)
Rendered as distinct 3D models based on `furniture_type`.

| Attribute | Requirement | Type / Unit | Example / Notes |
| :--- | :--- | :--- | :--- |
| **Geometry** | **Required** | `Point` | Asset location |
| `furniture_type` | Recommended | Text | `signal` / `traffic`, `bus_stop`, `ev_charger`, `bench` |
| `bearing_deg` | Optional | Degrees (`0–360°`) | Orientation of signal/shelter |
| `name` | Optional | Text | `"Junction 4 Signal"` |
