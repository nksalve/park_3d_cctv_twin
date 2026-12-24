import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const TYPE_COLORS = {
  bullet: 0x06b6d4,
  dome: 0xf59e0b,
  pano: 0xa855f7,
  ptz: 0x14b8a6,
};

const TYPE_HEX = {
  bullet: '#06b6d4',
  dome: '#f59e0b',
  pano: '#a855f7',
  ptz: '#14b8a6',
};

const CAMERA_SPECS = {
  pano: {
    camera_type: '360° Fisheye / Multi-sensor',
    default_h: 3.0,
    h_range: '2.5–3.5 m (8–11 ft)',
    best_location: 'Gazebos, restrooms, plazas, play areas',
    note: 'Keep low: if mounted too high, subjects become tiny dots around the perimeter; ideal for overhead bird’s-eye coverage.',
    fov_deg: 360,
    range_m: 30,
    price_min: 25000,
    price_max: 150000,
    resolution: '4–12 MP',
  },
  dome: {
    camera_type: 'Fixed Dome',
    default_h: 3.2,
    h_range: '2.5–4 m (8–13 ft)',
    best_location: 'Entrances, pavilions, walls, under eaves',
    note: 'Vandal-resistant: placed lower near walkways; watch out for IR reflection off nearby walls or pillars.',
    fov_deg: 110,
    range_m: 30,
    price_min: 2000,
    price_max: 18000,
    resolution: '2–8 MP',
  },
  bullet: {
    camera_type: 'Fixed Bullet',
    default_h: 4.2,
    h_range: '3.5–5 m (11–16 ft)',
    best_location: 'Straight paths, perimeter fences, parking',
    note: 'Directional reach: narrower targeted lenses allow higher mounting down a long pathway; use a 10°–25° downtilt.',
    fov_deg: 110,
    range_m: 50,
    price_min: 2500,
    price_max: 20000,
    resolution: '2–8 MP',
  },
  ptz: {
    camera_type: 'PTZ (Pan-Tilt-Zoom)',
    default_h: 7.5,
    h_range: '5–10+ m (16–33+ ft)',
    best_location: 'Open lawns, main intersections, light poles',
    note: 'Requires clearance to see over shrubs and crowds; relies on optical zoom for ID, leaving a blind spot directly beneath the pole.',
    fov_deg: 120,
    range_m: 65,
    price_min: 18000,
    price_max: 95000,
    resolution: '4–8 MP (25×–32× Optical)',
  },
};

const PARK_Y = 0.4; // extruded park surface height

