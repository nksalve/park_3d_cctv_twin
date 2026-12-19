# Park 3D & CCTV Twin

Universal QGIS 3 & QGIS 4 plugin that exports your GIS layers into an interactive **Three.js 3D City & Park Digital Twin** with automatic local UTM metric projection, Satellite/Street/Dark base maps, light/dark UI themes, Camera POV, and **CCTV Tree-Obstruction Analysis**.

## Features
- **Any CRS Supported**: Automatically reprojects input layers to `EPSG:4326` and computes the local UTM zone (`EPSG:326xx` / `327xx`) so 1 unit = 1 meter anywhere in the world.
- **Zero External Python Dependencies**: Built using pure PyQGIS (`qgis.core` / `qgis.PyQt`) — works in both **QGIS 3.16+ (PyQt5)** and **QGIS 4.x (PyQt6)**.
- **3D City Master Schema Support**:
  - **CCTV & Security**: Bullet, Dome, PTZ, ANPR, and 360° Panoramic 3D camera models, FOV coverage cones, Camera POV, and tree-obstruction sightline analysis.
  - **Vegetation & Trees**: 3D tree archetypes (deciduous, conifer/Ashoka, palm) with configurable canopy radius.
  - **Buildings & Structures**: Textured window facades by occupancy (`residential`, `commercial`, `hospital` helipad, `school`, `govt`, `industrial`), pitched roofs, rooftop solar/HVAC details, and DTM `base_elev` sampling.
  - **Transportation**: Curbed roads with lane markings, railway tracks (sleepers + rails), tunnels, and elevated flyover bridges with piers.
  - **Parks, Water Bodies, Gates, Light Poles, City Furniture & Utilities**: Welcome gates, high-mast light towers, traffic signals, bus shelters, EV chargers, benches, lattice power pylons, overhead cables, and underground pipes.
- **Fast & Lightweight**: Exports only the **current zoomed QGIS map extent** (`QgsFeatureRequest.setFilterRect`) with a spatial hash grid for obstruction analysis and a live progress bar.
- **QGIS Output Layer**: Optionally creates a categorized `CCTV Tree Obstruction` point layer right inside QGIS (`Severe`, `Moderate`, `Minor`, `Clear`).

See [CITY_3D_DATA_GUIDE.md](CITY_3D_DATA_GUIDE.md) for the complete attribute requirements table.

## Installation
1. In QGIS, open **Plugins → Manage and Install Plugins… → Install from ZIP**.
2. Select `park_3d_cctv_twin.zip` and click **Install Plugin**.
3. Click the **Park 3D & CCTV Twin** toolbar icon (or **Web → Park 3D & CCTV Twin**).

## Author & License
- **Author**: Nikunj Salve (`nksalve.work@gmail.com`)
- **License**: GNU GPL v2.0 or later ([LICENSE](LICENSE))
