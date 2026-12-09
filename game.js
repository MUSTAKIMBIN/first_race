(function () {
  'use strict';

  // --- Car Specs ---
  const CAR_SPECS = [
    { name: 'Apex GT', color: 0xf43f5e, accent: 0xfda4af, maxSpeed: 76, accel: 34, turnSpeed: 2.35, baseSpeedStat: 88, baseGripStat: 90 },
    { name: 'Volt RS', color: 0x06b6d4, accent: 0x67e8f9, maxSpeed: 84, accel: 31, turnSpeed: 2.15, baseSpeedStat: 96, baseGripStat: 82 },
    { name: 'Solaris X', color: 0xf59e0b, accent: 0xfde68a, maxSpeed: 74, accel: 40, turnSpeed: 2.55, baseSpeedStat: 85, baseGripStat: 96 }
  ];
  const AI_CONFIGS = [
    { name: 'Viper', color: 0x8b5cf6, accent: 0xc4b5fd, speedFactor: 1.03, laneOffset: -3.4 },
    { name: 'Phantom', color: 0x10b981, accent: 0x6ee7b7, speedFactor: 1.00, laneOffset: 3.4 },
    { name: 'Blaze', color: 0xf97316, accent: 0xfdba74, speedFactor: 0.97, laneOffset: -1.4 },
    { name: 'Mirage', color: 0xec4899, accent: 0xf9a8d4, speedFactor: 0.95, laneOffset: 1.6 },
    { name: 'Dune', color: 0xeab308, accent: 0xfef08a, speedFactor: 0.93, laneOffset: -4.2 },
    { name: 'Cobra', color: 0x3b82f6, accent: 0x93c5fd, speedFactor: 0.91, laneOffset: 4.0 },
    { name: 'Scorpion', color: 0xdc2626, accent: 0xfca5a5, speedFactor: 0.89, laneOffset: 0.0 },
    { name: 'Nomad', color: 0x14b8a6, accent: 0x99f6e4, speedFactor: 0.87, laneOffset: -2.2 },
    { name: 'Dusty', color: 0xa855f7, accent: 0xe9d5ff, speedFactor: 0.85, laneOffset: 2.4 }
  ];

  const TOTAL_LAPS = 3;
  const POINTS_PER_LAP = 10;
  const UPGRADE_COST = 10;
  const MAX_POWER_LEVEL = 10;
  const TRACK_HALF_WIDTH = 9.0;
  const CURB_WIDTH = 1.4;
  const WALL_OFFSET = TRACK_HALF_WIDTH + CURB_WIDTH + 0.8;
  const TRACK_SAMPLES = 960;

  // --- State ---
  let selectedCarIdx = 0;
  let gameState = 'menu'; // 'menu' | 'countdown' | 'playing' | 'paused' | 'finished'
  let cameraMode = 0; // 0: Chase, 1: Hood, 2: High Arcade
  const CAM_LABELS = ['Chase', 'Hood', 'Arcade'];

  let totalPoints = 0;
  let powerLevel = 1;
  let racePointsEarned = 0;

  let raceTime = 0;
  let lapStartTime = 0;
  let bestLapTime = Infinity;
  let savedRecordTime = Infinity;
  let topSpeedReached = 0;
  let countdownTimer = 0;
  let lastCountdownInt = -1;
  let lapBannerTimer = 0;
  let animFrameId = null;
  let lastFrameTime = 0;

  // Input state
  const keys = { up: false, down: false, left: false, right: false, nitro: false };

  // --- LocalStorage Persistence ---
  function loadSavedProgress() {
    try {
      const storedLap = localStorage.getItem('apex_horizon_best_lap');
      if (storedLap) savedRecordTime = parseFloat(storedLap);
      const storedPts = localStorage.getItem('apex_horizon_points');
      if (storedPts !== null) totalPoints = Math.max(0, parseInt(storedPts, 10) || 0);
      const storedLvl = localStorage.getItem('apex_horizon_power_level');
      if (storedLvl !== null) powerLevel = Math.min(MAX_POWER_LEVEL, Math.max(1, parseInt(storedLvl, 10) || 1));
    } catch (e) {}
  }

  function saveProgress() {
    try {
      localStorage.setItem('apex_horizon_points', String(totalPoints));
      localStorage.setItem('apex_horizon_power_level', String(powerLevel));
    } catch (e) {}
  }

  loadSavedProgress();

  function getPowerMultiplier() {
    return 1 + (powerLevel - 1) * 0.05; // +5% per level up to +45% at Lv. 10
  }

  function updateGarageUI() {
    const mult = getPowerMultiplier();
    const bonusPct = Math.round((mult - 1) * 100);
    document.getElementById('menu-points').textContent = `${totalPoints} PTS`;
    document.getElementById('menu-best-lap').textContent = isFinite(savedRecordTime) ? formatTime(savedRecordTime) : '--:--.-';
    document.getElementById('power-level-badge').textContent = `Lv. ${powerLevel} / ${MAX_POWER_LEVEL}`;
    document.getElementById('power-bonus-text').textContent =
      powerLevel >= MAX_POWER_LEVEL
        ? `Max Tuning (+${bonusPct}% Speed & Accel)`
        : `Current Bonus: +${bonusPct}% Speed & Accel`;

    const upgradeBtn = document.getElementById('btn-upgrade-power');
    if (powerLevel >= MAX_POWER_LEVEL) {
      upgradeBtn.textContent = 'MAX LEVEL';
      upgradeBtn.disabled = true;
    } else {
      upgradeBtn.textContent = `Upgrade (${UPGRADE_COST} PTS)`;
      upgradeBtn.disabled = totalPoints < UPGRADE_COST;
    }

    CAR_SPECS.forEach((spec, idx) => {
      const spEl = document.getElementById(`stat-speed-${idx}`);
      const grEl = document.getElementById(`stat-grip-${idx}`);
      if (spEl) spEl.textContent = Math.round(spec.baseSpeedStat * mult);
      if (grEl) grEl.textContent = Math.round(spec.baseGripStat + (powerLevel - 1) * 1.5);
    });
  }

  // --- Web Audio Synthesizer ---
  const AudioFX = {
    ctx: null,
    muted: false,
    engineOsc: null,
    engineGain: null,
    engineFilter: null,
    init() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume();
        return;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.engineOsc = this.ctx.createOscillator();
      this.engineOsc.type = 'sawtooth';
      this.engineOsc.frequency.value = 55;

      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 260;

      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0;

      this.engineOsc.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.ctx.destination);
      this.engineOsc.start();
    },
    setEngine(speedRatio, isPlaying, boosting) {
      if (!this.ctx || !this.engineGain) return;
      const now = this.ctx.currentTime;
      if (this.muted || !isPlaying) {
        this.engineGain.gain.setTargetAtTime(0, now, 0.08);
        return;
      }
      const targetFreq = 52 + speedRatio * 125 + (boosting ? 35 : 0);
      const targetFilter = 220 + speedRatio * 750 + (boosting ? 400 : 0);
      const targetVol = 0.035 + speedRatio * 0.045;
      this.engineOsc.frequency.setTargetAtTime(targetFreq, now, 0.05);
      this.engineFilter.frequency.setTargetAtTime(targetFilter, now, 0.05);
      this.engineGain.gain.setTargetAtTime(targetVol, now, 0.06);
    },
    beep(freq, dur, type = 'sine', vol = 0.12) {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + dur);
    },
    crash() {
      if (this.muted || !this.ctx) return;
      this.beep(95, 0.14, 'triangle', 0.18);
    },
    boost() {
      if (this.muted || !this.ctx) return;
      this.beep(420, 0.18, 'sawtooth', 0.08);
    },
    lap() {
      if (this.muted || !this.ctx) return;
      this.beep(587.33, 0.12, 'triangle', 0.12);
      setTimeout(() => this.beep(880, 0.22, 'triangle', 0.14), 110);
    },
    upgrade() {
      if (this.muted || !this.ctx) return;
      this.beep(523.25, 0.1, 'triangle', 0.12);
      setTimeout(() => this.beep(659.25, 0.1, 'triangle', 0.12), 90);
      setTimeout(() => this.beep(783.99, 0.18, 'triangle', 0.14), 180);
    }
  };

  // --- Three.js Scene Setup ---
  const container = document.getElementById('game-container');
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xd99b66);
  scene.fog = new THREE.FogExp2(0xd8a373, 0.00095);

  const camera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.5, 1800);
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  // Lights (Warm Desert Sun)
  const hemiLight = new THREE.HemisphereLight(0xfef3c7, 0x92400e, 0.95);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(0xfff7ed, 1.35);
  dirLight.position.set(120, 180, 80);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.width = 1024;
  dirLight.shadow.mapSize.height = 1024;
  dirLight.shadow.camera.near = 20;
  dirLight.shadow.camera.far = 450;
  const d = 180;
  dirLight.shadow.camera.left = -d;
  dirLight.shadow.camera.right = d;
  dirLight.shadow.camera.top = d;
  dirLight.shadow.camera.bottom = -d;
  scene.add(dirLight);

  // Desert Sky Dome (Bright Warm Sky with Desert Sun & Heat Haze)
  function createSkyDome() {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const ctx = c.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, '#1d4ed8');
    grad.addColorStop(0.35, '#38bdf8');
    grad.addColorStop(0.68, '#bae6fd');
    grad.addColorStop(0.86, '#fde68a');
    grad.addColorStop(1.0, '#e5a96c');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);

    // Bright desert sun glow
    const sunGrad = ctx.createRadialGradient(140, 175, 4, 140, 175, 58);
    sunGrad.addColorStop(0, 'rgba(255, 255, 240, 0.95)');
    sunGrad.addColorStop(0.3, 'rgba(254, 240, 138, 0.55)');
    sunGrad.addColorStop(1, 'rgba(254, 240, 138, 0)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(80, 115, 120, 120);

    // Thin high desert clouds
    for (let i = 0; i < 28; i++) {
      const cx = (i * 89) % 512;
      const cy = 90 + ((i * 23) % 65);
      const rx = 24 + (i % 4) * 14;
      const ry = 3 + (i % 3) * 2;
      const cg = ctx.createRadialGradient(cx, cy, 1, cx, cy, rx);
      cg.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
      cg.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    const geo = new THREE.SphereGeometry(1350, 32, 20);
    const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false });
    scene.add(new THREE.Mesh(geo, mat));
  }
  createSkyDome();

  // Realistic Desert Sand & Sandstone Mesas
  function createGround() {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#c89b62';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 4200; i++) {
      const x = Math.random() * 256;
      const y = Math.random() * 256;
      const r = 175 + Math.floor(Math.random() * 45);
      const g = 132 + Math.floor(Math.random() * 38);
      const b = 78 + Math.floor(Math.random() * 28);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(x, y, 2, 2);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(170, 170);
    const geo = new THREE.PlaneGeometry(3000, 3000);
    const mat = new THREE.MeshLambertMaterial({ map: tex });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = -0.15;
    mesh.receiveShadow = true;
    scene.add(mesh);

    // Distant flat-top desert mesas & dunes
    const mesaMat = new THREE.MeshLambertMaterial({ color: 0xa15c38 });
    const duneMat = new THREE.MeshLambertMaterial({ color: 0xb9824c });
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2;
      const dist = 680 + (i % 3) * 90;
      const rad = 55 + (i % 4) * 22;
      const h = 22 + (i % 5) * 11;
      const isMesa = i % 2 === 0;
      const mGeo = isMesa
        ? new THREE.CylinderGeometry(rad * 0.55, rad, h, 8)
        : new THREE.ConeGeometry(rad, h * 0.75, 8);
      const hill = new THREE.Mesh(mGeo, isMesa ? mesaMat : duneMat);
      hill.position.set(Math.cos(ang) * dist, h * 0.42 - 2, Math.sin(ang) * dist);
      hill.scale.set(1.5, 1, 1.15);
      hill.rotation.y = ang;
      scene.add(hill);
    }
  }
  createGround();

  // --- Closed Circuit Spline ---
  const controlPoints = [
    new THREE.Vector3(0, 0, 250),
    new THREE.Vector3(210, 0, 250),
    new THREE.Vector3(330, 0, 160),
    new THREE.Vector3(310, 0, 20),
    new THREE.Vector3(180, 0, -40),
    new THREE.Vector3(250, 0, -170),
    new THREE.Vector3(160, 0, -290),
    new THREE.Vector3(10, 0, -320),
    new THREE.Vector3(-140, 0, -270),
    new THREE.Vector3(-270, 0, -170),
    new THREE.Vector3(-330, 0, -30),
    new THREE.Vector3(-280, 0, 130),
    new THREE.Vector3(-190, 0, 230)
  ];
  const trackCurve = new THREE.CatmullRomCurve3(controlPoints, true, 'catmullrom', 0.5);

  const trackSamples = [];
  (function buildTrackSamples() {
    const pts = trackCurve.getSpacedPoints(TRACK_SAMPLES);
    for (let i = 0; i < TRACK_SAMPLES; i++) {
      const p = pts[i];
      const next = pts[(i + 1) % TRACK_SAMPLES];
      const dir = new THREE.Vector3().subVectors(next, p).normalize();
      const right = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
      trackSamples.push({
        pos: p.clone(),
        dir: dir,
        right: right,
        t: i / TRACK_SAMPLES
      });
    }
  })();

  // Procedural Asphalt Texture
  function createRoadTexture() {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#1e2436';
    ctx.fillRect(0, 0, 512, 512);

    for (let i = 0; i < 3500; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const v = 25 + Math.floor(Math.random() * 30);
      ctx.fillStyle = `rgb(${v},${v + 4},${v + 12})`;
      ctx.fillRect(x, y, 2, 2);
    }

    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(18, 0, 8, 512);
    ctx.fillRect(486, 0, 8, 512);

    ctx.fillStyle = '#facc15';
    for (let y = 0; y < 512; y += 64) {
      ctx.fillRect(252, y + 8, 8, 36);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    return tex;
  }

  // Procedural Curb Texture
  function createCurbTexture() {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 256;
    const ctx = c.getContext('2d');
    for (let y = 0; y < 256; y += 64) {
      ctx.fillStyle = (y / 64) % 2 === 0 ? '#ef4444' : '#f8fafc';
      ctx.fillRect(0, y, 64, 64);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  // Build Track Ribbon Meshes
  function buildTrackMesh() {
    const roadPositions = [];
    const roadUvs = [];
    const roadIndices = [];

    const curbLPositions = [];
    const curbRPositions = [];
    const curbUvs = [];
    const curbIndices = [];

    const wallLPositions = [];
    const wallRPositions = [];
    const wallIndices = [];

    for (let i = 0; i <= TRACK_SAMPLES; i++) {
      const s = trackSamples[i % TRACK_SAMPLES];
      const v = (i / TRACK_SAMPLES) * 96;

      const rL = s.pos.clone().addScaledVector(s.right, -TRACK_HALF_WIDTH);
      const rR = s.pos.clone().addScaledVector(s.right, TRACK_HALF_WIDTH);
      roadPositions.push(rL.x, 0.02, rL.z, rR.x, 0.02, rR.z);
      roadUvs.push(0, v, 1, v);

      const cLOut = s.pos.clone().addScaledVector(s.right, -(TRACK_HALF_WIDTH + CURB_WIDTH));
      const cROut = s.pos.clone().addScaledVector(s.right, TRACK_HALF_WIDTH + CURB_WIDTH);
      curbLPositions.push(cLOut.x, 0.04, cLOut.z, rL.x, 0.04, rL.z);
      curbRPositions.push(rR.x, 0.04, rR.z, cROut.x, 0.04, cROut.z);
      curbUvs.push(0, v * 2.2, 1, v * 2.2);

      const wL = s.pos.clone().addScaledVector(s.right, -WALL_OFFSET);
      const wR = s.pos.clone().addScaledVector(s.right, WALL_OFFSET);
      wallLPositions.push(wL.x, 0, wL.z, wL.x, 1.3, wL.z);
      wallRPositions.push(wR.x, 0, wR.z, wR.x, 1.3, wR.z);

      if (i < TRACK_SAMPLES) {
        const idx = i * 2;
        roadIndices.push(idx, idx + 1, idx + 2, idx + 1, idx + 3, idx + 2);
        curbIndices.push(idx, idx + 1, idx + 2, idx + 1, idx + 3, idx + 2);
        wallIndices.push(idx, idx + 2, idx + 1, idx + 1, idx + 2, idx + 3);
      }
    }

    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPositions, 3));
    roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUvs, 2));
    roadGeo.setIndex(roadIndices);
    roadGeo.computeVertexNormals();
    const roadMat = new THREE.MeshLambertMaterial({ map: createRoadTexture() });
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = true;
    scene.add(roadMesh);

    const curbTex = createCurbTexture();
    const curbMat = new THREE.MeshLambertMaterial({ map: curbTex });

    const curbLGeo = new THREE.BufferGeometry();
    curbLGeo.setAttribute('position', new THREE.Float32BufferAttribute(curbLPositions, 3));
    curbLGeo.setAttribute('uv', new THREE.Float32BufferAttribute(curbUvs, 2));
    curbLGeo.setIndex(curbIndices);
    curbLGeo.computeVertexNormals();
    scene.add(new THREE.Mesh(curbLGeo, curbMat));

    const curbRGeo = new THREE.BufferGeometry();
    curbRGeo.setAttribute('position', new THREE.Float32BufferAttribute(curbRPositions, 3));
    curbRGeo.setAttribute('uv', new THREE.Float32BufferAttribute(curbUvs, 2));
    curbRGeo.setIndex(curbIndices);
    curbRGeo.computeVertexNormals();
    scene.add(new THREE.Mesh(curbRGeo, curbMat));

    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.65,
      roughness: 0.35,
      side: THREE.DoubleSide
    });
    const wallLGeo = new THREE.BufferGeometry();
    wallLGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallLPositions, 3));
    wallLGeo.setIndex(wallIndices);
    wallLGeo.computeVertexNormals();
    scene.add(new THREE.Mesh(wallLGeo, wallMat));

    const wallRGeo = new THREE.BufferGeometry();
    wallRGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallRPositions, 3));
    wallRGeo.setIndex(wallIndices);
    wallRGeo.computeVertexNormals();
    scene.add(new THREE.Mesh(wallRGeo, wallMat));
  }
  buildTrackMesh();

  // Start / Finish Gantry
  function buildStartFinish() {
    const s0 = trackSamples[0];
    const group = new THREE.Group();
    group.position.copy(s0.pos);
    const angle = Math.atan2(s0.dir.x, s0.dir.z);
    group.rotation.y = angle;

    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext('2d');
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 16; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? '#ffffff' : '#0f172a';
        ctx.fillRect(x * 16, y * 16, 16, 16);
      }
    }
    const checkTex = new THREE.CanvasTexture(c);
    const strip = new THREE.Mesh(
      new THREE.PlaneGeometry(TRACK_HALF_WIDTH * 2, 3.2),
      new THREE.MeshBasicMaterial({ map: checkTex })
    );
    strip.rotation.x = -Math.PI / 2;
    strip.position.y = 0.05;
    group.add(strip);

    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.6, roughness: 0.3 });
    const pillarGeo = new THREE.BoxGeometry(1.1, 8.5, 1.1);
    const pL = new THREE.Mesh(pillarGeo, pillarMat);
    pL.position.set(-TRACK_HALF_WIDTH - 1.5, 4.25, 0);
    const pR = new THREE.Mesh(pillarGeo, pillarMat);
    pR.position.set(TRACK_HALF_WIDTH + 1.5, 4.25, 0);
    group.add(pL, pR);

    const banner = new THREE.Mesh(
      new THREE.BoxGeometry(TRACK_HALF_WIDTH * 2 + 4.2, 1.8, 1.0),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, emissive: 0x0284c7, emissiveIntensity: 0.65 })
    );
    banner.position.set(0, 8.0, 0);
    group.add(banner);

    scene.add(group);
  }
  buildStartFinish();

  // Boost Pads on Track
  const boostPads = [];
  function buildBoostPads() {
    const padIndices = [90, 210, 330, 460, 590, 710, 820, 900];
    const padGeo = new THREE.PlaneGeometry(3.4, 6.2);
    const padMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide
    });
    padIndices.forEach((idx, i) => {
      const s = trackSamples[idx];
      const offset = (i % 2 === 0 ? -3.2 : 3.2);
      const pos = s.pos.clone().addScaledVector(s.right, offset);
      const mesh = new THREE.Mesh(padGeo, padMat);
      mesh.position.set(pos.x, 0.06, pos.z);
      mesh.rotation.order = 'YXZ';
      mesh.rotation.y = Math.atan2(s.dir.x, s.dir.z);
      mesh.rotation.x = -Math.PI / 2;
      scene.add(mesh);
      boostPads.push({ pos, radius: 3.4, mesh });
    });
  }
  buildBoostPads();

  // Jumping Ramps on Track
  const jumpRamps = [];
  function buildJumpRamps() {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#1e293b';
    for (let y = 0; y < 128; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y + 32);
      ctx.lineTo(64, y);
      ctx.lineTo(128, y + 32);
      ctx.lineTo(128, y + 16);
      ctx.lineTo(64, y - 16);
      ctx.lineTo(0, y + 16);
      ctx.closePath();
      ctx.fill();
    }
    const rampTex = new THREE.CanvasTexture(c);
    const rampMat = new THREE.MeshLambertMaterial({ map: rampTex });
    const sideMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 });

    // 3 sloped wedge ramps along fast straights
    const rampIndices = [130, 310, 510, 690, 860];
    const rampWidth = 7.5;
    const rampLength = 10.5;
    const rampHeight = 1.65;

    // Build wedge BufferGeometry oriented along +Z
    const hw = rampWidth / 2;
    const hl = rampLength / 2;
    const verts = new Float32Array([
      // Top sloped deck
      -hw, 0, -hl,   hw, 0, -hl,   hw, rampHeight, hl,
      -hw, 0, -hl,   hw, rampHeight, hl,   -hw, rampHeight, hl,
      // Back vertical face
      -hw, 0, hl,   -hw, rampHeight, hl,   hw, rampHeight, hl,
      -hw, 0, hl,   hw, rampHeight, hl,   hw, 0, hl,
      // Left side
      -hw, 0, -hl,  -hw, rampHeight, hl,  -hw, 0, hl,
      // Right side
      hw, 0, -hl,   hw, 0, hl,   hw, rampHeight, hl
    ]);
    const uvs = new Float32Array([
      0, 0,  1, 0,  1, 1,
      0, 0,  1, 1,  0, 1,
      0, 0,  0, 1,  1, 1,
      0, 0,  1, 1,  1, 0,
      0, 0,  1, 1,  1, 0,
      0, 0,  1, 0,  1, 1
    ]);
    const wedgeGeo = new THREE.BufferGeometry();
    wedgeGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    wedgeGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    wedgeGeo.computeVertexNormals();

    rampIndices.forEach((idx, i) => {
      const s = trackSamples[idx];
      const lateralOffset = i === 1 ? -2.5 : (i === 2 ? 2.5 : 0);
      const pos = s.pos.clone().addScaledVector(s.right, lateralOffset);
      const mesh = new THREE.Mesh(wedgeGeo, rampMat);
      mesh.position.set(pos.x, 0.02, pos.z);
      mesh.rotation.y = Math.atan2(s.dir.x, s.dir.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);

      const base = new THREE.Mesh(new THREE.BoxGeometry(rampWidth + 0.2, 0.12, rampLength + 0.2), sideMat);
      base.position.set(pos.x, 0.04, pos.z);
      base.rotation.y = mesh.rotation.y;
      scene.add(base);

      jumpRamps.push({
        pos,
        dir: s.dir.clone(),
        right: s.right.clone(),
        halfWidth: hw,
        halfLength: hl,
        height: rampHeight
      });
    });
  }
  buildJumpRamps();

  // Audience & Desert Scenery (Grandstands with Animated Spectators, Saguaro Cacti, Sandstone Boulders)
  const audienceMembers = [];
  function buildScenery() {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x78716c, metalness: 0.5, roughness: 0.5 });
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });
    const cactusMat = new THREE.MeshLambertMaterial({ color: 0x3f6212 });
    const rockMat = new THREE.MeshLambertMaterial({ color: 0x9a5b3c });

    const standBaseMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.75 });
    const standRoofMat = new THREE.MeshStandardMaterial({ color: 0x7c2d12, metalness: 0.3, roughness: 0.6 });
    const shirtColors = [0xef4444, 0x3b82f6, 0xfacc15, 0x10b981, 0xf97316, 0xec4899, 0xffffff, 0x22d3ee];
    const skinMat = new THREE.MeshLambertMaterial({ color: 0xf1c27d });
    const torsoGeo = new THREE.BoxGeometry(0.48, 0.62, 0.34);
    const headGeo = new THREE.SphereGeometry(0.2, 6, 6);

    // Grandstands with packed cheering audience
    [20, 220, 480, 720, 920].forEach((sIdx, gIdx) => {
      const s = trackSamples[sIdx];
      const sideSign = gIdx % 2 === 0 ? -1 : 1;
      const gPos = s.pos.clone().addScaledVector(s.right, sideSign * (WALL_OFFSET + 8.5));
      const stand = new THREE.Group();
      stand.position.set(gPos.x, 0, gPos.z);
      stand.rotation.y = Math.atan2(s.dir.x, s.dir.z) + (sideSign > 0 ? Math.PI : 0);

      for (let tier = 0; tier < 4; tier++) {
        const step = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.0, 24), standBaseMat);
        step.position.set(-tier * 1.4, 0.5 + tier * 0.95, 0);
        stand.add(step);

        // Place spectators along this tier
        for (let z = -10.5; z <= 10.5; z += 1.35) {
          if (Math.random() < 0.14) continue;
          const person = new THREE.Group();
          const sMat = new THREE.MeshLambertMaterial({ color: shirtColors[Math.floor(Math.random() * shirtColors.length)] });
          const torso = new THREE.Mesh(torsoGeo, sMat);
          torso.position.y = 0.31;
          const head = new THREE.Mesh(headGeo, skinMat);
          head.position.y = 0.8;
          person.add(torso, head);
          const baseY = 1.0 + tier * 0.95;
          person.position.set(-tier * 1.4 + 0.15, baseY, z + (Math.random() - 0.5) * 0.25);
          stand.add(person);
          audienceMembers.push({ mesh: person, baseY, phase: Math.random() * Math.PI * 2 });
        }
      }

      const roof = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.35, 25), standRoofMat);
      roof.position.set(-2.4, 5.9, 0);
      stand.add(roof);
      scene.add(stand);
    });

    // Desert roadside poles, Saguaro cacti, and sandstone boulders
    for (let i = 0; i < TRACK_SAMPLES; i += 20) {
      const s = trackSamples[i];
      const side = (i / 20) % 2 === 0 ? 1 : -1;
      const pos = s.pos.clone().addScaledVector(s.right, side * (WALL_OFFSET + 2.0));
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 8.0, 6), poleMat);
      pole.position.set(pos.x, 4.0, pos.z);
      scene.add(pole);

      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.18, 0.45), lampMat);
      lamp.position.set(pos.x - s.right.x * side * 0.9, 7.85, pos.z - s.right.z * side * 0.9);
      lamp.rotation.y = Math.atan2(s.dir.x, s.dir.z);
      scene.add(lamp);

      // Saguaro cactus
      const cPos = s.pos.clone().addScaledVector(s.right, -side * (WALL_OFFSET + 11 + (i % 12)));
      const cactus = new THREE.Group();
      cactus.position.set(cPos.x, 0, cPos.z);
      const mainStem = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.44, 5.0, 7), cactusMat);
      mainStem.position.y = 2.5;
      const armL = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 2.0, 6), cactusMat);
      armL.position.set(-0.75, 3.2, 0);
      const armLConn = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.42, 0.42), cactusMat);
      armLConn.position.set(-0.4, 2.3, 0);
      const armR = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 1.7, 6), cactusMat);
      armR.position.set(0.7, 2.7, 0);
      const armRConn = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.38, 0.38), cactusMat);
      armRConn.position.set(0.38, 2.0, 0);
      cactus.add(mainStem, armL, armLConn, armR, armRConn);
      cactus.rotation.y = i * 0.7;
      scene.add(cactus);

      // Sandstone boulder
      if (i % 40 === 0) {
        const rPos = s.pos.clone().addScaledVector(s.right, side * (WALL_OFFSET + 14 + (i % 8)));
        const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(2.2 + (i % 3), 0), rockMat);
        rock.position.set(rPos.x, 1.0, rPos.z);
        rock.scale.set(1.4, 0.85, 1.1);
        rock.rotation.set(i * 0.2, i * 0.5, 0);
        scene.add(rock);
      }
    }
  }
  buildScenery();

  // --- 3D Formula 1 Car Builder ---
  function createCarMesh(primaryColor, accentColor) {
    const car = new THREE.Group();

    const bodyMat = new THREE.MeshStandardMaterial({
      color: primaryColor,
      metalness: 0.6,
      roughness: 0.22
    });
    const accentMat = new THREE.MeshBasicMaterial({ color: accentColor });
    const carbonMat = new THREE.MeshStandardMaterial({ color: 0x111827, metalness: 0.35, roughness: 0.55 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.8 });
    const helmetMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, metalness: 0.5, roughness: 0.2 });

    // Central monocoque tub
    const tub = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.42, 3.0), bodyMat);
    tub.position.set(0, 0.42, -0.1);
    tub.castShadow = true;
    car.add(tub);

    // Tapered nose cone
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.26, 1.55), bodyMat);
    nose.position.set(0, 0.34, 1.75);
    nose.rotation.x = 0.08;
    nose.castShadow = true;
    car.add(nose);

    // Racing stripe on nose
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.04, 1.4), accentMat);
    stripe.position.set(0, 0.49, 1.65);
    stripe.rotation.x = 0.08;
    car.add(stripe);

    // Wide Front Wing + Endplates
    const frontWing = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.07, 0.55), carbonMat);
    frontWing.position.set(0, 0.18, 2.38);
    const fEndL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.24, 0.6), bodyMat);
    fEndL.position.set(-1.14, 0.24, 2.38);
    const fEndR = fEndL.clone();
    fEndR.position.x = 1.14;
    car.add(frontWing, fEndL, fEndR);

    // Sidepods
    [-0.68, 0.68].forEach((x) => {
      const pod = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.34, 1.75), bodyMat);
      pod.position.set(x, 0.38, -0.25);
      pod.castShadow = true;
      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.06, 1.4), accentMat);
      trim.position.set(x, 0.52, -0.25);
      car.add(pod, trim);
    });

    // Engine airbox & shark fin
    const airbox = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.44, 1.35), bodyMat);
    airbox.position.set(0, 0.74, -0.85);
    car.add(airbox);

    // Open Cockpit + Driver Helmet + Halo
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 10), helmetMat);
    helmet.position.set(0, 0.76, 0.05);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, 0.18), carbonMat);
    visor.position.set(0, 0.78, 0.2);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.035, 6, 12, Math.PI), carbonMat);
    halo.rotation.x = Math.PI / 2;
    halo.position.set(0, 0.78, 0.12);
    car.add(helmet, visor, halo);

    // Tall Rear Wing + Pylons + Endplates
    const rearWing = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.1, 0.48), carbonMat);
    rearWing.position.set(0, 1.06, -2.18);
    const rEndL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.56, 0.56), bodyMat);
    rEndL.position.set(-0.98, 0.85, -2.18);
    const rEndR = rEndL.clone();
    rEndR.position.x = 0.98;
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.55, 0.22), carbonMat);
    pylon.position.set(0, 0.75, -2.15);
    car.add(rearWing, rEndL, rEndR, pylon);

    // Rear LED rain/brake light
    const tailLight = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.12, 0.08),
      new THREE.MeshBasicMaterial({ color: 0xef4444 })
    );
    tailLight.position.set(0, 0.36, -2.36);
    car.add(tailLight);

    // Suspension arms (front & rear axles)
    const fAxle = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.06, 0.14), carbonMat);
    fAxle.position.set(0, 0.36, 1.48);
    const rAxle = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.07, 0.16), carbonMat);
    rAxle.position.set(0, 0.4, -1.55);
    car.add(fAxle, rAxle);

    // Nitro Exhaust Flame
    const flameMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.85 });
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.2, 1.15, 8), flameMat);
    flame.rotation.x = -Math.PI / 2;
    flame.position.set(0, 0.44, -2.75);
    flame.visible = false;
    car.add(flame);

    // Exposed Open Wheels (wider rear tires)
    const fWheelGeo = new THREE.CylinderGeometry(0.37, 0.37, 0.34, 16);
    fWheelGeo.rotateZ(Math.PI / 2);
    const rWheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.44, 16);
    rWheelGeo.rotateZ(Math.PI / 2);
    const wheelPositions = [
      [-1.08, 0.37, 1.48],
      [1.08, 0.37, 1.48],
      [-1.12, 0.42, -1.55],
      [1.12, 0.42, -1.55]
    ];
    const wheels = [];
    wheelPositions.forEach((p, idx) => {
      const isFront = idx < 2;
      const wPivot = new THREE.Group();
      wPivot.position.set(p[0], p[1], p[2]);
      const wMesh = new THREE.Mesh(isFront ? fWheelGeo : rWheelGeo, tireMat);
      wMesh.castShadow = true;
      wPivot.add(wMesh);
      car.add(wPivot);
      wheels.push({ pivot: wPivot, mesh: wMesh, isFront });
    });

    return { group: car, wheels, flame };
  }

  // --- Track Projection Helper ---
  function projectOntoTrack(x, z, hintIdx) {
    let bestIdx = 0;
    let bestDistSq = Infinity;
    if (hintIdx >= 0) {
      for (let offset = -30; offset <= 30; offset++) {
        const idx = (hintIdx + offset + TRACK_SAMPLES) % TRACK_SAMPLES;
        const s = trackSamples[idx];
        const dx = x - s.pos.x;
        const dz = z - s.pos.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = idx;
        }
      }
    }
    if (bestDistSq > 400 || hintIdx < 0) {
      for (let idx = 0; idx < TRACK_SAMPLES; idx++) {
        const s = trackSamples[idx];
        const dx = x - s.pos.x;
        const dz = z - s.pos.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = idx;
        }
      }
    }
    const sample = trackSamples[bestIdx];
    const relX = x - sample.pos.x;
    const relZ = z - sample.pos.z;
    const lateral = relX * sample.right.x + relZ * sample.right.z;
    return { idx: bestIdx, sample, lateral };
  }

  // --- Racers Management ---
  let racers = [];
  let playerCar = null;

  function clearRacers() {
    racers.forEach((r) => scene.remove(r.visual.group));
    racers = [];
    playerCar = null;
  }

  function setupRace() {
    clearRacers();
    const spec = CAR_SPECS[selectedCarIdx];

    const startConfigs = [
      ...AI_CONFIGS.map((ai, i) => ({ isPlayer: false, ...ai, gridIdx: i })),
      { isPlayer: true, name: spec.name, color: spec.color, accent: spec.accent, spec, gridIdx: 9 }
    ];

    startConfigs.forEach((cfg) => {
      const visual = createCarMesh(cfg.color, cfg.accent);
      const row = Math.floor(cfg.gridIdx / 2);
      const col = cfg.gridIdx % 2;
      const sampleIdx = (TRACK_SAMPLES - 4 - row * 4) % TRACK_SAMPLES;
      const s = trackSamples[sampleIdx];
      const lateral = (col === 0 ? -3.2 : 3.2);
      const startPos = s.pos.clone().addScaledVector(s.right, lateral);
      const yaw = Math.atan2(s.dir.x, s.dir.z);

      visual.group.position.set(startPos.x, 0, startPos.z);
      visual.group.rotation.y = yaw;
      scene.add(visual.group);

      const racer = {
        isPlayer: cfg.isPlayer,
        name: cfg.name,
        colorHex: '#' + cfg.color.toString(16).padStart(6, '0'),
        visual,
        pos: startPos.clone(),
        posY: 0,
        vy: 0,
        pitch: 0,
        yaw,
        speed: 0,
        steerAngle: 0,
        nitro: 100,
        boosting: false,
        boostPadTimer: 0,
        wallHitCooldown: 0,
        trackIdx: sampleIdx,
        lap: 1,
        passedHalfway: false,
        finished: false,
        finishTime: 0,
        totalProgress: -0.08 + (9 - cfg.gridIdx) * 0.004,
        spec: cfg.spec || null,
        aiSpeedFactor: cfg.speedFactor || 0.9,
        aiLaneOffset: cfg.laneOffset || 0
      };
      racers.push(racer);
      if (cfg.isPlayer) playerCar = racer;
    });

    raceTime = 0;
    lapStartTime = 0;
    racePointsEarned = 0;
    bestLapTime = Infinity;
    topSpeedReached = 0;
    updateHUD();
    snapCameraToPlayer();
  }

  function snapCameraToPlayer() {
    if (!playerCar) return;
    const back = new THREE.Vector3(Math.sin(playerCar.yaw), 0, Math.cos(playerCar.yaw));
    camera.position.copy(playerCar.pos).addScaledVector(back, -10).add(new THREE.Vector3(0, 4.6, 0));
    camera.lookAt(playerCar.pos.x + back.x * 8, playerCar.pos.y + 1.2, playerCar.pos.z + back.z * 8);
  }

  // --- Physics & AI Update ---
  function updatePlayer(dt) {
    const p = playerCar;
    const spec = p.spec;
    const powerMult = getPowerMultiplier();

    if (p.boostPadTimer > 0) p.boostPadTimer -= dt;
    if (p.wallHitCooldown > 0) p.wallHitCooldown -= dt;

    const wantNitro = keys.nitro && p.nitro > 4 && p.speed > 12;
    if (wantNitro && !p.boosting) AudioFX.boost();
    p.boosting = wantNitro || p.boostPadTimer > 0;
    if (wantNitro) {
      p.nitro = Math.max(0, p.nitro - 28 * dt);
    } else {
      p.nitro = Math.min(100, p.nitro + 6.5 * dt);
    }

    const effectiveMax = spec.maxSpeed * powerMult * (p.boosting ? 1.28 : 1.0);
    const effectiveAccel = spec.accel * powerMult * (p.boosting ? 1.45 : 1.0);

    if (keys.up) {
      p.speed += effectiveAccel * dt;
    } else if (keys.down) {
      if (p.speed > 0) p.speed -= 52 * dt;
      else p.speed -= 22 * dt;
    } else {
      p.speed *= Math.pow(0.45, dt);
    }

    p.speed = Math.max(-22, Math.min(effectiveMax, p.speed));

    const steerInput = (keys.left ? 1 : 0) - (keys.right ? 1 : 0);
    const speedFactor = Math.min(1, Math.abs(p.speed) / 16);
    const reverseSign = p.speed >= -0.5 ? 1 : -1;
    const effectiveTurn = spec.turnSpeed + (powerLevel - 1) * 0.04;
    p.yaw += steerInput * effectiveTurn * speedFactor * reverseSign * dt;
    p.steerAngle = THREE.MathUtils.lerp(p.steerAngle, steerInput * 0.42, Math.min(1, dt * 12));

    p.pos.x += Math.sin(p.yaw) * p.speed * dt;
    p.pos.z += Math.cos(p.yaw) * p.speed * dt;
    updateVerticalJump(p, dt);

    const proj = projectOntoTrack(p.pos.x, p.pos.z, p.trackIdx);
    updateLapProgress(p, proj.idx);

    if (Math.abs(proj.lateral) > TRACK_HALF_WIDTH + 1.0) {
      p.speed *= Math.pow(0.88, dt);
    }

    if (Math.abs(proj.lateral) > WALL_OFFSET - 1.1) {
      const sign = Math.sign(proj.lateral);
      const clampedLat = sign * (WALL_OFFSET - 1.35);
      p.pos.x = proj.sample.pos.x + proj.sample.right.x * clampedLat;
      p.pos.z = proj.sample.pos.z + proj.sample.right.z * clampedLat;

      const trackYaw = Math.atan2(proj.sample.dir.x, proj.sample.dir.z);
      const diff = Math.atan2(Math.sin(trackYaw - p.yaw), Math.cos(trackYaw - p.yaw));
      const impactAngle = Math.abs(Math.sin(diff));

      if (p.wallHitCooldown <= 0) {
        if (Math.abs(p.speed) > 18 && impactAngle > 0.22) AudioFX.crash();
        const retention = 1.0 - impactAngle * 0.32;
        p.speed *= retention;
        p.wallHitCooldown = 0.28;
      } else {
        p.speed *= Math.pow(0.85, dt);
      }

      p.yaw += diff * Math.min(1, dt * 8.5);
    }

    for (let i = 0; i < boostPads.length; i++) {
      const pad = boostPads[i];
      if (p.pos.distanceToSquared(pad.pos) < pad.radius * pad.radius) {
        if (p.boostPadTimer <= 0.1) AudioFX.boost();
        p.boostPadTimer = 1.25;
        p.nitro = Math.min(100, p.nitro + 18 * dt);
      }
    }

    const dotDir = Math.sin(p.yaw) * proj.sample.dir.x + Math.cos(p.yaw) * proj.sample.dir.z;
    const wrongWayEl = document.getElementById('wrong-way-banner');
    if (dotDir < -0.35 && p.speed > 8) {
      wrongWayEl.classList.remove('hidden');
    } else {
      wrongWayEl.classList.add('hidden');
    }

    const kmh = Math.round(Math.abs(p.speed) * 3.1);
    if (kmh > topSpeedReached) topSpeedReached = kmh;

    syncCarVisuals(p, dt);
    if (gameState === 'playing') {
      AudioFX.setEngine(Math.abs(p.speed) / (spec.maxSpeed * powerMult), true, p.boosting);
    }
  }

  function updateVerticalJump(r, dt) {
    let rampGroundY = 0;
    let onRamp = false;
    for (let i = 0; i < jumpRamps.length; i++) {
      const ramp = jumpRamps[i];
      const rx = r.pos.x - ramp.pos.x;
      const rz = r.pos.z - ramp.pos.z;
      const localRight = rx * ramp.right.x + rz * ramp.right.z;
      const localFwd = rx * ramp.dir.x + rz * ramp.dir.z;
      if (Math.abs(localRight) <= ramp.halfWidth && localFwd >= -ramp.halfLength && localFwd <= ramp.halfLength) {
        const progress = (localFwd + ramp.halfLength) / (ramp.halfLength * 2);
        rampGroundY = progress * ramp.height;
        onRamp = true;
        if (r.posY <= rampGroundY + 0.25 && r.speed > 20) {
          r.posY = rampGroundY;
          const launchVy = (r.speed * ramp.height) / (ramp.halfLength * 2) * 1.15;
          if (launchVy > r.vy) r.vy = launchVy;
          r.pitch = THREE.MathUtils.lerp(r.pitch, -0.18, Math.min(1, dt * 12));
        }
        break;
      }
    }

    if (!onRamp || r.posY > rampGroundY + 0.05) {
      r.vy -= 38 * dt;
      r.posY += r.vy * dt;
      if (r.posY <= rampGroundY) {
        if (r.isPlayer && r.vy < -10) AudioFX.crash();
        r.posY = rampGroundY;
        r.vy = 0;
        r.pitch = THREE.MathUtils.lerp(r.pitch, 0, Math.min(1, dt * 14));
      } else {
        r.pitch = THREE.MathUtils.clamp(-r.vy * 0.015, -0.25, 0.22);
      }
    }
  }

  function updateAI(r, dt) {
    const lookAheadIdx = (r.trackIdx + 12) % TRACK_SAMPLES;
    const targetSample = trackSamples[lookAheadIdx];
    const targetPos = targetSample.pos.clone().addScaledVector(targetSample.right, r.aiLaneOffset);

    const dx = targetPos.x - r.pos.x;
    const dz = targetPos.z - r.pos.z;
    const desiredYaw = Math.atan2(dx, dz);
    const yawDiff = Math.atan2(Math.sin(desiredYaw - r.yaw), Math.cos(desiredYaw - r.yaw));

    r.yaw += THREE.MathUtils.clamp(yawDiff * 4.0, -2.6, 2.6) * dt;
    r.steerAngle = THREE.MathUtils.clamp(yawDiff * 0.6, -0.38, 0.38);

    // Competitive rubber-banding + power scaling so 10-car pack stays tight and exciting
    const cornerFactor = Math.abs(yawDiff) > 0.35 ? 0.80 : 1.0;
    const gapToPlayer = playerCar ? (playerCar.totalProgress - r.totalProgress) : 0;
    const catchUpBoost = THREE.MathUtils.clamp(gapToPlayer * 0.35, -0.06, 0.14);
    const basePace = 76 * (1 + (powerLevel - 1) * 0.032);
    const targetSpeed = basePace * (r.aiSpeedFactor + catchUpBoost) * cornerFactor;
    r.speed = THREE.MathUtils.lerp(r.speed, targetSpeed, Math.min(1, dt * 2.1));

    r.pos.x += Math.sin(r.yaw) * r.speed * dt;
    r.pos.z += Math.cos(r.yaw) * r.speed * dt;
    updateVerticalJump(r, dt);

    const proj = projectOntoTrack(r.pos.x, r.pos.z, r.trackIdx);
    updateLapProgress(r, proj.idx);
    syncCarVisuals(r, dt);
  }

  function updateLapProgress(r, newIdx) {
    const prevIdx = r.trackIdx;
    r.trackIdx = newIdx;

    if (newIdx > TRACK_SAMPLES * 0.4 && newIdx < TRACK_SAMPLES * 0.65) {
      r.passedHalfway = true;
    }

    if (prevIdx > TRACK_SAMPLES * 0.85 && newIdx < TRACK_SAMPLES * 0.15 && r.passedHalfway) {
      r.passedHalfway = false;
      if (r.isPlayer) {
        totalPoints += POINTS_PER_LAP;
        racePointsEarned += POINTS_PER_LAP;
        saveProgress();

        const lapTime = raceTime - lapStartTime;
        lapStartTime = raceTime;
        if (lapTime < bestLapTime) {
          bestLapTime = lapTime;
          if (bestLapTime < savedRecordTime) {
            savedRecordTime = bestLapTime;
            try { localStorage.setItem('apex_horizon_best_lap', savedRecordTime.toFixed(2)); } catch (e) {}
          }
        }
      }

      if (r.lap >= TOTAL_LAPS) {
        r.finished = true;
        r.finishTime = raceTime;
        if (r.isPlayer) {
          finishRace();
        }
      } else {
        r.lap += 1;
        if (r.isPlayer) {
          AudioFX.lap();
          showLapBanner(`LAP ${r.lap} / ${TOTAL_LAPS}  •  +${POINTS_PER_LAP} PTS`);
        }
      }
    }

    r.totalProgress = (r.lap - 1) + (newIdx / TRACK_SAMPLES);
  }

  function resolveCarCollisions() {
    const minDist = 2.55;
    for (let i = 0; i < racers.length; i++) {
      for (let j = i + 1; j < racers.length; j++) {
        const a = racers[i];
        const b = racers[j];
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const distSq = dx * dx + dz * dz;
        if (distSq < minDist * minDist && distSq > 0.0001) {
          const dist = Math.sqrt(distSq);
          const overlap = (minDist - dist) * 0.5;
          const nx = dx / dist;
          const nz = dz / dist;
          a.pos.x -= nx * overlap;
          a.pos.z -= nz * overlap;
          b.pos.x += nx * overlap;
          b.pos.z += nz * overlap;
          a.speed *= 0.94;
          b.speed *= 0.94;
          if ((a.isPlayer || b.isPlayer) && Math.abs(a.speed - b.speed) > 8) {
            AudioFX.crash();
          }
        }
      }
    }
  }

  function syncCarVisuals(r, dt) {
    r.visual.group.position.set(r.pos.x, r.posY, r.pos.z);
    r.visual.group.rotation.order = 'YXZ';
    r.visual.group.rotation.y = r.yaw;
    r.visual.group.rotation.x = r.pitch;
    r.visual.flame.visible = r.boosting;
    if (r.boosting) {
      r.visual.flame.scale.set(1, 0.8 + Math.random() * 0.5, 1);
    }
    r.visual.wheels.forEach((w) => {
      w.mesh.rotation.x += r.speed * dt * 1.4;
      if (w.isFront) w.pivot.rotation.y = r.steerAngle;
    });
  }

  function updateCamera(dt) {
    if (!playerCar) return;
    const p = playerCar;
    const fwd = new THREE.Vector3(Math.sin(p.yaw), 0, Math.cos(p.yaw));

    const targetFov = p.boosting ? 76 : (cameraMode === 1 ? 72 : 64);
    camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, Math.min(1, dt * 7));
    camera.updateProjectionMatrix();

    if (cameraMode === 0) {
      const desiredPos = p.pos.clone().addScaledVector(fwd, -9.2).add(new THREE.Vector3(0, 4.1, 0));
      camera.position.lerp(desiredPos, Math.min(1, dt * 8.5));
      const lookTarget = p.pos.clone().addScaledVector(fwd, 9).add(new THREE.Vector3(0, 1.3, 0));
      camera.lookAt(lookTarget);
    } else if (cameraMode === 1) {
      const desiredPos = p.pos.clone().addScaledVector(fwd, 0.9).add(new THREE.Vector3(0, 1.55, 0));
      camera.position.copy(desiredPos);
      const lookTarget = p.pos.clone().addScaledVector(fwd, 18).add(new THREE.Vector3(0, 1.2, 0));
      camera.lookAt(lookTarget);
    } else {
      const desiredPos = p.pos.clone().addScaledVector(fwd, -14).add(new THREE.Vector3(0, 9.5, 0));
      camera.position.lerp(desiredPos, Math.min(1, dt * 7));
      const lookTarget = p.pos.clone().addScaledVector(fwd, 6);
      camera.lookAt(lookTarget);
    }
  }

  // --- HUD & Minimap ---
  function formatTime(sec) {
    if (!isFinite(sec) || sec <= 0) return '00:00.0';
    const mins = Math.floor(sec / 60);
    const secs = Math.floor(sec % 60);
    const tenths = Math.floor((sec * 10) % 10);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
  }

  function getPlayerPosition() {
    const sorted = [...racers].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.totalProgress - a.totalProgress;
    });
    return sorted.indexOf(playerCar) + 1;
  }

  function drawMinimap() {
    const canvas = document.getElementById('minimap');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const scale = 0.16;
    const cx = w / 2;
    const cy = h / 2 + 5;

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    for (let i = 0; i < TRACK_SAMPLES; i += 4) {
      const s = trackSamples[i];
      const mx = cx + s.pos.x * scale;
      const my = cy + s.pos.z * scale;
      if (i === 0) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    }
    ctx.closePath();
    ctx.stroke();

    racers.forEach((r) => {
      const rx = cx + r.pos.x * scale;
      const ry = cy + r.pos.z * scale;
      ctx.fillStyle = r.isPlayer ? '#ffffff' : r.colorHex;
      ctx.beginPath();
      ctx.arc(rx, ry, r.isPlayer ? 4.5 : 3.2, 0, Math.PI * 2);
      ctx.fill();
      if (r.isPlayer) {
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
    });
  }

  function updateHUD() {
    if (!playerCar) return;
    document.getElementById('hud-pos').textContent = getPlayerPosition();
    document.getElementById('hud-lap').textContent = Math.min(playerCar.lap, TOTAL_LAPS);
    document.getElementById('hud-points').textContent = totalPoints;
    document.getElementById('hud-time').textContent = formatTime(raceTime);
    document.getElementById('hud-best').textContent = isFinite(bestLapTime) ? formatTime(bestLapTime) : '--:--.-';
    document.getElementById('hud-speed').textContent = Math.round(Math.abs(playerCar.speed) * 3.1);
    const nPct = Math.round(playerCar.nitro);
    document.getElementById('hud-nitro-pct').textContent = nPct + '%';
    document.getElementById('hud-nitro-bar').style.width = nPct + '%';
    drawMinimap();
  }

  function showLapBanner(text) {
    const el = document.getElementById('lap-banner');
    el.textContent = text;
    el.classList.remove('hidden');
    lapBannerTimer = 2.2;
  }

  // --- Game Flow ---
  function startCountdown() {
    AudioFX.init();
    setupRace();
    gameState = 'countdown';
    countdownTimer = 3.2;
    lastCountdownInt = -1;
    document.getElementById('menu-overlay').classList.add('hidden');
    document.getElementById('pause-overlay').classList.add('hidden');
    document.getElementById('finish-overlay').classList.add('hidden');
    document.getElementById('hud').classList.remove('hidden');
    document.getElementById('wrong-way-banner').classList.add('hidden');
    document.getElementById('lap-banner').classList.add('hidden');
  }

  function launchPartySpray() {
    if (typeof window.confetti !== 'function') return;
    window.confetti({ particleCount: 110, spread: 80, origin: { y: 0.65 } });
    setTimeout(() => {
      window.confetti({ particleCount: 70, angle: 60, spread: 55, origin: { x: 0.1, y: 0.7 } });
      window.confetti({ particleCount: 70, angle: 120, spread: 55, origin: { x: 0.9, y: 0.7 } });
    }, 280);
    setTimeout(() => {
      window.confetti({ particleCount: 90, spread: 100, origin: { y: 0.55 } });
    }, 650);
  }

  function finishRace() {
    gameState = 'finished';
    AudioFX.setEngine(0, false, false);
    AudioFX.lap();
    launchPartySpray();
    const pos = getPlayerPosition();
    const ordinals = ['1ST PLACE!', '2ND PLACE!', '3RD PLACE!', '4TH PLACE', '5TH PLACE', '6TH PLACE', '7TH PLACE', '8TH PLACE', '9TH PLACE', '10TH PLACE'];
    document.getElementById('finish-rank').textContent = ordinals[pos - 1] || `${pos}TH`;
    document.getElementById('finish-total-time').textContent = formatTime(raceTime);
    document.getElementById('finish-best-lap').textContent = isFinite(bestLapTime) ? formatTime(bestLapTime) : formatTime(raceTime / TOTAL_LAPS);
    document.getElementById('finish-top-speed').textContent = `${topSpeedReached} km/h`;
    document.getElementById('finish-points-earned').textContent = `+${racePointsEarned} PTS`;
    document.getElementById('finish-overlay').classList.remove('hidden');
  }

  function togglePause() {
    if (gameState === 'playing') {
      gameState = 'paused';
      AudioFX.setEngine(0, false, false);
      document.getElementById('pause-overlay').classList.remove('hidden');
    } else if (gameState === 'paused') {
      gameState = 'playing';
      document.getElementById('pause-overlay').classList.add('hidden');
    }
  }

  function returnToMenu() {
    gameState = 'menu';
    AudioFX.setEngine(0, false, false);
    document.getElementById('hud').classList.add('hidden');
    document.getElementById('pause-overlay').classList.add('hidden');
    document.getElementById('finish-overlay').classList.add('hidden');
    document.getElementById('menu-overlay').classList.remove('hidden');
    updateGarageUI();
  }

  // --- Main Loop ---
  function animate(now) {
    animFrameId = requestAnimationFrame(animate);
    const dt = Math.min(0.05, (now - lastFrameTime) / 1000 || 0.016);
    lastFrameTime = now;

    if (gameState === 'menu') {
      const t = now * 0.00025;
      camera.position.set(Math.cos(t) * 85, 28, 250 + Math.sin(t) * 65);
      camera.lookAt(0, 2, 250);
    } else if (gameState === 'countdown') {
      countdownTimer -= dt;
      const cInt = Math.ceil(countdownTimer);
      const cdEl = document.getElementById('countdown-banner');
      if (cInt > 0) {
        cdEl.classList.remove('hidden');
        cdEl.textContent = cInt;
        if (cInt !== lastCountdownInt) {
          lastCountdownInt = cInt;
          AudioFX.beep(440, 0.14, 'sine', 0.14);
        }
      } else {
        cdEl.textContent = 'GO!';
        AudioFX.beep(880, 0.28, 'triangle', 0.18);
        gameState = 'playing';
        setTimeout(() => cdEl.classList.add('hidden'), 650);
      }
      updateCamera(dt);
    } else if (gameState === 'playing') {
      raceTime += dt;
      if (lapBannerTimer > 0) {
        lapBannerTimer -= dt;
        if (lapBannerTimer <= 0) document.getElementById('lap-banner').classList.add('hidden');
      }
      updatePlayer(dt);
      racers.forEach((r) => { if (!r.isPlayer) updateAI(r, dt); });
      resolveCarCollisions();
      updateCamera(dt);
      updateHUD();
    }

    // Animate cheering grandstand audience
    const tSec = now * 0.006;
    for (let i = 0; i < audienceMembers.length; i++) {
      const m = audienceMembers[i];
      m.mesh.position.y = m.baseY + Math.abs(Math.sin(tSec + m.phase)) * 0.22;
    }

    renderer.render(scene, camera);
  }

  // --- Event Listeners ---
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (k === 'w' || e.key === 'ArrowUp') keys.up = true;
    if (k === 's' || e.key === 'ArrowDown') keys.down = true;
    if (k === 'a' || e.key === 'ArrowLeft') keys.left = true;
    if (k === 'd' || e.key === 'ArrowRight') keys.right = true;
    if (e.code === 'Space' || e.key === 'Shift') keys.nitro = true;
    if (k === 'c') {
      cameraMode = (cameraMode + 1) % 3;
      document.getElementById('cam-label').textContent = CAM_LABELS[cameraMode];
    }
    if (k === 'p' || e.key === 'Escape') {
      if (gameState === 'playing' || gameState === 'paused') togglePause();
    }
  });

  window.addEventListener('keyup', (e) => {
    const k = e.key.toLowerCase();
    if (k === 'w' || e.key === 'ArrowUp') keys.up = false;
    if (k === 's' || e.key === 'ArrowDown') keys.down = false;
    if (k === 'a' || e.key === 'ArrowLeft') keys.left = false;
    if (k === 'd' || e.key === 'ArrowRight') keys.right = false;
    if (e.code === 'Space' || e.key === 'Shift') keys.nitro = false;
  });

  function bindHoldButton(id, keyName) {
    const el = document.getElementById(id);
    const start = (e) => { e.preventDefault(); keys[keyName] = true; el.classList.add('active'); };
    const end = (e) => { e.preventDefault(); keys[keyName] = false; el.classList.remove('active'); };
    el.addEventListener('pointerdown', start);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointerleave', end);
    el.addEventListener('pointercancel', end);
  }
  bindHoldButton('touch-left', 'left');
  bindHoldButton('touch-right', 'right');
  bindHoldButton('touch-gas', 'up');
  bindHoldButton('touch-brake', 'down');
  bindHoldButton('touch-nitro', 'nitro');

  document.querySelectorAll('.car-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedCarIdx = parseInt(btn.dataset.car, 10);
      document.querySelectorAll('.car-card').forEach((b) => {
        const active = parseInt(b.dataset.car, 10) === selectedCarIdx;
        b.className = active
          ? 'car-card text-left p-3 rounded-2xl border-2 border-cyan-400 bg-cyan-500/15 transition'
          : 'car-card text-left p-3 rounded-2xl border border-white/15 bg-slate-900/60 hover:bg-slate-800/70 transition';
      });
    });
  });

  document.getElementById('btn-upgrade-power').addEventListener('click', () => {
    AudioFX.init();
    if (totalPoints >= UPGRADE_COST && powerLevel < MAX_POWER_LEVEL) {
      totalPoints -= UPGRADE_COST;
      powerLevel += 1;
      saveProgress();
      AudioFX.upgrade();
      updateGarageUI();
    }
  });

  document.getElementById('btn-start-race').addEventListener('click', startCountdown);
  document.getElementById('btn-play-again').addEventListener('click', startCountdown);
  document.getElementById('btn-restart-pause').addEventListener('click', startCountdown);
  document.getElementById('btn-resume').addEventListener('click', togglePause);
  document.getElementById('btn-pause').addEventListener('click', togglePause);
  document.getElementById('btn-menu-pause').addEventListener('click', returnToMenu);
  document.getElementById('btn-finish-menu').addEventListener('click', returnToMenu);

  document.getElementById('btn-cam').addEventListener('click', () => {
    cameraMode = (cameraMode + 1) % 3;
    document.getElementById('cam-label').textContent = CAM_LABELS[cameraMode];
  });

  document.getElementById('btn-mute').addEventListener('click', () => {
    AudioFX.init();
    AudioFX.muted = !AudioFX.muted;
    document.getElementById('icon-sound-on').classList.toggle('hidden', AudioFX.muted);
    document.getElementById('icon-sound-off').classList.toggle('hidden', !AudioFX.muted);
  });

  window.onload = function () {
    updateGarageUI();
    setupRace();
    lastFrameTime = performance.now();
    if (animFrameId) cancelAnimationFrame(animFrameId);
    animFrameId = requestAnimationFrame(animate);
  };
})();
