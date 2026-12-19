import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const TYPE_COLORS = {
  bullet: 0x06b6d4,
  dome: 0xf59e0b,
  pano: 0xa855f7,
};

const TYPE_HEX = {
  bullet: '#06b6d4',
  dome: '#f59e0b',
  pano: '#a855f7',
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

    this.initScene();
    this.initEvents();
    this.loadData();
  }

  initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xffffff);
    this.scene.fog = new THREE.FogExp2(0xffffff, 0.00055);

    const w = window.innerWidth;
    const h = window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(50, w / h, 0.5, 4000);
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
    this.controls.maxDistance = 1200;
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
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);

    // Base Ground + Metric Grid (Light White Background)
    const groundGeo = new THREE.PlaneGeometry(3000, 3000);
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.95,
      metalness: 0.0,
    });
    this.ground = new THREE.Mesh(groundGeo, groundMat);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);

    this.grid = new THREE.GridHelper(1600, 80, 0xcbd5e1, 0xe2e8f0);
    this.grid.position.y = 0.02;
    this.scene.add(this.grid);

    Object.values(this.layers).forEach((g) => this.scene.add(g));

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.pointerDownPos = { x: 0, y: 0 };

    this.animate();
  }

  async loadData() {
    const res = await fetch('park_3d_data.json');
    this.data = await res.json();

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
    const y = 0.06;
    tiles.forEach((tile) => {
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
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      this.layers.basemap.add(mesh);
      this.basemapMeshes.push({ tile, mesh, mat });
    });
  }

  setBasemap(style) {
    if (style === 'none') {
      this.layers.basemap.visible = false;
      this.grid.visible = true;
      this.parkMaterials.forEach((m) => {
        m.transparent = false;
        m.opacity = 1.0;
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
          depth: PARK_Y,
          bevelEnabled: true,
          bevelThickness: 0.08,
          bevelSize: 0.12,
          bevelSegments: 2,
        });
        extrudeGeo.rotateX(-Math.PI / 2);

        const parkMat = new THREE.MeshStandardMaterial({
          color: grassColors[idx % grassColors.length],
          roughness: 0.9,
          metalness: 0.02,
          transparent: true,
          opacity: 0.25,
        });
        this.parkMaterials.push(parkMat);
        const mesh = new THREE.Mesh(extrudeGeo, parkMat);
        mesh.receiveShadow = true;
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
    const useKeys = ['commercial', 'industrial', 'govt', 'public', 'hospital', 'school', 'residential'];
    const roofSlabMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.8 });
    const hvacMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.4, roughness: 0.5 });

    buildings.forEach((b) => {
      const h = b.height_m || 12.0;
      const rawUse = (b.building_use || 'residential').toLowerCase();
      const matchedKey = useKeys.find((k) => rawUse.includes(k)) || 'residential';
      const facadeKey = matchedKey === 'public' ? 'govt' : matchedKey;
      const facadeTex = this._createFacadeTexture(facadeKey);

      const wallMat = new THREE.MeshStandardMaterial({
        map: facadeTex,
        color: b.color && /^#[0-9a-f]{6}$/i.test(b.color) ? parseInt(b.color.slice(1), 16) : 0xffffff,
        roughness: facadeKey === 'commercial' ? 0.25 : 0.65,
        metalness: facadeKey === 'commercial' ? 0.45 : 0.1,
      });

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
        const mesh = new THREE.Mesh(geo, [roofSlabMat, wallMat]);
        mesh.position.y = baseY;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.layers.buildings.add(mesh);

        geo.computeBoundingBox();
        const bb = geo.boundingBox;
        const sx = bb.max.x - bb.min.x, sz = bb.max.z - bb.min.z;
        const cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2;

        // Pitched roof or unique occupancy-specific rooftop architecture
        const rt = (b.roof_type || 'flat').toLowerCase();
        const rh = b.roof_height || 0;
        if ((rt.includes('gabl') || rt.includes('hip')) && rh > 0.2) {
          const roofGeo = new THREE.ConeGeometry(Math.max(sx, sz) * 0.64, rh, 4);
          roofGeo.rotateY(Math.PI / 4);
          const roofMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.75 });
          const roofMesh = new THREE.Mesh(roofGeo, roofMat);
          roofMesh.position.set(cx, baseY + h + rh / 2, cz);
          roofMesh.castShadow = true;
          this.layers.buildings.add(roofMesh);
        } else if (facadeKey === 'hospital') {
          // Hospital Helipad + Red Cross beacon
          const pad = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 5.5, 0.25, 24), new THREE.MeshStandardMaterial({ color: 0x334155 }));
          pad.position.set(cx, baseY + h + 0.15, cz);
          const ring = new THREE.Mesh(new THREE.RingGeometry(4.2, 4.8, 24), new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide }));
          ring.rotation.x = -Math.PI / 2;
          ring.position.set(cx, baseY + h + 0.3, cz);
          const cross1 = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.3, 1.0), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
          cross1.position.set(cx, baseY + h + 0.32, cz);
          const cross2 = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.3, 3.6), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
          cross2.position.set(cx, baseY + h + 0.32, cz);
          this.layers.buildings.add(pad, ring, cross1, cross2);
        } else if (facadeKey === 'commercial') {
          // Commercial stepped glass crown + glowing cyan trim
          const crown = new THREE.Mesh(new THREE.BoxGeometry(sx * 0.65, 2.6, sz * 0.65), wallMat);
          crown.position.set(cx, baseY + h + 1.3, cz);
          const neon = new THREE.Mesh(new THREE.BoxGeometry(sx * 0.67, 0.35, sz * 0.67), new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
          neon.position.set(cx, baseY + h + 2.6, cz);
          this.layers.buildings.add(crown, neon);
        } else if (facadeKey === 'govt') {
          // Govt classical dome + flagpole
          const dome = new THREE.Mesh(new THREE.SphereGeometry(Math.min(sx, sz) * 0.22, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), hvacMat);
          dome.position.set(cx, baseY + h, cz);
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 5, 6), hvacMat);
          pole.position.set(cx, baseY + h + 4.5, cz);
          this.layers.buildings.add(dome, pole);
        } else if (facadeKey === 'industrial') {
          // Industrial twin smokestack chimneys
          for (const dx of [-sx * 0.22, sx * 0.22]) {
            const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.0, 5.5, 10), new THREE.MeshStandardMaterial({ color: 0x475569 }));
            stack.position.set(cx + dx, baseY + h + 2.75, cz);
            this.layers.buildings.add(stack);
          }
        } else {
          // Residential rooftop mechanical unit + water tank + solar panel
          const pent = new THREE.Mesh(new THREE.BoxGeometry(sx * 0.26, 1.6, sz * 0.26), hvacMat);
          pent.position.set(cx - sx * 0.14, baseY + h + 0.8, cz);
          const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 1.6, 12), hvacMat);
          tank.position.set(cx + sx * 0.18, baseY + h + 0.8, cz + sz * 0.12);
          const solar = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.15, 2.0), new THREE.MeshStandardMaterial({ color: 0x1e3a8a, metalness: 0.7 }));
          solar.rotation.x = 0.35;
          solar.position.set(cx + sx * 0.15, baseY + h + 0.7, cz - sz * 0.18);
          this.layers.buildings.add(pent, tank, solar);
        }

        const entry = { kind: 'building', data: b, mesh, origH: h, baseY };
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
      else if (type === 'dome') head = this.createDomeCameraMesh(accentColor);
      else head = this.createPano360CameraMesh(accentColor);

      head.position.y = PARK_Y + poleH;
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
        poleH,
        hitMesh,
        fovObj,
        highlightRing,
        mountY: PARK_Y + poleH,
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

      const hit = new THREE.Mesh(new THREE.BoxGeometry(5.0, 4.6, 1.8), new THREE.MeshBasicMaterial({ visible: false }));
      hit.position.y = 2.2;

      g.add(arch, hit);
      this.layers.gates.add(g);

      const entry = { kind: 'gate', data: gate, group: g };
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

    // Collect height-filtered tree obstacles
    const trees = (this.data && this.data.trees) || [];
    const treeObs = [];
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      if (Math.hypot(t.x - ox, t.z - oz) > rng + 8) continue;
      const m = this.treeData && this.treeData.treeMeta[i];
      const topH = (m && m.currentHeight) || (t.tree_height || 8.5);
      const cr = (m && m.currentCanopyR) || t.canopy_radius || 2.5;
      // Camera mounted higher than tree canopy top can see over it
      if (camY > topH + 1.0) continue;
      treeObs.push({ x: t.x, z: t.z, r: cr });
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

      body.innerHTML = `
        <div class="slider-box">
          <div class="slider-header">CCTV Direction (Bearing) <span id="lbl-cam-brg">${Math.round(c.bearing_deg || 0)}°</span></div>
          <input id="sl-cam-brg" type="range" min="0" max="360" step="1" value="${Math.round(c.bearing_deg || 0)}" />
        </div>
        <div class="slider-box">
          <div class="slider-header">CCTV Mount Height <span id="lbl-cam-h">${(entry.poleH || 5.0).toFixed(1)} m</span></div>
          <input id="sl-cam-h" type="range" min="2" max="20" step="0.5" value="${(entry.poleH || 5.0).toFixed(1)}" />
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
          <div class="kv-item full"><div class="kv-k">Coordinates (Lat, Lon)</div><div class="kv-v">${c.lat}, ${c.lon}</div></div>
        </div>
      `;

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
        this.recomputeCameraObstruction(entry);
      });

      const povBtn = document.createElement('button');
      povBtn.className = 'primary-btn';
      povBtn.textContent = 'View from Camera POV';
      povBtn.addEventListener('click', () => this.enterPov(entry));
      actions.appendChild(povBtn);
    } else if (entry.kind === 'gate') {
      const g = entry.data;
      badge.textContent = 'Entry / Exit Gate';
      badge.style.background = '#eab30828';
      badge.style.color = '#ca8a04';
      title.textContent = g.name;
      sub.textContent = g.park_name || 'Delhi Park';
      const curS = entry.group ? entry.group.scale.y : 1;
      body.innerHTML = `
        <div class="slider-box">
          <div class="slider-header">Gate Height Scale <span id="lbl-gate-h">${curS.toFixed(2)}x</span></div>
          <input id="sl-gate-h" type="range" min="0.5" max="3.0" step="0.1" value="${curS.toFixed(2)}" />
        </div>
        <div class="kv-grid"><div class="kv-item full"><div class="kv-k">Local Metric Pos</div><div class="kv-v">${g.x.toFixed(1)}m E, ${(-g.z).toFixed(1)}m N</div></div></div>
      `;
      document.getElementById('sl-gate-h').addEventListener('input', (ev) => {
        const s = parseFloat(ev.target.value);
        if (entry.group) entry.group.scale.y = s;
        document.getElementById('lbl-gate-h').textContent = `${s.toFixed(2)}x`;
      });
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
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });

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

    // Canvas click picking (distinguish drag vs click)
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', (e) => {
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
    });
    dom.addEventListener('pointerup', (e) => {
      const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      if (dist > 5) return;

      this.pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.camera);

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
  }

  updateLabels() {
    if (!this.labelsVisible) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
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
