/**
 * ARGUS 3D Factory Floor — Low-Poly Three.js Scene, Rich Fault FX & Real-Player Walk Controls
 * - Expanded 54x36 industrial room with overhead piping & safety bollards
 * - Softer safety yellow (#D9B226), flat solid materials, zero shadows/glow
 * - Real-player Walk physics: acceleration/damping, head-bob, jump, AABB wall/machine sliding,
 *   drag mouse-look + optional FPS Pointer Lock
 */
(function (global) {
  'use strict';

  const THREE = global.THREE;
  const OrbitControls = global.OrbitControls;
  const ARGUS = (global.ARGUS = global.ARGUS || {});
  const CFG = ARGUS.FACTORY_CONFIG;

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function makeFloorTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 2048;
    canvas.height = 1365;
    const ctx = canvas.getContext('2d');

    const W = canvas.width;
    const H = canvas.height;
    const floorW = CFG.floor.width;
    const floorD = CFG.floor.depth;
    const toPxX = (wx) => ((wx + floorW / 2) / floorW) * W;
    const toPxY = (wz) => ((wz + floorD / 2) / floorD) * H;
    const toPxW = (dw) => (dw / floorW) * W;
    const toPxH = (dd) => (dd / floorD) * H;

    // Dark grey factory epoxy floor
    ctx.fillStyle = CFG.palette.floor;
    ctx.fillRect(0, 0, W, H);

    // Metric grid seams
    ctx.strokeStyle = '#1C1C1C';
    ctx.lineWidth = 2;
    for (let x = -floorW / 2; x <= floorW / 2; x += 3) {
      const px = toPxX(x);
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, H);
      ctx.stroke();
    }
    for (let z = -floorD / 2; z <= floorD / 2; z += 3) {
      const py = toPxY(z);
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(W, py);
      ctx.stroke();
    }

    // Yellow outer pedestrian aisle
    ctx.strokeStyle = CFG.palette.yellow;
    ctx.lineWidth = 7;
    ctx.strokeRect(toPxX(-24.2), toPxY(-16.0), toPxW(48.4), toPxH(32.0));

    // Dashed yellow aisle dividers
    ctx.setLineDash([28, 18]);
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(toPxX(-23.2), toPxY(4.8));
    ctx.lineTo(toPxX(23.2), toPxY(4.8));
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(toPxX(-23.2), toPxY(-8.2));
    ctx.lineTo(toPxX(23.2), toPxY(-8.2));
    ctx.stroke();
    ctx.setLineDash([]);

    function drawHazardRect(wx1, wz1, wx2, wz2, borderPx) {
      const rx = toPxX(wx1);
      const ry = toPxY(wz1);
      const rw = toPxW(wx2 - wx1);
      const rh = toPxH(wz2 - wz1);

      ctx.save();
      ctx.fillStyle = '#1A1A1A';
      ctx.fillRect(rx, ry, rw, rh);

      ctx.beginPath();
      ctx.rect(rx, ry, rw, rh);
      ctx.rect(rx + borderPx, ry + borderPx, rw - borderPx * 2, rh - borderPx * 2);
      ctx.clip('evenodd');

      ctx.fillStyle = CFG.palette.black;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.fillStyle = CFG.palette.yellow;
      const step = 28;
      for (let i = -rh; i < rw + rh; i += step) {
        ctx.beginPath();
        ctx.moveTo(rx + i, ry);
        ctx.lineTo(rx + i + step * 0.5, ry);
        ctx.lineTo(rx + i - rh + step * 0.5, ry + rh);
        ctx.lineTo(rx + i - rh, ry + rh);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // Center Production Line hazard border
    drawHazardRect(-16.0, -6.5, 16.5, 3.6, 16);

    // Hard-Hat Zone
    const hz = CFG.hardHatZone;
    drawHazardRect(hz.minX, hz.minZ, hz.maxX, hz.maxZ, 20);
    ctx.fillStyle = '#29271C';
    ctx.fillRect(
      toPxX(hz.minX) + 20,
      toPxY(hz.minZ) + 20,
      toPxW(hz.maxX - hz.minX) - 40,
      toPxH(hz.maxZ - hz.minZ) - 40
    );
    ctx.fillStyle = CFG.palette.yellow;
    ctx.font = '800 54px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('HARD-HAT ZONE', toPxX((hz.minX + hz.maxX) / 2), toPxY((hz.minZ + hz.maxZ) / 2));

    // Entry gate floor stencil & painted zebra crosswalk to Hard-Hat Zone
    ctx.fillStyle = CFG.palette.yellow;
    ctx.font = '800 38px "Barlow Condensed", sans-serif';
    ctx.fillText('ENTRY GATE', toPxX(CFG.entryGate.x), toPxY(CFG.entryGate.z + 2.8));

    ctx.fillStyle = '#D9B226';
    for (let x = -16.2; x <= -9.2; x += 0.95) {
      ctx.fillRect(toPxX(x), toPxY(9.2), toPxW(0.45), toPxH(2.2));
    }

    // Shipping Bay & AGV lane
    if (CFG.shippingDock) {
      const sd = CFG.shippingDock;
      drawHazardRect(sd.x - sd.width / 2, sd.z - sd.depth / 2, sd.x + sd.width / 2, sd.z + sd.depth / 2, 16);
      ctx.fillStyle = CFG.palette.yellow;
      ctx.font = '800 36px "Barlow Condensed", sans-serif';
      ctx.fillText('SHIPPING BAY', toPxX(sd.x), toPxY(sd.z - sd.depth / 2 - 0.8));

      ctx.save();
      ctx.strokeStyle = '#6E6E6E';
      ctx.lineWidth = 4;
      ctx.setLineDash([16, 12]);
      ctx.beginPath();
      ctx.moveTo(toPxX(14.8), toPxY(sd.z));
      ctx.lineTo(toPxX(sd.x - sd.width / 2), toPxY(sd.z));
      ctx.stroke();
      ctx.restore();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 2;
    return tex;
  }

  function makeBeltTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#2C2C2C';
    ctx.fillRect(0, 0, 512, 128);
    for (let x = 0; x < 512; x += 32) {
      ctx.fillStyle = '#3C3C3C';
      ctx.fillRect(x, 8, 12, 112);
      ctx.fillStyle = '#141414';
      ctx.fillRect(x + 12, 8, 4, 112);
    }
    ctx.fillStyle = CFG.palette.yellow;
    ctx.fillRect(0, 2, 512, 7);
    ctx.fillRect(0, 119, 512, 7);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.repeat.set(7, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  function makeRadialAOTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    const g = ctx.createRadialGradient(128, 128, 22, 128, 128, 126);
    g.addColorStop(0, 'rgba(6, 8, 10, 0.72)');
    g.addColorStop(0.55, 'rgba(8, 10, 12, 0.36)');
    g.addColorStop(1, 'rgba(8, 10, 12, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(canvas);
    return tex;
  }

  function drawPlateCanvas(canvas, title, isFault, isSelected) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;

    if (isFault) {
      ctx.fillStyle = '#B80800';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = CFG.palette.black;
      ctx.fillRect(20, 24, w - 40, h - 48);
      ctx.strokeStyle = CFG.palette.white;
      ctx.lineWidth = 5;
      ctx.strokeRect(20, 24, w - 40, h - 48);
      ctx.fillStyle = CFG.palette.white;
    } else {
      ctx.fillStyle = 'rgba(10, 10, 10, 0.92)';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = isSelected ? CFG.palette.white : CFG.palette.yellow;
      ctx.lineWidth = isSelected ? 14 : 9;
      ctx.strokeRect(5, 5, w - 10, h - 10);
      // Small healthy status indicator dot in top-left badge corner
      ctx.fillStyle = '#22C55E';
      ctx.beginPath();
      ctx.arc(46, h / 2, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = CFG.palette.yellow;
    }

    ctx.font = '800 94px "Barlow Condensed", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title.toUpperCase(), isFault ? w / 2 : w / 2 + 16, h / 2 + 4, w - 120);
  }

  function createBillboardLabel(initialText, scaleW, scaleH) {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 224;
    drawPlateCanvas(canvas, initialText, false, false);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.92, depthTest: true });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(scaleW, scaleH, 1);
    sprite.renderOrder = 5;

    return {
      sprite,
      mat,
      canvas,
      tex,
      lastKey: `${initialText}|0|0`,
      update(text, isFault, isSelected) {
        const key = `${text}|${isFault ? 1 : 0}|${isSelected ? 1 : 0}`;
        if (key === this.lastKey) return;
        this.lastKey = key;
        drawPlateCanvas(this.canvas, text, isFault, isSelected);
        this.tex.needsUpdate = true;
      },
    };
  }

  function drawGateDisplayCanvas(canvas, workerLabel, code, compliant) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = CFG.palette.black;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = compliant ? CFG.palette.yellow : CFG.palette.red;
    ctx.lineWidth = 12;
    ctx.strokeRect(6, 6, w - 12, h - 12);

    ctx.fillStyle = CFG.palette.white;
    ctx.font = '700 44px "Barlow", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('ENTRY GATE CAMERA', w / 2, 68);

    ctx.fillStyle = CFG.palette.yellow;
    ctx.font = '800 84px "Barlow Condensed", Arial, sans-serif';
    ctx.fillText(workerLabel.toUpperCase(), w / 2, 150);

    ctx.fillStyle = CFG.palette.white;
    ctx.font = '500 38px "Barlow", Arial, sans-serif';
    ctx.fillText(`${code} · ${compliant ? 'PPE OK' : 'PPE MISSING'}`, w / 2, 214);
  }

  class FactoryScene {
    constructor(container, engine, { onSelectMachine, onWalkStateChange, onToggleEStop, onNearbyEStopChange, onNearbyMachineChange, onProximityAudio } = {}) {
      this.container = container;
      this.engine = engine;
      this.onSelectMachine = onSelectMachine || (() => {});
      this.onWalkStateChange = onWalkStateChange || (() => {});
      this.onToggleEStop = onToggleEStop || (() => {});
      this.onNearbyEStopChange = onNearbyEStopChange || (() => {});
      this.onNearbyMachineChange = onNearbyMachineChange || (() => {});
      this.onProximityAudio = onProximityAudio || (() => {});

      this.cameraMode = 'overview'; // 'overview' | 'walk'
      this.walkState = {
        pos: new THREE.Vector3(0, CFG.camera.eyeHeight, 15.2),
        velX: 0,
        velZ: 0,
        velY: 0,
        onGround: true,
        bobPhase: 0,
        yaw: 0,
        pitch: -0.05,
        keys: new Set(),
        dragging: false,
        pointerLocked: false,
        lastPointer: { x: 0, y: 0 },
      };

      this.flight = null;

      // Precompute solid machine colliders + shipping dock for real-player movement
      this.colliders = CFG.machines.map((m) => ({
        minX: m.position[0] - m.footprint[0] / 2 - 0.55,
        maxX: m.position[0] + m.footprint[0] / 2 + 0.55,
        minZ: m.position[2] - m.footprint[1] / 2 - 0.55,
        maxZ: m.position[2] + m.footprint[1] / 2 + 0.55,
      }));
      if (CFG.shippingDock) {
        const sd = CFG.shippingDock;
        this.colliders.push({
          minX: sd.x - sd.width / 2 - 0.45,
          maxX: sd.x + sd.width / 2 + 0.45,
          minZ: sd.z - sd.depth / 2 - 0.45,
          maxZ: sd.z + sd.depth / 2 + 0.45,
        });
      }

      const width = container.clientWidth || 1280;
      const height = container.clientHeight || 720;

      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color('#181818');

      this.camera = new THREE.PerspectiveCamera(50, width / height, 0.2, 160);
      this.camera.position.set(...CFG.camera.overviewPos);

      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      this.renderer.setPixelRatio(Math.min(global.devicePixelRatio || 1, 1.5));
      this.renderer.setSize(width, height);
      this.renderer.shadowMap.enabled = false;
      this.renderer.toneMapping = THREE.NoToneMapping;
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.domElement.style.display = 'block';
      this.renderer.domElement.style.width = '100%';
      this.renderer.domElement.style.height = '100%';
      container.appendChild(this.renderer.domElement);

      this.uiInsets = { left: 0, right: 365 };

      this.controls = new OrbitControls(this.camera, this.renderer.domElement);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.08;
      this.controls.minDistance = 5.0;
      this.controls.maxDistance = 56;
      this.controls.maxPolarAngle = Math.PI * 0.46;
      this.controls.target.set(...CFG.camera.overviewTarget);
      this.controls.update();

      this.GEO = {
        box: new THREE.BoxGeometry(1, 1, 1),
        cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 10),
        disc: new THREE.CircleGeometry(1, 16),
        beaconBase: new THREE.CylinderGeometry(0.18, 0.22, 0.14, 10),
        beaconBulb: new THREE.CylinderGeometry(0.15, 0.15, 0.3, 10),
        particle: new THREE.BoxGeometry(0.24, 0.24, 0.24),
        cage: new THREE.EdgesGeometry(new THREE.BoxGeometry(0.95, 1.95, 0.95)),
      };
      this.GEO.disc.rotateX(-Math.PI / 2);

      this.MAT = {
        white: new THREE.MeshPhongMaterial({ color: CFG.palette.machineWhite, specular: '#68707A', shininess: 26 }),
        grey: new THREE.MeshPhongMaterial({ color: '#AEB6BE', specular: '#FFFFFF', shininess: 56 }),
        dark: new THREE.MeshPhongMaterial({ color: '#2B3038', specular: '#8894A0', shininess: 38 }),
        black: new THREE.MeshLambertMaterial({ color: CFG.palette.black }),
        yellow: new THREE.MeshPhongMaterial({ color: CFG.palette.yellow, specular: '#FFF2B2', shininess: 32 }),
        orange: new THREE.MeshPhongMaterial({ color: CFG.palette.orange, specular: '#FFD0B0', shininess: 24 }),
        wall: new THREE.MeshLambertMaterial({ color: '#545860' }),
        aoDecal: new THREE.MeshBasicMaterial({ map: makeRadialAOTexture(), transparent: true, depthWrite: false }),
        blob: new THREE.MeshBasicMaterial({ color: '#101010' }),
        skin: new THREE.MeshLambertMaterial({ color: '#D2A684' }),
        trousers: new THREE.MeshLambertMaterial({ color: '#1C1C1C' }),
        shirt: new THREE.MeshLambertMaterial({ color: '#6E6E6E' }),
        cageRed: new THREE.LineBasicMaterial({ color: CFG.palette.red }),
        ovenWindowNormal: new THREE.MeshBasicMaterial({ color: '#1B1B1B' }),
        ovenWindowHot: new THREE.MeshBasicMaterial({ color: CFG.palette.orange }),
        ovenWindowFire: new THREE.MeshBasicMaterial({ color: CFG.palette.red }),
        pSteam: new THREE.MeshBasicMaterial({ color: '#DEDEDE' }),
        pSmoke: new THREE.MeshBasicMaterial({ color: '#222222' }),
        pFlame: new THREE.MeshBasicMaterial({ color: CFG.palette.orange }),
        pFlameCore: new THREE.MeshBasicMaterial({ color: CFG.palette.yellow }),
        pSpark: new THREE.MeshBasicMaterial({ color: CFG.palette.yellow }),
        pLeak: new THREE.MeshBasicMaterial({ color: '#FFFFFF' }),
        pOil: new THREE.MeshBasicMaterial({ color: '#141414' }),
        pArc: new THREE.MeshBasicMaterial({ color: '#6CE5FF' }),
        pChip: new THREE.MeshBasicMaterial({ color: '#D9B226' }),
        pCoolant: new THREE.MeshBasicMaterial({ color: '#BCEEFF' }),
        puddleOil: new THREE.MeshBasicMaterial({ color: '#0C0C0E' }),
        shimmer: new THREE.MeshBasicMaterial({ color: '#FF7B26', transparent: true, opacity: 0.34, side: THREE.DoubleSide }),
      };

      this.pickables = [];
      this.raycaster = new THREE.Raycaster();
      this.pointerDownPos = { x: 0, y: 0 };

      this.machineVisuals = {};
      this.workerVisuals = {};
      this.estopVisuals = {};
      this.detectorLeds = [];
      this.ppeScanRings = [];
      this.ppeCams = [];
      this.agv = null;
      this.agvPhase = 0;
      this.agvStackCount = 1;
      this.agvCycleWrapped = false;
      this.dockBoxes = [];
      this.visionScreen = null;
      this.lastVisionKey = '';
      this._visionScreenClock = 0;
      this.lastNearbyEStopId = null;
      this.lastNearbyMachineId = null;
      this.bridgeCrane = null;
      this.craneTrolley = null;
      this.craneHook = null;
      this.gateArmPivot = null;
      this.gateArmAngle = 0;
      this.particles = [];
      this.particleClock = 0;
      this.normalSteamClock = 0;
      this.beltOffset = 0;
      this.lastGateKey = '';

      this._buildLights();
      this._buildRoom();
      this._buildSensorsAndGate();
      this._buildAllMachines();
      this._buildShippingDockAndAGV();
      this._buildEStopPedestals();
      this._buildWorkers();
      this._initParticles();
      this._bindEvents();
      this._applyCameraViewOffset();

      this._resizeObserver = new ResizeObserver(() => this._handleResize());
      this._resizeObserver.observe(this.container);

      this.clock = new THREE.Clock();
      this._rafId = null;
      this._animate = this._animate.bind(this);
      this._rafId = requestAnimationFrame(this._animate);
    }

    _mkMesh(geo, mat, sx = 1, sy = 1, sz = 1, px = 0, py = 0, pz = 0) {
      const m = new THREE.Mesh(geo, mat);
      m.scale.set(sx, sy, sz);
      m.position.set(px, py, pz);
      return m;
    }

    _tagPickable(obj, machineId) {
      obj.traverse((child) => {
        if (child.isMesh) {
          child.userData.machineId = machineId;
          this.pickables.push(child);
        }
      });
    }

    setUiInsets({ left = 0, right = 0 } = {}) {
      this.uiInsets = { left, right };
      this._applyCameraViewOffset();
    }

    _applyCameraViewOffset() {
      const w = this.container.clientWidth || 1280;
      const h = this.container.clientHeight || 720;
      // Keep symmetric optical projection so Orbit & Walk never tilt or warp view
      this.camera.clearViewOffset();
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }

    _buildLights() {
      const hemi = new THREE.HemisphereLight('#FFFFFF', '#383838', 0.95);
      this.scene.add(hemi);

      const dirMain = new THREE.DirectionalLight('#FFFFFF', 0.95);
      dirMain.position.set(16, 26, 20);
      this.scene.add(dirMain);

      const dirFill = new THREE.DirectionalLight('#E8E8E8', 0.45);
      dirFill.position.set(-18, 14, -14);
      this.scene.add(dirFill);
    }

    _buildRoom() {
      const { width, depth, wallHeight } = CFG.floor;
      const floorMat = new THREE.MeshBasicMaterial({ map: makeFloorTexture() });
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), floorMat);
      floor.rotation.x = -Math.PI / 2;
      this.scene.add(floor);

      const wt = 0.45;
      // Perimeter walls (low 1.9m south parapet so Overview never clips Hard-Hat Zone)
      this.scene.add(this._mkMesh(this.GEO.box, this.MAT.wall, width, wallHeight, wt, 0, wallHeight / 2, -depth / 2));
      this.scene.add(this._mkMesh(this.GEO.box, this.MAT.wall, width, 1.9, wt, 0, 0.95, depth / 2));
      this.scene.add(this._mkMesh(this.GEO.box, this.MAT.wall, wt, wallHeight, depth, -width / 2, wallHeight / 2, 0));
      this.scene.add(this._mkMesh(this.GEO.box, this.MAT.wall, wt, wallHeight, depth, width / 2, wallHeight / 2, 0));

      // Architectural structural I-beam wall columns + North Wall clerestory skylight windows
      for (const cx of [-26.7, -18.0, -9.0, 0, 9.0, 18.0, 26.7]) {
        this.scene.add(this._mkMesh(this.GEO.box, this.MAT.dark, 0.5, wallHeight, 0.5, cx, wallHeight / 2, -depth / 2 + 0.3));
      }
      for (const cz of [-10.0, 0, 10.0]) {
        this.scene.add(this._mkMesh(this.GEO.box, this.MAT.dark, 0.5, wallHeight, 0.5, -width / 2 + 0.3, wallHeight / 2, cz));
        this.scene.add(this._mkMesh(this.GEO.box, this.MAT.dark, 0.5, wallHeight, 0.5, width / 2 - 0.3, wallHeight / 2, cz));
      }
      const skyMat = new THREE.MeshBasicMaterial({ color: '#DCE4EE' });
      for (const wx of [-22.5, -13.5, -4.5, 4.5, 13.5, 22.5]) {
        this.scene.add(this._mkMesh(this.GEO.box, this.MAT.dark, 5.4, 1.35, 0.16, wx, 7.1, -depth / 2 + 0.25));
        this.scene.add(this._mkMesh(this.GEO.box, skyMat, 5.0, 1.05, 0.1, wx, 7.1, -depth / 2 + 0.3));
      }

      // Perimeter eave trusses along side walls only (leaving Overview sightlines 100% open)
      for (const bx of [-26.4, 26.4]) {
        this.scene.add(this._mkMesh(this.GEO.box, this.MAT.dark, 0.3, 0.35, depth, bx, wallHeight - 0.2, 0));
      }

      // Connected Utility Piping neatly routed along North Wall (-16.2) behind machine bays
      const airHeader = this._mkMesh(this.GEO.cyl, this.MAT.grey, 0.2, 36, 0.2, -1.5, 3.6, -16.4);
      airHeader.rotation.z = Math.PI / 2;
      this.scene.add(airHeader);
      const airDropComp = this._mkMesh(this.GEO.cyl, this.MAT.grey, 0.16, 2.2, 0.16, -17.5, 2.5, -14.8);
      airDropComp.rotation.x = Math.PI / 2;
      this.scene.add(airDropComp);
      for (const dx of [-17.5, -5.8, 6.2, 17.5]) {
        this.scene.add(this._mkMesh(this.GEO.cyl, this.MAT.grey, 0.1, 1.8, 0.1, dx, 2.7, -16.3));
      }

      // Yellow Electrical Cable Tray neatly routed along North Wall
      this.scene.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 40.0, 0.16, 0.32, 0, 5.0, -16.5));
      const cabDrop = this._mkMesh(this.GEO.box, this.MAT.yellow, 0.2, 2.6, 0.2, 6.2, 3.7, -14.8);
      cabDrop.rotation.x = Math.PI / 2;
      this.scene.add(cabDrop);

      const coolDuct = this._mkMesh(this.GEO.box, this.MAT.grey, 40, 0.48, 0.52, 0, 5.85, -16.8);
      this.scene.add(coolDuct);

      // Low-profile yellow tubular pedestrian safety guardrails along main aisles
      const railSegments = [
        [-15.5, 4.35, -3.5, 4.35],
        [-1.0, 4.35, 15.2, 4.35],
        [-16.2, -7.2, 16.5, -7.2],
      ];
      for (const [x1, z1, x2, z2] of railSegments) {
        const len = Math.hypot(x2 - x1, z2 - z1);
        const mx = (x1 + x2) / 2;
        const mz = (z1 + z2) / 2;
        this.scene.add(this._mkMesh(this.GEO.box, this.MAT.yellow, len, 0.07, 0.07, mx, 0.78, mz));
        this.scene.add(this._mkMesh(this.GEO.box, this.MAT.yellow, len, 0.06, 0.06, mx, 0.42, mz));
        const steps = Math.max(2, Math.round(len / 3.5));
        for (let i = 0; i <= steps; i++) {
          const px = x1 + (x2 - x1) * (i / steps);
          this.scene.add(this._mkMesh(this.GEO.box, this.MAT.dark, 0.1, 0.82, 0.1, px, 0.41, mz));
        }
      }

      // Yellow safety bollards guarding corners & Hard-Hat Zone entrance
      const bollards = [
        [-15.2, 3.2], [-15.2, -5.8], [15.8, 3.2], [15.8, -5.8],
        [-8.2, 6.8], [9.2, 6.8],
      ];
      for (const [bx, bz] of bollards) {
        this.scene.add(this._mkMesh(this.GEO.cyl, this.MAT.yellow, 0.22, 1.0, 0.22, bx, 0.5, bz));
        this.scene.add(this._mkMesh(this.GEO.cyl, this.MAT.black, 0.24, 0.2, 0.24, bx, 0.9, bz));
      }

      // Overhead Travelling Bridge Crane pushed cleanly to North Wall span when not centered
      this.scene.add(this._mkMesh(this.GEO.box, this.MAT.dark, 48, 0.24, 0.24, 0, 7.85, -14.8));
      this.scene.add(this._mkMesh(this.GEO.box, this.MAT.dark, 48, 0.24, 0.24, 0, 7.85, -9.8));
      this.bridgeCrane = new THREE.Group();
      this.bridgeCrane.position.set(0, 7.75, -12.3);
      this.bridgeCrane.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 0.5, 0.35, 5.4, 0, 0, 0));
      this.craneTrolley = new THREE.Group();
      this.craneTrolley.position.set(0, -0.3, 0);
      this.craneTrolley.add(this._mkMesh(this.GEO.box, this.MAT.dark, 0.8, 0.3, 0.95, 0, 0, 0));
      this.craneHook = new THREE.Group();
      this.craneHook.position.set(0, -0.18, 0);
      this.craneHook.add(this._mkMesh(this.GEO.cyl, this.MAT.grey, 0.08, 1.2, 0.08, 0, -0.6, 0));
      this.craneHook.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 0.44, 0.32, 0.44, 0, -1.3, 0));
      this.craneTrolley.add(this.craneHook);
      this.bridgeCrane.add(this.craneTrolley);
      this.scene.add(this.bridgeCrane);
    }

    _buildSensorsAndGate() {
      const gx = CFG.entryGate.x;
      const gz = CFG.entryGate.z;
      const gateGroup = new THREE.Group();
      gateGroup.position.set(gx, 0, gz);

      gateGroup.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 0.3, 3.4, 0.3, 0, 1.7, -1.6));
      gateGroup.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 0.3, 3.4, 0.3, 0, 1.7, 1.6));
      gateGroup.add(this._mkMesh(this.GEO.box, this.MAT.dark, 0.4, 0.34, 3.6, 0, 3.45, 0));

      const gateCam = new THREE.Group();
      gateCam.position.set(0.28, 3.28, 0);
      gateCam.add(this._mkMesh(this.GEO.box, this.MAT.white, 0.55, 0.28, 0.3, 0, 0, 0));
      gateCam.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 0.14, 0.3, 0.32, 0.12, 0, 0));
      gateCam.add(this._mkMesh(this.GEO.cyl, this.MAT.black, 0.18, 0.18, 0.18, 0.32, 0, 0));
      gateGroup.add(gateCam);

      const gateCanvas = document.createElement('canvas');
      gateCanvas.width = 768;
      gateCanvas.height = 256;
      drawGateDisplayCanvas(gateCanvas, 'Worker A', 'W-101 · Patel', true);
      const gateTex = new THREE.CanvasTexture(gateCanvas);
      gateTex.colorSpace = THREE.SRGBColorSpace;
      const gateSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: gateTex }));
      gateSprite.position.set(0, 4.6, 0);
      gateSprite.scale.set(3.2, 1.07, 1);
      gateGroup.add(gateSprite);
      this.gateDisplay = { canvas: gateCanvas, tex: gateTex };

      // Animated Entry Gate barrier arm
      this.gateArmPivot = new THREE.Group();
      this.gateArmPivot.position.set(0, 1.1, -1.45);
      this.gateArmPivot.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 0.12, 0.14, 2.75, 0, 0, 1.38));
      this.gateArmPivot.add(this._mkMesh(this.GEO.box, this.MAT.black, 0.14, 0.16, 0.45, 0, 0, 1.9));
      gateGroup.add(this.gateArmPivot);

      this.scene.add(gateGroup);

      // Animated PPE Camera Floor Scan Rings inside Hard-Hat Zone
      for (const [sx, sz] of [[-4.0, 10.3], [4.5, 10.3]]) {
        const ringGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(3.4, 0.04, 3.4));
        const ringMat = new THREE.LineBasicMaterial({ color: CFG.palette.yellow });
        const ring = new THREE.LineSegments(ringGeo, ringMat);
        ring.position.set(sx, 0.04, sz);
        this.scene.add(ring);
        this.ppeScanRings.push({ ring, mat: ringMat });
      }

      // PPE Cameras (3 wall/gantry mounted with articulated tracking gimbals)
      const ppeCamCoords = [
        [-8.5, 4.8, 17.4, 0, -0.35],
        [9.5, 4.8, 17.4, 0, -0.35],
        [-26.3, 5.2, 4.0, Math.PI / 2, -0.3],
      ];
      for (const [cx, cy, cz, ry, rx] of ppeCamCoords) {
        const cam = new THREE.Group();
        cam.position.set(cx, cy, cz);
        cam.add(this._mkMesh(this.GEO.box, this.MAT.dark, 0.18, 0.18, 0.55, 0, 0, 0));
        const yawGroup = new THREE.Group();
        yawGroup.rotation.y = ry;
        const head = new THREE.Group();
        head.position.set(0, -0.08, -0.25);
        head.rotation.x = rx;
        head.add(this._mkMesh(this.GEO.box, this.MAT.white, 0.36, 0.26, 0.55, 0, 0, 0));
        head.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 0.38, 0.28, 0.14, 0, 0, -0.14));
        const lens = this._mkMesh(this.GEO.cyl, this.MAT.black, 0.18, 0.18, 0.18, 0, 0, -0.34);
        lens.rotation.x = Math.PI / 2;
        head.add(lens);
        const ledMat = new THREE.MeshBasicMaterial({ color: CFG.palette.yellow });
        head.add(this._mkMesh(this.GEO.box, ledMat, 0.1, 0.1, 0.08, 0.12, 0.14, -0.26));
        yawGroup.add(head);
        cam.add(yawGroup);
        this.scene.add(cam);
        this.ppeCams.push({ pos: [cx, cy, cz], yawGroup, head, baseYaw: ry, basePitch: rx, ledMat });
      }

      // Wall-mounted Live CCTV / ARGUS Vision Screen on North Wall (clear center view)
      {
        const vCanvas = document.createElement('canvas');
        vCanvas.width = 640;
        vCanvas.height = 360;
        const vTex = new THREE.CanvasTexture(vCanvas);
        vTex.colorSpace = THREE.SRGBColorSpace;
        const screenGroup = new THREE.Group();
        screenGroup.position.set(0.4, 4.35, -17.4);
        screenGroup.add(this._mkMesh(this.GEO.box, this.MAT.black, 6.4, 3.7, 0.24, 0, 0, 0));
        screenGroup.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 6.56, 3.86, 0.14, 0, 0, -0.06));
        const display = new THREE.Mesh(new THREE.PlaneGeometry(6.0, 3.38), new THREE.MeshBasicMaterial({ map: vTex }));
        display.position.set(0, 0, 0.14);
        screenGroup.add(display);
        this.scene.add(screenGroup);
        this.visionScreen = { canvas: vCanvas, tex: vTex, imgEl: null, imgSrc: '' };
      }

      // Smoke / Flame Detectors (3 ceiling mounted)
      const detectorCoords = [
        [-5.8, 7.85, -12.0],
        [6.2, 7.85, -12.0],
        [12.5, 7.85, 1.0],
      ];
      for (const [dx, dy, dz] of detectorCoords) {
        const det = new THREE.Group();
        det.position.set(dx, dy, dz);
        det.add(this._mkMesh(this.GEO.cyl, this.MAT.white, 0.72, 0.24, 0.72, 0, 0, 0));
        det.add(this._mkMesh(this.GEO.cyl, this.MAT.yellow, 0.76, 0.08, 0.76, 0, -0.08, 0));
        const ledMat = new THREE.MeshBasicMaterial({ color: CFG.palette.yellow });
        det.add(this._mkMesh(this.GEO.cyl, ledMat, 0.24, 0.12, 0.24, 0, -0.16, 0));
        this.detectorLeds.push(ledMat);
        this.scene.add(det);
      }
    }

    _attachBeaconAndLabel(machineId, group, beaconPos, labelHeight) {
      const cfg = CFG.machines.find((m) => m.id === machineId);

      const [fw, fd] = cfg.footprint;
      const aoPlane = new THREE.Mesh(new THREE.PlaneGeometry(fw + 1.8, fd + 1.8), this.MAT.aoDecal);
      aoPlane.rotation.x = -Math.PI / 2;
      aoPlane.position.set(0, 0.014, 0);
      group.add(aoPlane);

      const bBase = new THREE.Mesh(this.GEO.beaconBase, this.MAT.black);
      bBase.position.set(beaconPos[0], beaconPos[1], beaconPos[2]);
      group.add(bBase);

      const beaconMat = new THREE.MeshBasicMaterial({ color: '#22C55E' });
      const bBulb = new THREE.Mesh(this.GEO.beaconBulb, beaconMat);
      bBulb.position.set(beaconPos[0], beaconPos[1] + 0.22, beaconPos[2]);
      group.add(bBulb);

      const label = createBillboardLabel(cfg.name, 2.72, 0.6);
      label.sprite.position.set(0, labelHeight, 0);
      group.add(label.sprite);
      // Thin vertical leader stem anchoring badge cleanly to machine
      const stem = this._mkMesh(this.GEO.box, this.MAT.dark, 0.04, 0.36, 0.04, 0, labelHeight - 0.34, 0);
      group.add(stem);

      this._tagPickable(group, machineId);
      this.scene.add(group);

      this.machineVisuals[machineId] = {
        group,
        basePos: new THREE.Vector3(...cfg.position),
        beaconMat,
        label,
        parts: {},
      };
    }

    _buildAllMachines() {
      // 1. Conveyor belt (Line 1) — extended for 54x36 room
      {
        const cfg = CFG.machines[0];
        const g = new THREE.Group();
        g.position.set(...cfg.position);

        g.add(this._mkMesh(this.GEO.box, this.MAT.grey, 17.4, 0.3, 1.95, 0, 0.92, 0));
        g.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 17.4, 0.14, 0.1, 0, 1.14, 0.98));
        g.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 17.4, 0.14, 0.1, 0, 1.14, -0.98));
        for (const lx of [-7.8, -4.0, 0, 4.0, 7.8]) {
          g.add(this._mkMesh(this.GEO.box, this.MAT.dark, 0.24, 0.9, 0.24, lx, 0.45, 0.78));
          g.add(this._mkMesh(this.GEO.box, this.MAT.dark, 0.24, 0.9, 0.24, lx, 0.45, -0.78));
        }

        const beltTex = makeBeltTexture();
        const beltMat = new THREE.MeshLambertMaterial({ map: beltTex });
        const beltMesh = new THREE.Mesh(new THREE.BoxGeometry(17.0, 0.08, 1.6), beltMat);
        beltMesh.position.set(0, 1.1, 0);
        g.add(beltMesh);

        g.add(this._mkMesh(this.GEO.box, this.MAT.white, 1.4, 0.95, 1.15, -7.6, 1.55, -1.3));
        g.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 1.44, 0.16, 1.2, -7.6, 1.9, -1.3));
        const rotor = this._mkMesh(this.GEO.cyl, this.MAT.yellow, 0.48, 0.32, 0.48, -8.4, 1.55, -1.3);
        rotor.rotation.z = Math.PI / 2;
        g.add(rotor);

        const crates = [];
        for (let i = 0; i < 6; i++) {
          const crate = this._mkMesh(this.GEO.box, i % 2 === 0 ? this.MAT.white : this.MAT.yellow, 0.78, 0.54, 0.78, -6.8 + i * 2.7, 1.4, 0);
          g.add(crate);
          crates.push(crate);
        }

        const jamBlock = this._mkMesh(this.GEO.box, this.MAT.orange, 0.95, 0.85, 1.55, 1.6, 1.56, 0);
        jamBlock.visible = false;
        g.add(jamBlock);

        // Tail drum roller + overhead inspection scanner arch
        const tailRoller = this._mkMesh(this.GEO.cyl, this.MAT.grey, 0.36, 1.65, 0.36, 8.6, 1.05, 0);
        tailRoller.rotation.x = Math.PI / 2;
        g.add(tailRoller);

        g.add(this._mkMesh(this.GEO.box, this.MAT.dark, 0.35, 1.55, 0.2, 0, 1.85, 1.0));
        g.add(this._mkMesh(this.GEO.box, this.MAT.dark, 0.35, 1.55, 0.2, 0, 1.85, -1.0));
        g.add(this._mkMesh(this.GEO.box, this.MAT.white, 0.5, 0.28, 2.2, 0, 2.6, 0));
        const scanBarMat = new THREE.MeshBasicMaterial({ color: CFG.palette.yellow });
        g.add(this._mkMesh(this.GEO.box, scanBarMat, 0.22, 0.14, 1.65, 0, 2.42, 0));

        this._attachBeaconAndLabel('conveyor', g, [-7.6, 2.1, -1.3], cfg.labelHeight);
        this.machineVisuals.conveyor.parts = { beltTex, crates, rotor, jamBlock, tailRoller, scanBarMat };
      }

      // 2. Robotic assembly arm + rotating parts feeder
      {
        const cfg = CFG.machines[1];
        const g = new THREE.Group();
        g.position.set(...cfg.position);

        g.add(this._mkMesh(this.GEO.box, this.MAT.grey, 2.1, 0.4, 2.1, 0, 0.2, 0));
        g.add(this._mkMesh(this.GEO.cyl, this.MAT.white, 1.15, 0.9, 1.15, 0, 0.85, 0));

        // Rotating parts feeder turntable beside robot
        const feederTable = new THREE.Group();
        feederTable.position.set(-1.65, 0.65, 0.8);
        feederTable.add(this._mkMesh(this.GEO.cyl, this.MAT.dark, 1.15, 0.2, 1.15, 0, 0, 0));
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 2;
          feederTable.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 0.26, 0.22, 0.26, Math.cos(a) * 0.36, 0.2, Math.sin(a) * 0.36));
        }
        g.add(feederTable);

        const turret = new THREE.Group();
        turret.position.set(0, 1.35, 0);
        turret.add(this._mkMesh(this.GEO.cyl, this.MAT.yellow, 0.98, 0.35, 0.98, 0, 0, 0));

        const lowerArm = new THREE.Group();
        lowerArm.position.set(0, 0.2, 0);
        lowerArm.add(this._mkMesh(this.GEO.box, this.MAT.white, 0.4, 1.5, 0.4, 0, 0.75, 0));

        const upperArm = new THREE.Group();
        upperArm.position.set(0, 1.45, 0);
        upperArm.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 0.34, 0.34, 1.5, 0, 0, 0.62));
        const jawL = this._mkMesh(this.GEO.box, this.MAT.dark, 0.1, 0.26, 0.28, -0.18, -0.22, 1.32);
        const jawR = this._mkMesh(this.GEO.box, this.MAT.dark, 0.1, 0.26, 0.28, 0.18, -0.22, 1.32);
        const heldPart = this._mkMesh(this.GEO.box, this.MAT.white, 0.28, 0.24, 0.28, 0, -0.26, 1.34);
        upperArm.add(jawL, jawR, heldPart);
        lowerArm.add(upperArm);
        turret.add(lowerArm);
        g.add(turret);

        this._attachBeaconAndLabel('robot_arm', g, [-0.85, 0.48, -0.85], cfg.labelHeight);
        this.machineVisuals.robot_arm.parts = { turret, lowerArm, upperArm, feederTable, jawL, jawR, heldPart };
      }

      // 3. CNC machine (reciprocating worktable + plunging spindle)
      {
        const cfg = CFG.machines[2];
        const g = new THREE.Group();
        g.position.set(...cfg.position);

        g.add(this._mkMesh(this.GEO.box, this.MAT.white, 3.5, 2.35, 2.35, 0, 1.18, 0));
        g.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 3.58, 0.22, 2.42, 0, 2.18, 0));
        g.add(this._mkMesh(this.GEO.box, this.MAT.dark, 2.0, 1.3, 0.16, -0.25, 1.25, 1.14));
        const workTable = this._mkMesh(this.GEO.box, this.MAT.grey, 1.1, 0.24, 0.6, -0.25, 0.82, 0.92);
        g.add(workTable);
        const spindle = this._mkMesh(this.GEO.cyl, this.MAT.yellow, 0.28, 0.8, 0.28, -0.25, 1.48, 0.92);
        g.add(spindle);
        g.add(this._mkMesh(this.GEO.box, this.MAT.grey, 0.8, 1.25, 0.18, 1.25, 1.22, 1.14));

        this._attachBeaconAndLabel('cnc', g, [1.2, 2.4, 0], cfg.labelHeight);
        this.machineVisuals.cnc.parts = { spindle, workTable };
      }

      // 4. Hydraulic press (press-dwell cycle + flattening billet + pressure gauge needle)
      {
        const cfg = CFG.machines[3];
        const g = new THREE.Group();
        g.position.set(...cfg.position);

        g.add(this._mkMesh(this.GEO.box, this.MAT.grey, 3.0, 0.78, 2.3, 0, 0.39, 0));
        for (const cx of [-1.2, 1.2]) {
          for (const cz of [-0.9, 0.9]) {
            g.add(this._mkMesh(this.GEO.cyl, this.MAT.white, 0.28, 2.35, 0.28, cx, 1.9, cz));
          }
        }
        g.add(this._mkMesh(this.GEO.box, this.MAT.white, 3.1, 0.56, 2.4, 0, 3.05, 0));
        g.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 3.16, 0.16, 2.46, 0, 3.35, 0));

        const ram = this._mkMesh(this.GEO.box, this.MAT.yellow, 1.7, 0.58, 1.38, 0, 1.75, 0);
        const billet = this._mkMesh(this.GEO.box, this.MAT.white, 0.85, 0.32, 0.85, 0, 0.95, 0);
        const oilPuddle = new THREE.Mesh(this.GEO.disc, this.MAT.puddleOil);
        oilPuddle.position.set(0.35, 0.02, 0.9);
        oilPuddle.scale.set(0.1, 1, 0.1);
        oilPuddle.visible = false;
        g.add(ram, billet, oilPuddle);

        // Side pressure gauge + animated needle
        g.add(this._mkMesh(this.GEO.cyl, this.MAT.white, 0.56, 0.14, 0.56, 1.56, 2.2, 0.6));
        g.children[g.children.length - 1].rotation.z = Math.PI / 2;
        const gaugeNeedle = new THREE.Group();
        gaugeNeedle.position.set(1.66, 2.2, 0.6);
        gaugeNeedle.add(this._mkMesh(this.GEO.box, this.MAT.black, 0.04, 0.22, 0.04, 0, 0.08, 0));
        g.add(gaugeNeedle);

        this._attachBeaconAndLabel('press', g, [1.15, 3.5, 0.6], cfg.labelHeight);
        this.machineVisuals.press.parts = { ram, billet, gaugeNeedle, oilPuddle };
      }

      // 5. Packaging station (vertical sealer head + flap arms)
      {
        const cfg = CFG.machines[4];
        const g = new THREE.Group();
        g.position.set(...cfg.position);

        g.add(this._mkMesh(this.GEO.box, this.MAT.grey, 3.9, 1.0, 2.0, 0, 0.5, 0));
        g.add(this._mkMesh(this.GEO.box, this.MAT.white, 0.48, 2.45, 2.4, -1.05, 1.22, 0));
        g.add(this._mkMesh(this.GEO.box, this.MAT.white, 0.48, 2.45, 2.4, 1.05, 1.22, 0));
        g.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 2.75, 0.38, 2.5, 0, 2.48, 0));

        const sealHead = this._mkMesh(this.GEO.box, this.MAT.dark, 0.95, 0.3, 1.1, 0, 2.1, 0);
        const flapL = this._mkMesh(this.GEO.box, this.MAT.yellow, 0.45, 0.14, 0.55, 0, 1.5, -0.75);
        const flapR = this._mkMesh(this.GEO.box, this.MAT.yellow, 0.45, 0.14, 0.55, 0, 1.5, 0.75);
        const packBox = this._mkMesh(this.GEO.box, this.MAT.white, 0.92, 0.74, 0.92, 0, 1.38, 0);
        g.add(sealHead, flapL, flapR, packBox);

        this._attachBeaconAndLabel('packaging', g, [0, 2.75, 0], cfg.labelHeight);
        this.machineVisuals.packaging.parts = { packBox, sealHead, flapL, flapR };
      }

      // 6. Air compressor (twin reciprocating pistons + flywheel + pressure gauge)
      {
        const cfg = CFG.machines[5];
        const g = new THREE.Group();
        g.position.set(...cfg.position);

        g.add(this._mkMesh(this.GEO.box, this.MAT.dark, 3.4, 0.25, 1.9, 0, 0.12, 0));
        const tank = this._mkMesh(this.GEO.cyl, this.MAT.white, 1.25, 3.0, 1.25, -0.2, 0.98, 0);
        tank.rotation.z = Math.PI / 2;
        g.add(tank);
        g.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 0.36, 1.25, 1.25, -1.6, 0.98, 0));
        g.add(this._mkMesh(this.GEO.box, this.MAT.grey, 1.05, 0.98, 1.05, 0.95, 1.8, 0));

        const pistonL = this._mkMesh(this.GEO.cyl, this.MAT.yellow, 0.26, 0.65, 0.26, 0.7, 2.35, 0);
        const pistonR = this._mkMesh(this.GEO.cyl, this.MAT.yellow, 0.26, 0.65, 0.26, 1.2, 2.35, 0);
        g.add(pistonL, pistonR);

        const pulley = this._mkMesh(this.GEO.cyl, this.MAT.yellow, 0.8, 0.2, 0.8, 0.95, 1.8, 0.65);
        pulley.rotation.x = Math.PI / 2;
        g.add(pulley);

        const gaugeNeedle = new THREE.Group();
        gaugeNeedle.position.set(-0.9, 1.68, 0.62);
        gaugeNeedle.add(this._mkMesh(this.GEO.box, this.MAT.black, 0.04, 0.2, 0.04, 0, 0.08, 0));
        g.add(this._mkMesh(this.GEO.cyl, this.MAT.white, 0.48, 0.12, 0.48, -0.9, 1.68, 0.56));
        g.children[g.children.length - 1].rotation.x = Math.PI / 2;
        g.add(gaugeNeedle);

        this._attachBeaconAndLabel('compressor', g, [0.95, 2.6, 0], cfg.labelHeight);
        this.machineVisuals.compressor.parts = { pulley, pistonL, pistonR, gaugeNeedle };
      }

      // 7. Industrial oven (cycling heat-shield door + curing exhaust)
      {
        const cfg = CFG.machines[6];
        const g = new THREE.Group();
        g.position.set(...cfg.position);

        g.add(this._mkMesh(this.GEO.box, this.MAT.white, 4.0, 2.6, 2.4, 0, 1.3, 0));
        g.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 4.1, 0.22, 2.46, 0, 2.48, 0));
        g.add(this._mkMesh(this.GEO.box, this.MAT.grey, 2.4, 1.55, 0.18, 0, 1.18, 1.16));

        const windowMesh = this._mkMesh(this.GEO.box, this.MAT.ovenWindowNormal, 1.5, 0.74, 0.22, 0, 1.36, 1.19);
        const shieldDoor = this._mkMesh(this.GEO.box, this.MAT.dark, 1.6, 0.28, 0.08, 0, 0.65, 1.24);
        const coilMat = new THREE.MeshBasicMaterial({ color: '#381B10' });
        const ovenCoils = [];
        for (let ci = 0; ci < 3; ci++) {
          const coil = this._mkMesh(this.GEO.box, coilMat, 1.28, 0.07, 0.06, 0, 1.15 + ci * 0.2, 1.31);
          g.add(coil);
          ovenCoils.push(coil);
        }
        const shimmerStrips = [];
        for (let si = 0; si < 3; si++) {
          const strip = this._mkMesh(this.GEO.box, this.MAT.shimmer, 0.16, 0.85, 0.16, -0.7 + si * 0.7, 3.05, 0.3);
          strip.visible = false;
          g.add(strip);
          shimmerStrips.push(strip);
        }
        g.add(windowMesh, shieldDoor);
        g.add(this._mkMesh(this.GEO.cyl, this.MAT.grey, 0.58, 1.1, 0.58, -1.2, 3.08, -0.3));

        this._attachBeaconAndLabel('oven', g, [1.25, 2.68, 0.5], cfg.labelHeight);
        this.machineVisuals.oven.parts = { windowMesh, shieldDoor, coilMat, ovenCoils, shimmerStrips };
      }

      // 8. Electrical control cabinet (top cooling fan + live load meter bars)
      {
        const cfg = CFG.machines[7];
        const g = new THREE.Group();
        g.position.set(...cfg.position);

        g.add(this._mkMesh(this.GEO.box, this.MAT.grey, 2.8, 2.5, 1.4, 0, 1.25, 0));
        g.add(this._mkMesh(this.GEO.box, this.MAT.white, 1.22, 2.15, 0.1, -0.64, 1.25, 0.7));
        g.add(this._mkMesh(this.GEO.box, this.MAT.white, 1.22, 2.15, 0.1, 0.64, 1.25, 0.7));
        g.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 2.86, 0.22, 1.45, 0, 2.42, 0));
        g.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 0.16, 0.52, 0.14, -0.15, 1.22, 0.76));
        g.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 0.16, 0.52, 0.14, 0.15, 1.22, 0.76));

        const exhaustFan = new THREE.Group();
        exhaustFan.position.set(-0.6, 2.56, 0);
        exhaustFan.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 0.85, 0.08, 0.14, 0, 0, 0));
        exhaustFan.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 0.14, 0.08, 0.85, 0, 0, 0));
        g.add(exhaustFan);

        const loadBars = [];
        for (let b = 0; b < 5; b++) {
          const mat = new THREE.MeshBasicMaterial({ color: CFG.palette.yellow });
          const seg = this._mkMesh(this.GEO.box, mat, 0.12, 0.12, 0.08, -0.9 + b * 0.16, 1.85, 0.75);
          g.add(seg);
          loadBars.push({ seg, mat });
        }

        // Electric arc flash overlay across front cabinet seam
        const arcPts = [
          new THREE.Vector3(-0.3, 1.9, 0.8),
          new THREE.Vector3(0.05, 1.55, 0.82),
          new THREE.Vector3(-0.2, 1.2, 0.84),
          new THREE.Vector3(0.25, 0.85, 0.8),
        ];
        const arcGeo = new THREE.BufferGeometry().setFromPoints(arcPts);
        const arcLine = new THREE.Line(arcGeo, new THREE.LineBasicMaterial({ color: '#6CE5FF' }));
        arcLine.visible = false;
        g.add(arcLine);

        this._attachBeaconAndLabel('cabinet', g, [0.95, 2.58, 0], cfg.labelHeight);
        this.machineVisuals.cabinet.parts = { exhaustFan, loadBars, arcLine, arcGeo };
      }

      // 9. Cooling and ventilation unit (main fan + oscillating louvers + spinning roof cap)
      {
        const cfg = CFG.machines[8];
        const g = new THREE.Group();
        g.position.set(...cfg.position);

        g.add(this._mkMesh(this.GEO.box, this.MAT.white, 3.5, 2.6, 2.2, 0, 1.3, 0));
        g.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 3.56, 0.2, 2.26, 0, 2.48, 0));

        const shroud = this._mkMesh(this.GEO.cyl, this.MAT.black, 1.75, 0.25, 1.75, 0, 1.35, 1.04);
        shroud.rotation.x = Math.PI / 2;
        g.add(shroud);

        const fanHub = new THREE.Group();
        fanHub.position.set(0, 1.35, 1.16);
        fanHub.add(this._mkMesh(this.GEO.cyl, this.MAT.grey, 0.36, 0.18, 0.36, 0, 0, 0));
        fanHub.children[0].rotation.x = Math.PI / 2;
        for (let b = 0; b < 3; b++) {
          const blade = this._mkMesh(this.GEO.box, this.MAT.yellow, 1.45, 0.18, 0.08, 0, 0, 0);
          blade.rotation.z = (b * Math.PI) / 3;
          fanHub.add(blade);
        }
        g.add(fanHub);

        const louvers = [];
        for (let l = 0; l < 3; l++) {
          const slat = this._mkMesh(this.GEO.box, this.MAT.grey, 1.3, 0.06, 0.22, 0, 0.72 + l * 0.2, 1.14);
          g.add(slat);
          louvers.push(slat);
        }

        const roofTurbine = new THREE.Group();
        roofTurbine.position.set(0.7, 2.75, 0);
        roofTurbine.add(this._mkMesh(this.GEO.cyl, this.MAT.grey, 0.85, 0.35, 0.85, 0, 0, 0));
        roofTurbine.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 0.92, 0.12, 0.16, 0, 0.2, 0));
        g.add(roofTurbine);

        this._attachBeaconAndLabel('cooling', g, [-1.15, 2.68, 0.4], cfg.labelHeight);
        this.machineVisuals.cooling.parts = { fanHub, louvers, roofTurbine };
      }
    }

    _buildShippingDockAndAGV() {
      const sd = CFG.shippingDock;
      if (!sd) return;

      const dockGroup = new THREE.Group();
      dockGroup.position.set(sd.x, 0, sd.z);

      // Steel pallet base + stacked finished shipping cartons
      dockGroup.add(this._mkMesh(this.GEO.box, this.MAT.dark, 2.6, 0.22, 2.6, 0, 0.11, 0));
      dockGroup.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 2.66, 0.08, 2.66, 0, 0.24, 0));
      const boxCoords = [
        [-0.6, 0.72, -0.55],
        [0.6, 0.72, -0.55],
        [-0.6, 0.72, 0.55],
        [0.6, 0.72, 0.55],
      ];
      for (const [bx, by, bz] of boxCoords) {
        const b = this._mkMesh(this.GEO.box, this.MAT.white, 0.92, 0.84, 0.92, bx, by, bz);
        dockGroup.add(b);
        this.dockBoxes.push(b);
      }

      const dockSign = createBillboardLabel('SHIPPING DOCK', 2.6, 0.65);
      dockSign.sprite.position.set(0, 2.9, 0);
      dockGroup.add(dockSign.sprite);
      this.scene.add(dockGroup);

      // Autonomous AGV Forklift (Packaging -> Shipping Dock shuttle)
      const agv = new THREE.Group();
      const lane = CFG.agvLane || { pickX: 15.6, dockX: 19.3, z: 1.0 };
      agv.position.set(lane.pickX, 0, lane.z);

      agv.add(this._mkMesh(this.GEO.box, this.MAT.dark, 1.55, 0.44, 1.15, 0, 0.3, 0));
      agv.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 1.62, 0.16, 1.22, 0, 0.2, 0));
      agv.add(this._mkMesh(this.GEO.box, this.MAT.white, 0.7, 0.52, 0.96, -0.32, 0.78, 0));
      // 4 wheels
      for (const [wx, wz] of [[-0.5, -0.58], [0.5, -0.58], [-0.5, 0.58], [0.5, 0.58]]) {
        const wheel = this._mkMesh(this.GEO.cyl, this.MAT.black, 0.28, 0.16, 0.28, wx, 0.14, wz);
        wheel.rotation.x = Math.PI / 2;
        agv.add(wheel);
      }
      // Vertical forklift mast
      agv.add(this._mkMesh(this.GEO.box, this.MAT.dark, 0.14, 1.75, 0.14, 0.72, 0.92, -0.34));
      agv.add(this._mkMesh(this.GEO.box, this.MAT.dark, 0.14, 1.75, 0.14, 0.72, 0.92, 0.34));

      const agvBeaconMat = new THREE.MeshBasicMaterial({ color: CFG.palette.yellow });
      agv.add(this._mkMesh(this.GEO.cyl, agvBeaconMat, 0.16, 0.22, 0.16, -0.32, 1.16, 0));

      const forks = new THREE.Group();
      forks.position.set(0.84, 0.22, 0);
      forks.add(this._mkMesh(this.GEO.box, this.MAT.grey, 0.95, 0.08, 0.14, 0.42, 0, -0.26));
      forks.add(this._mkMesh(this.GEO.box, this.MAT.grey, 0.95, 0.08, 0.14, 0.42, 0, 0.26));
      const agvBox = this._mkMesh(this.GEO.box, this.MAT.yellow, 0.88, 0.72, 0.88, 0.48, 0.4, 0);
      agvBox.visible = false;
      forks.add(agvBox);
      agv.add(forks);

      this.scene.add(agv);
      this.agv = { group: agv, forks, agvBox, beaconMat: agvBeaconMat };
    }

    _buildEStopPedestals() {
      for (const mCfg of CFG.machines) {
        if (!mCfg.estopPos) continue;
        const [ex, ez] = mCfg.estopPos;
        const ped = new THREE.Group();
        ped.position.set(ex, 0, ez);

        ped.add(this._mkMesh(this.GEO.box, this.MAT.dark, 0.34, 0.12, 0.34, 0, 0.06, 0));
        ped.add(this._mkMesh(this.GEO.cyl, this.MAT.yellow, 0.14, 0.94, 0.14, 0, 0.56, 0));
        const headBox = this._mkMesh(this.GEO.box, this.MAT.yellow, 0.3, 0.16, 0.3, 0, 1.06, 0);
        const collarMat = new THREE.MeshBasicMaterial({ color: CFG.palette.black });
        const collar = this._mkMesh(this.GEO.cyl, collarMat, 0.24, 0.06, 0.24, 0, 1.15, 0);
        const btnMat = new THREE.MeshBasicMaterial({ color: CFG.palette.red });
        const buttonMesh = this._mkMesh(this.GEO.cyl, btnMat, 0.2, 0.1, 0.2, 0, 1.21, 0);

        headBox.userData.estopMachineId = mCfg.id;
        collar.userData.estopMachineId = mCfg.id;
        buttonMesh.userData.estopMachineId = mCfg.id;
        this.pickables.push(headBox, collar, buttonMesh);

        ped.add(headBox, collar, buttonMesh);
        this.scene.add(ped);
        this.estopVisuals[mCfg.id] = { group: ped, buttonMesh, collarMat, btnMat, x: ex, z: ez };
      }
    }

    _buildWorkers() {
      for (let idx = 0; idx < this.engine.workers.length; idx++) {
        const w = this.engine.workers[idx];
        const g = new THREE.Group();
        g.position.set(w.x, 0, w.z);

        g.add(this._mkMesh(this.GEO.disc, this.MAT.blob, 0.5, 1, 0.5, 0, 0.014, 0));

        const bodyPivot = new THREE.Group();
        g.add(bodyPivot);

        const legL = new THREE.Group();
        legL.position.set(-0.14, 0.72, 0);
        legL.add(this._mkMesh(this.GEO.box, this.MAT.trousers, 0.2, 0.64, 0.22, 0, -0.32, 0));
        const bootMatL = new THREE.MeshLambertMaterial({ color: CFG.palette.yellow });
        const bootL = this._mkMesh(this.GEO.box, bootMatL, 0.24, 0.14, 0.3, 0, -0.65, 0.03);
        legL.add(bootL);
        bodyPivot.add(legL);

        const legR = new THREE.Group();
        legR.position.set(0.14, 0.72, 0);
        legR.add(this._mkMesh(this.GEO.box, this.MAT.trousers, 0.2, 0.64, 0.22, 0, -0.32, 0));
        const bootMatR = new THREE.MeshLambertMaterial({ color: CFG.palette.yellow });
        const bootR = this._mkMesh(this.GEO.box, bootMatR, 0.24, 0.14, 0.3, 0, -0.65, 0.03);
        legR.add(bootR);
        bodyPivot.add(legR);

        const vestMat = new THREE.MeshLambertMaterial({ color: CFG.palette.yellow });
        bodyPivot.add(this._mkMesh(this.GEO.box, vestMat, 0.52, 0.62, 0.3, 0, 1.05, 0));

        const armL = new THREE.Group();
        armL.position.set(-0.34, 1.3, 0);
        armL.add(this._mkMesh(this.GEO.box, this.MAT.shirt, 0.16, 0.44, 0.18, 0, -0.2, 0));
        const gloveMatL = new THREE.MeshLambertMaterial({ color: CFG.palette.orange });
        armL.add(this._mkMesh(this.GEO.box, gloveMatL, 0.19, 0.16, 0.2, 0, -0.48, 0));
        bodyPivot.add(armL);

        const armR = new THREE.Group();
        armR.position.set(0.34, 1.3, 0);
        armR.add(this._mkMesh(this.GEO.box, this.MAT.shirt, 0.16, 0.44, 0.18, 0, -0.2, 0));
        const gloveMatR = new THREE.MeshLambertMaterial({ color: CFG.palette.orange });
        armR.add(this._mkMesh(this.GEO.box, gloveMatR, 0.19, 0.16, 0.2, 0, -0.48, 0));
        const wrench = this._mkMesh(this.GEO.box, this.MAT.yellow, 0.08, 0.08, 0.46, 0, -0.5, 0.24);
        wrench.visible = false;
        armR.add(wrench);
        bodyPivot.add(armR);

        const headGroup = new THREE.Group();
        headGroup.position.set(0, 1.54, 0);
        headGroup.add(this._mkMesh(this.GEO.box, this.MAT.skin, 0.3, 0.32, 0.3, 0, 0, 0));

        // Safety goggles visor band across face
        const goggles = this._mkMesh(this.GEO.box, this.MAT.black, 0.32, 0.09, 0.08, 0, 0.04, 0.14);
        headGroup.add(goggles);

        const helmet = new THREE.Group();
        helmet.position.set(0, 0.18, 0);
        helmet.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 0.36, 0.14, 0.36, 0, 0, 0));
        helmet.add(this._mkMesh(this.GEO.box, this.MAT.yellow, 0.38, 0.05, 0.44, 0, -0.05, 0.04));
        headGroup.add(helmet);
        bodyPivot.add(headGroup);

        const cage = new THREE.LineSegments(this.GEO.cage, this.MAT.cageRed);
        cage.position.set(0, 0.96, 0);
        cage.visible = false;
        g.add(cage);

        const label = createBillboardLabel(w.label, 1.9, 0.48);
        label.sprite.position.set(0, 2.28, 0);
        g.add(label.sprite);

        this.scene.add(g);
        this.workerVisuals[w.id] = {
          group: g,
          bodyPivot,
          legL,
          legR,
          armL,
          armR,
          headGroup,
          vestMat,
          gloveMatL,
          gloveMatR,
          bootMatL,
          bootMatR,
          goggles,
          helmet,
          wrench,
          cage,
          label,
          phase: idx * 1.4,
        };
      }
    }

    _initParticles() {
      for (let i = 0; i < 140; i++) {
        const mesh = new THREE.Mesh(this.GEO.particle, this.MAT.pSteam);
        mesh.visible = false;
        this.scene.add(mesh);
        this.particles.push({
          mesh,
          active: false,
          age: 0,
          life: 1,
          vx: 0,
          vy: 0,
          vz: 0,
          grow: 0,
        });
      }
    }

    _spawnParticle(kind, x, y, z) {
      const slot = this.particles.find((p) => !p.active);
      if (!slot) return;
      slot.active = true;
      slot.age = 0;
      slot.mesh.visible = true;
      slot.mesh.position.set(x + (Math.random() - 0.5) * 0.65, y, z + (Math.random() - 0.5) * 0.65);

      if (kind === 'flame') {
        slot.life = 0.55 + Math.random() * 0.35;
        slot.vx = (Math.random() - 0.5) * 0.9;
        slot.vy = 2.5 + Math.random() * 1.9;
        slot.vz = (Math.random() - 0.5) * 0.9;
        slot.grow = -0.3;
        slot.mesh.material = Math.random() > 0.45 ? this.MAT.pFlame : this.MAT.pFlameCore;
        slot.mesh.scale.setScalar(1.35);
      } else if (kind === 'smoke') {
        slot.life = 1.65 + Math.random() * 0.7;
        slot.vx = (Math.random() - 0.5) * 0.7;
        slot.vy = 1.9 + Math.random() * 0.9;
        slot.vz = (Math.random() - 0.5) * 0.7;
        slot.grow = 1.15;
        slot.mesh.material = this.MAT.pSmoke;
        slot.mesh.scale.setScalar(1.15);
      } else if (kind === 'spark') {
        slot.life = 0.36 + Math.random() * 0.25;
        slot.vx = (Math.random() - 0.5) * 5.6;
        slot.vy = 1.6 + Math.random() * 3.2;
        slot.vz = 1.4 + Math.random() * 3.8;
        slot.grow = -0.4;
        slot.mesh.material = Math.random() > 0.35 ? this.MAT.pSpark : this.MAT.pFlame;
        slot.mesh.scale.set(0.45, 0.45, 1.35);
      } else if (kind === 'leak') {
        slot.life = 0.65 + Math.random() * 0.3;
        slot.vx = (Math.random() - 0.5) * 2.5;
        slot.vy = 0.9 + Math.random() * 0.8;
        slot.vz = 1.6 + Math.random() * 1.7;
        slot.grow = 0.85;
        slot.mesh.material = this.MAT.pLeak;
        slot.mesh.scale.setScalar(0.8);
      } else if (kind === 'oil') {
        slot.life = 0.55 + Math.random() * 0.25;
        slot.vx = (Math.random() - 0.5) * 2.2;
        slot.vy = -0.3 + Math.random() * 0.9;
        slot.vz = 0.8 + Math.random() * 1.4;
        slot.grow = 0.35;
        slot.mesh.material = this.MAT.pOil;
        slot.mesh.scale.setScalar(0.65);
      } else if (kind === 'arc') {
        slot.life = 0.22 + Math.random() * 0.16;
        slot.vx = (Math.random() - 0.5) * 6.5;
        slot.vy = (Math.random() - 0.5) * 4.5;
        slot.vz = 1.5 + Math.random() * 3.0;
        slot.grow = -0.5;
        slot.mesh.material = this.MAT.pArc;
        slot.mesh.scale.set(0.35, 0.35, 1.4);
      } else if (kind === 'chip') {
        slot.life = 0.35 + Math.random() * 0.2;
        slot.vx = (Math.random() - 0.5) * 3.8;
        slot.vy = 0.8 + Math.random() * 2.2;
        slot.vz = 0.9 + Math.random() * 2.2;
        slot.grow = -0.2;
        slot.mesh.material = this.MAT.pChip;
        slot.mesh.scale.setScalar(0.38);
      } else if (kind === 'coolant') {
        slot.life = 0.7 + Math.random() * 0.3;
        slot.vx = (Math.random() - 0.5) * 1.2;
        slot.vy = 0.8 + Math.random() * 1.1;
        slot.vz = 0.5 + Math.random() * 0.9;
        slot.grow = 0.65;
        slot.mesh.material = this.MAT.pCoolant;
        slot.mesh.scale.setScalar(0.55);
      } else {
        slot.life = 1.3 + Math.random() * 0.6;
        slot.vx = (Math.random() - 0.5) * 0.55;
        slot.vy = 1.55 + Math.random() * 0.85;
        slot.vz = (Math.random() - 0.5) * 0.55;
        slot.grow = 0.9;
        slot.mesh.material = this.MAT.pSteam;
        slot.mesh.scale.setScalar(0.95);
      }
    }

    setCameraMode(mode) {
      if (mode === this.cameraMode) return;
      this.flight = null;
      this.cameraMode = mode;

      if (mode === 'walk') {
        this.controls.enabled = false;
        this.walkState.pos.set(0, CFG.camera.eyeHeight, 5.8);
        this.walkState.velX = 0;
        this.walkState.velZ = 0;
        this.walkState.velY = 0;
        this.walkState.onGround = true;
        this._resolveWalkCollisions(this.walkState.pos);
        // Always spawn at comfortable eye-level horizon looking straight into the factory
        this.walkState.yaw = 0;
        this.walkState.pitch = -0.05;
        this._applyWalkCameraTransform(0);
      } else {
        if (document.pointerLockElement === this.renderer.domElement) {
          document.exitPointerLock();
        }
        this.controls.enabled = true;
        this.flyToPreset('overview');
      }

      this.onWalkStateChange({
        mode: this.cameraMode,
        pointerLocked: this.walkState.pointerLocked,
      });
      this._applyCameraViewOffset();
    }

    requestWalkPointerLock() {
      if (this.cameraMode !== 'walk') return;
      if (this.renderer.domElement.requestPointerLock) {
        this.renderer.domElement.requestPointerLock();
      }
    }

    flyToPreset(targetKey) {
      const duration = CFG.timing.tourFlySeconds;

      if (targetKey === 'overview') {
        const toPos = new THREE.Vector3(...CFG.camera.overviewPos);
        const toTarget = new THREE.Vector3(...CFG.camera.overviewTarget);
        if (this.cameraMode === 'walk') {
          this.cameraMode = 'overview';
          this.controls.enabled = true;
          this.onWalkStateChange({ mode: 'overview', pointerLocked: false });
          this._applyCameraViewOffset();
        }
        this.flight = {
          mode: 'overview',
          startTimeMs: performance.now(),
          duration,
          fromPos: this.camera.position.clone(),
          toPos,
          fromTarget: this.controls.target.clone(),
          toTarget,
        };
        return;
      }

      if (targetKey === 'hardhat') {
        const toPos = new THREE.Vector3(0.5, 6.4, 17.0);
        const toTarget = new THREE.Vector3(0.5, 1.0, 10.2);
        if (this.cameraMode === 'walk') {
          this.flight = {
            mode: 'walk',
            startTimeMs: performance.now(),
            duration,
            fromPos: this.walkState.pos.clone(),
            toPos: new THREE.Vector3(0.5, CFG.camera.eyeHeight, 15.2),
            fromYaw: this.walkState.yaw,
            toYaw: 0,
            fromPitch: this.walkState.pitch,
            toPitch: -0.06,
          };
        } else {
          this.flight = {
            mode: 'overview',
            startTimeMs: performance.now(),
            duration,
            fromPos: this.camera.position.clone(),
            toPos,
            fromTarget: this.controls.target.clone(),
            toTarget,
          };
        }
        return;
      }

      const mCfg = CFG.machines.find((m) => m.id === targetKey);
      if (!mCfg) return;

      if (this.cameraMode === 'walk') {
        this.flight = {
          mode: 'walk',
          startTimeMs: performance.now(),
          duration,
          fromPos: this.walkState.pos.clone(),
          toPos: new THREE.Vector3(...mCfg.walkCam.pos),
          fromYaw: this.walkState.yaw,
          toYaw: mCfg.walkCam.yaw,
          fromPitch: this.walkState.pitch,
          toPitch: mCfg.walkCam.pitch,
        };
      } else {
        this.flight = {
          mode: 'overview',
          startTimeMs: performance.now(),
          duration,
          fromPos: this.camera.position.clone(),
          toPos: new THREE.Vector3(...mCfg.overviewCam.pos),
          fromTarget: this.controls.target.clone(),
          toTarget: new THREE.Vector3(...mCfg.overviewCam.target),
        };
      }
    }

    getCameraStateForMinimap() {
      const dir = new THREE.Vector3();
      this.camera.getWorldDirection(dir);
      return {
        x: this.camera.position.x,
        z: this.camera.position.z,
        yaw: Math.atan2(dir.x, dir.z),
      };
    }

    getAGVStateForMinimap() {
      if (!this.agv) return null;
      return {
        x: this.agv.group.position.x,
        z: this.agv.group.position.z,
        carrying: this.agv.agvBox.visible,
        stackCount: this.agvStackCount,
      };
    }

    _resolveWalkCollisions(pos, prevX, prevZ) {
      const b = CFG.camera.bounds;
      pos.x = Math.max(b.minX, Math.min(b.maxX, pos.x));
      pos.z = Math.max(b.minZ, Math.min(b.maxZ, pos.z));

      for (const box of this.colliders) {
        if (pos.x > box.minX && pos.x < box.maxX && pos.z > box.minZ && pos.z < box.maxZ) {
          if (typeof prevX === 'number' && typeof prevZ === 'number') {
            const dxL = Math.abs(pos.x - box.minX);
            const dxR = Math.abs(box.maxX - pos.x);
            const dzT = Math.abs(pos.z - box.minZ);
            const dzB = Math.abs(box.maxZ - pos.z);
            const minPen = Math.min(dxL, dxR, dzT, dzB);
            if (minPen === dxL) { pos.x = box.minX; this.walkState.velX = 0; }
            else if (minPen === dxR) { pos.x = box.maxX; this.walkState.velX = 0; }
            else if (minPen === dzT) { pos.z = box.minZ; this.walkState.velZ = 0; }
            else { pos.z = box.maxZ; this.walkState.velZ = 0; }
          } else {
            pos.z = box.maxZ + 0.5;
          }
        }
      }
    }

    _bindEvents() {
      const dom = this.renderer.domElement;

      dom.addEventListener('pointerdown', (e) => {
        this.pointerDownPos = { x: e.clientX, y: e.clientY };
        if (this.cameraMode === 'walk') {
          this.walkState.dragging = true;
          this.walkState.lastPointer = { x: e.clientX, y: e.clientY };
        }
      });

      dom.addEventListener('dblclick', () => {
        if (this.cameraMode === 'walk') {
          this.requestWalkPointerLock();
        }
      });

      document.addEventListener('pointerlockchange', () => {
        this.walkState.pointerLocked = document.pointerLockElement === dom;
        this.onWalkStateChange({
          mode: this.cameraMode,
          pointerLocked: this.walkState.pointerLocked,
        });
      });

      global.addEventListener('pointermove', (e) => {
        if (this.cameraMode !== 'walk') return;

        if (this.walkState.pointerLocked) {
          this.flight = null;
          this.walkState.yaw -= e.movementX * 0.0024;
          this.walkState.pitch = Math.max(-0.72, Math.min(0.68, this.walkState.pitch - e.movementY * 0.0024));
          return;
        }

        if (this.walkState.dragging) {
          this.flight = null;
          const dx = e.clientX - this.walkState.lastPointer.x;
          const dy = e.clientY - this.walkState.lastPointer.y;
          this.walkState.lastPointer = { x: e.clientX, y: e.clientY };
          this.walkState.yaw -= dx * 0.0044;
          this.walkState.pitch = Math.max(-0.72, Math.min(0.68, this.walkState.pitch - dy * 0.0044));
        }
      });

      global.addEventListener('pointerup', (e) => {
        this.walkState.dragging = false;
        if (this.walkState.pointerLocked) {
          this._pickAtCenterCrosshair();
          return;
        }
        if (e.target !== dom) return;
        const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
        if (dist < 6) {
          this._pickAtPointer(e);
        }
      });

      global.addEventListener('keydown', (e) => {
        if (e.target && e.target.matches && e.target.matches('input, textarea, select')) return;
        this.walkState.keys.add(e.code);

        if (e.code === 'Space' && this.cameraMode === 'walk' && this.walkState.onGround) {
          e.preventDefault();
          this.walkState.velY = 5.4;
          this.walkState.onGround = false;
        }
        if ((e.code === 'KeyE') && this.cameraMode === 'walk' && this.lastNearbyEStopId) {
          e.preventDefault();
          this.onToggleEStop(this.lastNearbyEStopId);
        }
        if ((e.code === 'KeyF') && this.cameraMode === 'walk' && this.lastNearbyMachineId) {
          e.preventDefault();
          this.onSelectMachine(this.lastNearbyMachineId);
        }
      });

      global.addEventListener('keyup', (e) => {
        this.walkState.keys.delete(e.code);
      });

      this.controls.addEventListener('start', () => {
        this.flight = null;
      });
    }

    _pickAtCenterCrosshair() {
      this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
      const hits = this.raycaster.intersectObjects(this.pickables, false);
      if (hits.length > 0) {
        const hitData = hits[0].object.userData;
        if (hitData.estopMachineId) {
          this.onToggleEStop(hitData.estopMachineId);
          return;
        }
        if (hitData.machineId) {
          this.onSelectMachine(hitData.machineId);
          return;
        }
      }
      if (this.lastNearbyMachineId) {
        this.onSelectMachine(this.lastNearbyMachineId);
      }
    }

    _pickAtPointer(e) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      const mouse = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      this.raycaster.setFromCamera(mouse, this.camera);
      const hits = this.raycaster.intersectObjects(this.pickables, false);
      if (hits.length > 0) {
        const hitData = hits[0].object.userData;
        if (hitData.estopMachineId) {
          this.onToggleEStop(hitData.estopMachineId);
          return;
        }
        if (hitData.machineId) {
          this.onSelectMachine(hitData.machineId);
        }
      }
    }

    _updateCamera(dt) {
      if (this.flight) {
        const elapsedSec = (performance.now() - this.flight.startTimeMs) / 1000;
        const rawT = Math.min(1, elapsedSec / this.flight.duration);
        const t = easeInOutCubic(rawT);

        if (this.flight.mode === 'overview') {
          this.camera.position.lerpVectors(this.flight.fromPos, this.flight.toPos, t);
          this.controls.target.lerpVectors(this.flight.fromTarget, this.flight.toTarget, t);
          this.controls.update();
        } else {
          this.walkState.pos.lerpVectors(this.flight.fromPos, this.flight.toPos, t);
          this.walkState.yaw = this.flight.fromYaw + (this.flight.toYaw - this.flight.fromYaw) * t;
          this.walkState.pitch = this.flight.fromPitch + (this.flight.toPitch - this.flight.fromPitch) * t;
          this._applyWalkCameraTransform(0);
        }

        if (rawT >= 1) {
          this.flight = null;
        }
        return;
      }

      if (this.cameraMode === 'overview') {
        this.controls.update();
        return;
      }

      // Real-player Walk physics: acceleration, friction damping, collision sliding, jump & head-bob
      const ws = this.walkState;
      const keys = ws.keys;
      let moveF = 0;
      let moveR = 0;
      if (keys.has('KeyW') || keys.has('ArrowUp')) moveF += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) moveF -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) moveR += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) moveR -= 1;

      const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight') ? CFG.camera.sprintMultiplier : 1.0;
      const maxSpeed = CFG.camera.walkSpeed * sprint;

      let targetVX = 0;
      let targetVZ = 0;
      if (moveF !== 0 || moveR !== 0) {
        const len = Math.hypot(moveF, moveR);
        moveF /= len;
        moveR /= len;
        const sinY = Math.sin(ws.yaw);
        const cosY = Math.cos(ws.yaw);
        targetVX = (-sinY * moveF + cosY * moveR) * maxSpeed;
        targetVZ = (-cosY * moveF - sinY * moveR) * maxSpeed;
      }

      const accelRate = (moveF !== 0 || moveR !== 0) ? 14.0 : 11.0;
      const blend = Math.min(1, accelRate * dt);
      ws.velX += (targetVX - ws.velX) * blend;
      ws.velZ += (targetVZ - ws.velZ) * blend;

      const prevX = ws.pos.x;
      const prevZ = ws.pos.z;
      ws.pos.x += ws.velX * dt;
      ws.pos.z += ws.velZ * dt;
      this._resolveWalkCollisions(ws.pos, prevX, prevZ);

      // Vertical jump & landing
      if (!ws.onGround) {
        ws.velY -= 16.5 * dt;
        ws.pos.y += ws.velY * dt;
        if (ws.pos.y <= CFG.camera.eyeHeight) {
          ws.pos.y = CFG.camera.eyeHeight;
          ws.velY = 0;
          ws.onGround = true;
        }
      }

      const speedHoriz = Math.hypot(ws.velX, ws.velZ);
      let bobY = 0;
      if (ws.onGround && speedHoriz > 0.25) {
        ws.bobPhase += speedHoriz * dt * 1.45;
        const intensity = Math.min(1, speedHoriz / CFG.camera.walkSpeed);
        bobY = Math.sin(ws.bobPhase) * 0.045 * intensity;
      }

      this._applyWalkCameraTransform(bobY);
    }

    _applyWalkCameraTransform(bobY) {
      this.camera.position.set(this.walkState.pos.x, this.walkState.pos.y + bobY, this.walkState.pos.z);
      const euler = new THREE.Euler(this.walkState.pitch, this.walkState.yaw, 0, 'YXZ');
      this.camera.quaternion.setFromEuler(euler);
    }

    _updateMachinesAndFX(dt, nowSec) {
      const flashPeriod = 1 / CFG.timing.beaconFlashHz;
      const flashOn = (nowSec % flashPeriod) < flashPeriod * 0.5;
      let anyFire = false;

      this.particleClock += dt;
      const emitFrame = this.particleClock >= 0.075;
      if (emitFrame) this.particleClock = 0;

      this.normalSteamClock += dt;
      const emitCuringSteam = this.normalSteamClock >= 0.55;
      if (emitCuringSteam) this.normalSteamClock = 0;

      // Overhead Bridge Crane sweeping cleanly above North row
      if (this.bridgeCrane) {
        this.bridgeCrane.position.x = Math.sin(nowSec * 0.18) * 15.0;
        this.craneTrolley.position.z = Math.cos(nowSec * 0.32) * 1.4;
        this.craneHook.rotation.z = Math.sin(nowSec * 0.7) * 0.04;
      }

      for (const machineId of Object.keys(this.engine.machines)) {
        const m = this.engine.machines[machineId];
        const v = this.machineVisuals[machineId];
        if (!v) continue;

        const isFault = m.status === 'FAULT' || m.status === 'STOPPED';
        const isWarn = m.status === 'WARNING';
        const isSelected = this.engine.selectedMachineId === machineId;
        const spin = m.spinFactor;

        if (m.fx.fire) anyFire = true;

        if (m.status === 'STOPPED' && !m.stoppedByCritical) {
          v.beaconMat.color.set(CFG.palette.stoppedGrey);
        } else if (isFault) {
          v.beaconMat.color.set(flashOn ? CFG.palette.red : '#3B0505');
        } else if (isWarn) {
          v.beaconMat.color.set(CFG.palette.orange);
        } else {
          v.beaconMat.color.set('#22C55E');
        }

        v.label.update(m.cfg.name, isFault, isSelected);
        if (v.label.mat) {
          const camD = this.camera.position.distanceTo(v.basePos);
          v.label.mat.opacity = (isSelected || isFault || camD < 26) ? 0.98 : 0.72;
        }

        if (m.fx.shake && (spin > 0.05 || m.activeFault === 'Excess vibration' || m.activeFault === 'Bearing vibration')) {
          v.group.position.set(
            v.basePos.x + Math.sin(nowSec * 56) * 0.11,
            v.basePos.y + Math.sin(nowSec * 42) * 0.03,
            v.basePos.z + Math.cos(nowSec * 48) * 0.11
          );
        } else {
          v.group.position.copy(v.basePos);
        }

        if (machineId === 'conveyor') {
          const beltRate = m.fx.jam ? 0 : (m.fx.slip ? 0.34 : 1.0) * spin;
          this.beltOffset = (this.beltOffset + dt * 0.9 * beltRate) % 1;
          v.parts.beltTex.offset.x = -this.beltOffset;
          v.parts.rotor.rotation.x += dt * 7.5 * spin;
          v.parts.tailRoller.rotation.z -= dt * 7.5 * beltRate;
          v.parts.jamBlock.visible = m.fx.jam;
          let crateNearScanner = false;
          for (let i = 0; i < v.parts.crates.length; i++) {
            const c = v.parts.crates[i];
            if (beltRate > 0) {
              c.position.x += dt * 2.2 * beltRate;
              if (c.position.x > 8.0) c.position.x = -8.0;
            }
            if (Math.abs(c.position.x) < 0.75) crateNearScanner = true;
          }
          v.parts.scanBarMat.color.set(crateNearScanner ? CFG.palette.white : CFG.palette.yellow);
        } else if (machineId === 'robot_arm') {
          v.parts.feederTable.rotation.y += dt * 0.7 * spin;
          if (m.activeFault === 'Collision stop') {
            v.parts.turret.rotation.y = 0.58;
            v.parts.lowerArm.rotation.x = 0.36;
            v.parts.upperArm.rotation.x = -0.44;
          } else {
            // 4-phase pick-and-place cycle
            const phase = (nowSec * 0.42 * spin) % 1;
            const swing = Math.sin(phase * Math.PI * 2);
            const dip = Math.pow(Math.cos(phase * Math.PI * 2), 2);
            v.parts.turret.rotation.y = swing * 1.15;
            v.parts.lowerArm.rotation.x = 0.15 + dip * 0.32;
            v.parts.upperArm.rotation.x = -0.25 + dip * 0.45;
            const gripping = phase > 0.18 && phase < 0.72;
            v.parts.jawL.position.x = gripping ? -0.14 : -0.24;
            v.parts.jawR.position.x = gripping ? 0.14 : 0.24;
            v.parts.heldPart.visible = gripping;
          }
        } else if (machineId === 'cnc') {
          v.parts.spindle.rotation.y += dt * 16.0 * spin;
          v.parts.workTable.position.x = -0.25 + Math.sin(nowSec * 1.9 * spin) * 0.42;
          const plunge = Math.sin(nowSec * 3.8 * spin) * 0.14;
          v.parts.spindle.position.y = 1.48 - plunge;
          v.parts.spindle.position.x = m.fx.shake ? -0.25 + Math.sin(nowSec * 64) * 0.06 : -0.25 + Math.cos(nowSec * 1.9 * spin) * 0.22;
          if (spin > 0.5 && !m.fx.shake && Math.random() > 0.85) {
            this._spawnParticle('chip', v.basePos.x - 0.25, 1.05, v.basePos.z + 0.85);
            if ((m.sensors.coolant_level || 0) >= 40 && Math.random() > 0.55) {
              this._spawnParticle('coolant', v.basePos.x - 0.35, 1.15, v.basePos.z + 0.82);
            }
          }
        } else if (machineId === 'press') {
          if (m.fx.leak) {
            v.parts.ram.position.y = 1.12;
            v.parts.ram.rotation.z = 0.07;
            v.parts.gaugeNeedle.rotation.z = 0.9;
            v.parts.oilPuddle.visible = true;
            const cur = v.parts.oilPuddle.scale.x;
            const nxt = Math.min(2.6, cur + dt * 0.9);
            v.parts.oilPuddle.scale.set(nxt, 1, nxt * 0.8);
          } else {
            v.parts.oilPuddle.visible = false;
            v.parts.oilPuddle.scale.set(0.1, 1, 0.1);
            v.parts.ram.rotation.z = 0;
            // Realistic press-dwell-retract waveform
            const raw = Math.sin(nowSec * 2.2 * spin);
            const stamp = raw < -0.4 ? -0.7 : raw;
            v.parts.ram.position.y = 1.72 + stamp * 0.52;
            const squish = v.parts.ram.position.y < 1.4 ? 0.55 : 1.0;
            v.parts.billet.scale.set(0.85 / Math.sqrt(squish), 0.32 * squish, 0.85 / Math.sqrt(squish));
            v.parts.gaugeNeedle.rotation.z = -0.35 + Math.sin(nowSec * 4.4 * spin) * 0.25;
          }
        } else if (machineId === 'packaging') {
          const box = v.parts.packBox;
          const speedMult = spin * (m.fx.misalign ? 0.4 : 1.0);
          const cycle = (nowSec * 0.45 * speedMult) % 1;
          box.position.x = cycle * 3.2 - 1.6;
          box.position.z = m.fx.misalign ? 0.52 : 0;
          box.rotation.y = m.fx.misalign ? 0.52 : 0;
          const nearCenter = Math.abs(box.position.x) < 0.45 && !m.fx.misalign;
          v.parts.sealHead.position.y = nearCenter ? 1.82 : 2.18;
          v.parts.flapL.rotation.x = nearCenter ? 0.65 : 0;
          v.parts.flapR.rotation.x = nearCenter ? -0.65 : 0;
        } else if (machineId === 'compressor') {
          const pRate = m.fx.leak ? 0.35 : 1.0;
          v.parts.pulley.rotation.z += dt * 11.0 * pRate * spin;
          v.parts.pistonL.position.y = 2.35 + Math.sin(nowSec * 11.0 * pRate * spin) * 0.18;
          v.parts.pistonR.position.y = 2.35 - Math.sin(nowSec * 11.0 * pRate * spin) * 0.18;
          v.parts.gaugeNeedle.rotation.z = m.fx.leak ? 0.85 : -0.35 + Math.sin(nowSec * 3.0 * spin) * 0.12;
        } else if (machineId === 'oven') {
          v.parts.shieldDoor.position.y = 0.65 + Math.max(0, Math.sin(nowSec * 0.7 * spin)) * 0.45;
          const temp = m.sensors.chamber_temp || 58;
          if (m.fx.fire) {
            v.parts.windowMesh.material = this.MAT.ovenWindowFire;
            v.parts.coilMat.color.set('#FF1E00');
          } else if (m.fx.steam || temp >= 85) {
            v.parts.windowMesh.material = this.MAT.ovenWindowHot;
            v.parts.coilMat.color.set(flashOn ? '#FF6A00' : '#FFB000');
          } else {
            v.parts.windowMesh.material = this.MAT.ovenWindowNormal;
            v.parts.coilMat.color.set('#4A2312');
            if (emitCuringSteam && spin > 0.4) {
              this._spawnParticle('steam', v.basePos.x - 1.2, 3.65, v.basePos.z - 0.3);
            }
          }
          const hotShimmer = m.fx.fire || m.fx.steam || temp >= 85;
          for (let si = 0; si < v.parts.shimmerStrips.length; si++) {
            const strip = v.parts.shimmerStrips[si];
            strip.visible = hotShimmer;
            if (hotShimmer) {
              strip.position.y = 3.0 + ((nowSec * 1.4 + si * 0.33) % 1.0) * 0.7;
              strip.rotation.z = Math.sin(nowSec * 9 + si * 2) * 0.22;
            }
          }
        } else if (machineId === 'cabinet') {
          v.parts.exhaustFan.rotation.y += dt * 9.0 * spin;
          const loadPct = Math.min(1, Math.max(0.15, (m.sensors.load_current || 42) / 100));
          const activeBars = Math.round(loadPct * 5);
          for (let b = 0; b < v.parts.loadBars.length; b++) {
            const bar = v.parts.loadBars[b];
            const on = b < activeBars && spin > 0.1;
            bar.mat.color.set(on ? (b >= 4 ? CFG.palette.red : b >= 3 ? CFG.palette.orange : CFG.palette.yellow) : '#282828');
          }
          const arcActive = m.fx.sparks || (m.sensors.load_current || 0) >= 90;
          v.parts.arcLine.visible = arcActive && Math.random() > 0.35;
          if (v.parts.arcLine.visible) {
            const posAttr = v.parts.arcGeo.attributes.position;
            for (let ai = 0; ai < 4; ai++) {
              posAttr.setXYZ(ai, (Math.random() - 0.5) * 1.2, 0.8 + (3 - ai) * 0.38 + (Math.random() - 0.5) * 0.15, 0.78 + Math.random() * 0.08);
            }
            posAttr.needsUpdate = true;
          }
        } else if (machineId === 'cooling') {
          const fanSpin = m.fx.fanStopped ? 0 : spin;
          v.parts.fanHub.rotation.z += dt * 11.5 * fanSpin;
          v.parts.roofTurbine.rotation.y += dt * 5.5 * fanSpin;
          const tilt = Math.sin(nowSec * 2.2 * fanSpin) * 0.32;
          for (const slat of v.parts.louvers) {
            slat.rotation.x = tilt;
          }
        }

        if (emitFrame) {
          const px = v.basePos.x;
          const pz = v.basePos.z;
          if (m.fx.fire) {
            this._spawnParticle('flame', px, 1.5, pz + 1.0);
            this._spawnParticle('flame', px + 0.4, 2.6, pz);
            this._spawnParticle('smoke', px - 0.8, 3.6, pz - 0.2);
            this._spawnParticle('smoke', px, 2.9, pz + 0.5);
          } else if (m.fx.steam) {
            this._spawnParticle('steam', px, 2.6, pz);
          }
          if (m.fx.sparks) {
            if (machineId === 'cabinet') {
              this._spawnParticle('arc', px, 1.35, pz + 0.85);
            } else {
              this._spawnParticle('spark', px, 1.35, pz + 0.85);
            }
            this._spawnParticle('spark', px + 0.3, 1.75, pz + 0.85);
          }
          if (m.fx.leak) {
            this._spawnParticle(machineId === 'press' ? 'oil' : 'leak', px + 0.4, machineId === 'press' ? 1.15 : 1.55, pz + 0.9);
          }
          if (machineId === 'robot_arm' && m.activeFault === 'Collision stop' && Math.random() > 0.65) {
            this._spawnParticle('spark', px + 0.6, 2.1, pz + 0.8);
          }
        }
      }

      for (const led of this.detectorLeds) {
        led.color.set(anyFire ? (flashOn ? CFG.palette.red : '#3B0505') : CFG.palette.yellow);
      }

      for (const p of this.particles) {
        if (!p.active) continue;
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          p.mesh.visible = false;
          continue;
        }
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        const s = Math.max(0.15, p.mesh.scale.x + p.grow * dt);
        p.mesh.scale.setScalar(s);
      }
    }

    _updateWorkers(nowSec) {
      let anyInGate = false;
      let anyViolation = false;

      for (const w of this.engine.workers) {
        const wv = this.workerVisuals[w.id];
        if (!wv) continue;

        if (w.inGate) anyInGate = true;
        if (w.inViolation) anyViolation = true;

        wv.group.position.set(w.x, 0, w.z);
        wv.group.rotation.y = w.yaw;
        wv.helmet.visible = w.hasHelmet;
        wv.goggles.visible = w.hasGoggles;
        wv.vestMat.color.set(w.hasVest ? CFG.palette.yellow : '#6E6E6E');
        wv.gloveMatL.color.set(w.hasGloves ? CFG.palette.orange : '#D2A684');
        wv.gloveMatR.color.set(w.hasGloves ? CFG.palette.orange : '#D2A684');
        wv.bootMatL.color.set(w.hasBoots ? CFG.palette.yellow : '#1C1C1C');
        wv.bootMatR.color.set(w.hasBoots ? CFG.palette.yellow : '#1C1C1C');
        wv.cage.visible = w.inViolation;
        wv.label.update(w.repairWorking ? `${w.label} · REPAIR` : w.label, w.inViolation, false);
        wv.wrench.visible = !!w.repairWorking;

        if (w.repairWorking) {
          wv.legL.rotation.x = 0.18;
          wv.legR.rotation.x = -0.18;
          wv.armL.rotation.x = -0.85;
          wv.armR.rotation.x = -1.15 + Math.sin(nowSec * 14.0) * 0.42;
          wv.bodyPivot.rotation.x = 0.22;
          wv.bodyPivot.position.y = -0.06;
          wv.headGroup.rotation.y = Math.sin(nowSec * 3.0) * 0.12;
        } else {
          wv.bodyPivot.rotation.x = 0;
          const moveSpeed = w.repairTask ? 3.5 : w.speed;
          const swing = w.pausedOverride ? 0 : Math.sin(nowSec * moveSpeed * 3.4) * 0.48;
          wv.legL.rotation.x = swing;
          wv.legR.rotation.x = -swing;
          wv.armL.rotation.x = -swing * 0.7;
          wv.armR.rotation.x = swing * 0.7;
          wv.bodyPivot.position.y = w.pausedOverride ? 0 : Math.abs(Math.sin(nowSec * moveSpeed * 3.4)) * 0.045;
          wv.headGroup.rotation.y = Math.sin(nowSec * 0.85 + wv.phase) * 0.28;
        }
      }

      // Pan/tilt PPE dome cameras toward active PPE violators (or gentle sweep when nominal)
      const violators = this.engine.workers.filter((wk) => wk.inViolation);
      const trackWorker = violators[0] || this.engine.workers.find((wk) => wk.inGate) || null;
      const redBlink = ((nowSec * 3) % 1) < 0.5;
      for (let ci = 0; ci < this.ppeCams.length; ci++) {
        const cam = this.ppeCams[ci];
        if (trackWorker && (violators.length > 0 || trackWorker.inGate)) {
          const dx = trackWorker.x - cam.pos[0];
          const dz = trackWorker.z - cam.pos[2];
          const targetYaw = Math.atan2(-dx, -dz);
          const distH = Math.max(1, Math.hypot(dx, dz));
          const targetPitch = -Math.atan2(cam.pos[1] - 1.4, distH);
          cam.yawGroup.rotation.y += (targetYaw - cam.yawGroup.rotation.y) * 0.12;
          cam.head.rotation.x += (targetPitch - cam.head.rotation.x) * 0.12;
          cam.ledMat.color.set(violators.length > 0 && redBlink ? CFG.palette.red : CFG.palette.yellow);
        } else {
          const sweep = cam.baseYaw + Math.sin(nowSec * 0.55 + ci * 1.6) * 0.24;
          cam.yawGroup.rotation.y += (sweep - cam.yawGroup.rotation.y) * 0.08;
          cam.head.rotation.x += (cam.basePitch - cam.head.rotation.x) * 0.08;
          cam.ledMat.color.set(CFG.palette.yellow);
        }
      }

      // Entry Gate barrier arm smoothly lifts when a worker passes
      if (this.gateArmPivot) {
        const targetAngle = anyInGate ? 1.32 : 0;
        this.gateArmAngle += (targetAngle - this.gateArmAngle) * 0.14;
        this.gateArmPivot.rotation.x = -this.gateArmAngle;
      }

      // PPE camera floor scan rings pulse cleanly
      const ringScale = 0.92 + Math.sin(nowSec * 2.8) * 0.12;
      for (const item of this.ppeScanRings) {
        item.ring.scale.set(ringScale, 1, ringScale);
        item.mat.color.set(anyViolation ? CFG.palette.red : CFG.palette.yellow);
      }

      const eg = this.engine.entryGate;
      const gKey = `${eg.workerId}|${eg.compliant}`;
      if (gKey !== this.lastGateKey) {
        this.lastGateKey = gKey;
        drawGateDisplayCanvas(this.gateDisplay.canvas, eg.label, eg.code, eg.compliant);
        this.gateDisplay.tex.needsUpdate = true;
      }
    }

    _handleResize() {
      const w = this.container.clientWidth || 1280;
      const h = this.container.clientHeight || 720;
      this._applyCameraViewOffset();
      this.renderer.setSize(w, h);
    }

    _updateAGVAndDock(dt, nowSec) {
      if (!this.agv) return;
      const pack = this.engine.machines.packaging;
      const packRunning = pack && pack.spinFactor > 0.25 && !pack.fx.misalign && !pack.estopped;
      const lane = CFG.agvLane || { pickX: 15.6, dockX: 19.3, z: 1.0 };

      if (packRunning) {
        const nextPhase = this.agvPhase + dt * 0.14;
        if (nextPhase >= 1.0) {
          this.agvPhase = nextPhase % 1.0;
          this.agvStackCount = (this.agvStackCount % 4) + 1;
        } else {
          this.agvPhase = nextPhase;
        }
      }

      const p = this.agvPhase;
      let ax = lane.pickX;
      let forkY = 0.22;
      let carrying = false;

      if (p < 0.14) {
        ax = lane.pickX;
        forkY = 0.22 + (p / 0.14) * 0.24;
        carrying = p > 0.06;
      } else if (p < 0.46) {
        const t = easeInOutCubic((p - 0.14) / 0.32);
        ax = lane.pickX + (lane.dockX - lane.pickX) * t;
        forkY = 0.46;
        carrying = true;
      } else if (p < 0.62) {
        ax = lane.dockX;
        forkY = 0.46 + Math.sin(((p - 0.46) / 0.16) * Math.PI) * 0.34;
        carrying = p < 0.54;
      } else if (p < 0.92) {
        const t = easeInOutCubic((p - 0.62) / 0.30);
        ax = lane.dockX - (lane.dockX - lane.pickX) * t;
        forkY = 0.24;
        carrying = false;
      }

      this.agv.group.position.set(ax, 0, lane.z);
      this.agv.forks.position.y = forkY;
      this.agv.agvBox.visible = carrying;
      const blink = ((nowSec * 2.5) % 1) < 0.5;
      this.agv.beaconMat.color.set(!packRunning ? (blink ? CFG.palette.orange : '#3A1A00') : (blink ? CFG.palette.yellow : '#5A4A10'));

      for (let i = 0; i < this.dockBoxes.length; i++) {
        this.dockBoxes[i].visible = i < this.agvStackCount;
      }
    }

    _updateProximityAndEStop(nowSec) {
      const flashRed = ((nowSec * 3.0) % 1) < 0.5;
      for (const mId of Object.keys(this.estopVisuals)) {
        const ev = this.estopVisuals[mId];
        const m = this.engine.machines[mId];
        const estopped = !!(m && m.estopped);
        ev.buttonMesh.position.y = estopped ? 1.17 : 1.21;
        ev.collarMat.color.set(estopped ? (flashRed ? CFG.palette.red : '#4B0606') : CFG.palette.black);
      }

      // Compute nearest running machine distance for soft spatial Web Audio
      let nearId = null;
      let nearDist = Infinity;
      let nearSpin = 0;
      const cp = this.camera.position;
      for (const mCfg of CFG.machines) {
        const m = this.engine.machines[mCfg.id];
        if (!m) continue;
        const d = Math.hypot(cp.x - mCfg.position[0], cp.z - mCfg.position[2]);
        if (d < nearDist) {
          nearDist = d;
          nearId = mCfg.id;
          nearSpin = m.spinFactor;
        }
      }
      this.onProximityAudio(nearId, nearDist, nearSpin);

      // Compute nearest E-Stop pedestal in Walk Mode
      let nearEStop = null;
      if (this.cameraMode === 'walk') {
        let bestD = 3.4;
        const wp = this.walkState.pos;
        for (const mId of Object.keys(this.estopVisuals)) {
          const ev = this.estopVisuals[mId];
          const d = Math.hypot(wp.x - ev.x, wp.z - ev.z);
          if (d <= bestD) {
            bestD = d;
            nearEStop = mId;
          }
        }
      }
      if (nearEStop !== this.lastNearbyEStopId) {
        this.lastNearbyEStopId = nearEStop;
        this.onNearbyEStopChange(nearEStop);
      }

      // Compute nearest Walk-mode machine to allow pressing F / Click to inspect/enter
      let nearMachine = null;
      if (this.cameraMode === 'walk') {
        let bestM = 4.5;
        const wp = this.walkState.pos;
        for (const mCfg of CFG.machines) {
          const halfW = mCfg.footprint[0] / 2;
          const halfD = mCfg.footprint[1] / 2;
          const dx = Math.max(0, Math.abs(wp.x - mCfg.position[0]) - halfW);
          const dz = Math.max(0, Math.abs(wp.z - mCfg.position[2]) - halfD);
          const edgeDist = Math.hypot(dx, dz);
          if (edgeDist <= bestM) {
            bestM = edgeDist;
            nearMachine = mCfg.id;
          }
        }
      }
      if (nearMachine !== this.lastNearbyMachineId) {
        this.lastNearbyMachineId = nearMachine;
        this.onNearbyMachineChange(nearMachine);
      }
    }

    _updateVisionScreen(dt) {
      if (!this.visionScreen) return;
      this._visionScreenClock += dt;
      const vr = this.engine.lastVisionResult;
      const vKey = vr
        ? `vr:${vr.latency_ms}:${(vr.detections || []).length}:${(vr.violations || []).length}`
        : `live:${this.engine.auditLog.length}:${this.engine.workers.filter((w) => w.inViolation).length}`;
      if (vKey === this.lastVisionKey && this._visionScreenClock < 1.2) return;
      this._visionScreenClock = 0;
      this.lastVisionKey = vKey;

      const vs = this.visionScreen;
      const ctx = vs.canvas.getContext('2d');
      const W = vs.canvas.width;
      const H = vs.canvas.height;

      const drawOverlay = () => {
        ctx.fillStyle = 'rgba(10,10,10,0.82)';
        ctx.fillRect(0, 0, W, 48);
        ctx.fillStyle = CFG.palette.yellow;
        ctx.font = '800 28px "Barlow Condensed", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('ARGUS CCTV VISION BRIDGE · LIVE PPE & FIRE FEED', 16, 33);

        ctx.fillStyle = 'rgba(10,10,10,0.86)';
        ctx.fillRect(0, H - 46, W, 46);
        ctx.fillStyle = CFG.palette.white;
        ctx.font = '700 20px "Barlow", sans-serif';
        if (vr && vr.ok) {
          const vCount = (vr.violations || []).length;
          ctx.fillStyle = vCount > 0 || vr.fire_detected ? CFG.palette.red : CFG.palette.yellow;
          ctx.fillText(
            vCount > 0 || vr.fire_detected
              ? `ALERT: ${(vr.violations || []).map((v) => v.label).join(', ')} (${vr.latency_ms}ms)`
              : `CLEAR: ${(vr.detections || []).length} detections · All PPE compliant (${vr.latency_ms}ms)`,
            16,
            H - 16
          );
        } else {
          const vWorkers = this.engine.workers.filter((w) => w.inViolation);
          ctx.fillStyle = vWorkers.length > 0 ? CFG.palette.red : CFG.palette.yellow;
          ctx.fillText(
            vWorkers.length > 0
              ? `GATE / ZONE BREACH: ${vWorkers.map((w) => w.label).join(', ')}`
              : 'ALL 4 WORKERS · 5-CLASS PPE COMPLIANT · OPEN VISION CAM TO SCAN',
            16,
            H - 16
          );
        }
        vs.tex.needsUpdate = true;
      };

      if (vr && vr.annotated_data_url) {
        if (vs.imgSrc !== vr.annotated_data_url) {
          vs.imgSrc = vr.annotated_data_url;
          const img = new Image();
          img.onload = () => {
            vs.imgEl = img;
            ctx.fillStyle = '#111111';
            ctx.fillRect(0, 0, W, H);
            ctx.drawImage(img, 0, 48, W, H - 94);
            drawOverlay();
          };
          img.src = vr.annotated_data_url;
          return;
        }
        if (vs.imgEl) {
          ctx.fillStyle = '#111111';
          ctx.fillRect(0, 0, W, H);
          ctx.drawImage(vs.imgEl, 0, 48, W, H - 94);
        }
      } else {
        ctx.fillStyle = '#161616';
        ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = '#2E2E2E';
        ctx.lineWidth = 2;
        ctx.strokeRect(18, 62, W - 36, H - 122);
        const eg = this.engine.entryGate;
        ctx.fillStyle = eg.compliant ? CFG.palette.yellow : CFG.palette.red;
        ctx.font = '800 42px "Barlow Condensed", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${eg.label.toUpperCase()} · ${eg.compliant ? '5/5 PPE OK' : 'VIOLATION'}`, W / 2, 165);
        ctx.fillStyle = CFG.palette.white;
        ctx.font = '600 24px "Barlow", sans-serif';
        ctx.fillText('Click Vision Cam in header to inspect webcam or factory photo', W / 2, 220);
      }
      drawOverlay();
    }

    _animate() {
      this._rafId = requestAnimationFrame(this._animate);
      const rawDt = this.clock.getDelta();
      const dt = Math.min(0.05, rawDt);
      const nowSec = this.clock.elapsedTime;

      this.engine.tick(dt, Math.min(0.5, rawDt));
      this._updateCamera(dt);
      this._updateMachinesAndFX(dt, nowSec);
      this._updateAGVAndDock(dt, nowSec);
      this._updateWorkers(nowSec);
      this._updateProximityAndEStop(nowSec);
      this._updateVisionScreen(dt);
      this.renderer.render(this.scene, this.camera);
    }

    dispose() {
      if (this._rafId) cancelAnimationFrame(this._rafId);
      this._resizeObserver.disconnect();
      this.renderer.dispose();
    }
  }

  ARGUS.FactoryScene = FactoryScene;
})(window);