// Deterministic PRNG for consistent tree variations
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class DelhiPark3DApp {
  constructor() {
    this.container = document.getElementById('canvas-container');
    this.labelsLayer = document.getElementById('labels-layer');

    this.layers = {
      basemap: new THREE.Group(),
      parks: new THREE.Group(),
      water: new THREE.Group(),
      roads: new THREE.Group(),
      buildings: new THREE.Group(),
      trees: new THREE.Group(),
      bullet: new THREE.Group(),
      dome: new THREE.Group(),
      pano: new THREE.Group(),
      ptz: new THREE.Group(),
      fov: new THREE.Group(),
      obstruction: new THREE.Group(),
      gates: new THREE.Group(),
      poles: new THREE.Group(),
      furniture: new THREE.Group(),
      utilities: new THREE.Group(),
    };

    this.sevFilter = 'all';
    this.selectedObstructionGroup = new THREE.Group();
    this.layers.obstruction.add(this.selectedObstructionGroup);

    this.parkMaterials = [];
    this.basemapMeshes = [];
    this.basemapCache = {};
    this.textureLoader = new THREE.TextureLoader();
    this.textureLoader.setCrossOrigin('anonymous');

    this.pickables = [];
    this.cameraEntries = []; // { data, group, fovMesh, highlightRing }
    this.poleLights = [];
    this.parkLabels = []; // { name, area, pos: THREE.Vector3, el }
    this.selectedEntry = null;
    this.labelsVisible = true;
    this.flyAnim = null;
    this.inPov = false;
    this.savedView = null;
    this.viewMode = '3d';
    this.saved3dView = null;
    this.placeMode = false;
    this.moveMode = false;
    this.drawMode = null; // 'pick' | 'polygon' | 'rect'
    this.drawPts = [];
    this.rectStart = null;
    this.draggingCam = null;
    this.lanHost = '192.168.12.88:8765';

    this.initScene();
    this.initEvents();
    this.loadData();
  }

  initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xffffff);
    this.scene.fog = new THREE.FogExp2(0xffffff, 0.00018);

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(50, w / h, 2.0, 45000);
    this.camera.position.set(-80, 260, 340);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02;
    this.controls.minDistance = 4;
    this.controls.maxDistance = 25000;
    this.controls.target.set(-70, 0, 20);

    // Lights
    this.hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.85);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfffbeb, 1.8);
    this.sunLight.position.set(220, 320, 180);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 1200;
    const d = 520;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0008;
    this.sunLight.shadow.normalBias = 0.04;
    this.scene.add(this.sunLight);

    // Base Ground + Metric Grid (Light White Background, separated cleanly in Y to prevent z-fighting)
    const groundGeo = new THREE.PlaneGeometry(80000, 80000);
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.95,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: 4,
      polygonOffsetUnits: 4,
    });
    this.ground = new THREE.Mesh(groundGeo, groundMat);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.35;
    this.ground.receiveShadow = true;
    this.ground.renderOrder = 0;
    this.scene.add(this.ground);

    this.grid = new THREE.GridHelper(1600, 80, 0xcbd5e1, 0xe2e8f0);
    this.grid.position.y = 0.06;
    this.grid.renderOrder = 4;
    this.scene.add(this.grid);

    Object.values(this.layers).forEach((g) => this.scene.add(g));
    this.drawPreviewGroup = new THREE.Group();
    this.scene.add(this.drawPreviewGroup);
    this.navParkGroup = new THREE.Group();
    this.scene.add(this.navParkGroup);
    this.loadedTileKeys = new Set();
    this.currentBasemapStyle = 'satellite';

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.pointerDownPos = { x: 0, y: 0 };

    this.animate();
  }

  async loadData() {
    const res = await fetch('park_3d_data.json?v=realbldg1', { cache: 'no-store' });
    this.data = await res.json();
    this._pilotParks = (this.data.parks || []).slice();
    if (window.location.hash && window.location.hash.startsWith('#plan=')) {
      try {
        const raw = decodeURIComponent(escape(atob(window.location.hash.slice(6))));
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          this.data.cameras = parsed;
        }
      } catch (err) {
        console.warn('Invalid shared plan hash:', err);
      }
    }

    this.buildBasemap(this.data.basemap_tiles || []);
    this.buildParks(this.data.parks || []);
    this.buildWater(this.data.water || []);
    this.buildRoads(this.data.roads || []);
    this.buildBridges(this.data.bridges || []);
    this.buildBuildings(this.data.buildings || []);
    this.buildWalls(this.data.walls || []);
    this.buildTrees(this.data.trees || []);
    this.buildCameras(this.data.cameras || []);
    this.buildGates(this.data.gates || []);
    this.buildPoles(this.data.poles || []);
    this.buildFurniture(this.data.furniture || []);
    this.buildUtilities(this.data.utilities || []);
    this.buildCriticalObstructions(this.data.cameras || []);
    this.populateUI();

    const defaultBasemap = this.data.meta?.default_basemap || 'satellite';
    document.querySelectorAll('#basemap-buttons .pill-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.basemap === defaultBasemap);
    });
    this.setBasemap(defaultBasemap);
    this.setLighting('day');
    this.flyToOverview(false);
    this.loadDelhiCatalog();
  }

  async loadDelhiCatalog() {
    const navCard = document.getElementById('nav-agency')?.closest('.card');
    try {
      const res = await fetch('delhi_parks_catalog.json?v=nav1');
      if (!res.ok) {
        if (navCard) navCard.style.display = 'none';
        return;
      }
      const cat = await res.json();
      let parks = cat.parks || [];
      // Align catalog coordinates to this export's local origin if exported from a different site/extent
      if (cat.origin_lat != null && cat.origin_lon != null && this.data?.meta?.origin_lat != null && this.data?.meta?.origin_lon != null) {
        const [ox, oz] = this.lonLatToLocal(cat.origin_lon, cat.origin_lat);
        if (Math.hypot(ox, oz) > 0.5) {
          parks = parks.map((p) => ({
            ...p,
            cx: Math.round((p.cx + ox) * 100) / 100,
            cz: Math.round((p.cz + oz) * 100) / 100,
            rings: (p.rings || []).map((ring) => ring.map(([x, z]) => [Math.round((x + ox) * 100) / 100, Math.round((z + oz) * 100) / 100])),
          }));
        }
      }
      this.delhiCatalog = parks;
      this._initDelhiNavigator();
    } catch (err) {
      if (navCard) navCard.style.display = 'none';
      console.warn('Could not load delhi_parks_catalog.json:', err);
    }
  }

  _initDelhiNavigator() {
    const selAgency = document.getElementById('nav-agency');
    const selPark = document.getElementById('nav-park-select');
    const inpSearch = document.getElementById('nav-park-search');
    const btnGo = document.getElementById('btn-nav-go');
    const cntEl = document.getElementById('nav-count');
    if (!selAgency || !selPark) return;

    // Group counts by Agency
    const counts = new Map();
    this.delhiCatalog.forEach((p) => {
      counts.set(p.agency, (counts.get(p.agency) || 0) + 1);
    });
    const agencies = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);

    selAgency.innerHTML = `<option value="all">All Agencies (${this.delhiCatalog.length})</option>`;
    agencies.forEach(([ag, c]) => {
      const opt = document.createElement('option');
      opt.value = ag;
      opt.textContent = `${ag} (${c})`;
      selAgency.appendChild(opt);
    });

    const populateParks = () => {
      const ag = selAgency.value;
      const q = (inpSearch?.value || '').trim().toLowerCase();
      const filtered = this.delhiCatalog.filter((p) => {
        if (ag !== 'all' && p.agency !== ag) return false;
        if (q && !p.name.toLowerCase().includes(q) && !p.agency.toLowerCase().includes(q)) return false;
        return true;
      });
      if (cntEl) cntEl.textContent = `${filtered.length} parks`;
      selPark.innerHTML = '';
      if (!filtered.length) {
        selPark.innerHTML = '<option value="">No matching parks</option>';
        return;
      }
      filtered.forEach((p) => {
        const opt = document.createElement('option');
        opt.value = String(p.id);
        opt.textContent = `${p.name} (${p.area_acres} ac)`;
        selPark.appendChild(opt);
      });
    };

    selAgency.addEventListener('change', populateParks);
    if (inpSearch) inpSearch.addEventListener('input', populateParks);
    populateParks();

    const goSelected = () => {
      const id = Number(selPark.value);
      const park = this.delhiCatalog.find((p) => p.id === id);
      if (park) this.flyToCatalogPark(park);
    };
    selPark.addEventListener('change', goSelected);
    if (btnGo) btnGo.addEventListener('click', goSelected);

    const btnReset = document.getElementById('btn-nav-reset');
    if (btnReset && !btnReset.dataset.bound) {
      btnReset.dataset.bound = '1';
      btnReset.addEventListener('click', () => this.resetToPilotParks());
    }

    const btnLoadBldgs = document.getElementById('btn-load-osm-bldgs');
    if (btnLoadBldgs && !btnLoadBldgs.dataset.bound) {
      btnLoadBldgs.dataset.bound = '1';
      btnLoadBldgs.addEventListener('click', () => {
        const tgt = this._currentNavPark || { lat: this.data.meta.origin_lat, lon: this.data.meta.origin_lon, name: 'Delhi Park Pilot' };
        this.loadOSMBuildingsAround(tgt.lat, tgt.lon, tgt.name);
      });
    }
  }

  _googleBlockColor(h, minH, maxH) {
    const t = Math.max(0, Math.min(1, (h - minH) / Math.max(1, maxH - minH)));
    const stops = [
      { t: 0.0, c: new THREE.Color(0xe8eaed) },
      { t: 0.35, c: new THREE.Color(0xc5d3e8) },
      { t: 0.70, c: new THREE.Color(0x93b4e0) },
      { t: 1.0, c: new THREE.Color(0x4285f4) },
    ];
    for (let i = 0; i < stops.length - 1; i++) {
      if (t >= stops[i].t && t <= stops[i + 1].t) {
        const lt = (t - stops[i].t) / (stops[i + 1].t - stops[i].t);
        return stops[i].c.clone().lerp(stops[i + 1].c, lt);
      }
    }
    return stops[stops.length - 1].c.clone();
  }

  async loadOSMBuildingsAround(lat, lon, label = 'Area') {
    const st = document.getElementById('bldg-status');
    if (st) {
      st.style.display = 'block';
      st.textContent = `Fetching real OSM building blocks around ${label}...`;
    }
    const q = `[out:json][timeout:18];way["building"](${lat - 0.0045},${lon - 0.006},${lat + 0.0045},${lon + 0.006});out geom;`;
    const mirrors = [
      'https://overpass-api.de/api/interpreter',
      'https://lz4.overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter',
    ];
    let elements = null;
    for (const m of mirrors) {
      try {
        const resp = await fetch(`${m}?data=${encodeURIComponent(q)}`);
        if (!resp.ok) continue;
        const txt = await resp.text();
        if (!txt.trim().startsWith('{')) continue;
        const json = JSON.parse(txt);
        elements = json.elements || [];
        break;
      } catch (_err) {
        continue;
      }
    }

    if (!elements) {
      if (st) st.textContent = 'OSM Overpass server busy — try again in a moment or import a Buildings GeoJSON/KML file.';
      return;
    }
    if (!elements.length) {
      if (st) st.textContent = `0 building footprints mapped in OSM around ${label}. Import a Buildings GeoJSON/KML if you have one.`;
      return;
    }

    const newBldgs = [];
    elements.forEach((el, idx) => {
      const geom = el.geometry || [];
      if (geom.length < 3) return;
      const tags = el.tags || {};
      let h = tags.height ? parseFloat(String(tags.height).replace('m', '')) : NaN;
      const fl = tags['building:levels'] ? parseInt(tags['building:levels'], 10) : null;
      if (Number.isNaN(h) && fl) h = Math.round(fl * 3.2 * 10) / 10;
      if (Number.isNaN(h) || h <= 0) h = [6.5, 9.6, 12.8, 9.6, 16.0, 12.8, 6.5][(el.id || idx) % 7];
      const ext = geom.map((pt) => this.lonLatToLocal(pt.lon, pt.lat));
      newBldgs.push({
        id: Date.now() + idx,
        bldg_id: `OSM-${el.id || idx}`,
        name: tags.name || `Building ${idx + 1}`,
        base_elev: 0,
        height_m: h,
        floors: fl || Math.max(1, Math.round(h / 3.2)),
        building_use: tags.building || 'residential',
        polygons: [{ exterior: ext, holes: [] }],
      });
    });

    // Clear previous dynamic buildings & render clean Google Maps-style blocks (Gray -> Blue)
    this.layers.buildings.clear();
    this.data.buildings = newBldgs;
    const heights = newBldgs.map((b) => b.height_m);
    const minH = Math.min(0, ...heights);
    const maxH = Math.max(30, ...heights);
    const edgeMat = new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.32 });

    newBldgs.forEach((b) => {
      const sideCol = this._googleBlockColor(b.height_m, minH, maxH);
      const topCol = sideCol.clone().offsetHSL(0, 0.02, 0.05);
      const topMat = new THREE.MeshStandardMaterial({ color: topCol, roughness: 0.65, metalness: 0.05 });
      const sideMat = new THREE.MeshStandardMaterial({ color: sideCol, roughness: 0.72, metalness: 0.05 });
      b.polygons.forEach((poly) => {
        if (poly.exterior.length < 3) return;
        const shape = new THREE.Shape();
        poly.exterior.forEach(([x, z], i) => (i === 0 ? shape.moveTo(x, -z) : shape.lineTo(x, -z)));
        const geo = new THREE.ExtrudeGeometry(shape, { depth: b.height_m, bevelEnabled: false });
        geo.rotateX(-Math.PI / 2);
        const mesh = new THREE.Mesh(geo, [topMat, sideMat]);
        mesh.position.y = 0.08;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25), edgeMat);
        edges.position.y = 0.08;
        this.layers.buildings.add(mesh, edges);
        const entry = { kind: 'building', data: b, mesh, edges, origH: b.height_m, baseY: 0.08 };
        mesh.userData.entry = entry;
        this.pickables.push(mesh);
      });
    });

    const cntEl = document.getElementById('cnt-buildings');
    if (cntEl) cntEl.textContent = newBldgs.length;
    if (st) st.textContent = `Loaded ${newBldgs.length} Google-style 3D building blocks around ${label}.`;
  }

  _ensureBasemapTilesAt(lat, lon) {
    const style = this.currentBasemapStyle;
    if (style === 'none') return;
    const urls = {
      satellite: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
      street: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
      dark: (z, x, y) => `https://basemaps.cartocdn.com/dark_all/${z}/${x}/${y}.png`,
    };
    const urlFn = urls[style];
    if (!urlFn) return;

    const zoom = 17;
    const n = Math.pow(2, zoom);
    const latRad = (lat * Math.PI) / 180;
    const cx = Math.floor(((lon + 180) / 360) * n);
    const cy = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
    const num2deg = (tx, ty) => {
      const lo = (tx / n) * 360 - 180;
      const lr = Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n)));
      return [(lr * 180) / Math.PI, lo];
    };
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    for (let tx = cx - 2; tx <= cx + 2; tx++) {
      for (let ty = cy - 2; ty <= cy + 2; ty++) {
        const key = `${zoom}_${tx}_${ty}`;
        if (this.loadedTileKeys.has(key)) continue;
        this.loadedTileKeys.add(key);

        const [nwLat, nwLon] = num2deg(tx, ty);
        const [seLat, seLon] = num2deg(tx + 1, ty + 1);
        const nw = this.lonLatToLocal(nwLon, nwLat);
        const ne = this.lonLatToLocal(seLon, nwLat);
        const se = this.lonLatToLocal(seLon, seLat);
        const sw = this.lonLatToLocal(nwLon, seLat);
        const tile = { z: zoom, x: tx, y: ty, y_off: -0.06, nw, ne, se, sw };

        const geo = new THREE.BufferGeometry();
        const y = -0.06;
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
          nw[0], y, nw[1], ne[0], y, ne[1], se[0], y, se[1], sw[0], y, sw[1],
        ]), 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 2));
        geo.setIndex([0, 3, 2, 0, 2, 1]);
        geo.computeVertexNormals();

        const mat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          roughness: 0.95,
          metalness: 0.0,
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.receiveShadow = true;
        mesh.renderOrder = 2;
        this.layers.basemap.add(mesh);
        this.basemapMeshes.push({ tile, mesh, mat });

        const url = urlFn(zoom, tx, ty);
        if (this.basemapCache[url]) {
          mat.map = this.basemapCache[url];
          mat.needsUpdate = true;
        } else {
          this.textureLoader.load(url, (tex) => {
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = Math.min(8, maxAniso);
            this.basemapCache[url] = tex;
            mat.map = tex;
            mat.needsUpdate = true;
          });
        }
      }
    }
  }

  resetToPilotParks() {
    this._currentNavPark = null;
    this.navParkGroup.clear();
    if (this._pilotParks && this._pilotParks.length) {
      this.data.parks = this._pilotParks.slice();
    }
    const info = document.getElementById('nav-park-info');
    if (info) {
      info.style.display = 'none';
      info.innerHTML = '';
    }
    const st = document.getElementById('share-status');
    if (st) {
      st.style.display = 'block';
      st.textContent = 'Returned to Pilot Parks (Nature Park, Sec-J & GH Park).';
    }
    this.flyToOverview(true);
  }

  flyToCatalogPark(p) {
    this._currentNavPark = p;
    if (this.inPov) this.exitPov();
    this._ensureBasemapTilesAt(p.lat, p.lon);

    // Highlight selected park boundary in navParkGroup (anti-flicker polygonOffset)
    this.navParkGroup.clear();
    const fillMat = new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.25,
      roughness: 0.85,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const bMat = new THREE.MeshStandardMaterial({
      color: 0xfde047,
      emissive: 0xfacc15,
      emissiveIntensity: 0.65,
      roughness: 0.3,
    });
    const segGeo = new THREE.CylinderGeometry(0.45, 0.45, 1, 6);
    segGeo.rotateX(Math.PI / 2);

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const activePolys = [];
    (p.rings || []).forEach((ring) => {
      if (ring.length < 3) return;
      activePolys.push({ exterior: ring, holes: [] });
      const shape = new THREE.Shape();
      ring.forEach(([x, z], i) => {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
        if (i === 0) shape.moveTo(x, -z);
        else shape.lineTo(x, -z);
      });
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.32, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, fillMat);
      mesh.position.y = 0.08;
      mesh.receiveShadow = true;
      mesh.renderOrder = 5;
      this.navParkGroup.add(mesh);

      for (let i = 0; i < ring.length - 1; i++) {
        const [x1, z1] = ring[i];
        const [x2, z2] = ring[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.1) continue;
        const seg = new THREE.Mesh(segGeo, bMat);
        seg.position.set((x1 + x2) / 2, 0.55, (z1 + z2) / 2);
        seg.scale.set(1, 1, len);
        seg.lookAt(x2, 0.55, z2);
        this.navParkGroup.add(seg);
      }
    });

    const cx = Number.isFinite(minX) ? (minX + maxX) / 2 : p.cx;
    const cz = Number.isFinite(minZ) ? (minZ + maxZ) / 2 : p.cz;

    // Make navigated park the active analysis site for Auto Plan, Optimise & Coverage!
    if (activePolys.length > 0) {
      this.data.parks = [{
        name: p.name,
        agency: p.agency,
        area_acres: p.area_acres,
        centroid: [cx, cz],
        polygons: activePolys,
      }];
    }

    // Update info summary card
    const info = document.getElementById('nav-park-info');
    if (info) {
      info.style.display = 'block';
      info.innerHTML = `<b>${p.name}</b><br/>Agency: <b>${p.agency}</b> · Area: <b>${p.area_acres} ac</b><br/>Shapefile Plan: <b>${p.bullet}</b> Bullet · <b>${p.dome}</b> Dome · <b>${p.pano}</b> 360°<br/><span style="color:#0f766e; font-weight:600;">✓ Active for Auto Plan &amp; Cost-Effective Optimise</span>`;
    }

    const st = document.getElementById('share-status');
    if (st) {
      st.style.display = 'block';
      st.textContent = `Active site: ${p.name} (${p.agency}, ${p.area_acres} ac) — ready for Auto Plan & Optimise.`;
    }

    // Smooth fly-to scaled to park extent
    const span = Math.max(80, Math.hypot(maxX - minX, maxZ - minZ));
    if (this.viewMode === '2d') {
      this.flyTo(new THREE.Vector3(cx, Math.max(180, span * 1.35), cz + 0.05), new THREE.Vector3(cx, 0, cz));
    } else {
      this.flyTo(new THREE.Vector3(cx, Math.max(120, span * 0.85), cz + Math.max(150, span * 1.05)), new THREE.Vector3(cx, 0, cz));
    }
  }

  flyToOverview(animate = true) {
    const span = this.data.meta?.scene_span || 450;
    const dist = Math.max(120, span * 0.75);
    const pos = new THREE.Vector3(0, dist * 0.75, dist);
    const tgt = new THREE.Vector3(0, 0, 0);
    if (animate) {
      this.flyTo(pos, tgt);
    } else {
      this.camera.position.copy(pos);
      this.controls.target.copy(tgt);
      this.controls.update();
    }
  }

  buildBasemap(tiles) {
    tiles.forEach((tile) => {
      if (this.loadedTileKeys) this.loadedTileKeys.add(`${tile.z}_${tile.x}_${tile.y}`);
      const y = tile.z <= 15 ? -0.18 : tile.z === 16 ? -0.12 : tile.z === 17 ? -0.06 : 0.0;
      const offsetLevel = tile.z <= 15 ? 3 : tile.z === 16 ? 2 : tile.z === 17 ? 1 : 0;
      const geo = new THREE.BufferGeometry();
      const vertices = new Float32Array([
        tile.nw[0], y, tile.nw[1],
        tile.ne[0], y, tile.ne[1],
        tile.se[0], y, tile.se[1],
        tile.sw[0], y, tile.sw[1],
      ]);
      const uvs = new Float32Array([
        0, 1,
        1, 1,
        1, 0,
        0, 0,
      ]);
      geo.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setIndex([0, 3, 2, 0, 2, 1]);
      geo.computeVertexNormals();

      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.95,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: offsetLevel,
        polygonOffsetUnits: offsetLevel,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      mesh.renderOrder = tile.z <= 15 ? 1 : tile.z <= 17 ? 2 : 3;
      this.layers.basemap.add(mesh);
      this.basemapMeshes.push({ tile, mesh, mat });
    });
  }

  setBasemap(style) {
    this.currentBasemapStyle = style;
    if (style === 'none') {
      this.layers.basemap.visible = false;
      this.grid.visible = true;
      this.parkMaterials.forEach((m) => {
        m.transparent = false;
        m.opacity = 1.0;
        m.depthWrite = true;
        m.needsUpdate = true;
      });
      return;
    }

    const urls = {
      satellite: (t) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${t.z}/${t.y}/${t.x}`,
      street: (t) => `https://tile.openstreetmap.org/${t.z}/${t.x}/${t.y}.png`,
      dark: (t) => `https://basemaps.cartocdn.com/dark_all/${t.z}/${t.x}/${t.y}.png`,
    };

    const urlFn = urls[style];
    if (!urlFn) return;

    this.layers.basemap.visible = true;
    this.grid.visible = false;
    this.parkMaterials.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.25;
      m.depthWrite = false;
      m.needsUpdate = true;
    });

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.basemapMeshes.forEach(({ tile, mat }) => {
      const url = urlFn(tile);
      if (this.basemapCache[url]) {
        mat.map = this.basemapCache[url];
        mat.needsUpdate = true;
        return;
      }
      this.textureLoader.load(url, (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = Math.min(8, maxAniso);
        this.basemapCache[url] = tex;
        mat.map = tex;
        mat.needsUpdate = true;
      });
    });
  }

  buildParks(parks) {
    const grassColors = [0x2d6a4f, 0x357a55];
    const curbMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.8 });

    parks.forEach((park, idx) => {
      park.polygons.forEach((poly) => {
        if (!poly.exterior || poly.exterior.length < 3) return;

        // Shape in (x, -z) so that rotating -PI/2 around X maps (x, y) -> (x, 0, -y) = (x, 0, z)
        const shape = new THREE.Shape();
        poly.exterior.forEach(([x, z], i) => {
          if (i === 0) shape.moveTo(x, -z);
          else shape.lineTo(x, -z);
        });

        poly.holes.forEach((hole) => {
          const hPath = new THREE.Path();
          hole.forEach(([x, z], i) => {
            if (i === 0) hPath.moveTo(x, -z);
            else hPath.lineTo(x, -z);
          });
          shape.holes.push(hPath);
        });

        const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
          depth: Math.max(0.1, PARK_Y - 0.08),
          bevelEnabled: false,
        });
        extrudeGeo.rotateX(-Math.PI / 2);

        const parkMat = new THREE.MeshStandardMaterial({
          color: grassColors[idx % grassColors.length],
          roughness: 0.9,
          metalness: 0.02,
          transparent: true,
          opacity: 0.25,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        this.parkMaterials.push(parkMat);
        const mesh = new THREE.Mesh(extrudeGeo, parkMat);
        mesh.position.y = 0.08;
        mesh.receiveShadow = true;
        mesh.renderOrder = 5;
        this.layers.parks.add(mesh);

        // Highlighted yellow park boundary line (3D segments for crisp thickness in WebGL)
        const boundaryMat = new THREE.MeshStandardMaterial({
          color: 0xfde047,
          emissive: 0xfacc15,
          emissiveIntensity: 0.55,
          roughness: 0.3,
        });
        const segGeo = new THREE.CylinderGeometry(0.38, 0.38, 1, 6);
        segGeo.rotateX(Math.PI / 2);
        const up = new THREE.Vector3(0, 1, 0);
        for (let i = 0; i < poly.exterior.length - 1; i++) {
          const [x1, z1] = poly.exterior[i];
          const [x2, z2] = poly.exterior[i + 1];
          const len = Math.hypot(x2 - x1, z2 - z1);
          if (len < 0.01) continue;
          const seg = new THREE.Mesh(segGeo, boundaryMat);
          seg.position.set((x1 + x2) / 2, PARK_Y + 0.25, (z1 + z2) / 2);
          seg.scale.set(1, 1, len);
          seg.lookAt(x2, PARK_Y + 0.25, z2);
          this.layers.parks.add(seg);
        }

        // Subtle perimeter fence posts every ~25m
        const postGeo = new THREE.CylinderGeometry(0.12, 0.14, 1.4, 6);
        for (let i = 0; i < poly.exterior.length - 1; i++) {
          const [x1, z1] = poly.exterior[i];
          const [x2, z2] = poly.exterior[i + 1];
          const dist = Math.hypot(x2 - x1, z2 - z1);
          const steps = Math.max(1, Math.floor(dist / 22));
          for (let s = 0; s < steps; s++) {
            const t = s / steps;
            const post = new THREE.Mesh(postGeo, curbMat);
            post.position.set(x1 + (x2 - x1) * t, PARK_Y + 0.7, z1 + (z2 - z1) * t);
            post.castShadow = true;
            this.layers.parks.add(post);
          }
        }
      });

      // Floating HTML label
      const el = document.createElement('div');
      el.className = 'park-label';
      el.innerHTML = `${park.name}<span>${park.area_acres ? park.area_acres + ' acres' : ''}</span>`;
      el.addEventListener('click', () => this.flyToPark(park));
      this.labelsLayer.appendChild(el);

      this.parkLabels.push({
        park,
        pos: new THREE.Vector3(park.centroid[0], 16, park.centroid[1]),
        el,
      });
    });
  }

  _createFacadeTexture(useKey) {
    if (!this._facadeCache) this._facadeCache = {};
    if (this._facadeCache[useKey]) return this._facadeCache[useKey];

    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');

    const palettes = {
      commercial: { wall: '#1e3a5f', win: '#7dd3fc', frame: '#0f172a' },
      hospital:   { wall: '#f1f5f9', win: '#38bdf8', frame: '#cbd5e1' },
      school:     { wall: '#fef3c7', win: '#475569', frame: '#d97706' },
      govt:       { wall: '#e2e8f0', win: '#334155', frame: '#94a3b8' },
      industrial: { wall: '#64748b', win: '#cbd5e1', frame: '#334155' },
      residential:{ wall: '#cbd5e1', win: '#1e293b', frame: '#94a3b8' },
    };
    const pal = palettes[useKey] || palettes.residential;

    ctx.fillStyle = pal.wall;
    ctx.fillRect(0, 0, 128, 128);

    // Subtle floor band lines
    ctx.fillStyle = pal.frame;
    for (let y = 0; y < 128; y += 32) {
      ctx.fillRect(0, y, 128, 4);
    }

    // Windows grid (4 cols x 4 rows)
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 4; col++) {
        ctx.fillStyle = pal.win;
        ctx.fillRect(col * 32 + 5, row * 32 + 8, 22, 18);
        // Window reflection highlight
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.fillRect(col * 32 + 6, row * 32 + 9, 8, 16);
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(0.08, 0.08);
    tex.colorSpace = THREE.SRGBColorSpace;
    this._facadeCache[useKey] = tex;
    return tex;
  }

  buildWater(waterList) {
    if (!waterList.length) return;
    const mat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      roughness: 0.12,
      metalness: 0.65,
      transparent: true,
      opacity: 0.85,
    });
    waterList.forEach((w) => {
      (w.polygons || []).forEach((poly) => {
        if (!poly.exterior || poly.exterior.length < 3) return;
        const shape = new THREE.Shape();
        poly.exterior.forEach(([x, z], i) => (i === 0 ? shape.moveTo(x, -z) : shape.lineTo(x, -z)));
        const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.15, bevelEnabled: false });
        geo.rotateX(-Math.PI / 2);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.y = 0.08;
        mesh.receiveShadow = true;
        this.layers.water.add(mesh);
      });
    });
  }

  _buildRibbon(pts, width, y, mat, dashMat = null) {
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, z1] = pts[i];
      const [x2, z2] = pts[i + 1];
      const len = Math.hypot(x2 - x1, z2 - z1);
      if (len < 0.05) continue;
      const seg = new THREE.Mesh(new THREE.BoxGeometry(width, 0.12, len + width * 0.25), mat);
      seg.position.set((x1 + x2) / 2, y, (z1 + z2) / 2);
      seg.lookAt(x2, y, z2);
      seg.receiveShadow = true;
      this.layers.roads.add(seg);

      if (dashMat && width >= 6.5 && len >= 3) {
        const dash = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, len * 0.6), dashMat);
        dash.position.set((x1 + x2) / 2, y + 0.01, (z1 + z2) / 2);
        dash.lookAt(x2, y + 0.01, z2);
        this.layers.roads.add(dash);
      }
    }
  }

  buildRoads(roads) {
    if (!roads.length) return;
    const roadMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.9 });
    const curbMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.8 });
    const tunnelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, transparent: true, opacity: 0.55 });
    const dashMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
    const yellowMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
    const ballastMat = new THREE.MeshStandardMaterial({ color: 0x57534e, roughness: 0.95 });
    const sleeperMat = new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.9 });
    const railMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.9, roughness: 0.2 });

    roads.forEach((r) => {
      const w = r.width_m || 7.0;
      const rc = (r.road_class || 'street').toLowerCase();
      if (rc.includes('rail')) {
        (r.lines || []).forEach((pts) => {
          for (let i = 0; i < pts.length - 1; i++) {
            const [x1, z1] = pts[i], [x2, z2] = pts[i + 1];
            const len = Math.hypot(x2 - x1, z2 - z1);
            if (len < 0.2) continue;
            const grp = new THREE.Group();
            grp.position.set((x1 + x2) / 2, 0.12, (z1 + z2) / 2);
            grp.lookAt(x2, 0.12, z2);
            const ballast = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.16, len), ballastMat);
            const railL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, len), railMat);
            railL.position.set(-0.72, 0.16, 0);
            const railR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, len), railMat);
            railR.position.set(0.72, 0.16, 0);
            grp.add(ballast, railL, railR);
            const cnt = Math.floor(len / 2.2);
            for (let s = 0; s < cnt; s++) {
              const sl = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.08, 0.3), sleeperMat);
              sl.position.set(0, 0.09, -len / 2 + (s + 0.5) * (len / cnt));
              grp.add(sl);
            }
            this.layers.roads.add(grp);
          }
        });
      } else if ((r.z_level || 0) < 0) {
        (r.lines || []).forEach((pts) => this._buildRibbon(pts, w, -1.5, tunnelMat, null));
      } else {
        (r.lines || []).forEach((pts) => {
          for (let i = 0; i < pts.length - 1; i++) {
            const [x1, z1] = pts[i], [x2, z2] = pts[i + 1];
            const len = Math.hypot(x2 - x1, z2 - z1);
            if (len < 0.1) continue;
            const grp = new THREE.Group();
            grp.position.set((x1 + x2) / 2, 0.12, (z1 + z2) / 2);
            grp.lookAt(x2, 0.12, z2);

            const road = new THREE.Mesh(new THREE.BoxGeometry(w, 0.12, len + w * 0.2), roadMat);
            road.receiveShadow = true;
            grp.add(road);

            // Concrete sidewalks / curbs on both sides
            const curbL = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.22, len + 0.2), curbMat);
            curbL.position.set(-w / 2 - 0.35, 0.05, 0);
            const curbR = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.22, len + 0.2), curbMat);
            curbR.position.set(w / 2 + 0.35, 0.05, 0);
            grp.add(curbL, curbR);

            // Dashed lane markings
            const dashes = Math.max(1, Math.floor(len / 8));
            for (let d = 0; d < dashes; d++) {
              const dm = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.02, 3.2), rc.includes('highway') ? yellowMat : dashMat);
              dm.position.set(0, 0.07, -len / 2 + (d + 0.5) * (len / dashes));
              grp.add(dm);
            }
            this.layers.roads.add(grp);
          }
        });
      }
    });
  }

  buildBridges(bridges) {
    if (!bridges.length) return;
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.8 });
    const railMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.5 });
    const pierMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.85 });
    bridges.forEach((b) => {
      const w = b.width_m || 10.0;
      const elev = b.elevation_m || 7.0;
      (b.lines || []).forEach((pts) => {
        for (let i = 0; i < pts.length - 1; i++) {
          const [x1, z1] = pts[i], [x2, z2] = pts[i + 1];
          const len = Math.hypot(x2 - x1, z2 - z1);
          if (len < 0.1) continue;
          const grp = new THREE.Group();
          grp.position.set((x1 + x2) / 2, elev, (z1 + z2) / 2);
          grp.lookAt(x2, elev, z2);

          const deck = new THREE.Mesh(new THREE.BoxGeometry(w, 0.9, len + 0.5), deckMat);
          deck.castShadow = true;
          deck.receiveShadow = true;
          const barL = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.1, len + 0.5), railMat);
          barL.position.set(-w / 2 + 0.18, 0.9, 0);
          const barR = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.1, len + 0.5), railMat);
          barR.position.set(w / 2 - 0.18, 0.9, 0);
          grp.add(deck, barL, barR);
          this.layers.roads.add(grp);

          const piers = Math.max(1, Math.floor(len / 32));
          for (let p = 0; p <= piers; p++) {
            const t = p / piers;
            const px = x1 + (x2 - x1) * t, pz = z1 + (z2 - z1) * t;
            const pier = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.0, elev, 12), pierMat);
            pier.position.set(px, elev / 2, pz);
            pier.castShadow = true;
            const cap = new THREE.Mesh(new THREE.BoxGeometry(w * 0.85, 0.8, 1.8), pierMat);
            cap.position.set(px, elev - 0.6, pz);
            cap.lookAt(x2, elev - 0.6, z2);
            this.layers.roads.add(pier, cap);
          }
        }
      });
    });
  }

  buildBuildings(buildings) {
    if (!buildings.length) return;
    const heights = buildings.map((b) => b.height_m || 8.0);
    const minH = Math.min(0, ...heights);
    const maxH = Math.max(25, ...heights);

    // Pre-build 8 shared matte material buckets (Light Gray -> Cool Gray-Blue -> Soft Blue -> Google Blue)
    // for silky-smooth 60 FPS rendering across 1,438 real buildings!
    const numBuckets = 8;
    const sideMats = [];
    const topMats = [];
    for (let i = 0; i < numBuckets; i++) {
      const hVal = minH + (i / (numBuckets - 1)) * (maxH - minH);
      const col = this._googleBlockColor(hVal, minH, maxH);
      sideMats.push(new THREE.MeshStandardMaterial({
        color: col,
        roughness: 0.72,
        metalness: 0.04,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }));
      topMats.push(new THREE.MeshStandardMaterial({
        color: col.clone().offsetHSL(0, 0.02, 0.05),
        roughness: 0.62,
        metalness: 0.04,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }));
    }
    const edgeMat = new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.28, depthWrite: false });

    buildings.forEach((b) => {
      const h = Math.max(1.0, b.height_m || 8.0);
      const t = Math.max(0, Math.min(1, (h - minH) / Math.max(1, maxH - minH)));
      const bi = Math.min(numBuckets - 1, Math.floor(t * numBuckets));

      (b.polygons || []).forEach((poly) => {
        if (!poly.exterior || poly.exterior.length < 3) return;
        const shape = new THREE.Shape();
        poly.exterior.forEach(([x, z], i) => (i === 0 ? shape.moveTo(x, -z) : shape.lineTo(x, -z)));
        (poly.holes || []).forEach((hole) => {
          const hp = new THREE.Path();
          hole.forEach(([x, z], i) => (i === 0 ? hp.moveTo(x, -z) : hp.lineTo(x, -z)));
          shape.holes.push(hp);
        });

        const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
        geo.rotateX(-Math.PI / 2);
        const baseY = (b.base_elev || 0) + 0.08;
        const mesh = new THREE.Mesh(geo, [topMats[bi], sideMats[bi]]);
        mesh.position.y = baseY;
        mesh.receiveShadow = true;
        this.layers.buildings.add(mesh);

        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), edgeMat);
        edges.position.y = baseY;
        this.layers.buildings.add(edges);

        const entry = { kind: 'building', data: b, mesh, edges, origH: h, baseY };
        mesh.userData.entry = entry;
        this.pickables.push(mesh);
      });
    });
  }

  buildWalls(walls) {
    if (!walls.length) return;
    const mat = new THREE.MeshStandardMaterial({ color: 0xd6d3d1, roughness: 0.85 });
    walls.forEach((w) => {
      const h = w.height_m || 2.2;
      (w.lines || []).forEach((pts) => {
        for (let i = 0; i < pts.length - 1; i++) {
          const [x1, z1] = pts[i];
          const [x2, z2] = pts[i + 1];
          const len = Math.hypot(x2 - x1, z2 - z1);
          if (len < 0.05) continue;
          const wall = new THREE.Mesh(new THREE.BoxGeometry(0.35, h, len), mat);
          wall.position.set((x1 + x2) / 2, h / 2, (z1 + z2) / 2);
          wall.lookAt(x2, h / 2, z2);
          wall.castShadow = true;
          this.layers.parks.add(wall);
        }
      });
    });
  }

  buildFurniture(items) {
    if (!items.length) return;
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.75, roughness: 0.3 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.55, roughness: 0.1 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.8 });
    items.forEach((item) => {
      const ft = (item.furniture_type || 'signal').toLowerCase();
      const g = new THREE.Group();
      g.position.set(item.x, (item.base_elev || 0) + 0.1, item.z);
      g.rotation.y = -THREE.MathUtils.degToRad(item.bearing_deg || 0);

      if (ft.includes('signal') || ft.includes('traffic')) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 5.4, 10), poleMat);
        post.position.y = 2.7;
        const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.4, 8), poleMat);
        arm.rotation.x = Math.PI / 2;
        arm.position.set(0, 5.2, -1.1);
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.15, 0.4), new THREE.MeshStandardMaterial({ color: 0x0f172a }));
        box.position.set(0, 4.75, -2.15);
        const rL = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
        rL.position.set(0, 5.1, -2.36);
        const yL = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), new THREE.MeshBasicMaterial({ color: 0xf59e0b }));
        yL.position.set(0, 4.75, -2.36);
        const gL = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), new THREE.MeshBasicMaterial({ color: 0x22c55e }));
        gL.position.set(0, 4.4, -2.36);
        g.add(post, arm, box, rL, yL, gL);
      } else if (ft.includes('bus')) {
        for (const px of [-1.9, 1.9]) {
          const p = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 2.7, 8), poleMat);
          p.position.set(px, 1.35, 0.8);
          g.add(p);
        }
        const roof = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.14, 2.1), new THREE.MeshStandardMaterial({ color: 0x0284c7, metalness: 0.4 }));
        roof.position.y = 2.75;
        const back = new THREE.Mesh(new THREE.BoxGeometry(4.0, 2.4, 0.08), glassMat);
        back.position.set(0, 1.35, 0.85);
        const seat = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.12, 0.5), woodMat);
        seat.position.set(0, 0.55, 0.45);
        g.add(roof, back, seat);
      } else if (ft.includes('ev')) {
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.4, 1.7, 12), new THREE.MeshStandardMaterial({ color: 0x0f172a }));
        base.position.y = 0.85;
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.25, 12), new THREE.MeshStandardMaterial({ color: 0x10b981, emissive: 0x10b981, emissiveIntensity: 0.6 }));
        cap.position.y = 1.65;
        const screen = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, 0.05), new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
        screen.position.set(0, 1.25, -0.36);
        g.add(base, cap, screen);
      } else {
        for (const lx of [-0.75, 0.75]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.48, 0.55), poleMat);
          leg.position.set(lx, 0.24, 0);
          g.add(leg);
        }
        const seat = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.08, 0.55), woodMat);
        seat.position.set(0, 0.48, 0);
        const back = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.42, 0.07), woodMat);
        back.position.set(0, 0.75, 0.24);
        g.add(seat, back);
      }

      const hit = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 4.5, 6), new THREE.MeshBasicMaterial({ visible: false }));
      hit.position.y = 2.2;
      g.add(hit);
      this.layers.furniture.add(g);

      const entry = { kind: 'furniture', data: item };
      hit.userData.entry = entry;
      this.pickables.push(hit);
    });
  }

  buildUtilities(utilities) {
    if (!utilities.length) return;
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.75, roughness: 0.35 });
    utilities.forEach((u) => {
      const ut = (u.utility_type || 'pipe').toLowerCase();
      const y = u.z_offset != null ? u.z_offset : (ut.includes('wire') || ut.includes('cable') ? 15.0 : -1.5);
      const r = Math.max(0.08, (u.diameter || 0.4) / 2);
      const color = ut.includes('wire') || ut.includes('cable') ? 0xf59e0b : (ut.includes('sewer') ? 0x10b981 : 0xf43f5e);
      const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.5 });

      if (u.geom === 'line') {
        (u.lines || []).forEach((pts) => {
          for (let i = 0; i < pts.length - 1; i++) {
            const [x1, z1] = pts[i], [x2, z2] = pts[i + 1];
            const len = Math.hypot(x2 - x1, z2 - z1);
            if (len < 0.05) continue;
            const cyl = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 10), mat);
            cyl.rotation.x = Math.PI / 2;
            const grp = new THREE.Group();
            grp.add(cyl);
            grp.position.set((x1 + x2) / 2, y, (z1 + z2) / 2);
            grp.lookAt(x2, y, z2);
            this.layers.utilities.add(grp);
          }
        });
      } else {
        // Tapered lattice transmission pylon with cross-arms
        const grp = new THREE.Group();
        grp.position.set(u.x, u.base_elev || 0, u.z);
        const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 1.6, 17.5, 4), steelMat);
        tower.position.y = 8.75;
        tower.castShadow = true;
        const arm1 = new THREE.Mesh(new THREE.BoxGeometry(6.5, 0.35, 0.4), steelMat);
        arm1.position.y = 14.5;
        const arm2 = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.35, 0.4), steelMat);
        arm2.position.y = 16.5;
        grp.add(tower, arm1, arm2);
        this.layers.utilities.add(grp);
      }
    });
  }

  buildTrees(trees) {
    const count = trees.length;
    if (count === 0) return;

    const rand = mulberry32(42);

    // Trunk InstancedMesh
    const trunkGeo = new THREE.CylinderGeometry(0.28, 0.44, 1, 8);
    trunkGeo.translate(0, 0.5, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.95 });
    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    trunkInst.castShadow = true;
    trunkInst.receiveShadow = true;

    // Lower Canopy InstancedMesh
    const canopy1Geo = new THREE.IcosahedronGeometry(1, 1);
    const canopy1Mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, flatShading: true });
    const canopy1Inst = new THREE.InstancedMesh(canopy1Geo, canopy1Mat, count);
    canopy1Inst.castShadow = true;
    canopy1Inst.receiveShadow = true;

    // Upper Canopy InstancedMesh (varied conifer/broad/palm silhouettes via scale)
    const canopy2Geo = new THREE.IcosahedronGeometry(0.75, 1);
    const canopy2Mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, flatShading: true });
    const canopy2Inst = new THREE.InstancedMesh(canopy2Geo, canopy2Mat, count);
    canopy2Inst.castShadow = true;

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const greens = [0x15803d, 0x16a34a, 0x22c55e, 0x166534, 0x4d7c0f, 0x0d9488];
    const treeMeta = [];

    trees.forEach((t, i) => {
      const sp = (t.species || '').toLowerCase();
      const archetype = sp.includes('palm') ? 2 : (sp.includes('conif') || sp.includes('ashoka') ? 1 : i % 5 === 0 ? 1 : i % 7 === 0 ? 2 : 0);
      let trunkH = 2.4 + rand() * 2.4;
      let canopyR = t.canopy_radius || (2.0 + rand() * 1.8);
      let canopyH = canopyR * (0.85 + rand() * 0.45);
      if (archetype === 1) {
        trunkH = 2.0 + rand() * 0.8;
        canopyR *= 0.62;
        canopyH *= 1.65;
      } else if (archetype === 2) {
        trunkH = 5.5 + rand() * 2.5;
        canopyR *= 1.15;
        canopyH *= 0.42;
      }
      const rotY = rand() * Math.PI * 2;
      const trunkS = 0.8 + rand() * 0.5;
      const tiltX = archetype === 2 ? (rand() - 0.5) * 0.06 : 0;
      const tiltZ = archetype === 2 ? (rand() - 0.5) * 0.06 : 0;
      const offX = (rand() - 0.5) * 0.4;
      const offZ = (rand() - 0.5) * 0.4;
      treeMeta.push({ t, archetype, trunkH, canopyR, canopyH, rotY, trunkS, tiltX, tiltZ, offX, offZ });

      dummy.position.set(t.x, PARK_Y - 0.15, t.z);
      dummy.rotation.set(tiltX, rotY, tiltZ);
      dummy.scale.set(trunkS, trunkH, trunkS);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.x, PARK_Y + trunkH * 0.72 + canopyH * 0.35, t.z);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(canopyR, canopyH, canopyR);
      dummy.updateMatrix();
      canopy1Inst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.x + offX, PARK_Y + trunkH * 0.72 + canopyH * 0.92, t.z + offZ);
      dummy.rotation.set(0, rotY + 1.1, 0);
      dummy.scale.set(canopyR * (archetype === 1 ? 0.65 : 0.88), canopyH * 0.85, canopyR * (archetype === 1 ? 0.65 : 0.88));
      dummy.updateMatrix();
      canopy2Inst.setMatrixAt(i, dummy.matrix);

      const baseHex = greens[Math.floor(rand() * greens.length)];
      color.setHex(baseHex).offsetHSL((rand() - 0.5) * 0.03, 0, (rand() - 0.5) * 0.06);
      canopy1Inst.setColorAt(i, color);
      color.offsetHSL(0, 0, 0.04);
      canopy2Inst.setColorAt(i, color);
    });

    trunkInst.instanceMatrix.needsUpdate = true;
    canopy1Inst.instanceMatrix.needsUpdate = true;
    canopy2Inst.instanceMatrix.needsUpdate = true;
    canopy1Inst.instanceColor.needsUpdate = true;
    canopy2Inst.instanceColor.needsUpdate = true;

    trunkInst.userData.isTreeInst = true;
    canopy1Inst.userData.isTreeInst = true;
    canopy2Inst.userData.isTreeInst = true;
    this.treeData = { trunkInst, canopy1Inst, canopy2Inst, treeMeta };
    this.pickables.push(trunkInst, canopy1Inst, canopy2Inst);

    this.layers.trees.add(trunkInst, canopy1Inst, canopy2Inst);
  }

  updateTreeInstance(idx, newTotalH, newCanopyR) {
    if (!this.treeData) return;
    const { trunkInst, canopy1Inst, canopy2Inst, treeMeta } = this.treeData;
    const m = treeMeta[idx];
    if (!m) return;
    const ratio = newTotalH / Math.max(1, m.trunkH + m.canopyH * 1.5);
    const trunkH = m.trunkH * ratio;
    const canopyH = m.canopyH * ratio;
    m.currentHeight = newTotalH;
    m.currentCanopyR = newCanopyR;
    const dummy = new THREE.Object3D();
    const base = PARK_Y - 0.15;
    dummy.position.set(m.t.x, base, m.t.z);
    dummy.rotation.set(m.tiltX, m.rotY, m.tiltZ);
    dummy.scale.set(m.trunkS, trunkH, m.trunkS);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(idx, dummy.matrix);
    dummy.position.set(m.t.x, PARK_Y + trunkH * 0.72 + canopyH * 0.35, m.t.z);
    dummy.rotation.set(0, m.rotY, 0);
    dummy.scale.set(newCanopyR, canopyH, newCanopyR);
    dummy.updateMatrix();
    canopy1Inst.setMatrixAt(idx, dummy.matrix);
    dummy.position.set(m.t.x + m.offX, PARK_Y + trunkH * 0.72 + canopyH * 0.92, m.t.z + m.offZ);
    dummy.rotation.set(0, m.rotY + 1.1, 0);
    dummy.scale.set(newCanopyR * (m.archetype === 1 ? 0.65 : 0.88), canopyH * 0.85, newCanopyR * (m.archetype === 1 ? 0.65 : 0.88));
    dummy.updateMatrix();
    canopy2Inst.setMatrixAt(idx, dummy.matrix);
    trunkInst.instanceMatrix.needsUpdate = true;
    canopy1Inst.instanceMatrix.needsUpdate = true;
    canopy2Inst.instanceMatrix.needsUpdate = true;
  }

  createBulletCameraMesh(accentColor) {
    const head = new THREE.Group();
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35, metalness: 0.25 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3, metalness: 0.6 });
    const accentMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 0.55,
      roughness: 0.3,
    });
    const irMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });

    // Bracket arm
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.65), darkMat);
    arm.position.set(0, -0.08, -0.15);
    head.add(arm);

    // Cylindrical body (pointing -Z)
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.95, 14), whiteMat);
    body.rotation.x = Math.PI / 2;
    body.position.set(0, 0.08, -0.42);
    body.castShadow = true;
    head.add(body);

    // Sunshield hood
    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.07, 1.05), accentMat);
    hood.position.set(0, 0.3, -0.46);
    head.add(hood);

    // Front lens bezel & lens
    const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.08, 14), darkMat);
    bezel.rotation.x = Math.PI / 2;
    bezel.position.set(0, 0.08, -0.9);
    head.add(bezel);

    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 10), darkMat);
    lens.position.set(0, 0.08, -0.94);
    head.add(lens);

    // IR LED dot
    const irLed = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 8), irMat);
    irLed.position.set(0.11, 0.14, -0.94);
    head.add(irLed);

    return head;
  }

  createDomeCameraMesh(accentColor) {
    const head = new THREE.Group();
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35, metalness: 0.2 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.12,
      metalness: 0.8,
      transparent: true,
      opacity: 0.85,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 0.55,
    });

    // Horizontal swan-neck arm pointing -Z
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.65, 10), whiteMat);
    arm.rotation.x = Math.PI / 2;
    arm.position.set(0, 0.15, -0.32);
    head.add(arm);

    // Dome collar
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.14, 16), whiteMat);
    collar.position.set(0, 0.05, -0.62);
    collar.castShadow = true;
    head.add(collar);

    // Glowing accent ring
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.03, 8, 20), accentMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, -0.01, -0.62);
    head.add(ring);

    // Smoked glass hemisphere
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 16, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
      glassMat
    );
    dome.position.set(0, -0.02, -0.62);
    head.add(dome);

    // Inner lens pointing -Z
    const innerLens = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.12, 10), accentMat);
    innerLens.rotation.x = Math.PI / 2;
    innerLens.position.set(0, -0.1, -0.72);
    head.add(innerLens);

    return head;
  }

  createPano360CameraMesh(accentColor) {
    const head = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.3, metalness: 0.4 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2, metalness: 0.7 });
    const accentMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 0.7,
    });

    // Top cap
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.48, 0.16, 20), bodyMat);
    cap.position.set(0, 0.25, 0);
    cap.castShadow = true;
    head.add(cap);

    // Multi-sensor panoramic turret
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.22, 20), darkMat);
    turret.position.set(0, 0.08, 0);
    head.add(turret);

    // 4 radial lenses
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.12, 10), accentMat);
      lens.rotation.z = Math.PI / 2;
      lens.rotation.y = a;
      lens.position.set(Math.cos(a) * 0.38, 0.08, Math.sin(a) * 0.38);
      head.add(lens);
    }

    // Bottom 360° fisheye dome
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 16, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
      darkMat
    );
    dome.position.set(0, -0.02, 0);
    head.add(dome);

    // Glowing halo ring
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.035, 8, 24), accentMat);
    halo.rotation.x = Math.PI / 2;
    halo.position.set(0, 0.25, 0);
    head.add(halo);

    return head;
  }

  createFovSector(fovDeg, rangeM, bearingDeg, colorHex) {
    const group = new THREE.Group();
    const isFull = fovDeg >= 359;
    const fovRad = THREE.MathUtils.degToRad(Math.min(fovDeg, 360));
    const segments = isFull ? 40 : 24;

    // Ground coverage sector in XZ plane, centered around -Z (local forward)
    const shape = new THREE.Shape();
    if (isFull) {
      shape.absarc(0, 0, rangeM, 0, Math.PI * 2, false);
    } else {
      shape.moveTo(0, 0);
      const startAngle = Math.PI / 2 - fovRad / 2; // in 2D shape: +Y is -Z in 3D after rotateX(-PI/2)
      const endAngle = Math.PI / 2 + fovRad / 2;
      shape.absarc(0, 0, rangeM, startAngle, endAngle, false);
      shape.lineTo(0, 0);
    }

    const sectorGeo = new THREE.ShapeGeometry(shape, segments);
    sectorGeo.rotateX(-Math.PI / 2);

    const sectorMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const sectorMesh = new THREE.Mesh(sectorGeo, sectorMat);
    sectorMesh.position.y = PARK_Y + 0.08;
    group.add(sectorMesh);

    // Sector outline arc
    const arcPts = [];
    if (!isFull) arcPts.push(new THREE.Vector3(0, PARK_Y + 0.11, 0));
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const ang = isFull ? t * Math.PI * 2 : -fovRad / 2 + t * fovRad;
      arcPts.push(new THREE.Vector3(Math.sin(ang) * rangeM, PARK_Y + 0.11, -Math.cos(ang) * rangeM));
    }
    if (!isFull) arcPts.push(new THREE.Vector3(0, PARK_Y + 0.11, 0));

    const arcGeo = new THREE.BufferGeometry().setFromPoints(arcPts);
    const arcMat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.6 });
    group.add(new THREE.Line(arcGeo, arcMat));

    // Volumetric frustum rays from mount height (5.0m) down to ground arc
    const mountY = PARK_Y + 5.0;
    const rayPts = [];
    const rayCount = isFull ? 8 : 5;
    for (let i = 0; i < rayCount; i++) {
      const t = isFull ? i / rayCount : i / (rayCount - 1);
      const ang = isFull ? t * Math.PI * 2 : -fovRad / 2 + t * fovRad;
      rayPts.push(new THREE.Vector3(0, mountY, 0));
      rayPts.push(new THREE.Vector3(Math.sin(ang) * rangeM, PARK_Y + 0.1, -Math.cos(ang) * rangeM));
    }
    const rayGeo = new THREE.BufferGeometry().setFromPoints(rayPts);
    const rayMat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.22 });
    group.add(new THREE.LineSegments(rayGeo, rayMat));

    // Orient to bearing_deg
    group.rotation.y = -THREE.MathUtils.degToRad(bearingDeg);
    return { group, sectorMat, arcMat, rayMat, rayGeo };
  }

  buildCameras(cameras) {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.4, metalness: 0.7 });
    const plinthMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.85 });

    cameras.forEach((cam) => {
      const type = cam.type_key in TYPE_COLORS ? cam.type_key : 'bullet';
      const accentColor = TYPE_COLORS[type];
      const poleH = type === 'pano' ? 6.0 : 5.0;

      const camGroup = new THREE.Group();
      camGroup.position.set(cam.x, 0, cam.z);

      // Concrete base plinth
      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 0.35, 10), plinthMat);
      plinth.position.y = PARK_Y + 0.175;
      plinth.receiveShadow = true;
      camGroup.add(plinth);

      // Galvanized steel mounting pole
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, poleH, 10), poleMat);
      pole.position.y = PARK_Y + poleH / 2;
      pole.castShadow = true;
      camGroup.add(pole);

      // Camera head oriented by bearing_deg
      let head;
      if (type === 'bullet') head = this.createBulletCameraMesh(accentColor);
      else if (type === 'dome' || type === 'ptz') head = this.createDomeCameraMesh(accentColor);
      else head = this.createPano360CameraMesh(accentColor);

      if (type === 'ptz') head.scale.set(1.35, 1.35, 1.35);
      const customH = cam.mount_height != null ? Number(cam.mount_height) : null;
      const finalPoleH = customH && !Number.isNaN(customH) ? customH : poleH;
      pole.scale.y = finalPoleH / poleH;
      pole.position.y = PARK_Y + finalPoleH / 2;
      head.position.y = PARK_Y + finalPoleH;
      head.rotation.y = -THREE.MathUtils.degToRad(cam.bearing_deg || 0);
      camGroup.add(head);

      // Selection highlight ring at base
      const ringGeo = new THREE.RingGeometry(0.9, 1.35, 24);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.0,
      });
      const highlightRing = new THREE.Mesh(ringGeo, ringMat);
      highlightRing.position.y = PARK_Y + 0.12;
      camGroup.add(highlightRing);

      // Invisible larger hit cylinder for easy clicking
      const hitMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(1.4, 1.4, poleH + 1.5, 8),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitMesh.position.y = PARK_Y + poleH / 2;
      camGroup.add(hitMesh);

      this.layers[type].add(camGroup);

      // FOV cone group
      const fovObj = this.createFovSector(cam.fov_deg, cam.range_m, cam.bearing_deg || 0, accentColor);
      fovObj.group.position.set(cam.x, 0, cam.z);
      this.layers.fov.add(fovObj.group);

      const entry = {
        kind: 'camera',
        data: cam,
        type,
        group: camGroup,
        head,
        pole,
        poleH: finalPoleH,
        hitMesh,
        fovObj,
        highlightRing,
        mountY: PARK_Y + finalPoleH,
      };
      hitMesh.userData.entry = entry;
      this.pickables.push(hitMesh);
      this.cameraEntries.push(entry);
    });
  }

  buildGates(gates) {
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.75 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35, metalness: 0.35 });
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });

    gates.forEach((gate) => {
      const g = new THREE.Group();
      g.position.set(gate.x, (gate.base_elev || 0) + PARK_Y, gate.z);

      for (const px of [-2.0, 2.0]) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.75, 3.8, 0.75), pillarMat);
        pillar.position.set(px, 1.9, 0);
        pillar.castShadow = true;
        const cap = new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.65, 4), trimMat);
        cap.rotation.y = Math.PI / 4;
        cap.position.set(px, 4.1, 0);
        const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), lampMat);
        lantern.position.set(px, 4.55, 0);
        g.add(pillar, cap, lantern);
      }

      const arch = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.65, 0.85), trimMat);
      arch.position.set(0, 3.85, 0);
      arch.castShadow = true;

      const hit = new THREE.Mesh(new THREE.BoxGeometry(7.0, 5.5, 5.0), new THREE.MeshBasicMaterial({ visible: false }));
      hit.position.y = 2.6;

      g.add(arch, hit);
      this.layers.gates.add(g);

      const entry = { kind: 'gate', data: gate, group: g, hitMesh: hit };
      if (!this.gateEntries) this.gateEntries = [];
      this.gateEntries.push(entry);
      hit.userData.entry = entry;
      this.pickables.push(hit);
    });
  }

  buildPoles(poles) {
    const mastMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.35, metalness: 0.8 });
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xfde047,
      emissiveIntensity: 0.4,
    });

    poles.forEach((pole) => {
      const g = new THREE.Group();
      g.position.set(pole.x, PARK_Y, pole.z);

      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.32, 14, 12), mastMat);
      mast.position.y = 7;
      mast.castShadow = true;
      g.add(mast);

      const crown = new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.08, 8, 18), mastMat);
      crown.rotation.x = Math.PI / 2;
      crown.position.y = 14;
      g.add(crown);

      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.22, 0.35), lampMat);
        head.position.set(Math.cos(a) * 1.1, 13.9, Math.sin(a) * 1.1);
        head.rotation.y = -a;
        g.add(head);
      }

      const ptLight = new THREE.PointLight(0xfef08a, 0, 90, 1.5);
      ptLight.position.set(0, 13.5, 0);
      g.add(ptLight);
      this.poleLights.push({ light: ptLight, mat: lampMat });

      const hit = new THREE.Mesh(
        new THREE.CylinderGeometry(1.5, 1.5, 14.5, 8),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.y = 7.25;
      g.add(hit);

      this.layers.poles.add(g);

      const entry = { kind: 'pole', data: pole, group: g };
      hit.userData.entry = entry;
      this.pickables.push(hit);
    });
  }

  buildCriticalObstructions(cameras) {
    // Global warning markers for trees within 6m directly inside a camera's FOV
    const ringGeo = new THREE.RingGeometry(2.1, 2.7, 20);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.75,
    });
    const seen = new Set();
    cameras.forEach((c) => {
      const obs = c.obstruction;
      if (!obs) return;
      obs.blocking_trees.forEach((bt) => {
        if (bt.dist_m <= 6.0 && !seen.has(bt.tree_id)) {
          seen.add(bt.tree_id);
          const ring = new THREE.Mesh(ringGeo, ringMat);
          ring.position.set(bt.x, PARK_Y + 0.16, bt.z);
          this.layers.obstruction.add(ring);
        }
      });
    });
  }

  populateUI() {
    const counts = this.data.meta.counts;
    document.getElementById('stat-trees').textContent = counts.trees;
    document.getElementById('stat-cctv').textContent = counts.cameras;
    document.getElementById('stat-infra').textContent = counts.gates + counts.poles;

    const bulletCnt = this.cameraEntries.filter((e) => e.type === 'bullet').length;
    const domeCnt = this.cameraEntries.filter((e) => e.type === 'dome').length;
    const panoCnt = this.cameraEntries.filter((e) => e.type === 'pano').length;

    document.getElementById('cnt-buildings').textContent = counts.buildings || 0;
    document.getElementById('cnt-roads').textContent = (counts.roads || 0) + (counts.bridges || 0);
    document.getElementById('cnt-water').textContent = counts.water || 0;
    document.getElementById('cnt-trees').textContent = counts.trees || 0;
    document.getElementById('cnt-bullet').textContent = bulletCnt;
    document.getElementById('cnt-dome').textContent = domeCnt;
    document.getElementById('cnt-pano').textContent = panoCnt;
    document.getElementById('cnt-gates').textContent = counts.gates || 0;
    document.getElementById('cnt-poles').textContent = counts.poles || 0;
    document.getElementById('cnt-furniture').textContent = counts.furniture || 0;
    document.getElementById('cnt-utilities').textContent = counts.utilities || 0;

    // Park fly-to buttons
    const parkBtns = document.getElementById('park-buttons');
    this.data.parks.forEach((p) => {
      const btn = document.createElement('button');
      btn.className = 'pill-btn';
      btn.textContent = p.name.split(',')[0];
      btn.title = p.name;
      btn.addEventListener('click', () => {
        parkBtns.querySelectorAll('.pill-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.flyToPark(p);
      });
      parkBtns.appendChild(btn);
    });

    parkBtns.querySelector('[data-park="all"]').addEventListener('click', (e) => {
      parkBtns.querySelectorAll('.pill-btn').forEach((b) => b.classList.remove('active'));
      e.target.classList.add('active');
      this.exitPov();
      this.flyToOverview(true);
    });

    this.renderCameraList('');
    this.updatePlanKPIs();
    this.initPlannerControls();
  }

  updatePlanKPIs() {
    let minSum = 0;
    let maxSum = 0;
    const ranges = {
      bullet: [2500, 20000],
      dome: [2000, 18000],
      pano: [25000, 150000],
    };
    this.cameraEntries.forEach((e) => {
      const def = ranges[e.type] || [2500, 20000];
      minSum += e.data.price_min || def[0];
      maxSum += e.data.price_max || def[1];
    });
    const el = document.getElementById('plan-cost');
    if (el) el.textContent = `₹${minSum.toLocaleString('en-IN')} – ₹${maxSum.toLocaleString('en-IN')}`;
    const statEl = document.getElementById('stat-cctv');
    if (statEl) statEl.textContent = this.cameraEntries.length;
    const cntB = document.getElementById('cnt-bullet');
    const cntD = document.getElementById('cnt-dome');
    const cntP = document.getElementById('cnt-pano');
    if (cntB) cntB.textContent = this.cameraEntries.filter((e) => e.type === 'bullet').length;
    if (cntD) cntD.textContent = this.cameraEntries.filter((e) => e.type === 'dome').length;
    if (cntP) cntP.textContent = this.cameraEntries.filter((e) => e.type === 'pano').length;
    const cntPtz = document.getElementById('cnt-ptz');
    if (cntPtz) cntPtz.textContent = this.cameraEntries.filter((e) => e.type === 'ptz').length;
  }

  addCameraAt(x, z, typeKey) {
    const minSep = 6.0;
    const tooClose = this.cameraEntries.find((e) => Math.hypot(e.data.x - x, e.data.z - z) < minSep);
    if (tooClose) {
      const st = document.getElementById('share-status');
      if (st) {
        st.style.display = 'block';
        st.textContent = `Cannot place here — too close to Camera #${tooClose.data.camera_no} (min ${minSep}m spacing).`;
      }
      return;
    }
    const sp = CAMERA_SPECS[typeKey] || CAMERA_SPECS.bullet;
    const heightInput = document.getElementById('place-cam-height');
    const mountH = heightInput ? Math.max(2, Math.min(20, parseFloat(heightInput.value) || sp.default_h)) : sp.default_h;
    const nextNo = this.cameraEntries.length + 1;
    const [lon, lat] = this.localToLonLat(x, z);
    const cam = {
      id: Date.now(),
      camera_no: nextNo,
      type_key: typeKey,
      camera_type: sp.camera_type,
      status: 'planned',
      park_name: 'Planned Site',
      mount_height: mountH,
      fov_deg: sp.fov_deg,
      range_m: sp.range_m,
      bearing_deg: 0,
      resolution: sp.resolution,
      ir: 'Yes',
      connectivity: 'Wired / Wireless',
      mii_oem: 'CP Plus / Sparsh / Matrix',
      non_mii_oem: 'Hikvision / Dahua / Axis',
      price_min: sp.price_min,
      price_max: sp.price_max,
      coverage_m2: Math.round(0.5 * sp.range_m * sp.range_m * (sp.fov_deg * Math.PI / 180)),
      lat,
      lon,
      x: Math.round(x * 100) / 100,
      z: Math.round(z * 100) / 100,
    };
    this.data.cameras.push(cam);
    this.buildCameras([cam]);
    const entry = this.cameraEntries[this.cameraEntries.length - 1];
    if (entry.fovObj && entry.fovObj.rayGeo) {
      const posAttr = entry.fovObj.rayGeo.attributes.position;
      for (let i = 0; i < posAttr.count; i += 2) posAttr.setY(i, PARK_Y + mountH);
      posAttr.needsUpdate = true;
    }
    this.recomputeCameraObstruction(entry);
    this.updatePlanKPIs();
    this.selectEntry(entry, false);
  }

  changeCameraType(entry, newTypeKey) {
    if (!entry || entry.kind !== 'camera' || !CAMERA_SPECS[newTypeKey] || entry.type === newTypeKey) return;
    const sp = CAMERA_SPECS[newTypeKey];
    const oldCam = entry.data;
    const updatedCam = {
      ...oldCam,
      type_key: newTypeKey,
      camera_type: sp.camera_type,
      mount_height: sp.default_h,
      fov_deg: sp.fov_deg,
      range_m: sp.range_m,
      resolution: sp.resolution,
      price_min: sp.price_min,
      price_max: sp.price_max,
      coverage_m2: Math.round(0.5 * sp.range_m * sp.range_m * ((sp.fov_deg * Math.PI) / 180)),
    };

    // Remove old mesh & FOV cone
    this.layers[entry.type].remove(entry.group);
    if (entry.fovObj && entry.fovObj.group) this.layers.fov.remove(entry.fovObj.group);
    this.pickables = this.pickables.filter((o) => o !== entry.hitMesh);
    const arrIdx = this.cameraEntries.indexOf(entry);
    this.cameraEntries = this.cameraEntries.filter((e) => e !== entry);

    // Build replacement at exact same location & bearing
    this.buildCameras([updatedCam]);
    const newEntry = this.cameraEntries.pop();
    if (arrIdx >= 0) this.cameraEntries.splice(arrIdx, 0, newEntry);
    else this.cameraEntries.push(newEntry);

    this.data.cameras = this.cameraEntries.map((e) => e.data);
    if (newEntry.fovObj && newEntry.fovObj.rayGeo) {
      const posAttr = newEntry.fovObj.rayGeo.attributes.position;
      for (let i = 0; i < posAttr.count; i += 2) posAttr.setY(i, PARK_Y + sp.default_h);
      posAttr.needsUpdate = true;
    }
    this.recomputeCameraObstruction(newEntry);
    this.updatePlanKPIs();
    this.selectedEntry = null;
    this.selectEntry(newEntry, false);
  }

  removeCameraEntry(entry) {
    if (!entry || entry.kind !== 'camera') return;
    if (this.inPov) this.exitPov();
    this.layers[entry.type].remove(entry.group);
    if (entry.fovObj && entry.fovObj.group) this.layers.fov.remove(entry.fovObj.group);
    this.pickables = this.pickables.filter((o) => o !== entry.hitMesh);
    this.cameraEntries = this.cameraEntries.filter((e) => e !== entry);
    this.data.cameras = this.cameraEntries.map((e) => e.data);
    if (this.viewshedGroup) this.viewshedGroup.clear();
    this.selectedObstructionGroup.clear();
    this.selectedEntry = null;
    this.renderInspector(null);
    this.updatePlanKPIs();
    this.renderCameraList(document.getElementById('cam-search').value);
  }

  _effectiveTreeObstacleRadius(camY, trunkH, topH, canopyR) {
    // 3-zone canopy interaction model:
    // 1. Below canopy: only narrow trunk blocks sightline
    // 2. Inside canopy: full foliage canopy blocks sightline
    // 3. Above canopy: lens clears tree completely
    if (camY > topH + 0.5) return 0;
    if (camY < trunkH) return 0.35;
    return canopyR;
  }

  _getCameraCanopyZone(camY) {
    const trees = (this.data && this.data.trees) || [];
    if (!trees.length) return { label: 'No Trees', color: '#16a34a', note: 'Clear line of sight.' };
    let sumTrunk = 0;
    let sumTop = 0;
    for (let i = 0; i < trees.length; i++) {
      const m = this.treeData && this.treeData.treeMeta[i];
      sumTrunk += (m && m.trunkH) || 3.8;
      sumTop += (m && m.currentHeight) || (m ? m.trunkH + m.canopyH * 1.5 : 8.5);
    }
    const avgTrunk = sumTrunk / trees.length;
    const avgTop = sumTop / trees.length;
    if (camY < avgTrunk) {
      return {
        label: `Below Canopy (< ${avgTrunk.toFixed(1)}m)`,
        color: '#16a34a',
        note: 'Clear sightline window beneath leaves — only narrow trunks (~0.35m) obstruct.',
      };
    }
    if (camY > avgTop + 0.5) {
      return {
        label: `Above Canopy (> ${avgTop.toFixed(1)}m)`,
        color: '#0284c7',
        note: 'Overlooks tree canopies cleanly — best for tall 8–12m+ PTZ masts.',
      };
    }
    return {
      label: `Inside Canopy (${avgTrunk.toFixed(1)}–${avgTop.toFixed(1)}m)`,
      color: '#dc2626',
      note: 'Lens sits inside branches/leaves — severe blind spots & wind motion alerts.',
    };
  }

  _buildTreeGrid(cellSize = 16) {
    const grid = new Map();
    const trees = (this.data && this.data.trees) || [];
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      const m = this.treeData && this.treeData.treeMeta[i];
      const trunkH = (m && m.trunkH) || 3.8;
      const topH = (m && m.currentHeight) || (m ? m.trunkH + m.canopyH * 1.5 : (t.tree_height || 8.5));
      const r = (m && m.currentCanopyR) || t.canopy_radius || 2.5;
      const gx = Math.floor(t.x / cellSize);
      const gz = Math.floor(t.z / cellSize);
      const key = `${gx},${gz}`;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push({ x: t.x, z: t.z, r, trunkH, topH });
    }
    return grid;
  }

  _isInsidePointVisible(cx, cz, camY, px, pz, treeGrid, cellSize) {
    const dx = px - cx;
    const dz = pz - cz;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.5) return true;
    const ux = dx / dist;
    const uz = dz / dist;
    const minGX = Math.floor(Math.min(cx, px) / cellSize) - 1;
    const maxGX = Math.floor(Math.max(cx, px) / cellSize) + 1;
    const minGZ = Math.floor(Math.min(cz, pz) / cellSize) - 1;
    const maxGZ = Math.floor(Math.max(cz, pz) / cellSize) + 1;

    for (let gx = minGX; gx <= maxGX; gx++) {
      for (let gz = minGZ; gz <= maxGZ; gz++) {
        const bucket = treeGrid.get(`${gx},${gz}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const t = bucket[i];
          const effR = this._effectiveTreeObstacleRadius(camY - PARK_Y, t.trunkH, t.topH, t.r);
          if (effR <= 0) continue;
          const tHit = this._rayCircleDist(cx, cz, ux, uz, t.x, t.z, effR);
          if (tHit !== null && tHit < dist - 0.5) return false;
        }
      }
    }
    return true;
  }

  _collectInsideSamples(step = 7) {
    const parks = (this.data && this.data.parks) || [];
    const samples = [];
    for (const p of parks) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const poly of p.polygons || []) {
        for (const [x, z] of poly.exterior || []) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
      }
      for (let x = minX + step / 2; x < maxX; x += step) {
        for (let z = minZ + step / 2; z < maxZ; z += step) {
          const pn = this._pointInAnyPark(x, z);
          if (pn) samples.push({ x, z, parkName: pn });
        }
      }
    }
    return samples;
  }

  _getVisibleSampleIndices(cx, cz, camY, brgDeg, fovDeg, rangeM, samples, treeGrid, cellSize) {
    const is360 = fovDeg >= 359;
    const halfFov = fovDeg / 2;
    const hits = [];
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const dx = s.x - cx;
      const dz = s.z - cz;
      const dist = Math.hypot(dx, dz);
      if (dist > rangeM) continue;
      if (!is360) {
        const ang = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
        const rel = ((ang - brgDeg + 540) % 360) - 180;
        if (Math.abs(rel) > halfFov) continue;
      }
      if (this._isInsidePointVisible(cx, cz, camY, s.x, s.z, treeGrid, cellSize)) {
        hits.push(i);
      }
    }
    return hits;
  }

  _bearingFacesInside(cx, cz, deg) {
    for (const d of [14, 8, 22, 5]) {
      const rad = (deg * Math.PI) / 180;
      const px = cx + Math.sin(rad) * d;
      const pz = cz - Math.cos(rad) * d;
      if (this._pointInAnyPark(px, pz)) return true;
    }
    return false;
  }

  _inwardBearingToCentroid(cx, cz, parkName) {
    const parks = (this.data && this.data.parks) || [];
    const park = parks.find((p) => p.name === parkName) || parks[0];
    if (!park || !park.centroid) return 0;
    const [pcx, pcz] = park.centroid;
    return Math.round(((Math.atan2(pcx - cx, -(pcz - cz)) * 180) / Math.PI + 360) % 360);
  }

  optimiseAllAngles(autoFill = true) {
    const samples = this._collectInsideSamples(8);
    if (!samples.length) return;
    const targetPct = 0.90;
    const cellSize = 16;
    const treeGrid = this._buildTreeGrid(cellSize);
    const trees = (this.data && this.data.trees) || [];

    const specs = {
      bullet: { camera_type: CAMERA_SPECS.bullet.camera_type, fov_deg: CAMERA_SPECS.bullet.fov_deg, range_m: CAMERA_SPECS.bullet.range_m, price_min: CAMERA_SPECS.bullet.price_min, price_max: CAMERA_SPECS.bullet.price_max, resolution: CAMERA_SPECS.bullet.resolution },
      dome: { camera_type: CAMERA_SPECS.dome.camera_type, fov_deg: CAMERA_SPECS.dome.fov_deg, range_m: CAMERA_SPECS.dome.range_m, price_min: CAMERA_SPECS.dome.price_min, price_max: CAMERA_SPECS.dome.price_max, resolution: CAMERA_SPECS.dome.resolution },
      pano: { camera_type: CAMERA_SPECS.pano.camera_type, fov_deg: CAMERA_SPECS.pano.fov_deg, range_m: CAMERA_SPECS.pano.range_m, price_min: CAMERA_SPECS.pano.price_min, price_max: CAMERA_SPECS.pano.price_max, resolution: CAMERA_SPECS.pano.resolution },
      ptz: { camera_type: CAMERA_SPECS.ptz.camera_type, fov_deg: CAMERA_SPECS.ptz.fov_deg, range_m: CAMERA_SPECS.ptz.range_m, price_min: CAMERA_SPECS.ptz.price_min, price_max: CAMERA_SPECS.ptz.price_max, resolution: CAMERA_SPECS.ptz.resolution },
    };

    // Helper: points inside polygon within camera FOV & range (uses elevated mount height for clear park coverage)
    const getCoverageForCandidate = (cx, cz, camY, brgDeg, fovDeg, rangeM) => {
      const is360 = fovDeg >= 359;
      const halfFov = fovDeg / 2;
      const hits = [];
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        const dx = s.x - cx;
        const dz = s.z - cz;
        const dist = Math.hypot(dx, dz);
        if (dist > rangeM) continue;
        if (!is360) {
          const ang = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
          const rel = ((ang - brgDeg + 540) % 360) - 180;
          if (Math.abs(rel) > halfFov) continue;
        }
        // Check obstruction using tree trunks/canopies
        if (this._isInsidePointVisible(cx, cz, camY, s.x, s.z, treeGrid, cellSize)) {
          hits.push(i);
        }
      }
      return hits;
    };

    // When called from Auto Plan (autoFill = false), just re-aim existing cameras STRICTLY INWARD
    if (!autoFill) {
      const covered = new Uint8Array(samples.length);
      let improved = 0;
      this.cameraEntries.forEach((entry) => {
        if (entry.type === 'pano') {
          const idxs = getCoverageForCandidate(entry.data.x, entry.data.z, entry.mountY || (PARK_Y + 6), 0, 360, entry.data.range_m || 30);
          idxs.forEach((i) => { covered[i] = 1; });
          this.recomputeCameraObstruction(entry);
          return;
        }
        const c = entry.data;
        const origBrg = Math.round(c.bearing_deg || 0);
        let bestBrg = this._inwardBearingToCentroid(c.x, c.z, c.park_name);
        let bestScore = -1;
        let bestIdxs = [];
        for (let deg = 0; deg < 360; deg += 15) {
          if (!this._bearingFacesInside(c.x, c.z, deg)) continue;
          const idxs = getCoverageForCandidate(c.x, c.z, entry.mountY || (PARK_Y + 5), deg, c.fov_deg || 110, c.range_m || 50);
          let newCnt = 0;
          for (let k = 0; k < idxs.length; k++) if (!covered[idxs[k]]) newCnt++;
          const score = newCnt * 2 + idxs.length * 0.1;
          if (score > bestScore) {
            bestScore = score;
            bestBrg = deg;
            bestIdxs = idxs;
          }
        }
        bestIdxs.forEach((i) => { covered[i] = 1; });
        c.bearing_deg = bestBrg;
        const rad = -THREE.MathUtils.degToRad(bestBrg);
        if (entry.head) entry.head.rotation.y = rad;
        if (entry.fovObj && entry.fovObj.group) entry.fovObj.group.rotation.y = rad;
        this.recomputeCameraObstruction(entry);
        if (bestBrg !== origBrg) improved++;
      });
      let cnt = 0;
      for (let i = 0; i < covered.length; i++) cnt += covered[i];
      const covPct = ((100 * cnt) / samples.length).toFixed(1);
      const st = document.getElementById('share-status');
      if (st) {
        st.style.display = 'block';
        st.textContent = `Re-aimed ${improved} cameras inward · Inside coverage: ${covPct}%`;
      }
      this.renderCameraList(document.getElementById('cam-search').value);
      return;
    }

    // TRUE SET-COVER OPTIMISATION: Minimum cameras of USER-SELECTED types, ALL facing inside, >= 90% inside coverage
    const allowedTypes = [];
    if (document.getElementById('opt-bullet')?.checked ?? true) allowedTypes.push('bullet');
    if (document.getElementById('opt-dome')?.checked ?? true) allowedTypes.push('dome');
    if (document.getElementById('opt-pano')?.checked ?? true) allowedTypes.push('pano');
    if (document.getElementById('opt-ptz')?.checked ?? false) allowedTypes.push('ptz');
    if (!allowedTypes.length) {
      alert('Select at least one camera type (Bullet, Dome, 360° Pano, or PTZ) for Optimisation.');
      return;
    }
    const allowSet = new Set(allowedTypes);

    // Build candidate pool inside parks (all clean grid points spaced 20m apart)
    const candidates = [];
    const parks = (this.data && this.data.parks) || [];
    for (const p of parks) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const poly of p.polygons || []) {
        for (const [x, z] of poly.exterior || []) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
      }
      for (let x = minX + 6; x < maxX - 6; x += 20) {
        for (let z = minZ + 6; z < maxZ - 6; z += 20) {
          const pn = this._pointInAnyPark(x, z);
          if (!pn) continue;
          const tooClose = trees.some((t) => Math.hypot(t.x - x, t.z - z) < 2.2);
          if (!tooClose) candidates.push({ x, z, parkName: pn });
        }
      }
    }

    // Precompute candidate coverage at elevated optimal mast height (9.5m clears ~8.5m park canopies)
    const optHeight = 9.5;
    const optCamY = PARK_Y + optHeight;
    const options = [];

    const addDirectionalOptions = (cand, typeKey, fovDeg, rangeM, camY) => {
      const halfFov = fovDeg / 2;
      const inRangePts = getCoverageForCandidate(cand.x, cand.z, camY, 0, 360, rangeM);
      if (inRangePts.length < 6) return;
      const ptAng = inRangePts.map((idx) => ({
        idx,
        ang: ((Math.atan2(samples[idx].x - cand.x, -(samples[idx].z - cand.z)) * 180) / Math.PI + 360) % 360,
      }));
      for (let deg = 0; deg < 360; deg += 30) {
        if (!this._bearingFacesInside(cand.x, cand.z, deg)) continue;
        const hits = [];
        for (let k = 0; k < ptAng.length; k++) {
          const rel = ((ptAng[k].ang - deg + 540) % 360) - 180;
          if (Math.abs(rel) <= halfFov) hits.push(ptAng[k].idx);
        }
        if (hits.length >= 6) {
          options.push({ cand, typeKey, brg: deg, hits });
        }
      }
    };

    for (let ci = 0; ci < candidates.length; ci++) {
      const cand = candidates[ci];
      if (allowSet.has('pano')) {
        const panoHits = getCoverageForCandidate(cand.x, cand.z, optCamY, 0, specs.pano.fov_deg, specs.pano.range_m);
        if (panoHits.length >= 6) {
          options.push({ cand, typeKey: 'pano', brg: 0, hits: panoHits });
        }
      }
      if (allowSet.has('dome')) {
        addDirectionalOptions(cand, 'dome', specs.dome.fov_deg, specs.dome.range_m, optCamY);
      }
      if (allowSet.has('bullet')) {
        addDirectionalOptions(cand, 'bullet', specs.bullet.fov_deg, specs.bullet.range_m, optCamY);
      }
      if (allowSet.has('ptz')) {
        addDirectionalOptions(cand, 'ptz', specs.ptz.fov_deg, specs.ptz.range_m, optCamY);
      }
    }

    // Greedy Set-Cover loop: pick the single camera adding MOST new uncovered points,
    // STRICTLY preventing same-location / clustered cameras and strongly penalising overlap!
    const optGoal = document.getElementById('opt-goal')?.value || 'cost';
    const avgCostOf = (typeKey) => {
      const sp = specs[typeKey];
      return sp ? (sp.price_min + sp.price_max) / 2 : 15000;
    };
    const covered = new Uint8Array(samples.length);
    const chosen = [];
    let covCount = 0;
    const maxCams = 60;
    const minCamSpacing = 18.0; // Never place two cameras within 18m of each other

    while (chosen.length < maxCams && covCount / samples.length < targetPct) {
      let bestOpt = null;
      let bestScore = 0;
      let bestNew = 0;

      for (let oi = 0; oi < options.length; oi++) {
        const opt = options[oi];
        // Skip any candidate at the same location or too close to an already-chosen camera
        let tooClose = false;
        for (let cIdx = 0; cIdx < chosen.length; cIdx++) {
          const prev = chosen[cIdx].cand;
          if (Math.hypot(prev.x - opt.cand.x, prev.z - opt.cand.z) < minCamSpacing) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;

        let newCnt = 0;
        let overlapCnt = 0;
        const h = opt.hits;
        for (let k = 0; k < h.length; k++) {
          if (!covered[h[k]]) newCnt++;
          else overlapCnt++;
        }
        if (newCnt < 1) continue;

        let score;
        if (optGoal === 'cost') {
          // Cost-effective: maximise new coverage per ₹10,000 spent (with overlap penalty)
          const effectiveGain = Math.max(0.01, newCnt - overlapCnt * 0.25);
          const costFactor = avgCostOf(opt.typeKey) / 10000;
          score = effectiveGain / costFactor;
        } else {
          // Fewest cameras: maximise new coverage per camera (with overlap penalty & cost tie-break)
          const tieMap = { dome: 0.30, bullet: 0.25, ptz: 0.12, pano: 0.0 };
          score = newCnt - overlapCnt * 0.45 + (tieMap[opt.typeKey] || 0);
        }
        if (score > bestScore) {
          bestScore = score;
          bestNew = newCnt;
          bestOpt = opt;
        }
      }

      if (!bestOpt || bestNew < 1) break;
      let actualAdded = 0;
      for (let k = 0; k < bestOpt.hits.length; k++) {
        const idx = bestOpt.hits[k];
        if (!covered[idx]) {
          covered[idx] = 1;
          covCount++;
          actualAdded++;
        }
      }
      if (actualAdded === 0) break;
      chosen.push(bestOpt);
    }

    // Clear existing cameras & deploy the minimum optimal set (all facing inside!)
    if (this.inPov) this.exitPov();
    ['bullet', 'dome', 'pano', 'ptz'].forEach((t) => this.layers[t].clear());
    this.layers.fov.clear();
    if (this.viewshedGroup) this.viewshedGroup.clear();
    this.selectedObstructionGroup.clear();
    const camHits = new Set(this.cameraEntries.map((e) => e.hitMesh));
    this.pickables = this.pickables.filter((o) => !camHits.has(o));
    this.cameraEntries = [];
    this.data.cameras = [];

    chosen.forEach((opt, idx) => {
      const sp = specs[opt.typeKey];
      const [lon, lat] = this.localToLonLat(opt.cand.x, opt.cand.z);
      const cam = {
        id: Date.now() + idx,
        camera_no: idx + 1,
        type_key: opt.typeKey,
        camera_type: sp.camera_type,
        status: 'planned',
        park_name: opt.cand.parkName,
        fov_deg: sp.fov_deg,
        range_m: sp.range_m,
        bearing_deg: opt.brg,
        resolution: sp.resolution,
        ir: 'Yes',
        connectivity: 'Wired / Wireless',
        mii_oem: 'CP Plus / Sparsh / Matrix',
        non_mii_oem: 'Hikvision / Dahua / Axis',
        price_min: sp.price_min,
        price_max: sp.price_max,
        coverage_m2: Math.round(opt.hits.length * 64),
        lat,
        lon,
        x: Math.round(opt.cand.x * 100) / 100,
        z: Math.round(opt.cand.z * 100) / 100,
      };
      this.data.cameras.push(cam);
      this.buildCameras([cam]);
      const entry = this.cameraEntries[this.cameraEntries.length - 1];
      // Raise pole to optimal canopy-clearing height so 90%+ coverage is physically accurate
      const baseH = entry.type === 'pano' ? 6.0 : 5.0;
      entry.poleH = optHeight;
      entry.mountY = optCamY;
      if (entry.pole) {
        entry.pole.scale.y = optHeight / baseH;
        entry.pole.position.y = PARK_Y + optHeight / 2;
      }
      if (entry.head) entry.head.position.y = optCamY;
      if (entry.hitMesh) entry.hitMesh.position.y = PARK_Y + optHeight / 2;
      if (entry.fovObj && entry.fovObj.rayGeo) {
        const posAttr = entry.fovObj.rayGeo.attributes.position;
        for (let i = 0; i < posAttr.count; i += 2) posAttr.setY(i, optCamY);
        posAttr.needsUpdate = true;
      }
      this.recomputeCameraObstruction(entry);
    });

    const covPct = ((100 * covCount) / samples.length).toFixed(1);
    const typeCounts = {};
    let totalMin = 0;
    let totalMax = 0;
    chosen.forEach((opt) => {
      typeCounts[opt.typeKey] = (typeCounts[opt.typeKey] || 0) + 1;
      const sp = specs[opt.typeKey];
      if (sp) {
        totalMin += sp.price_min;
        totalMax += sp.price_max;
      }
    });
    const labels = { bullet: 'Bullet', dome: 'Dome', pano: '360° Pano', ptz: 'PTZ' };
    const breakdown = Object.entries(typeCounts)
      .map(([k, v]) => `${v} ${labels[k] || k}`)
      .join(', ');
    const goalLbl = optGoal === 'cost' ? 'Cost-Effective' : 'Fewest Cams';
    const costStr = `₹${totalMin.toLocaleString('en-IN')}–₹${totalMax.toLocaleString('en-IN')}`;
    this.updatePlanKPIs();
    this.selectedEntry = null;
    this.renderInspector(null);
    this.renderCameraList(document.getElementById('cam-search').value);
    const st = document.getElementById('share-status');
    if (st) {
      st.style.display = 'block';
      st.textContent = `${goalLbl}: ${chosen.length} cameras (${breakdown || 'none'}) · ${covPct}% coverage · Est. ${costStr}`;
    }
  }

  _buildFovRingLonLat(entry) {
    const c = entry.data;
    const fov = c.fov_deg || 110;
    const rng = c.range_m || 30;
    const brg = c.bearing_deg || 0;
    const is360 = fov >= 359;
    const steps = is360 ? 36 : 20;
    const ring = [];
    if (!is360) ring.push(this.localToLonLat(c.x, c.z));
    for (let i = 0; i <= steps; i++) {
      const deg = is360 ? (i / steps) * 360 : (brg - fov / 2) + (i / steps) * fov;
      const rad = (deg * Math.PI) / 180;
      const px = c.x + Math.sin(rad) * rng;
      const pz = c.z - Math.cos(rad) * rng;
      ring.push(this.localToLonLat(px, pz));
    }
    if (!is360) ring.push(this.localToLonLat(c.x, c.z));
    return ring;
  }

  exportGeoJSON() {
    const features = [];
    // Park boundaries
    ((this.data && this.data.parks) || []).forEach((p) => {
      (p.polygons || []).forEach((poly) => {
        if (!poly.exterior || poly.exterior.length < 3) return;
        const ring = poly.exterior.map(([x, z]) => this.localToLonLat(x, z));
        features.push({
          type: 'Feature',
          properties: { layer: 'park_boundary', name: p.name, area_acres: p.area_acres || null },
          geometry: { type: 'Polygon', coordinates: [ring] },
        });
      });
    });

    // Camera points + FOV polygons
    this.cameraEntries.forEach((e) => {
      const c = e.data;
      const [lon, lat] = this.localToLonLat(c.x, c.z);
      const props = {
        layer: 'camera',
        camera_no: c.camera_no,
        type_key: e.type,
        camera_type: c.camera_type,
        park_name: c.park_name || '',
        bearing_deg: Math.round((c.bearing_deg || 0) * 10) / 10,
        fov_deg: c.fov_deg,
        range_m: c.range_m,
        mount_height_m: e.poleH || 5.0,
        coverage_m2: c.coverage_m2 || null,
        fov_blocked_pct: c.obstruction ? c.obstruction.fov_blocked_pct : 0,
        price_min: c.price_min || null,
        price_max: c.price_max || null,
      };
      features.push({
        type: 'Feature',
        properties: props,
        geometry: { type: 'Point', coordinates: [lon, lat] },
      });
      features.push({
        type: 'Feature',
        properties: { ...props, layer: 'fov_cone' },
        geometry: { type: 'Polygon', coordinates: [this._buildFovRingLonLat(e)] },
      });
    });

    const fc = { type: 'FeatureCollection', features };
    const blob = new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'cctv_plan_3d.geojson';
    a.click();
  }

  exportKML() {
    const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const kmlColor = (type) => {
      // KML uses AABBGGRR
      if (type === 'dome') return '660b9ef5';
      if (type === 'pano') return '66f755a8';
      return '66d4b606';
    };
    const kmlLine = (type) => {
      if (type === 'dome') return 'ff0b9ef5';
      if (type === 'pano') return 'fff755a8';
      return 'ffd4b606';
    };

    const parts = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<kml xmlns="http://www.opengis.net/kml/2.2">',
      '<Document>',
      '<name>2D-3D CCTV Coverage Plan</name>',
      '<Style id="parkStyle"><LineStyle><color>ff15ccfa</color><width>3</width></LineStyle><PolyStyle><color>224f6a2d</color></PolyStyle></Style>',
    ];

    ['bullet', 'dome', 'pano'].forEach((t) => {
      parts.push(`<Style id="fov_${t}"><LineStyle><color>${kmlLine(t)}</color><width>1.5</width></LineStyle><PolyStyle><color>${kmlColor(t)}</color></PolyStyle></Style>`);
    });

    // Parks
    parts.push('<Folder><name>Park Boundaries</name>');
    ((this.data && this.data.parks) || []).forEach((p) => {
      (p.polygons || []).forEach((poly) => {
        if (!poly.exterior || poly.exterior.length < 3) return;
        const coords = poly.exterior.map(([x, z]) => {
          const [lon, lat] = this.localToLonLat(x, z);
          return `${lon},${lat},0`;
        }).join(' ');
        parts.push(`<Placemark><name>${esc(p.name)}</name><styleUrl>#parkStyle</styleUrl><Polygon><outerBoundaryIs><LinearRing><coordinates>${coords}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`);
      });
    });
    parts.push('</Folder>');

    // Cameras + FOV cones
    parts.push('<Folder><name>CCTV Cameras &amp; FOV</name>');
    this.cameraEntries.forEach((e) => {
      const c = e.data;
      const [lon, lat] = this.localToLonLat(c.x, c.z);
      const mh = (e.poleH || 5.0).toFixed(1);
      const desc = `Type: ${c.camera_type}\nPark: ${c.park_name || ''}\nBearing: ${Math.round(c.bearing_deg || 0)}°\nFOV: ${c.fov_deg}°\nRange: ${c.range_m} m\nMount Height: ${mh} m`;
      parts.push(`<Placemark><name>${esc(`Cam #${c.camera_no} (${c.camera_type})`)}</name><description>${esc(desc)}</description><Point><coordinates>${lon},${lat},${mh}</coordinates></Point></Placemark>`);
      const fovCoords = this._buildFovRingLonLat(e).map(([fl, fa]) => `${fl},${fa},0`).join(' ');
      parts.push(`<Placemark><name>${esc(`FOV #${c.camera_no}`)}</name><styleUrl>#fov_${e.type}</styleUrl><Polygon><outerBoundaryIs><LinearRing><coordinates>${fovCoords}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`);
    });
    parts.push('</Folder></Document></kml>');

    const blob = new Blob([parts.join('\n')], { type: 'application/vnd.google-earth.kml+xml;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'cctv_plan_3d.kml';
    a.click();
  }

  exportCamerasCSV() {
    const headers = ['camera_no', 'type_key', 'camera_type', 'x', 'z', 'bearing_deg', 'fov_deg', 'range_m', 'mount_height', 'fov_blocked_pct'];
    const rows = [headers.join(',')];
    this.cameraEntries.forEach((e) => {
      const c = e.data;
      rows.push([
        c.camera_no, c.type_key, `"${c.camera_type}"`, c.x, c.z,
        c.bearing_deg, c.fov_deg, c.range_m, e.poleH || 5,
        c.obstruction ? c.obstruction.fov_blocked_pct : 0,
      ].join(','));
    });
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'planned_cameras_3d.csv';
    a.click();
  }

  exportPlanJSON() {
    const payload = this.cameraEntries.map((e) => ({
      ...e.data,
      mount_height: e.poleH || 5,
    }));
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'planned_cameras_3d.json';
    a.click();
  }

  setEditMode(mode) {
    this.placeMode = mode === 'place';
    this.moveMode = mode === 'move';
    this.drawMode = (mode === 'pick' || mode === 'polygon' || mode === 'rect') ? mode : null;
    if (this.drawMode !== 'polygon' && this.drawMode !== 'rect') {
      this.drawPts = [];
      this.rectStart = null;
      if (this.drawPreviewGroup) this.drawPreviewGroup.clear();
    }
    this.controls.enabled = this.drawMode !== 'rect';

    const bp = document.getElementById('btn-place-cam');
    const btp = document.getElementById('btn-toolbar-place');
    const bm = document.getElementById('btn-move-cam');
    const btm = document.getElementById('btn-toolbar-move');
    const bPick = document.getElementById('btn-pick-area');
    const bPoly = document.getElementById('btn-draw-poly');
    const bRect = document.getElementById('btn-draw-rect');

    if (bp) {
      bp.classList.toggle('active', this.placeMode);
      bp.textContent = this.placeMode ? '✕ Stop' : '➕ Add Camera';
    }
    if (btp) btp.classList.toggle('active', this.placeMode);
    if (bm) {
      bm.classList.toggle('active', this.moveMode);
      bm.textContent = this.moveMode ? '✕ Stop' : '✋ Move';
    }
    if (btm) btm.classList.toggle('active', this.moveMode);
    if (bPick) bPick.classList.toggle('active', this.drawMode === 'pick');
    if (bPoly) bPoly.classList.toggle('active', this.drawMode === 'polygon');
    if (bRect) bRect.classList.toggle('active', this.drawMode === 'rect');

    this.renderer.domElement.style.cursor =
      (this.placeMode || this.drawMode) ? 'crosshair' : (this.moveMode ? 'grab' : 'default');

    const help = document.querySelector('.help-bar');
    if (help) {
      if (this.drawMode === 'polygon') {
        help.innerHTML = '<b>Draw Polygon</b> · Click corners to trace boundary · <b>Double-click</b> or <b>Enter</b> to close · <b>Esc</b> cancel';
      } else if (this.drawMode === 'rect') {
        help.innerHTML = '<b>Draw Rectangle</b> · Click &amp; drag across the map to create a rectangular site boundary';
      } else if (this.drawMode === 'pick') {
        help.innerHTML = '<b>Pick Building / Area</b> · Click any building or park on the map to fetch its OpenStreetMap boundary';
      } else if (this.moveMode) {
        help.innerHTML = '<b>Edit / Move Mode</b> · Drag any CCTV camera across the park/map to reposition it · Click again to finish';
      } else if (this.placeMode) {
        help.innerHTML = '<b>Add Camera Mode</b> · Click anywhere on the map to place a new camera · Click again to finish';
      } else if (this.viewMode === '2d') {
        help.innerHTML = '<b>2D Plan</b> · <b>Left-Drag</b> Pan · <b>Scroll</b> Zoom · <b>Click</b> CCTV / Tree / Gate / Pole to inspect &amp; edit';
      } else {
        help.innerHTML = '<b>Left-Drag</b> Orbit · <b>Right-Drag</b> Pan · <b>Scroll</b> Zoom · <b>Click</b> CCTV / Tree / Gate / Pole to inspect';
      }
    }
  }

  _updateDrawPreview(extraPt = null) {
    if (!this.drawPreviewGroup) return;
    this.drawPreviewGroup.clear();
    const pts = extraPt ? [...this.drawPts, extraPt] : this.drawPts;
    if (!pts.length) return;
    const vPts = pts.map(([x, z]) => new THREE.Vector3(x, PARK_Y + 0.5, z));
    if (vPts.length >= 2) {
      const geo = new THREE.BufferGeometry().setFromPoints(vPts);
      const mat = new THREE.LineBasicMaterial({ color: 0xfacc15, linewidth: 2 });
      this.drawPreviewGroup.add(new THREE.Line(geo, mat));
    }
    const dotGeo = new THREE.SphereGeometry(0.9, 8, 8);
    const dotMat = new THREE.MeshBasicMaterial({ color: 0x0f766e });
    vPts.forEach((v) => {
      const m = new THREE.Mesh(dotGeo, dotMat);
      m.position.copy(v);
      this.drawPreviewGroup.add(m);
    });
  }

  addCustomBoundary(extLocal, name = null) {
    if (!extLocal || extLocal.length < 3) return;
    const ring = extLocal.map(([x, z]) => [Math.round(x * 100) / 100, Math.round(z * 100) / 100]);
    const f = ring[0];
    const l = ring[ring.length - 1];
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) > 0.05) ring.push([f[0], f[1]]);

    // Compute area (shoelace) and centroid
    let area2 = 0;
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < ring.length - 1; i++) {
      const [x1, z1] = ring[i];
      const [x2, z2] = ring[i + 1];
      const cross = x1 * z2 - x2 * z1;
      area2 += cross;
      cx += (x1 + x2) * cross;
      cz += (z1 + z2) * cross;
    }
    const areaM2 = Math.abs(area2) * 0.5;
    if (areaM2 < 4) return;
    const cent = Math.abs(area2) > 1e-4 ? [cx / (3 * area2), cz / (3 * area2)] : [ring[0][0], ring[0][1]];
    const parkId = ((this.data.parks && this.data.parks.length) || 0) + 1;
    const parkName = name || `Custom Site ${parkId}`;
    const newPark = {
      id: parkId,
      name: parkName,
      area_acres: Number((areaM2 / 4046.8564224).toFixed(2)),
      centroid: [Math.round(cent[0] * 100) / 100, Math.round(cent[1] * 100) / 100],
      polygons: [{ exterior: ring, holes: [] }],
    };
    this.data.parks.push(newPark);
    this.buildParks([newPark]);

    // Add quick fly-to button in header
    const parkBtns = document.getElementById('park-buttons');
    if (parkBtns) {
      const btn = document.createElement('button');
      btn.className = 'pill-btn';
      btn.style.cssText = 'min-width:auto; padding:3px 7px; font-size:10px;';
      btn.textContent = parkName.split(',')[0].slice(0, 12);
      btn.title = parkName;
      btn.addEventListener('click', () => {
        parkBtns.querySelectorAll('.pill-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.flyToPark(newPark);
      });
      parkBtns.appendChild(btn);
    }

    const st = document.getElementById('share-status');
    if (st) {
      st.style.display = 'block';
      st.textContent = `Added boundary "${parkName}" (${Math.round(areaM2).toLocaleString('en-IN')} m² · ${newPark.area_acres} acres)`;
    }
  }

  async pickAreaAt(lon, lat) {
    const st = document.getElementById('share-status');
    if (st) {
      st.style.display = 'block';
      st.textContent = `Picking OSM boundary at ${lat.toFixed(5)}, ${lon.toFixed(5)}...`;
    }
    try {
      const resp = await fetch(`http://192.168.6.192:5000/api/v1/pick?lat=${lat}&lon=${lon}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const res = await resp.json();
      const ring = res.ring || res.polygon || res.geometry?.coordinates?.[0];
      if (Array.isArray(ring) && ring.length >= 3) {
        const local = ring.map(([rlon, rlat]) => this.lonLatToLocal(rlon, rlat));
        this.addCustomBoundary(local, res.name || 'Picked OSM Area');
      } else if (st) {
        st.textContent = 'No OSM building/area found there — try Draw polygon or Draw rectangle.';
      }
    } catch (err) {
      if (st) st.textContent = `Pick API unavailable (${err.message}). Use Draw polygon or Draw rectangle instead.`;
    }
  }

  async importBoundaryFile(file) {
    const st = document.getElementById('share-status');
    const name = file.name.toLowerCase();
    try {
      if (name.endsWith('.geojson') || name.endsWith('.json')) {
        const text = await file.text();
        const geo = JSON.parse(text);
        const feats = geo.type === 'FeatureCollection' ? geo.features : (geo.type === 'Feature' ? [geo] : [{ type: 'Feature', properties: {}, geometry: geo }]);
        let polyCnt = 0;
        let ptCnt = 0;
        feats.forEach((f, idx) => {
          const g = f.geometry;
          if (!g) return;
          const fname = f.properties?.name || f.properties?.Name || `${file.name.replace(/\.[^.]+$/, '')} ${idx + 1}`;
          if (g.type === 'Polygon' && g.coordinates?.[0]) {
            this.addCustomBoundary(g.coordinates[0].map(([lo, la]) => this.lonLatToLocal(lo, la)), fname);
            polyCnt++;
          } else if (g.type === 'MultiPolygon') {
            g.coordinates.forEach((poly, pi) => {
              if (poly?.[0]) {
                this.addCustomBoundary(poly[0].map(([lo, la]) => this.lonLatToLocal(lo, la)), `${fname}-${pi + 1}`);
                polyCnt++;
              }
            });
          } else if (g.type === 'Point' && Array.isArray(g.coordinates)) {
            const [lx, lz] = this.lonLatToLocal(g.coordinates[0], g.coordinates[1]);
            this.addCameraAt(lx, lz, f.properties?.type_key || 'bullet');
            ptCnt++;
          }
        });
        if (st) {
          st.style.display = 'block';
          st.textContent = `Imported ${polyCnt} boundaries & ${ptCnt} points from ${file.name}`;
        }
        return;
      }

      if (name.endsWith('.kml')) {
        const text = await file.text();
        const doc = new DOMParser().parseFromString(text, 'text/xml');
        const pms = Array.from(doc.getElementsByTagName('Placemark'));
        let polyCnt = 0;
        let ptCnt = 0;
        pms.forEach((pm, idx) => {
          const pname = pm.getElementsByTagName('name')[0]?.textContent || `KML Area ${idx + 1}`;
          const polys = pm.getElementsByTagName('Polygon');
          if (polys.length > 0) {
            const cText = polys[0].getElementsByTagName('coordinates')[0]?.textContent?.trim();
            if (cText) {
              const pts = cText.split(/\s+/).map((tok) => tok.split(',').map(Number)).filter((a) => a.length >= 2 && !Number.isNaN(a[0]));
              if (pts.length >= 3) {
                this.addCustomBoundary(pts.map(([lo, la]) => this.lonLatToLocal(lo, la)), pname);
                polyCnt++;
              }
            }
          }
          const ptEl = pm.getElementsByTagName('Point')[0];
          if (ptEl) {
            const cText = ptEl.getElementsByTagName('coordinates')[0]?.textContent?.trim();
            if (cText) {
              const [lo, la] = cText.split(',').map(Number);
              if (!Number.isNaN(lo) && !Number.isNaN(la)) {
                const [lx, lz] = this.lonLatToLocal(lo, la);
                this.addCameraAt(lx, lz, 'bullet');
                ptCnt++;
              }
            }
          }
        });
        if (st) {
          st.style.display = 'block';
          st.textContent = `Imported ${polyCnt} boundaries & ${ptCnt} points from ${file.name}`;
        }
        return;
      }

      // Fallback for .zip (Shapefile), .kmz, .gpkg, .csv, .wkt via Python API
      const fd = new FormData();
      fd.append('files', file);
      const resp = await fetch('http://192.168.6.192:5000/api/v1/import', { method: 'POST', body: fd });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      let pCnt = 0;
      (data.polygons || []).forEach((p, idx) => {
        const ring = p.ring || p.coordinates?.[0];
        if (Array.isArray(ring) && ring.length >= 3) {
          this.addCustomBoundary(ring.map(([lo, la]) => this.lonLatToLocal(lo, la)), p.name || `Imported ${idx + 1}`);
          pCnt++;
        }
      });
      if (st) {
        st.style.display = 'block';
        st.textContent = `Imported ${pCnt} boundaries via API from ${file.name}`;
      }
    } catch (err) {
      if (st) {
        st.style.display = 'block';
        st.textContent = `Import error: ${err.message}`;
      }
    }
  }

  clearAllCameras() {
    if (!confirm('Clear all cameras from the map?')) return;
    if (this.inPov) this.exitPov();
    ['bullet', 'dome', 'pano', 'ptz'].forEach((t) => this.layers[t].clear());
    this.layers.fov.clear();
    if (this.viewshedGroup) this.viewshedGroup.clear();
    this.selectedObstructionGroup.clear();
    const camHits = new Set(this.cameraEntries.map((e) => e.hitMesh));
    this.pickables = this.pickables.filter((o) => !camHits.has(o));
    this.cameraEntries = [];
    this.data.cameras = [];
    this.selectedEntry = null;
    this.renderInspector(null);
    this.updatePlanKPIs();
    this.renderCameraList(document.getElementById('cam-search').value);
  }

  _pointInRing(x, z, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], zi = ring[i][1];
      const xj = ring[j][0], zj = ring[j][1];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi) {
        inside = !inside;
      }
    }
    return inside;
  }

  _pointInAnyPark(x, z) {
    const parks = (this.data && this.data.parks) || [];
    for (const p of parks) {
      for (const poly of p.polygons || []) {
        if (poly.exterior && this._pointInRing(x, z, poly.exterior)) return p.name;
      }
    }
    return null;
  }

  localToLonLat(x, z) {
    const mLat = 111132.92;
    const mLon = 111412.84 * Math.cos((this.data.meta.origin_lat * Math.PI) / 180);
    return [
      Number((this.data.meta.origin_lon + x / mLon).toFixed(7)),
      Number((this.data.meta.origin_lat - z / mLat).toFixed(7)),
    ];
  }

  lonLatToLocal(lon, lat) {
    const mLat = 111132.92;
    const mLon = 111412.84 * Math.cos((this.data.meta.origin_lat * Math.PI) / 180);
    return [
      Math.round((lon - this.data.meta.origin_lon) * mLon * 100) / 100,
      Math.round((this.data.meta.origin_lat - lat) * mLat * 100) / 100,
    ];
  }

  async runAutoPlan() {
    const targetCount = Math.max(1, Math.min(80, parseInt(document.getElementById('auto-cam-count')?.value || '20', 10)));
    const allowBullet = document.getElementById('ap-bullet')?.checked ?? true;
    const allowDome = document.getElementById('ap-dome')?.checked ?? true;
    const allowPano = document.getElementById('ap-pano')?.checked ?? true;
    const allowPtz = document.getElementById('ap-ptz')?.checked ?? false;
    const types = [];
    if (allowBullet) types.push('bullet');
    if (allowDome) types.push('dome');
    if (allowPano) types.push('pano');
    if (allowPtz) types.push('ptz');
    if (!types.length) {
      alert('Select at least one camera type (Bullet, Dome, or 360° Pano).');
      return;
    }

    const st = document.getElementById('share-status');
    const parks = (this.data && this.data.parks) || [];
    if (!parks.length) return;

    // Try the Python CCTV Coverage Planner API first (CORS enabled)
    if (st) {
      st.style.display = 'block';
      st.textContent = 'Running Auto Plan via Python API engine...';
    }
    try {
      const apiBase = 'http://192.168.6.192:5000/api/v1';
      const firstPark = parks[0];
      const ext = firstPark.polygons?.[0]?.exterior || [];
      if (ext.length >= 3) {
        const ring = ext.map(([x, z]) => this.localToLonLat(x, z));
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);
        const resp = await fetch(`${apiBase}/plan/auto`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            site: { name: firstPark.name, ring },
            settings: {
              env: 'Outdoor',
              types,
              goal: { kind: 'count', count: targetCount },
            },
          }),
        });
        clearTimeout(timer);
        if (resp.ok) {
          const data = await resp.json();
          const plan = data.plans?.[0];
          const cams = plan?.cameras || [];
          if (cams.length > 0) {
            if (this.inPov) this.exitPov();
            ['bullet', 'dome', 'pano', 'ptz'].forEach((t) => this.layers[t].clear());
            this.layers.fov.clear();
            if (this.viewshedGroup) this.viewshedGroup.clear();
            this.selectedObstructionGroup.clear();
            const camHits = new Set(this.cameraEntries.map((e) => e.hitMesh));
            this.pickables = this.pickables.filter((o) => !camHits.has(o));
            this.cameraEntries = [];
            this.data.cameras = [];

            cams.forEach((ac, idx) => {
              const tKey = ac.type_key || ac.type || types[idx % types.length];
              const [lx, lz] = this.lonLatToLocal(ac.lon, ac.lat);
              const cam = {
                id: Date.now() + idx,
                camera_no: ac.camera_no || idx + 1,
                type_key: tKey === 'pano' || tKey === 'dome' ? tKey : 'bullet',
                camera_type: ac.camera_type || (tKey === 'pano' ? '360° Panoramic' : tKey === 'dome' ? 'Dome Camera' : 'Bullet Camera'),
                status: 'planned',
                park_name: firstPark.name,
                fov_deg: ac.fov_deg || ac.fov || (tKey === 'pano' ? 360 : 110),
                range_m: ac.range_m || ac.range || (tKey === 'bullet' ? 50 : 30),
                bearing_deg: ac.bearing_deg || ac.bearing || ac.azimuth || 0,
                resolution: ac.resolution || '2–8 MP',
                ir: 'Yes',
                connectivity: 'Wired / Wireless',
                price_min: ac.price_min || (tKey === 'pano' ? 25000 : tKey === 'dome' ? 2000 : 2500),
                price_max: ac.price_max || (tKey === 'pano' ? 150000 : tKey === 'dome' ? 18000 : 20000),
                coverage_m2: ac.coverage_m2 || null,
                lat: ac.lat,
                lon: ac.lon,
                x: lx,
                z: lz,
              };
              this.data.cameras.push(cam);
              this.buildCameras([cam]);
              this.recomputeCameraObstruction(this.cameraEntries[this.cameraEntries.length - 1]);
            });
            this.updatePlanKPIs();
            this.renderCameraList(document.getElementById('cam-search').value);
            if (st) {
              const cov = plan.coverage_pct != null ? ` · ${plan.coverage_pct.toFixed(1)}% covered` : '';
              st.textContent = `Python API planned ${cams.length} cameras in ${firstPark.name}${cov}`;
            }
            return;
          }
        }
      }
    } catch (apiErr) {
      console.warn('Reference API unavailable, using built-in 3D Auto-Plan solver:', apiErr);
    }

    // Fallback: built-in client-side greedy solver inside all parks
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    parks.forEach((p) => (p.polygons || []).forEach((poly) => (poly.exterior || []).forEach(([x, z]) => {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    })));

    const step = 18;
    const candidates = [];
    for (let x = minX + 8; x < maxX - 8; x += step) {
      for (let z = minZ + 8; z < maxZ - 8; z += step) {
        const pn = this._pointInAnyPark(x, z);
        if (!pn) continue;
        // Skip spots right inside a tree trunk (< 3m)
        const tooCloseTree = (this.data.trees || []).some((t) => Math.hypot(t.x - x, t.z - z) < 3.0);
        if (tooCloseTree) continue;
        candidates.push({ x, z, parkName: pn });
      }
    }
    if (!candidates.length) {
      alert('No clear candidate positions found inside park boundaries.');
      return;
    }

    // Clear previous cameras silently and place optimised greedy set
    if (this.inPov) this.exitPov();
    ['bullet', 'dome', 'pano', 'ptz'].forEach((t) => this.layers[t].clear());
    this.layers.fov.clear();
    if (this.viewshedGroup) this.viewshedGroup.clear();
    this.selectedObstructionGroup.clear();
    const camHits = new Set(this.cameraEntries.map((e) => e.hitMesh));
    this.pickables = this.pickables.filter((o) => !camHits.has(o));
    this.cameraEntries = [];
    this.data.cameras = [];

    const specs = {
      bullet: { camera_type: CAMERA_SPECS.bullet.camera_type, fov_deg: CAMERA_SPECS.bullet.fov_deg, range_m: CAMERA_SPECS.bullet.range_m, price_min: CAMERA_SPECS.bullet.price_min, price_max: CAMERA_SPECS.bullet.price_max, resolution: CAMERA_SPECS.bullet.resolution },
      dome: { camera_type: CAMERA_SPECS.dome.camera_type, fov_deg: CAMERA_SPECS.dome.fov_deg, range_m: CAMERA_SPECS.dome.range_m, price_min: CAMERA_SPECS.dome.price_min, price_max: CAMERA_SPECS.dome.price_max, resolution: CAMERA_SPECS.dome.resolution },
      pano: { camera_type: CAMERA_SPECS.pano.camera_type, fov_deg: CAMERA_SPECS.pano.fov_deg, range_m: CAMERA_SPECS.pano.range_m, price_min: CAMERA_SPECS.pano.price_min, price_max: CAMERA_SPECS.pano.price_max, resolution: CAMERA_SPECS.pano.resolution },
      ptz: { camera_type: CAMERA_SPECS.ptz.camera_type, fov_deg: CAMERA_SPECS.ptz.fov_deg, range_m: CAMERA_SPECS.ptz.range_m, price_min: CAMERA_SPECS.ptz.price_min, price_max: CAMERA_SPECS.ptz.price_max, resolution: CAMERA_SPECS.ptz.resolution },
    };
    const trees = this.data.trees || [];
    const placed = [];

    for (let k = 0; k < targetCount; k++) {
      let best = null;
      let bestScore = -Infinity;
      const typeKey = types[k % types.length];
      const sp = specs[typeKey];

      // Evaluate a spaced subset for speed
      for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i];
        const minDistPlaced = placed.length
          ? Math.min(...placed.map((p) => Math.hypot(p.x - cand.x, p.z - cand.z)))
          : 999;
        if (minDistPlaced < 26) continue;

        // Penalize trees right in front of the spot
        let nearTrees = 0;
        for (let t = 0; t < trees.length; t++) {
          if (Math.hypot(trees[t].x - cand.x, trees[t].z - cand.z) < 12) nearTrees++;
        }
        const score = Math.min(minDistPlaced, 90) - nearTrees * 14;
        if (score > bestScore) {
          bestScore = score;
          best = cand;
        }
      }
      if (!best) break;
      placed.push(best);

      // Compute approximate lat/lon offset
      const mLat = 111132.92;
      const mLon = 111412.84 * Math.cos((this.data.meta.origin_lat * Math.PI) / 180);
      const cam = {
        id: Date.now() + k,
        camera_no: k + 1,
        type_key: typeKey,
        camera_type: sp.camera_type,
        status: 'planned',
        park_name: best.parkName,
        fov_deg: sp.fov_deg,
        range_m: sp.range_m,
        bearing_deg: (k * 67) % 360,
        resolution: sp.resolution,
        ir: 'Yes',
        connectivity: 'Wired / Wireless',
        mii_oem: 'CP Plus / Sparsh / Matrix',
        non_mii_oem: 'Hikvision / Dahua / Axis',
        price_min: sp.price_min,
        price_max: sp.price_max,
        coverage_m2: Math.round(0.5 * sp.range_m * sp.range_m * ((sp.fov_deg * Math.PI) / 180)),
        lat: Number((this.data.meta.origin_lat - best.z / mLat).toFixed(7)),
        lon: Number((this.data.meta.origin_lon + best.x / mLon).toFixed(7)),
        x: Math.round(best.x * 100) / 100,
        z: Math.round(best.z * 100) / 100,
      };
      this.data.cameras.push(cam);
      this.buildCameras([cam]);
    }

    // Orient every placed camera for max visible coverage inside polygons (without auto-adding beyond Count)
    this.optimiseAllAngles(false);
    this.updatePlanKPIs();
    this.renderCameraList(document.getElementById('cam-search').value);
    if (st) {
      st.style.display = 'block';
      st.textContent = `Auto-planned ${placed.length} cameras inside parks & optimised angles.`;
    }
  }

  initPlannerControls() {
    const selCamType = document.getElementById('place-cam-type');
    const inpCamH = document.getElementById('place-cam-height');
    const noteEl = document.getElementById('place-cam-note');
    if (selCamType && !selCamType.dataset.bound) {
      selCamType.dataset.bound = '1';
      const syncCamPreset = () => {
        const sp = CAMERA_SPECS[selCamType.value] || CAMERA_SPECS.bullet;
        if (inpCamH) inpCamH.value = String(sp.default_h);
        if (noteEl) {
          noteEl.innerHTML = `<b>Typical:</b> ${sp.h_range} · <b>Best:</b> ${sp.best_location}<br/><b>Note:</b> ${sp.note}`;
        }
      };
      selCamType.addEventListener('change', syncCamPreset);
      syncCamPreset();
    }

    const btnPlace = document.getElementById('btn-place-cam');
    const btnTbPlace = document.getElementById('btn-toolbar-place');
    const togglePlace = () => this.setEditMode(this.placeMode ? 'orbit' : 'place');
    if (btnPlace && !btnPlace.dataset.bound) {
      btnPlace.dataset.bound = '1';
      btnPlace.addEventListener('click', togglePlace);
    }
    if (btnTbPlace && !btnTbPlace.dataset.bound) {
      btnTbPlace.dataset.bound = '1';
      btnTbPlace.addEventListener('click', togglePlace);
    }

    const btnMove = document.getElementById('btn-move-cam');
    const btnTbMove = document.getElementById('btn-toolbar-move');
    const toggleMove = () => this.setEditMode(this.moveMode ? 'orbit' : 'move');
    if (btnMove && !btnMove.dataset.bound) {
      btnMove.dataset.bound = '1';
      btnMove.addEventListener('click', toggleMove);
    }
    if (btnTbMove && !btnTbMove.dataset.bound) {
      btnTbMove.dataset.bound = '1';
      btnTbMove.addEventListener('click', toggleMove);
    }

    const btnPick = document.getElementById('btn-pick-area');
    if (btnPick && !btnPick.dataset.bound) {
      btnPick.dataset.bound = '1';
      btnPick.addEventListener('click', () => this.setEditMode(this.drawMode === 'pick' ? 'orbit' : 'pick'));
    }

    const btnPoly = document.getElementById('btn-draw-poly');
    if (btnPoly && !btnPoly.dataset.bound) {
      btnPoly.dataset.bound = '1';
      btnPoly.addEventListener('click', () => this.setEditMode(this.drawMode === 'polygon' ? 'orbit' : 'polygon'));
    }

    const btnRect = document.getElementById('btn-draw-rect');
    if (btnRect && !btnRect.dataset.bound) {
      btnRect.dataset.bound = '1';
      btnRect.addEventListener('click', () => this.setEditMode(this.drawMode === 'rect' ? 'orbit' : 'rect'));
    }

    const inpBoundary = document.getElementById('inp-import-boundary');
    if (inpBoundary && !inpBoundary.dataset.bound) {
      inpBoundary.dataset.bound = '1';
      inpBoundary.addEventListener('change', (ev) => {
        const file = ev.target.files?.[0];
        if (file) this.importBoundaryFile(file);
        ev.target.value = '';
      });
    }

    const btnAuto = document.getElementById('btn-auto-plan');
    if (btnAuto && !btnAuto.dataset.bound) {
      btnAuto.dataset.bound = '1';
      btnAuto.addEventListener('click', () => this.runAutoPlan());
    }

    const btnClear = document.getElementById('btn-clear-cams');
    if (btnClear && !btnClear.dataset.bound) {
      btnClear.dataset.bound = '1';
      btnClear.addEventListener('click', () => this.clearAllCameras());
    }

    const btnOpt = document.getElementById('btn-opt-angles');
    if (btnOpt && !btnOpt.dataset.bound) {
      btnOpt.dataset.bound = '1';
      btnOpt.addEventListener('click', () => this.optimiseAllAngles());
    }

    const btnShare = document.getElementById('btn-share-plan');
    if (btnShare && !btnShare.dataset.bound) {
      btnShare.dataset.bound = '1';
      btnShare.addEventListener('click', () => {
        const compact = this.cameraEntries.map((e) => ({
          id: e.data.id,
          camera_no: e.data.camera_no,
          type_key: e.type,
          camera_type: e.data.camera_type,
          park_name: e.data.park_name || '',
          fov_deg: e.data.fov_deg,
          range_m: e.data.range_m,
          bearing_deg: Math.round(e.data.bearing_deg || 0),
          lat: e.data.lat,
          lon: e.data.lon,
          x: e.data.x,
          z: e.data.z,
          price_min: e.data.price_min,
          price_max: e.data.price_max,
          resolution: e.data.resolution,
          ir: e.data.ir,
        }));
        const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(compact))));
        const host = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
          ? this.lanHost
          : window.location.host;
        const shareUrl = `${window.location.protocol}//${host}/#plan=${b64}`;
        window.location.hash = `plan=${b64}`;
        navigator.clipboard?.writeText(shareUrl).catch(() => {});
        const st = document.getElementById('share-status');
        if (st) {
          st.style.display = 'block';
          st.textContent = `Copied share link: http://${host}/ (with ${compact.length} cameras)`;
        }
      });
    }

    const btnGeo = document.getElementById('btn-export-geojson');
    if (btnGeo && !btnGeo.dataset.bound) {
      btnGeo.dataset.bound = '1';
      btnGeo.addEventListener('click', () => this.exportGeoJSON());
    }

    const btnKml = document.getElementById('btn-export-kml');
    if (btnKml && !btnKml.dataset.bound) {
      btnKml.dataset.bound = '1';
      btnKml.addEventListener('click', () => this.exportKML());
    }

    const btnCsv = document.getElementById('btn-export-csv');
    if (btnCsv && !btnCsv.dataset.bound) {
      btnCsv.dataset.bound = '1';
      btnCsv.addEventListener('click', () => this.exportCamerasCSV());
    }

    const btnJson = document.getElementById('btn-export-json');
    if (btnJson && !btnJson.dataset.bound) {
      btnJson.dataset.bound = '1';
      btnJson.addEventListener('click', () => this.exportPlanJSON());
    }

    const inpJson = document.getElementById('inp-import-json');
    if (inpJson && !inpJson.dataset.bound) {
      inpJson.dataset.bound = '1';
      inpJson.addEventListener('change', (ev) => {
        const file = ev.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const arr = JSON.parse(String(reader.result));
            if (Array.isArray(arr)) {
              arr.forEach((c) => {
                this.data.cameras.push(c);
                this.buildCameras([c]);
                this.recomputeCameraObstruction(this.cameraEntries[this.cameraEntries.length - 1]);
              });
              this.updatePlanKPIs();
              this.renderCameraList(document.getElementById('cam-search').value);
            }
          } catch (err) {
            alert('Invalid JSON file: ' + err);
          }
        };
        reader.readAsText(file);
      });
    }
  }

  renderCameraList(query) {
    const listEl = document.getElementById('cam-list');
    listEl.innerHTML = '';
    const q = query.trim().toLowerCase();

    this.cameraEntries
      .filter((e) => {
        const obs = e.data.obstruction || { severity: 'Clear' };
        if (this.sevFilter !== 'all' && obs.severity !== this.sevFilter) return false;
        if (!q) return true;
        const c = e.data;
        return (
          String(c.camera_no).includes(q) ||
          c.camera_type.toLowerCase().includes(q) ||
          c.type_key.toLowerCase().includes(q) ||
          c.park_name.toLowerCase().includes(q) ||
          obs.severity.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.data.obstruction?.fov_blocked_pct || 0) - (a.data.obstruction?.fov_blocked_pct || 0))
      .forEach((entry) => {
        const c = entry.data;
        const obs = c.obstruction || { severity: 'Clear', fov_blocked_pct: 0 };
        const row = document.createElement('div');
        row.className = 'cam-row' + (this.selectedEntry === entry ? ' selected' : '');
        row.innerHTML = `
          <div class="cam-row-left">
            <span class="dot" style="background: ${TYPE_HEX[entry.type]}"></span>
            <div>
              <div class="cam-row-title">#${c.camera_no ?? c.id} · ${c.camera_type}</div>
              <div class="cam-row-sub">${c.park_name || 'Park'} · ${obs.trees_in_fov || 0} trees</div>
            </div>
          </div>
          <span class="sev-badge sev-${obs.severity}">${obs.severity === 'Clear' ? 'Clear' : obs.fov_blocked_pct + '%'}</span>
        `;
        row.addEventListener('click', () => {
          this.selectEntry(entry, true);
        });
        listEl.appendChild(row);
      });
  }

  selectEntry(entry, fly = false) {
    // Clear previous highlight
    if (this.selectedEntry && this.selectedEntry.kind === 'camera') {
      this.selectedEntry.highlightRing.material.opacity = 0;
      this.selectedEntry.fovObj.sectorMat.opacity = 0.16;
      this.selectedEntry.fovObj.arcMat.opacity = 0.6;
    }

    this.selectedEntry = entry;
    this.selectedObstructionGroup.clear();
    if (this.viewshedGroup) this.viewshedGroup.clear();

    if (entry && entry.kind === 'camera') {
      entry.highlightRing.material.opacity = 0.95;
      entry.fovObj.sectorMat.opacity = 0.34;
      entry.fovObj.arcMat.opacity = 1.0;

      // Draw red 3D sightline rays & rings to obstructing trees
      const obs = entry.data.obstruction;
      if (obs && obs.blocking_trees && obs.blocking_trees.length > 0) {
        const rayPts = [];
        const treeRingGeo = new THREE.RingGeometry(1.9, 2.5, 20);
        treeRingGeo.rotateX(-Math.PI / 2);
        const treeRingMat = new THREE.MeshBasicMaterial({
          color: 0xef4444,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.9,
        });
        obs.blocking_trees.forEach((bt) => {
          rayPts.push(new THREE.Vector3(entry.data.x, entry.mountY, entry.data.z));
          rayPts.push(new THREE.Vector3(bt.x, PARK_Y + 3.5, bt.z));
          const tr = new THREE.Mesh(treeRingGeo, treeRingMat);
          tr.position.set(bt.x, PARK_Y + 0.18, bt.z);
          this.selectedObstructionGroup.add(tr);
        });
        const rayGeo = new THREE.BufferGeometry().setFromPoints(rayPts);
        const rayMat = new THREE.LineBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.85 });
        this.selectedObstructionGroup.add(new THREE.LineSegments(rayGeo, rayMat));
      }

      if (fly) {
        this.exitPov();
        const pos = new THREE.Vector3(entry.data.x + 22, 24, entry.data.z + 26);
        const tgt = new THREE.Vector3(entry.data.x, 4, entry.data.z);
        this.flyTo(pos, tgt);
      }
    } else if (entry && fly) {
      this.exitPov();
      const pos = new THREE.Vector3(entry.data.x + 18, 18, entry.data.z + 22);
      const tgt = new THREE.Vector3(entry.data.x, 3, entry.data.z);
      this.flyTo(pos, tgt);
    }

    if (entry && entry.kind === 'camera') this.computeViewshed(entry);
    this.renderInspector(entry);
    this.renderCameraList(document.getElementById('cam-search').value);
  }


  _rayCircleDist(ox, oz, dx, dz, cx, cz, r) {
    const fx = ox - cx;
    const fz = oz - cz;
    const b = 2 * (fx * dx + fz * dz);
    const c = fx * fx + fz * fz - r * r;
    const disc = b * b - 4 * c;
    if (disc < 0) return null;
    const s = Math.sqrt(disc);
    const t1 = (-b - s) / 2;
    if (t1 > 0.2) return t1;
    const t2 = (-b + s) / 2;
    if (t2 > 0.2) return 0.2;
    return null;
  }

  _raySegDist(ox, oz, dx, dz, x1, z1, x2, z2) {
    const vx = x2 - x1;
    const vz = z2 - z1;
    const denom = dx * vz - dz * vx;
    if (Math.abs(denom) < 1e-8) return null;
    const qpx = x1 - ox;
    const qpz = z1 - oz;
    const t = (qpx * vz - qpz * vx) / denom;
    const u = (qpx * dz - qpz * dx) / denom;
    if (t > 0.2 && u >= 0 && u <= 1) return t;
    return null;
  }

  computeViewshed(entry) {
    if (!this.viewshedGroup) {
      this.viewshedGroup = new THREE.Group();
      this.scene.add(this.viewshedGroup);
    }
    this.viewshedGroup.clear();
    if (!entry || entry.kind !== 'camera') return null;

    const c = entry.data;
    const ox = c.x;
    const oz = c.z;
    const fov = c.fov_deg || 110;
    const rng = c.range_m || 30;
    const brg = c.bearing_deg || 0;
    const camY = entry.mountY || (PARK_Y + 5.0);
    const is360 = fov >= 359;
    const steps = is360 ? 180 : 120;
    const startDeg = is360 ? 0 : brg - fov / 2;
    const dAngRad = (Math.min(fov, 360) * Math.PI) / 180 / steps;

    // Collect height-filtered tree obstacles using 3-zone canopy interaction model
    const trees = (this.data && this.data.trees) || [];
    const treeObs = [];
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      if (Math.hypot(t.x - ox, t.z - oz) > rng + 8) continue;
      const m = this.treeData && this.treeData.treeMeta[i];
      const trunkH = (m && m.trunkH) || 3.8;
      const topH = (m && m.currentHeight) || (m ? m.trunkH + m.canopyH * 1.5 : (t.tree_height || 8.5));
      const cr = (m && m.currentCanopyR) || t.canopy_radius || 2.5;
      const effR = this._effectiveTreeObstacleRadius(camY - PARK_Y, trunkH, topH, cr);
      if (effR <= 0) continue;
      treeObs.push({ x: t.x, z: t.z, r: effR });
    }

    // Collect height-filtered building edge segments
    const bldgs = (this.data && this.data.buildings) || [];
    const bldgSegs = [];
    for (let i = 0; i < bldgs.length; i++) {
      const b = bldgs[i];
      const bTop = (b.base_elev || 0) + (b.height_m || 12);
      if (camY > bTop + 0.5) continue;
      (b.polygons || []).forEach((poly) => {
        const ext = poly.exterior || [];
        for (let k = 0; k < ext.length - 1; k++) {
          bldgSegs.push([ext[k][0], ext[k][1], ext[k + 1][0], ext[k + 1][1]]);
        }
      });
    }

    // Cast radial rays
    const hitDists = new Float32Array(steps + 1);
    const dirsX = new Float32Array(steps + 1);
    const dirsZ = new Float32Array(steps + 1);
    let visArea = 0;
    let totalArea = 0;

    for (let i = 0; i <= steps; i++) {
      const deg = startDeg + (i / steps) * Math.min(fov, 360);
      const rad = (deg * Math.PI) / 180;
      const dx = Math.sin(rad);
      const dz = -Math.cos(rad);
      dirsX[i] = dx;
      dirsZ[i] = dz;

      let best = rng;
      for (let j = 0; j < treeObs.length; j++) {
        const o = treeObs[j];
        const tHit = this._rayCircleDist(ox, oz, dx, dz, o.x, o.z, o.r);
        if (tHit !== null && tHit < best) best = tHit;
      }
      for (let j = 0; j < bldgSegs.length; j++) {
        const s = bldgSegs[j];
        const bHit = this._raySegDist(ox, oz, dx, dz, s[0], s[1], s[2], s[3]);
        if (bHit !== null && bHit < best) best = bHit;
      }
      hitDists[i] = best;

      if (i > 0) {
        const rAvg = 0.5 * (hitDists[i - 1] + hitDists[i]);
        visArea += 0.5 * rAvg * rAvg * dAngRad;
        totalArea += 0.5 * rng * rng * dAngRad;
      }
    }

    const hidArea = Math.max(0, totalArea - visArea);
    const visPct = totalArea > 0 ? Math.round((1000 * visArea) / totalArea) / 10 : 100;
    const hidPct = Math.round((1000 - visPct * 10)) / 10;

    // Build Visible (Green) and Blind-Spot Shadow (Red) triangle meshes
    const y = PARK_Y + 0.14;
    const visVerts = [];
    const hidVerts = [];
    for (let i = 0; i < steps; i++) {
      const r0 = hitDists[i];
      const r1 = hitDists[i + 1];
      const x0 = ox + dirsX[i] * r0;
      const z0 = oz + dirsZ[i] * r0;
      const x1 = ox + dirsX[i + 1] * r1;
      const z1 = oz + dirsZ[i + 1] * r1;
      visVerts.push(ox, y, oz, x0, y, z0, x1, y, z1);

      if (r0 < rng - 0.15 || r1 < rng - 0.15) {
        const ex0 = ox + dirsX[i] * rng;
        const ez0 = oz + dirsZ[i] * rng;
        const ex1 = ox + dirsX[i + 1] * rng;
        const ez1 = oz + dirsZ[i + 1] * rng;
        hidVerts.push(x0, y, z0, ex0, y, ez0, ex1, y, ez1);
        hidVerts.push(x0, y, z0, ex1, y, ez1, x1, y, z1);
      }
    }

    const visGeo = new THREE.BufferGeometry();
    visGeo.setAttribute('position', new THREE.Float32BufferAttribute(visVerts, 3));
    const visMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.viewshedGroup.add(new THREE.Mesh(visGeo, visMat));

    if (hidVerts.length > 0) {
      const hidGeo = new THREE.BufferGeometry();
      hidGeo.setAttribute('position', new THREE.Float32BufferAttribute(hidVerts, 3));
      const hidMat = new THREE.MeshBasicMaterial({
        color: 0xef4444,
        transparent: true,
        opacity: 0.48,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.viewshedGroup.add(new THREE.Mesh(hidGeo, hidMat));
    }

    const stats = {
      visible_m2: Math.round(visArea),
      hidden_m2: Math.round(hidArea),
      visible_pct: visPct,
      hidden_pct: hidPct,
      total_m2: Math.round(totalArea),
    };
    c.viewshed = stats;
    return stats;
  }

  recomputeCameraObstruction(entry) {
    const c = entry.data;
    const trees = (this.data && this.data.trees) || [];
    const fov = c.fov_deg || 110;
    const rng = c.range_m || 30;
    const brg = c.bearing_deg || 0;
    const halfFov = fov / 2;
    const is360 = fov >= 359;
    const blocking = [];
    const intervals = [];

    trees.forEach((t, idx) => {
      const dx = t.x - c.x;
      const dz = t.z - c.z;
      const dist = Math.hypot(dx, dz);
      if (dist > rng) return;
      const meta = this.treeData && this.treeData.treeMeta[idx];
      const cr = (meta && meta.currentCanopyR) || t.canopy_radius || 2.5;
      const ang = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
      const rel = ((ang - brg + 540) % 360) - 180;
      const halfSpan = (Math.asin(Math.min(1, cr / Math.max(dist, 0.1))) * 180) / Math.PI;
      if (is360 || Math.abs(rel) - halfSpan <= halfFov) {
        blocking.push({ tree_id: t.id, dist_m: Math.round(dist * 10) / 10, x: t.x, z: t.z });
        if (is360) {
          const aLo = (ang - halfSpan + 360) % 360;
          const aHi = (ang + halfSpan + 360) % 360;
          if (aLo <= aHi) intervals.push([aLo, aHi]);
          else {
            intervals.push([aLo, 360]);
            intervals.push([0, aHi]);
          }
        } else {
          const lo = Math.max(-halfFov, rel - halfSpan);
          const hi = Math.min(halfFov, rel + halfSpan);
          if (hi > lo) intervals.push([lo, hi]);
        }
      }
    });

    intervals.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const [lo, hi] of intervals) {
      if (!merged.length || lo > merged[merged.length - 1][1]) merged.push([lo, hi]);
      else merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], hi);
    }
    const occDeg = merged.reduce((s, [lo, hi]) => s + (hi - lo), 0);
    const occPct = Math.round((1000 * occDeg) / Math.max(fov, 1)) / 10;
    blocking.sort((a, b) => a.dist_m - b.dist_m);
    const nearest = blocking.length ? blocking[0].dist_m : null;

    let severity = 'Clear';
    if (occPct >= 50 || (nearest !== null && nearest <= 6.0)) severity = 'Severe';
    else if (occPct >= 20 || blocking.length >= 4) severity = 'Moderate';
    else if (blocking.length > 0) severity = 'Minor';

    c.obstruction = {
      severity,
      trees_in_fov: blocking.length,
      nearest_tree_m: nearest,
      fov_blocked_pct: occPct,
      blocking_trees: blocking,
    };

    this.selectedObstructionGroup.clear();
    if (blocking.length > 0) {
      const rayPts = [];
      const treeRingGeo = new THREE.RingGeometry(1.9, 2.5, 20);
      treeRingGeo.rotateX(-Math.PI / 2);
      const treeRingMat = new THREE.MeshBasicMaterial({
        color: 0xef4444,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      });
      blocking.forEach((bt) => {
        rayPts.push(new THREE.Vector3(c.x, entry.mountY, c.z));
        rayPts.push(new THREE.Vector3(bt.x, PARK_Y + 3.5, bt.z));
        const tr = new THREE.Mesh(treeRingGeo, treeRingMat);
        tr.position.set(bt.x, PARK_Y + 0.18, bt.z);
        this.selectedObstructionGroup.add(tr);
      });
      const rayGeo = new THREE.BufferGeometry().setFromPoints(rayPts);
      const rayMat = new THREE.LineBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.85 });
      this.selectedObstructionGroup.add(new THREE.LineSegments(rayGeo, rayMat));
    }
    const vs = this.computeViewshed(entry);
    if (vs) {
      const pEl = document.getElementById('lbl-vs-pct');
      const bEl = document.getElementById('bar-vs-vis');
      const vEl = document.getElementById('lbl-vs-vis');
      const hEl = document.getElementById('lbl-vs-hid');
      if (pEl) pEl.textContent = `${vs.visible_pct}% vis`;
      if (bEl) bEl.style.width = `${vs.visible_pct}%`;
      if (vEl) vEl.textContent = `Visible: ${vs.visible_m2} m² (${vs.visible_pct}%)`;
      if (hEl) hEl.textContent = `Hidden: ${vs.hidden_m2} m² (${vs.hidden_pct}%)`;
    }
    return c.obstruction;
  }

  renderInspector(entry) {
    const insp = document.getElementById('inspector');
    if (!entry) {
      insp.classList.remove('open');
      return;
    }
    insp.classList.add('open');

    const badge = document.getElementById('insp-badge');
    const title = document.getElementById('insp-title');
    const sub = document.getElementById('insp-sub');
    const body = document.getElementById('insp-body');
    const actions = document.getElementById('insp-actions');
    actions.innerHTML = '';

    if (entry.kind === 'camera') {
      const c = entry.data;
      badge.textContent = c.camera_type;
      badge.style.background = `${TYPE_HEX[entry.type]}28`;
      badge.style.color = TYPE_HEX[entry.type];
      title.textContent = `Camera #${c.camera_no ?? c.id}`;
      sub.textContent = c.park_name || 'Delhi Park';

      const priceStr =
        c.price_min && c.price_max
          ? `₹${c.price_min.toLocaleString()} – ₹${c.price_max.toLocaleString()}`
          : '—';

      const obs = c.obstruction || { severity: 'Clear', trees_in_fov: 0, nearest_tree_m: null, fov_blocked_pct: 0 };
      const sevColors = { Severe: '#f87171', Moderate: '#fbbf24', Minor: '#38bdf8', Clear: '#4ade80' };
      const sevColor = sevColors[obs.severity] || '#94a3b8';

      const czInfo = this._getCameraCanopyZone(entry.poleH || 5.0);
      body.innerHTML = `
        <div class="slider-box">
          <div class="slider-header">Change Camera Type</div>
          <select id="sel-insp-cam-type" style="width:100%; font-size:11px; padding:6px 8px; border-radius:6px; border:1px solid var(--border); background:var(--bg-card); color:var(--text);">
            <option value="pano" ${entry.type === 'pano' ? 'selected' : ''}>360° Fisheye / Multi-sensor (3.0 m)</option>
            <option value="dome" ${entry.type === 'dome' ? 'selected' : ''}>Fixed Dome (3.2 m)</option>
            <option value="bullet" ${entry.type === 'bullet' ? 'selected' : ''}>Fixed Bullet (4.2 m)</option>
            <option value="ptz" ${entry.type === 'ptz' ? 'selected' : ''}>PTZ Pan-Tilt-Zoom (7.5 m)</option>
          </select>
        </div>
        <div class="slider-box">
          <div class="slider-header">CCTV Direction (Bearing) <span id="lbl-cam-brg">${Math.round(c.bearing_deg || 0)}°</span></div>
          <input id="sl-cam-brg" type="range" min="0" max="360" step="1" value="${Math.round(c.bearing_deg || 0)}" />
        </div>
        <div class="slider-box">
          <div class="slider-header">CCTV Mount Height <span id="lbl-cam-h">${(entry.poleH || 5.0).toFixed(1)} m</span></div>
          <input id="sl-cam-h" type="range" min="2" max="20" step="0.5" value="${(entry.poleH || 5.0).toFixed(1)}" />
          <div id="lbl-cam-zone" style="font-size:10px; line-height:1.3; font-weight:600; color:${czInfo.color};">${czInfo.label}: <span style="font-weight:400; color:var(--muted);">${czInfo.note}</span></div>
        </div>
        <div class="slider-box">
          <div class="slider-header">Viewshed (Visible vs Blind Spot) <span id="lbl-vs-pct">${c.viewshed ? c.viewshed.visible_pct + '% vis' : '—'}</span></div>
          <div style="height:8px;border-radius:4px;overflow:hidden;background:#ef4444;border:1px solid rgba(148,163,184,0.35);">
            <div id="bar-vs-vis" style="height:100%;width:${c.viewshed ? c.viewshed.visible_pct : 100}%;background:#22c55e;"></div>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:10px;">
            <span id="lbl-vs-vis" style="color:#16a34a;font-weight:600;">Visible: ${c.viewshed ? c.viewshed.visible_m2 + ' m² (' + c.viewshed.visible_pct + '%)' : '—'}</span>
            <span id="lbl-vs-hid" style="color:#dc2626;font-weight:600;">Hidden: ${c.viewshed ? c.viewshed.hidden_m2 + ' m² (' + c.viewshed.hidden_pct + '%)' : '—'}</span>
          </div>
        </div>
        <div class="kv-grid">
          <div class="kv-item">
            <div class="kv-k">Tree Obstruction</div>
            <div class="kv-v" id="insp-obs-sev" style="color:${sevColor}">${obs.severity} (${obs.fov_blocked_pct}%)</div>
          </div>
          <div class="kv-item">
            <div class="kv-k">Trees in FOV / Nearest</div>
            <div class="kv-v" id="insp-obs-cnt">${obs.trees_in_fov} trees · ${obs.nearest_tree_m != null ? obs.nearest_tree_m + ' m' : '—'}</div>
          </div>
          <div class="kv-item"><div class="kv-k">FOV / Range</div><div class="kv-v">${c.fov_deg}° · ${c.range_m} m</div></div>
          <div class="kv-item"><div class="kv-k">Bearing</div><div class="kv-v" id="insp-cam-brg">${c.bearing_deg != null ? c.bearing_deg.toFixed(1) + '°' : '360°'}</div></div>
          <div class="kv-item"><div class="kv-k">Resolution</div><div class="kv-v">${c.resolution || '—'}</div></div>
          <div class="kv-item"><div class="kv-k">IR / Night</div><div class="kv-v">${c.ir || 'Yes'}</div></div>
          <div class="kv-item"><div class="kv-k">Coverage</div><div class="kv-v">${c.coverage_m2 ? c.coverage_m2 + ' m²' : '—'}</div></div>
          <div class="kv-item"><div class="kv-k">Connectivity</div><div class="kv-v">${c.connectivity || '—'}</div></div>
          <div class="kv-item full"><div class="kv-k">MII OEM / Non-MII OEM</div><div class="kv-v">${c.mii_oem || '—'} | ${c.non_mii_oem || '—'}</div></div>
          <div class="kv-item full"><div class="kv-k">Est. Price Range</div><div class="kv-v">${priceStr}</div></div>
          <div class="kv-item full"><div class="kv-k">Best Park Location</div><div class="kv-v">${(CAMERA_SPECS[entry.type] || CAMERA_SPECS.bullet).best_location}</div></div>
          <div class="kv-item full"><div class="kv-k">Trade-off &amp; Angle Note (${(CAMERA_SPECS[entry.type] || CAMERA_SPECS.bullet).h_range})</div><div class="kv-v" style="font-weight:500;">${(CAMERA_SPECS[entry.type] || CAMERA_SPECS.bullet).note}</div></div>
          <div class="kv-item full"><div class="kv-k">Coordinates (Lat, Lon)</div><div class="kv-v">${c.lat}, ${c.lon}</div></div>
        </div>
      `;

      const selInspType = document.getElementById('sel-insp-cam-type');
      if (selInspType) {
        selInspType.addEventListener('change', () => this.changeCameraType(entry, selInspType.value));
      }

      const slBrg = document.getElementById('sl-cam-brg');
      slBrg.addEventListener('input', () => {
        const deg = parseFloat(slBrg.value);
        c.bearing_deg = deg;
        const rad = -THREE.MathUtils.degToRad(deg);
        if (entry.head) entry.head.rotation.y = rad;
        if (entry.fovObj && entry.fovObj.group) entry.fovObj.group.rotation.y = rad;
        document.getElementById('lbl-cam-brg').textContent = `${Math.round(deg)}°`;
        document.getElementById('insp-cam-brg').textContent = `${deg.toFixed(1)}°`;
        const newObs = this.recomputeCameraObstruction(entry);
        const sevEl = document.getElementById('insp-obs-sev');
        const cntEl = document.getElementById('insp-obs-cnt');
        if (sevEl) {
          sevEl.textContent = `${newObs.severity} (${newObs.fov_blocked_pct}%)`;
          sevEl.style.color = sevColors[newObs.severity] || '#94a3b8';
        }
        if (cntEl) cntEl.textContent = `${newObs.trees_in_fov} trees · ${newObs.nearest_tree_m != null ? newObs.nearest_tree_m + ' m' : '—'}`;
        this.renderCameraList(document.getElementById('cam-search').value);
      });

      const slCamH = document.getElementById('sl-cam-h');
      slCamH.addEventListener('input', () => {
        const newH = parseFloat(slCamH.value);
        const baseH = entry.type === 'pano' ? 6.0 : 5.0;
        entry.poleH = newH;
        entry.mountY = PARK_Y + newH;
        if (entry.pole) {
          entry.pole.scale.y = newH / baseH;
          entry.pole.position.y = PARK_Y + newH / 2;
        }
        if (entry.head) entry.head.position.y = PARK_Y + newH;
        if (entry.hitMesh) entry.hitMesh.position.y = PARK_Y + newH / 2;
        if (entry.fovObj && entry.fovObj.rayGeo) {
          const posAttr = entry.fovObj.rayGeo.attributes.position;
          for (let i = 0; i < posAttr.count; i += 2) {
            posAttr.setY(i, PARK_Y + newH);
          }
          posAttr.needsUpdate = true;
        }
        document.getElementById('lbl-cam-h').textContent = `${newH.toFixed(1)} m`;
        const zEl = document.getElementById('lbl-cam-zone');
        if (zEl) {
          const z = this._getCameraCanopyZone(newH);
          zEl.style.color = z.color;
          zEl.innerHTML = `${z.label}: <span style="font-weight:400; color:var(--muted);">${z.note}</span>`;
        }
        this.recomputeCameraObstruction(entry);
      });

      const povBtn = document.createElement('button');
      povBtn.className = 'primary-btn';
      povBtn.textContent = 'View from Camera POV';
      povBtn.addEventListener('click', () => this.enterPov(entry));
      actions.appendChild(povBtn);
      const mvBtn = document.createElement('button');
      mvBtn.className = 'pill-btn';
      mvBtn.style.cssText = 'flex:0 0 auto;';
      mvBtn.textContent = '✋ Move';
      mvBtn.title = 'Drag this camera on the map to reposition it';
      mvBtn.addEventListener('click', () => this.setEditMode(this.moveMode ? 'orbit' : 'move'));
      actions.appendChild(mvBtn);
      const rmBtn = document.createElement('button');
      rmBtn.className = 'pill-btn';
      rmBtn.style.cssText = 'flex:0 0 auto; color:#dc2626; border-color:#fca5a5;';
      rmBtn.textContent = '🗑 Remove';
      rmBtn.addEventListener('click', () => this.removeCameraEntry(entry));
      actions.appendChild(rmBtn);
    } else if (entry.kind === 'gate') {
      const g = entry.data;
      badge.textContent = 'Entry / Exit Gate';
      badge.style.background = '#eab30828';
      badge.style.color = '#ca8a04';
      title.textContent = g.name;
      sub.textContent = g.park_name || 'Delhi Park';
      const curS = entry.group ? entry.group.scale.y : 1;
      const curRot = Math.round(((g.rotation_deg || 0) % 360 + 360) % 360);
      body.innerHTML = `
        <div class="slider-box">
          <div class="slider-header">Gate Rotation <span id="lbl-gate-rot">${curRot}°</span></div>
          <input id="sl-gate-rot" type="range" min="0" max="360" step="1" value="${curRot}" />
        </div>
        <div class="slider-box">
          <div class="slider-header">Gate Height Scale <span id="lbl-gate-h">${curS.toFixed(2)}x</span></div>
          <input id="sl-gate-h" type="range" min="0.5" max="3.0" step="0.1" value="${curS.toFixed(2)}" />
        </div>
        <div class="kv-grid"><div class="kv-item full"><div class="kv-k">Local Metric Pos</div><div class="kv-v" id="insp-gate-pos">${g.x.toFixed(1)}m E, ${(-g.z).toFixed(1)}m N</div></div></div>
      `;
      document.getElementById('sl-gate-rot').addEventListener('input', (ev) => {
        const deg = parseFloat(ev.target.value);
        g.rotation_deg = deg;
        if (entry.group) entry.group.rotation.y = -THREE.MathUtils.degToRad(deg);
        document.getElementById('lbl-gate-rot').textContent = `${Math.round(deg)}°`;
      });
      document.getElementById('sl-gate-h').addEventListener('input', (ev) => {
        const s = parseFloat(ev.target.value);
        if (entry.group) entry.group.scale.y = s;
        document.getElementById('lbl-gate-h').textContent = `${s.toFixed(2)}x`;
      });
      const mvGateBtn = document.createElement('button');
      mvGateBtn.className = 'primary-btn';
      mvGateBtn.textContent = this.moveMode ? '✕ Stop Moving Gate' : '✋ Move Gate (Drag)';
      mvGateBtn.addEventListener('click', () => {
        this.setEditMode(this.moveMode ? 'orbit' : 'move');
        mvGateBtn.textContent = this.moveMode ? '✕ Stop Moving Gate' : '✋ Move Gate (Drag)';
      });
      actions.appendChild(mvGateBtn);

      const nudgeBox = document.createElement('div');
      nudgeBox.className = 'slider-box';
      nudgeBox.innerHTML = `
        <div class="slider-header">Quick Move Gate (2m steps)</div>
        <div style="display:grid; grid-template-columns:1fr 1fr 1fr 1fr; gap:4px;">
          <button type="button" class="pill-btn" data-dx="-2" data-dz="0">← W</button>
          <button type="button" class="pill-btn" data-dx="2" data-dz="0">E →</button>
          <button type="button" class="pill-btn" data-dx="0" data-dz="-2">↑ N</button>
          <button type="button" class="pill-btn" data-dx="0" data-dz="2">↓ S</button>
        </div>
      `;
      nudgeBox.querySelectorAll('button').forEach((b) => {
        b.addEventListener('click', () => {
          g.x = Math.round((g.x + parseFloat(b.dataset.dx)) * 100) / 100;
          g.z = Math.round((g.z + parseFloat(b.dataset.dz)) * 100) / 100;
          entry.group.position.set(g.x, (g.base_elev || 0) + PARK_Y, g.z);
          const posEl = document.getElementById('insp-gate-pos');
          if (posEl) posEl.textContent = `${g.x.toFixed(1)}m E, ${(-g.z).toFixed(1)}m N`;
        });
      });
      body.appendChild(nudgeBox);
    } else if (entry.kind === 'pole') {
      const p = entry.data;
      badge.textContent = 'High Mast Pole';
      badge.style.background = '#fb718528';
      badge.style.color = '#e11d48';
      title.textContent = p.name;
      sub.textContent = p.park_name || 'Delhi Park';
      const curS = entry.group ? entry.group.scale.y : 1;
      body.innerHTML = `
        <div class="slider-box">
          <div class="slider-header">Pole Height Scale <span id="lbl-pole-h">${curS.toFixed(2)}x</span></div>
          <input id="sl-pole-h" type="range" min="0.5" max="2.5" step="0.1" value="${curS.toFixed(2)}" />
        </div>
        <div class="kv-grid">
          <div class="kv-item full"><div class="kv-k">Remarks</div><div class="kv-v">${p.remarks || '—'}</div></div>
        </div>
      `;
      document.getElementById('sl-pole-h').addEventListener('input', (ev) => {
        const s = parseFloat(ev.target.value);
        if (entry.group) entry.group.scale.y = s;
        document.getElementById('lbl-pole-h').textContent = `${s.toFixed(2)}x`;
      });
    } else if (entry.kind === 'building') {
      const b = entry.data;
      badge.textContent = 'Building';
      badge.style.background = '#38bdf828';
      badge.style.color = '#0284c7';
      title.textContent = b.name || 'Building';
      sub.textContent = b.building_use || 'Structure';
      const curH = b.height_m || 12;
      body.innerHTML = `
        <div class="slider-box">
          <div class="slider-header">Building Height <span id="lbl-bldg-h">${curH.toFixed(1)} m</span></div>
          <input id="sl-bldg-h" type="range" min="2" max="120" step="0.5" value="${curH.toFixed(1)}" />
        </div>
        <div class="kv-grid">
          <div class="kv-item"><div class="kv-k">Height</div><div class="kv-v" id="insp-bldg-h">${curH.toFixed(1)} m</div></div>
          <div class="kv-item"><div class="kv-k">Floors</div><div class="kv-v">${b.floors || Math.max(1, Math.round(curH / 3.2))}</div></div>
          <div class="kv-item full"><div class="kv-k">Building Use</div><div class="kv-v">${b.building_use || '—'}</div></div>
        </div>
      `;
      document.getElementById('sl-bldg-h').addEventListener('input', (ev) => {
        const newH = parseFloat(ev.target.value);
        b.height_m = newH;
        document.getElementById('lbl-bldg-h').textContent = `${newH.toFixed(1)} m`;
        document.getElementById('insp-bldg-h').textContent = `${newH.toFixed(1)} m`;
        if (entry.mesh && entry.origH) entry.mesh.scale.y = newH / entry.origH;
      });
    } else if (entry.kind === 'tree') {
      const m = entry.meta;
      const curH = m.currentHeight || (m.trunkH + m.canopyH * 1.5);
      const curR = m.currentCanopyR || m.canopyR;
      badge.textContent = 'Tree';
      badge.style.background = '#22c55e28';
      badge.style.color = '#16a34a';
      title.textContent = `Tree #${entry.data.id}`;
      sub.textContent = (entry.data.species || 'deciduous').toUpperCase();
      body.innerHTML = `
        <div class="slider-box">
          <div class="slider-header">Tree Height <span id="lbl-tree-h">${curH.toFixed(1)} m</span></div>
          <input id="sl-tree-h" type="range" min="2" max="30" step="0.5" value="${curH.toFixed(1)}" />
        </div>
        <div class="slider-box">
          <div class="slider-header">Canopy Radius <span id="lbl-tree-r">${curR.toFixed(1)} m</span></div>
          <input id="sl-tree-r" type="range" min="1" max="10" step="0.2" value="${curR.toFixed(1)}" />
        </div>
      `;
      const slTH = document.getElementById('sl-tree-h');
      const slTR = document.getElementById('sl-tree-r');
      const applyTree = () => {
        const nh = parseFloat(slTH.value);
        const nr = parseFloat(slTR.value);
        document.getElementById('lbl-tree-h').textContent = `${nh.toFixed(1)} m`;
        document.getElementById('lbl-tree-r').textContent = `${nr.toFixed(1)} m`;
        this.updateTreeInstance(entry.idx, nh, nr);
      };
      slTH.addEventListener('input', applyTree);
      slTR.addEventListener('input', applyTree);
    } else if (entry.kind === 'furniture') {
      const f = entry.data;
      badge.textContent = 'Street Furniture';
      badge.style.background = '#10b98128';
      badge.style.color = '#10b981';
      title.textContent = f.name || f.furniture_type || 'Asset';
      sub.textContent = f.furniture_type || '';
      body.innerHTML = `
        <div class="kv-grid">
          <div class="kv-item full"><div class="kv-k">Bearing</div><div class="kv-v">${f.bearing_deg || 0}°</div></div>
        </div>
      `;
    }
  }

  setViewMode(mode) {
    if (this.viewMode === mode) return;
    if (this.inPov) this.exitPov();
    this.viewMode = mode;

    const btn3d = document.getElementById('btn-mode-3d');
    const btn2d = document.getElementById('btn-mode-2d');
    if (btn3d) btn3d.classList.toggle('active', mode === '3d');
    if (btn2d) btn2d.classList.toggle('active', mode === '2d');

    const help = document.querySelector('.help-bar');
    if (mode === '2d') {
      this.saved3dView = {
        pos: this.camera.position.clone(),
        target: this.controls.target.clone(),
      };
      const tgt = this.controls.target.clone();
      const dist = Math.max(220, this.camera.position.distanceTo(tgt));
      this.controls.enableRotate = false;
      this.controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
      this.controls.maxPolarAngle = 0.001;
      this.controls.minPolarAngle = 0;
      this.scene.fog.density = 0;
      this.flyTo(new THREE.Vector3(tgt.x, dist, tgt.z + 0.05), new THREE.Vector3(tgt.x, 0, tgt.z));
      if (help) help.innerHTML = '<b>2D Plan</b> · <b>Left-Drag</b> Pan · <b>Scroll</b> Zoom · <b>Click</b> CCTV / Tree / Building to inspect &amp; edit';
    } else {
      this.controls.enableRotate = true;
      this.controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
      this.controls.maxPolarAngle = Math.PI / 2 - 0.02;
      this.controls.minPolarAngle = 0;
      this.scene.fog.density = 0.00018;
      if (this.saved3dView) {
        this.flyTo(this.saved3dView.pos, this.saved3dView.target);
        this.saved3dView = null;
      } else {
        this.flyToOverview(true);
      }
      if (help) help.innerHTML = '<b>Left-Drag</b> Orbit · <b>Right-Drag</b> Pan · <b>Scroll</b> Zoom · <b>Click</b> CCTV / Gate / Pole to inspect';
    }
  }

  enterPov(entry) {
    if (!this.inPov) {
      this.savedView = {
        pos: this.camera.position.clone(),
        target: this.controls.target.clone(),
      };
    }
    this.inPov = true;
    const rad = THREE.MathUtils.degToRad(entry.data.bearing_deg || 0);
    const camPos = new THREE.Vector3(entry.data.x, entry.mountY + 0.2, entry.data.z);
    const lookTarget = new THREE.Vector3(
      entry.data.x + Math.sin(rad) * 28,
      PARK_Y + 1.5,
      entry.data.z - Math.cos(rad) * 28
    );

    this.flyTo(camPos, lookTarget);
    document.getElementById('pov-label').textContent = `POV: Camera #${entry.data.camera_no ?? entry.data.id} (${entry.data.camera_type})`;
    document.getElementById('pov-banner').classList.add('active');
  }

  exitPov() {
    if (!this.inPov) return;
    this.inPov = false;
    document.getElementById('pov-banner').classList.remove('active');
    if (this.savedView) {
      this.flyTo(this.savedView.pos, this.savedView.target);
      this.savedView = null;
    }
  }

  flyToPark(park) {
    this.exitPov();
    const [cx, cz] = park.centroid;
    this.flyTo(new THREE.Vector3(cx, 150, cz + 190), new THREE.Vector3(cx, 0, cz));
  }

  flyTo(pos, target) {
    this.flyAnim = {
      startPos: this.camera.position.clone(),
      startTarget: this.controls.target.clone(),
      endPos: pos,
      endTarget: target,
      t: 0,
    };
  }

  setLighting(mode) {
    if (mode === 'day') {
      const isDark = document.body.classList.contains('dark-theme');
      const bg = isDark ? 0x0f172a : 0xffffff;
      this.scene.background.setHex(bg);
      this.scene.fog.color.setHex(bg);
      this.ground.material.color.setHex(isDark ? 0x141e30 : 0xf8fafc);
      this.hemiLight.intensity = 0.95;
      this.sunLight.intensity = 1.85;
      this.sunLight.color.setHex(0xfffbeb);
      this.sunLight.position.set(220, 320, 180);
      this.poleLights.forEach((p) => {
        p.light.intensity = 0;
        p.mat.emissiveIntensity = 0.25;
      });
    } else if (mode === 'sunset') {
      this.scene.background.setHex(0x1e1b2e);
      this.scene.fog.color.setHex(0x1e1b2e);
      this.hemiLight.intensity = 0.65;
      this.sunLight.intensity = 1.6;
      this.sunLight.color.setHex(0xfb923c);
      this.sunLight.position.set(-280, 95, 160);
      this.poleLights.forEach((p) => {
        p.light.intensity = 18;
        p.mat.emissiveIntensity = 1.0;
      });
    } else if (mode === 'night') {
      this.scene.background.setHex(0x030712);
      this.scene.fog.color.setHex(0x030712);
      this.hemiLight.intensity = 0.28;
      this.sunLight.intensity = 0.35;
      this.sunLight.color.setHex(0x93c5fd);
      this.sunLight.position.set(-150, 220, -150);
      this.poleLights.forEach((p) => {
        p.light.intensity = 65;
        p.mat.emissiveIntensity = 1.6;
      });
    }
  }

  initEvents() {
    window.addEventListener('resize', () => {
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    });

    const btnFit = document.getElementById('btn-fit-site');
    if (btnFit) btnFit.addEventListener('click', () => this.flyToOverview(true));

    // 2D / 3D Mode Switcher
    const btn3d = document.getElementById('btn-mode-3d');
    const btn2d = document.getElementById('btn-mode-2d');
    if (btn3d) btn3d.addEventListener('click', () => this.setViewMode('3d'));
    if (btn2d) btn2d.addEventListener('click', () => this.setViewMode('2d'));

    // UI Light/Dark Theme toggle (Default: White/Light)
    const themeBtn = document.getElementById('theme-btn');
    if (themeBtn) {
      themeBtn.addEventListener('click', () => {
        const isDark = document.body.classList.toggle('dark-theme');
        themeBtn.textContent = isDark ? '☀' : '🌙';
        this.setLighting('day');
      });
    }

    // Sidebar collapse
    const sidebar = document.getElementById('sidebar');
    document.getElementById('collapse-btn').addEventListener('click', () => sidebar.classList.add('collapsed'));
    document.getElementById('expand-btn').addEventListener('click', () => sidebar.classList.remove('collapsed'));

    // Inspector close & POV exit
    document.getElementById('insp-close').addEventListener('click', () => this.selectEntry(null, false));
    document.getElementById('pov-exit-btn').addEventListener('click', () => this.exitPov());

    // Base Map buttons
    document.getElementById('basemap-buttons').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-basemap]');
      if (!btn) return;
      document.querySelectorAll('#basemap-buttons .pill-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      this.setBasemap(btn.dataset.basemap);
    });

    // Lighting buttons
    document.getElementById('lighting-buttons').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-mode]');
      if (!btn) return;
      document.querySelectorAll('#lighting-buttons .pill-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      this.setLighting(btn.dataset.mode);
    });

    // Layer toggles
    document.querySelectorAll('input[data-layer]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const key = cb.dataset.layer;
        if (key === 'labels') {
          this.labelsVisible = cb.checked;
          this.labelsLayer.style.display = cb.checked ? 'block' : 'none';
        } else if (this.layers[key]) {
          this.layers[key].visible = cb.checked;
        }
      });
    });

    // Severity filter pills
    document.getElementById('sev-filters').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-sev]');
      if (!btn) return;
      document.querySelectorAll('#sev-filters .filter-pill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      this.sevFilter = btn.dataset.sev;
      this.renderCameraList(document.getElementById('cam-search').value);
    });

    // Camera search
    document.getElementById('cam-search').addEventListener('input', (e) => {
      this.renderCameraList(e.target.value);
    });

    // Canvas click picking & Move Camera dragging
    const dom = this.renderer.domElement;
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -PARK_Y);
    const updatePointer = (e) => {
      const rect = dom.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.camera);
    };

    dom.addEventListener('pointerdown', (e) => {
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      if (this.drawMode === 'rect' && e.button === 0) {
        updatePointer(e);
        const pt = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(groundPlane, pt)) {
          this.rectStart = [pt.x, pt.z];
          this.drawPts = [[pt.x, pt.z]];
          this.controls.enabled = false;
          e.stopPropagation();
        }
        return;
      }
      if (this.moveMode && e.button === 0) {
        updatePointer(e);
        const movableHits = [
          ...this.cameraEntries.map((ce) => ce.hitMesh),
          ...((this.gateEntries || []).map((ge) => ge.hitMesh)),
        ].filter(Boolean);
        const hits = this.raycaster.intersectObjects(movableHits, false);
        if (hits.length > 0) {
          const entry = hits[0].object.userData.entry;
          if (entry && (entry.kind === 'camera' || entry.kind === 'gate')) {
            this.draggingCam = entry;
            this.controls.enabled = false;
            dom.style.cursor = 'grabbing';
            this.selectEntry(entry, false);
            e.stopPropagation();
          }
        }
      }
    }, true);

    dom.addEventListener('pointermove', (e) => {
      if (this.drawMode === 'rect' && this.rectStart) {
        updatePointer(e);
        const pt = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(groundPlane, pt)) {
          const [x1, z1] = this.rectStart;
          const x2 = pt.x, z2 = pt.z;
          this.drawPts = [[x1, z1], [x2, z1], [x2, z2], [x1, z2], [x1, z1]];
          this._updateDrawPreview();
        }
        return;
      }
      if (this.drawMode === 'polygon' && this.drawPts.length > 0) {
        updatePointer(e);
        const pt = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(groundPlane, pt)) {
          this._updateDrawPreview([pt.x, pt.z]);
        }
        return;
      }
      if (!this.draggingCam) return;
      updatePointer(e);
      const pt = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(groundPlane, pt)) {
        const entry = this.draggingCam;
        entry.data.x = Math.round(pt.x * 100) / 100;
        entry.data.z = Math.round(pt.z * 100) / 100;
        if (entry.kind === 'gate') {
          entry.group.position.set(entry.data.x, (entry.data.base_elev || 0) + PARK_Y, entry.data.z);
          const posEl = document.getElementById('insp-gate-pos');
          if (posEl) posEl.textContent = `${entry.data.x.toFixed(1)}m E, ${(-entry.data.z).toFixed(1)}m N`;
          return;
        }
        entry.group.position.set(entry.data.x, 0, entry.data.z);
        if (entry.fovObj && entry.fovObj.group) {
          entry.fovObj.group.position.set(entry.data.x, 0, entry.data.z);
        }
        const mLat = 111132.92;
        const mLon = 111412.84 * Math.cos((this.data.meta.origin_lat * Math.PI) / 180);
        entry.data.lat = Number((this.data.meta.origin_lat - entry.data.z / mLat).toFixed(7));
        entry.data.lon = Number((this.data.meta.origin_lon + entry.data.x / mLon).toFixed(7));
        this.recomputeCameraObstruction(entry);
      }
    });

    dom.addEventListener('pointerup', (e) => {
      if (this.drawMode === 'rect' && this.rectStart) {
        if (this.drawPts.length >= 4) {
          this.addCustomBoundary(this.drawPts);
        }
        this.rectStart = null;
        this.drawPts = [];
        this.drawPreviewGroup.clear();
        this.setEditMode('orbit');
        return;
      }
      if (this.draggingCam) {
        const finished = this.draggingCam;
        this.draggingCam = null;
        this.controls.enabled = true;
        dom.style.cursor = this.moveMode ? 'grab' : 'default';
        if (finished.kind === 'gate') {
          this.renderInspector(finished);
          return;
        }
        // Prevent dropping directly on top of another camera (auto-nudge apart)
        const other = this.cameraEntries.find((ce) => ce !== finished && Math.hypot(ce.data.x - finished.data.x, ce.data.z - finished.data.z) < 5.0);
        if (other) {
          const dx = finished.data.x - other.data.x || 1;
          const dz = finished.data.z - other.data.z || 0;
          const d = Math.hypot(dx, dz) || 1;
          finished.data.x = Math.round((other.data.x + (dx / d) * 6.0) * 100) / 100;
          finished.data.z = Math.round((other.data.z + (dz / d) * 6.0) * 100) / 100;
          finished.group.position.set(finished.data.x, 0, finished.data.z);
          if (finished.fovObj && finished.fovObj.group) finished.fovObj.group.position.set(finished.data.x, 0, finished.data.z);
          this.recomputeCameraObstruction(finished);
        }
        this.renderInspector(finished);
        this.renderCameraList(document.getElementById('cam-search').value);
        return;
      }

      const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      if (dist > 5) return;

      updatePointer(e);

      if (this.drawMode === 'polygon') {
        const pt = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(groundPlane, pt)) {
          this.drawPts.push([pt.x, pt.z]);
          this._updateDrawPreview();
        }
        return;
      }

      if (this.drawMode === 'pick') {
        const pt = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(groundPlane, pt)) {
          const [lon, lat] = this.localToLonLat(pt.x, pt.z);
          this.pickAreaAt(lon, lat);
          this.setEditMode('orbit');
        }
        return;
      }

      if (this.placeMode) {
        const pt = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(groundPlane, pt)) {
          const typeKey = document.getElementById('place-cam-type')?.value || 'bullet';
          this.addCameraAt(pt.x, pt.z, typeKey);
        }
        return;
      }

      const hits = this.raycaster.intersectObjects(this.pickables, false);
      if (hits.length > 0) {
        const hit = hits[0];
        if (hit.object.userData.isTreeInst && hit.instanceId != null && this.treeData) {
          const m = this.treeData.treeMeta[hit.instanceId];
          this.selectEntry({ kind: 'tree', idx: hit.instanceId, data: m.t, meta: m }, false);
        } else if (hit.object.userData.entry) {
          this.selectEntry(hit.object.userData.entry, false);
        }
      }
    });

    dom.addEventListener('dblclick', () => {
      if (this.drawMode === 'polygon' && this.drawPts.length >= 3) {
        this.addCustomBoundary(this.drawPts);
        this.drawPts = [];
        this.drawPreviewGroup.clear();
        this.setEditMode('orbit');
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && this.drawMode === 'polygon' && this.drawPts.length >= 3) {
        this.addCustomBoundary(this.drawPts);
        this.drawPts = [];
        this.drawPreviewGroup.clear();
        this.setEditMode('orbit');
      } else if (e.key === 'Escape' && (this.drawMode || this.placeMode || this.moveMode)) {
        this.setEditMode('orbit');
      }
    });
  }

  updateLabels() {
    if (!this.labelsVisible) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const proj = new THREE.Vector3();

    this.parkLabels.forEach(({ pos, el }) => {
      proj.copy(pos).project(this.camera);
      if (proj.z > 1) {
        el.style.display = 'none';
      } else {
        el.style.display = 'block';
        el.style.left = `${(proj.x * 0.5 + 0.5) * w}px`;
        el.style.top = `${(-proj.y * 0.5 + 0.5) * h}px`;
      }
    });
  }

  animate() {
    requestAnimationFrame(() => this.animate());

    if (this.flyAnim) {
      this.flyAnim.t += 0.045;
      const ease = 1 - Math.pow(1 - Math.min(this.flyAnim.t, 1), 3);
      this.camera.position.lerpVectors(this.flyAnim.startPos, this.flyAnim.endPos, ease);
      this.controls.target.lerpVectors(this.flyAnim.startTarget, this.flyAnim.endTarget, ease);
      if (this.flyAnim.t >= 1) this.flyAnim = null;
    }

    this.controls.update();
    this.updateLabels();
    this.renderer.render(this.scene, this.camera);
  }
}

new DelhiPark3DApp();
