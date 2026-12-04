// Snowman Zombies and first-person controls for the winter campus.

const DEFAULT_PHYSICS = {
  walkSpeed: 6.0,
  sprintMultiplier: 1.65,
  jumpSpeed: 6.8,
  gravity: 18.0,
  mouseSensitivity: 1.0,
  standingEyeHeight: 1.70,
  crouchEyeHeight: 1.05,
  playerRadius: 0.46,
  stepHeight: 0.48,
  baseFov: 75
};

export function initUsaskFpsZombies(options = {}) {
  const {
    scene,
    camera,
    controls,
    renderer,
    sunLight,
    spawnPoint,
    spawnHeading,
    worldMeshes,
    terrainHeight,
    canSpawn,
    onModeChange,
    physics = {}
  } = options;

  if (!scene || !camera || !renderer) {
    throw new Error('initUsaskFpsZombies requires { scene, camera, renderer }.');
  }

  const u = 1; // The campus model uses metres.
  const cfg = {
    walkSpeed: (physics.walkSpeed ?? DEFAULT_PHYSICS.walkSpeed) * u,
    sprintMultiplier: physics.sprintMultiplier ?? DEFAULT_PHYSICS.sprintMultiplier,
    jumpSpeed: (physics.jumpSpeed ?? DEFAULT_PHYSICS.jumpSpeed) * u,
    gravity: (physics.gravity ?? DEFAULT_PHYSICS.gravity) * u,
    mouseSensitivity: physics.mouseSensitivity ?? DEFAULT_PHYSICS.mouseSensitivity,
    standingEyeHeight: (physics.standingEyeHeight ?? DEFAULT_PHYSICS.standingEyeHeight) * u,
    crouchEyeHeight: (physics.crouchEyeHeight ?? DEFAULT_PHYSICS.crouchEyeHeight) * u,
    playerRadius: (physics.playerRadius ?? DEFAULT_PHYSICS.playerRadius) * u,
    stepHeight: (physics.stepHeight ?? DEFAULT_PHYSICS.stepHeight) * u,
    baseFov: physics.baseFov ?? DEFAULT_PHYSICS.baseFov
  };

  const domCanvas = renderer.domElement;

  // ---------------------------------------------------------------------------
  // 1. State & Saved Orbit Camera / Shadow Frustum Snapshot
  // ---------------------------------------------------------------------------
  const state = {
    fpsActive: false,
    zombiesActive: false,
    tool: 1, // 1: Snowball Toss, 2: Betatron Raycast
    audioMuted: false,
    pointerLocked: false,
    isZooming: false,
    gameOver: false,
    wave: 1,
    waveCooldown: 0,
    kills: 0,
    hp: 100,
    maxHp: 100
  };

  const savedCamera = {
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    fov: camera.fov,
    near: camera.near,
    far: camera.far,
    order: camera.rotation.order
  };

  const savedShadow = {
    found: false,
    positionOffset: new THREE.Vector3(),
    targetPos: new THREE.Vector3(),
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    near: 0,
    far: 0
  };

  const player = {
    pos: new THREE.Vector3(0, 2 * u, 0),
    vel: new THREE.Vector3(),
    yaw: 0,
    pitch: 0,
    onGround: false,
    coyoteTimer: 0,
    crouching: false,
    eyeH: cfg.standingEyeHeight,
    bobPhase: 0,
    stepAccum: 0,
    recoil: 0
  };

  const keys = Object.create(null);
  const dragLook = { active: false, pointerId: null, lastX: 0, lastY: 0, moved: false };
  let elapsed = 0;

  // ---------------------------------------------------------------------------
  // 2. Synthesized Web Audio SFX (Zero External Sound Files)
  // ---------------------------------------------------------------------------
  let audioCtx = null;
  let noiseBuf = null;

  function ensureAudio() {
    if (state.audioMuted) return null;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    if (!audioCtx) {
      audioCtx = new Ctor();
      const sr = audioCtx.sampleRate;
      noiseBuf = audioCtx.createBuffer(1, sr * 0.5, sr);
      const ch = noiseBuf.getChannelData(0);
      for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    }
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function playNoiseBurst(freq, q, duration, peak, type = 'bandpass') {
    const ctx = ensureAudio();
    if (!ctx || !noiseBuf) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const flt = ctx.createBiquadFilter();
    flt.type = type;
    flt.frequency.setValueAtTime(freq, now);
    flt.Q.setValueAtTime(q, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + duration);
    src.connect(flt);
    flt.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + duration + 0.02);
  }

  function playToneSweep(fStart, fEnd, duration, oscType = 'sine', peak = 0.075) {
    const ctx = ensureAudio();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = oscType;
    osc.frequency.setValueAtTime(fStart, now);
    osc.frequency.exponentialRampToValueAtTime(fEnd, now + duration);
    gain.gain.setValueAtTime(peak, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration + 0.01);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  // ---------------------------------------------------------------------------
  // 3. Campus collision geometry
  // ---------------------------------------------------------------------------
  const addonGroup = new THREE.Group();
  addonGroup.name = 'usask3d_fps_addon';
  scene.add(addonGroup);

  // 4. Raycast Ground Elevation & 8-Direction Radial Wall Sliding
  // ---------------------------------------------------------------------------
  const downRay = new THREE.Raycaster();
  const horizRay = new THREE.Raycaster();
  const shootRay = new THREE.Raycaster();
  const DOWN_VEC = new THREE.Vector3(0, -1, 0);
  const RADIAL_DIRS = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    RADIAL_DIRS.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
  }

  function sampleGroundY(x, z, refY) {
    const probeTop = refY + cfg.stepHeight + 0.6 * u;
    downRay.set(new THREE.Vector3(x, probeTop, z), DOWN_VEC);
    downRay.far = Math.max(0, probeTop - terrainHeight(x, z));
    const hits = downRay.intersectObjects(worldMeshes, false);
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      // Accept walkable surfaces whose world normal points mostly upward
      if (h.face) {
        const n = h.face.normal.clone().transformDirection(h.object.matrixWorld);
        if (n.y > 0.55) {
          return h.point.y;
        }
      } else {
        return h.point.y;
      }
    }
    return terrainHeight(x, z);
  }

  function resolvePlayerWorldCollision() {
    // 1. Horizontal radial push-out at waist and chest heights
    const heights = [player.pos.y + cfg.stepHeight + 0.15 * u, player.pos.y + player.eyeH * 0.85];
    for (let hIdx = 0; hIdx < heights.length; hIdx++) {
      const origin = new THREE.Vector3(player.pos.x, heights[hIdx], player.pos.z);
      for (let d = 0; d < RADIAL_DIRS.length; d++) {
        const dir = RADIAL_DIRS[d];
        horizRay.set(origin, dir);
        horizRay.far = cfg.playerRadius;
        const hits = horizRay.intersectObjects(worldMeshes, false);
        if (hits.length > 0) {
          const hit = hits[0];
          const pen = cfg.playerRadius - hit.distance;
          if (pen > 0) {
            player.pos.x -= dir.x * pen;
            player.pos.z -= dir.z * pen;
            origin.set(player.pos.x, heights[hIdx], player.pos.z);
            const vn = player.vel.x * dir.x + player.vel.z * dir.z;
            if (vn > 0) {
              player.vel.x -= vn * dir.x;
              player.vel.z -= vn * dir.z;
            }
          }
        }
      }
    }

    // 2. Ground / step support check
    const supportY = sampleGroundY(player.pos.x, player.pos.z, player.pos.y);
    if (player.pos.y <= supportY + 0.05 * u && player.vel.y <= 0) {
      player.pos.y += (supportY - player.pos.y) * 0.5;
      if (Math.abs(supportY - player.pos.y) < 0.02 * u) player.pos.y = supportY;
      player.vel.y = 0;
      player.onGround = true;
      player.coyoteTimer = 0.11;
    } else {
      player.onGround = false;
    }
  }

  // ---------------------------------------------------------------------------
  // 5. First-Person Viewmodel, Projectiles & Snowman Zombies Rig
  // ---------------------------------------------------------------------------
  const vmGroup = new THREE.Group();
  vmGroup.userData.isFpsAddon = true;
  vmGroup.visible = false;

  const vmSnowball = new THREE.Mesh(
    new THREE.DodecahedronGeometry(0.085 * u, 2),
    new THREE.MeshStandardMaterial({ color: 0xf8fbff, roughness: 0.85 })
  );
  vmSnowball.position.set(0.25 * u, -0.22 * u, -0.42 * u);
  vmGroup.add(vmSnowball);

  const vmRaygun = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025 * u, 0.032 * u, 0.36 * u, 12),
    new THREE.MeshStandardMaterial({ color: 0xb48a3e, roughness: 0.35, metalness: 0.7 })
  );
  vmRaygun.rotation.x = Math.PI * 0.5;
  vmRaygun.position.set(0.25 * u, -0.21 * u, -0.44 * u);
  vmRaygun.visible = false;
  vmGroup.add(vmRaygun);

  const zMats = {
    snow: new THREE.MeshStandardMaterial({ color: 0xeef5fc, roughness: 0.86 }),
    hit: new THREE.MeshBasicMaterial({ color: 0xfda4af }),
    coal: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 }),
    eye: new THREE.MeshBasicMaterial({ color: 0xff2a4b }),
    bossEye: new THREE.MeshBasicMaterial({ color: 0x38bdf8 }),
    carrot: new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.65 }),
    scarf: new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.8 }),
    hat: new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.6 }),
    twig: new THREE.MeshStandardMaterial({ color: 0x4d3d2e, roughness: 0.95 })
  };

  const zombies = [];
  const zombieHitMeshes = [];
  const projectiles = [];
  const bursts = [];
  const tracers = [];

  function spawnBurst(pos, colorHex, count) {
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(0.07 * u, 0.07 * u, 0.07 * u),
        new THREE.MeshBasicMaterial({ color: colorHex })
      );
      m.position.copy(pos);
      m.userData.isFpsAddon = true;
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 5.5 * u,
        (Math.random() * 4.5 + 1.0) * u,
        (Math.random() - 0.5) * 5.5 * u
      );
      addonGroup.add(m);
      bursts.push({ mesh: m, vel, life: 0.48 });
    }
  }

  function createSnowmanZombie(x, z, isBoss) {
    const s = (isBoss ? 1.55 : (0.94 + Math.random() * 0.16)) * u;
    const root = new THREE.Group();
    root.userData.isFpsAddon = true;
    const gy = sampleGroundY(x, z, terrainHeight(x, z));
    root.position.set(x, gy, z);

    const rig = new THREE.Group();
    root.add(rig);

    const hitParts = [];
    const registerPart = (mesh, isHead) => {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.isHead = isHead;
      hitParts.push(mesh);
      zombieHitMeshes.push(mesh);
      return mesh;
    };

    const bottom = registerPart(new THREE.Mesh(new THREE.DodecahedronGeometry(0.62 * s, 2), zMats.snow), false);
    bottom.position.y = 0.56 * s;
    bottom.scale.set(1.06, 0.92, 1.06);
    rig.add(bottom);

    const torso = registerPart(new THREE.Mesh(new THREE.DodecahedronGeometry(0.46 * s, 2), zMats.snow), false);
    torso.position.set(0, 1.32 * s, 0.04 * s);
    rig.add(torso);

    // USask Huskies green scarf
    const scarf = new THREE.Mesh(new THREE.CylinderGeometry(0.34 * s, 0.36 * s, 0.14 * s, 12), zMats.scarf);
    scarf.position.set(0, 1.66 * s, 0.04 * s);
    rig.add(scarf);

    const head = registerPart(new THREE.Mesh(new THREE.DodecahedronGeometry(0.33 * s, 2), zMats.snow), true);
    head.position.set(0, 1.96 * s, 0.08 * s);
    rig.add(head);

    const eyeMat = isBoss ? zMats.bossEye : zMats.eye;
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055 * s, 8, 8), eyeMat);
      eye.position.set(side * 0.12 * s, 2.02 * s, 0.36 * s);
      rig.add(eye);
    }

    const carrot = new THREE.Mesh(new THREE.ConeGeometry(0.055 * s, 0.34 * s, 8), zMats.carrot);
    carrot.rotation.set(Math.PI * 0.52, 0, 0.12);
    carrot.position.set(0, 1.95 * s, 0.48 * s);
    rig.add(carrot);

    for (let b = 0; b < 3; b++) {
      const coal = new THREE.Mesh(new THREE.DodecahedronGeometry(0.045 * s, 0), zMats.coal);
      coal.position.set(0, (1.50 - b * 0.18) * s, 0.47 * s);
      rig.add(coal);
    }

    const hat = new THREE.Group();
    hat.position.set(0, 2.24 * s, 0.06 * s);
    hat.rotation.z = isBoss ? -0.08 : 0.18;
    hat.add(new THREE.Mesh(new THREE.CylinderGeometry(0.36 * s, 0.36 * s, 0.05 * s, 14), zMats.hat));
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.24 * s, 0.22 * s, 0.38 * s, 14), zMats.hat);
    crown.position.y = 0.20 * s;
    hat.add(crown);
    rig.add(hat);

    const makeTwigArm = (side) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.42 * s, 1.46 * s, 0.05 * s);
      const twig = new THREE.Mesh(new THREE.CylinderGeometry(0.028 * s, 0.042 * s, 0.85 * s, 6), zMats.twig);
      twig.rotation.set(Math.PI * 0.45, 0, -side * 0.22);
      twig.position.set(side * 0.12 * s, 0, 0.38 * s);
      pivot.add(twig);
      rig.add(pivot);
      return pivot;
    };
    const armL = makeTwigArm(-1);
    const armR = makeTwigArm(1);

    const maxHp = isBoss ? 5 : 2;
    const zObj = {
      root,
      rig,
      bottom,
      torso,
      head,
      hat,
      armL,
      armR,
      hitParts,
      isBoss,
      scale: s,
      hp: maxHp,
      maxHp,
      speed: (isBoss ? 2.45 : (2.85 + Math.min(1.6, state.wave * 0.22) + Math.random() * 0.55)) * u,
      velX: 0,
      velZ: 0,
      flashTimer: 0,
      attackCooldown: 0,
      phase: Math.random() * Math.PI * 2
    };

    for (const part of hitParts) part.userData.zombieObj = zObj;
    addonGroup.add(root);
    zombies.push(zObj);
  }

  function removeZombieModel(zombie) {
    addonGroup.remove(zombie.root);
    zombie.root.traverse(child => child.geometry?.dispose());
  }

  function removeEffect(mesh) {
    addonGroup.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();
  }

  function clearZombies() {
    for (let i = zombies.length - 1; i >= 0; i--) {
      for (const p of zombies[i].hitParts) {
        const idx = zombieHitMeshes.indexOf(p);
        if (idx !== -1) zombieHitMeshes.splice(idx, 1);
      }
      removeZombieModel(zombies[i]);
    }
    zombies.length = 0;
  }

  function spawnWave(waveNum) {
    clearZombies();
    if (!state.zombiesActive) return;
    state.wave = waveNum;
    const count = Math.min(19, 5 + (waveNum - 1) * 2);
    for (let i = 0; i < count; i++) {
      for (let attempt = 0; attempt < 12; attempt++) {
        const angle = -player.yaw - Math.PI / 2 + (i / count) * Math.PI * 2 + attempt * 0.53 + (Math.random() - 0.5) * 0.4;
        const dist = (32 + Math.random() * 20) * u;
        const sx = player.pos.x + Math.cos(angle) * dist;
        const sz = player.pos.z + Math.sin(angle) * dist;
        if (canSpawn(sx, sz)) {
          createSnowmanZombie(sx, sz, waveNum >= 2 && i === count - 1);
          break;
        }
      }
    }
    if (!zombies.length) {
      createSnowmanZombie(spawnPoint.x, spawnPoint.y, waveNum >= 2);
    }
    syncHud();
  }

  function damageZombie(zObj, dmg, knockDir, hitPoint, isHead) {
    if (!zObj || zObj.hp <= 0) return;
    zObj.hp -= isHead ? dmg * 1.5 : dmg;
    zObj.flashTimer = 0.12;
    zObj.bottom.material = zMats.hit;
    zObj.torso.material = zMats.hit;
    zObj.head.material = zMats.hit;

    if (knockDir) {
      zObj.velX += knockDir.x * 7.5 * u;
      zObj.velZ += knockDir.z * 7.5 * u;
    }

    if (zObj.hp <= zObj.maxHp * 0.5 && zObj.hat.visible) {
      zObj.hat.visible = false;
      spawnBurst(hitPoint, 0x18181b, 6);
    }

    flashCrosshairHit();

    if (zObj.hp <= 0) {
      playToneSweep(165, 62, 0.28, 'sawtooth', 0.08);
      const center = zObj.root.position.clone().add(new THREE.Vector3(0, 1.2 * zObj.scale, 0));
      spawnBurst(center, 0xf8fbff, zObj.isBoss ? 24 : 15);
      spawnBurst(center, 0xf97316, 4);
      spawnBurst(center, 0x1e293b, 5);

      for (const p of zObj.hitParts) {
        const idx = zombieHitMeshes.indexOf(p);
        if (idx !== -1) zombieHitMeshes.splice(idx, 1);
      }
      removeZombieModel(zObj);
      const zIdx = zombies.indexOf(zObj);
      if (zIdx !== -1) zombies.splice(zIdx, 1);

      state.kills++;
      state.hp = Math.min(state.maxHp, state.hp + (zObj.isBoss ? 20 : 5));
      syncHud();

      if (zombies.length === 0 && state.zombiesActive && !state.gameOver) {
        state.waveCooldown = 2.6;
        playToneSweep(587, 880, 0.24, 'sine', 0.08);
      }
    } else {
      playToneSweep(128, 92, 0.16, 'sawtooth', 0.07);
    }
  }

  function fireTool() {
    if (!state.fpsActive || state.gameOver) return;
    ensureAudio();
    player.recoil = 1.0;

    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    const allTargets = zombieHitMeshes.concat(worldMeshes);

    if (state.tool === 1) {
      playNoiseBurst(650, 1.0, 0.14, 0.085);
      const sb = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.11 * u, 1),
        new THREE.MeshStandardMaterial({ color: 0xf8fbff, roughness: 0.8 })
      );
      sb.userData.isFpsAddon = true;
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
      sb.position.copy(camera.position)
        .addScaledVector(forward, 0.65 * u)
        .addScaledVector(right, 0.16 * u)
        .add(new THREE.Vector3(0, -0.1 * u, 0));
      addonGroup.add(sb);

      const vel = forward.clone().multiplyScalar(24.5 * u);
      vel.y += 3.1 * u;
      vel.x += player.vel.x * 0.45;
      vel.z += player.vel.z * 0.45;
      projectiles.push({ mesh: sb, vel, life: 4.0 });
    } else {
      playToneSweep(920, 340, 0.09, 'triangle', 0.08);
      shootRay.setFromCamera({ x: 0, y: 0 }, camera);
      shootRay.far = 200 * u;
      const hits = shootRay.intersectObjects(allTargets, false);
      const start = camera.position.clone().addScaledVector(forward, 0.5 * u).add(new THREE.Vector3(0, -0.12 * u, 0));
      const end = hits.length > 0 ? hits[0].point.clone() : camera.position.clone().addScaledVector(forward, 150 * u);

      if (hits.length > 0) {
        const h = hits[0];
        spawnBurst(h.point, 0x34d399, 9);
        if (h.object.userData && h.object.userData.zombieObj) {
          damageZombie(h.object.userData.zombieObj, 1.0, forward, h.point, !!h.object.userData.isHead);
        }
      }

      const geo = new THREE.BufferGeometry().setFromPoints([start, end]);
      const mat = new THREE.LineBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.9 });
      const line = new THREE.Line(geo, mat);
      line.userData.isFpsAddon = true;
      addonGroup.add(line);
      tracers.push({ line, life: 0.18 });
    }
  }

  // ---------------------------------------------------------------------------
  // 6. Game HUD and touch controls
  // ---------------------------------------------------------------------------
  const hudEl = document.createElement('div');
  hudEl.className = 'usask-fps-hud';
  hudEl.innerHTML = `
    <div id="usask-fps-frost" class="usask-fps-frost"></div>
    <div id="usask-fps-ch" class="usask-fps-crosshair"></div>
    <div class="usask-fps-status">
      <div id="usask-zombie-stats">
        Wave <b id="usask-z-wave">1</b> · Left <b id="usask-z-left">0</b> · KO <b id="usask-z-ko">0</b> · Health <b id="usask-z-hp">100</b>
      </div>
      <div class="usask-fps-touch-hint">Drag the scene to aim</div>
      <div class="usask-fps-actions">
        <button type="button" id="usask-fps-exit">Exit game</button>
        <button type="button" id="usask-fps-sfx" aria-pressed="false">Mute</button>
      </div>
    </div>
    <div class="usask-fps-help">
      Click to look · <b>WASD</b> move · <b>Shift</b> sprint · <b>Space</b> jump · <b>1</b> snowball · <b>2</b> ray · <b>V</b> exit
    </div>
    <div class="usask-fps-touch">
      <div class="usask-fps-movement" role="group" aria-label="Movement">
        <button type="button" aria-label="Move forward" data-key="KeyW">↑</button>
        <button type="button" aria-label="Move left" data-key="KeyA">←</button>
        <button type="button" aria-label="Move back" data-key="KeyS">↓</button>
        <button type="button" aria-label="Move right" data-key="KeyD">→</button>
      </div>
      <div class="usask-fps-tools">
        <button type="button" id="usask-fps-tool">Switch to ray</button>
        <button type="button" id="usask-fps-jump">Jump</button>
        <button type="button" id="usask-fps-fire">Throw</button>
      </div>
    </div>
    <div id="usask-fps-gameover" class="usask-fps-modal" hidden>
      <div class="usask-fps-card" role="dialog" aria-modal="true" aria-labelledby="usask-fps-over-title">
        <h2 id="usask-fps-over-title">Frostbitten on campus!</h2>
        <p id="usask-fps-summary"></p>
        <button type="button" id="usask-fps-respawn">Restart</button>
        <button type="button" id="usask-fps-peace">Peaceful walk</button>
        <button type="button" id="usask-fps-over-exit">Exit game</button>
      </div>
    </div>
  `;
  document.body.appendChild(hudEl);

  const btnExit = hudEl.querySelector('#usask-fps-exit');
  const btnSfx = hudEl.querySelector('#usask-fps-sfx');
  const btnRestart = hudEl.querySelector('#usask-fps-respawn');
  const btnTool = hudEl.querySelector('#usask-fps-tool');
  const btnFire = hudEl.querySelector('#usask-fps-fire');
  const zStats = hudEl.querySelector('#usask-zombie-stats');
  const elWave = hudEl.querySelector('#usask-z-wave');
  const elLeft = hudEl.querySelector('#usask-z-left');
  const elKo = hudEl.querySelector('#usask-z-ko');
  const elHp = hudEl.querySelector('#usask-z-hp');
  const frostEl = hudEl.querySelector('#usask-fps-frost');
  const crosshairEl = hudEl.querySelector('#usask-fps-ch');
  const modalEl = hudEl.querySelector('#usask-fps-gameover');
  const summaryEl = hudEl.querySelector('#usask-fps-summary');

  function flashCrosshairHit() {
    crosshairEl.style.transform = 'translate(-50%, -50%) scale(1.35)';
    crosshairEl.style.borderColor = '#fde047';
    setTimeout(() => {
      crosshairEl.style.transform = 'translate(-50%, -50%) scale(1)';
      crosshairEl.style.borderColor = 'rgba(255,255,255,0.8)';
    }, 120);
  }

  function syncHud() {
    elWave.textContent = String(state.wave);
    elLeft.textContent = String(zombies.length);
    elKo.textContent = String(state.kills);
    elHp.textContent = String(state.hp);
    zStats.hidden = !state.zombiesActive;
  }

  // ---------------------------------------------------------------------------
  // 7. Enter / Exit FPS Mode (Clean OrbitControls & Shadow Restoration)
  // ---------------------------------------------------------------------------
  function setFpsMode(enabled) {
    if (state.fpsActive === enabled) return;
    state.fpsActive = enabled;

    if (enabled) {
      scene.updateMatrixWorld(true);

      // Snapshot current Orbit camera state
      savedCamera.position.copy(camera.position);
      savedCamera.quaternion.copy(camera.quaternion);
      savedCamera.fov = camera.fov;
      savedCamera.near = camera.near;
      savedCamera.far = camera.far;
      savedCamera.order = camera.rotation.order;

      if (controls) controls.enabled = false;

      resetPlayer();

      camera.rotation.order = 'YXZ';
      camera.near = Math.min(savedCamera.near, 0.08 * u);
      camera.fov = cfg.baseFov;
      camera.updateProjectionMatrix();

      if (vmGroup.parent !== camera) camera.add(vmGroup);
      if (!camera.parent) scene.add(camera);
      vmGroup.visible = true;

      // Save and tighten DirectionalLight shadow frustum around the player
      if (sunLight && sunLight.shadow && sunLight.shadow.camera) {
        const sc = sunLight.shadow.camera;
        savedShadow.found = true;
        savedShadow.positionOffset.copy(sunLight.position).sub(sunLight.target.position);
        savedShadow.targetPos.copy(sunLight.target.position);
        savedShadow.left = sc.left;
        savedShadow.right = sc.right;
        savedShadow.top = sc.top;
        savedShadow.bottom = sc.bottom;
        savedShadow.near = sc.near;
        savedShadow.far = sc.far;

        const span = 85 * u;
        sc.left = -span;
        sc.right = span;
        sc.top = span;
        sc.bottom = -span;
        sc.updateProjectionMatrix();
      }

      hudEl.classList.add('visible');
      elapsed = 0;
    } else {
      if (document.pointerLockElement === domCanvas && document.exitPointerLock) {
        try { document.exitPointerLock(); } catch (_) {}
      }
      setZombiesActive(false);
      vmGroup.visible = false;
      hudEl.classList.remove('visible');
      modalEl.hidden = true;
      clearInput();
      state.gameOver = false;

      // Restore Orbit camera & shadow frustum cleanly
      camera.rotation.order = savedCamera.order;
      camera.position.copy(savedCamera.position);
      camera.quaternion.copy(savedCamera.quaternion);
      camera.fov = savedCamera.fov;
      camera.near = savedCamera.near;
      camera.far = savedCamera.far;
      camera.updateProjectionMatrix();

      if (savedShadow.found && sunLight) {
        const sc = sunLight.shadow.camera;
        sunLight.target.position.copy(savedShadow.targetPos);
        sunLight.position.copy(savedShadow.targetPos).add(savedShadow.positionOffset);
        sunLight.target.updateMatrixWorld();
        sc.left = savedShadow.left;
        sc.right = savedShadow.right;
        sc.top = savedShadow.top;
        sc.bottom = savedShadow.bottom;
        sc.near = savedShadow.near;
        sc.far = savedShadow.far;
        sc.updateProjectionMatrix();
      }

      if (controls) {
        controls.enabled = true;
        if (controls.update) controls.update();
      }
    }
    onModeChange(enabled);
  }

  function resetPlayer() {
    player.pos.set(spawnPoint.x, terrainHeight(spawnPoint.x, spawnPoint.y), spawnPoint.y);
    player.vel.set(0, 0, 0);
    player.yaw = spawnHeading;
    player.pitch = 0;
    player.onGround = true;
    player.coyoteTimer = 0;
    player.eyeH = cfg.standingEyeHeight;
    player.recoil = 0;
    player.stepAccum = 0;
    camera.position.copy(player.pos);
    camera.position.y += player.eyeH;
    camera.rotation.set(0, player.yaw, 0, 'YXZ');
    camera.updateMatrixWorld();
  }

  function setZombiesActive(enabled) {
    state.zombiesActive = enabled;
    state.gameOver = false;
    state.waveCooldown = 0;
    modalEl.hidden = true;
    frostEl.style.opacity = '0';
    for (const effect of projectiles) removeEffect(effect.mesh);
    for (const effect of bursts) removeEffect(effect.mesh);
    for (const effect of tracers) removeEffect(effect.line);
    projectiles.length = bursts.length = tracers.length = 0;

    if (enabled) {
      state.hp = state.maxHp;
      state.kills = 0;
      spawnWave(1);
    } else {
      clearZombies();
      syncHud();
    }
  }

  function clearInput() {
    for (const code of Object.keys(keys)) delete keys[code];
    player.crouching = false;
    state.isZooming = false;
    dragLook.active = false;
    dragLook.pointerId = null;
  }

  function jump() {
    if (!state.fpsActive || state.gameOver || (!player.onGround && player.coyoteTimer <= 0)) return;
    player.vel.y = cfg.jumpSpeed;
    player.onGround = false;
    player.coyoteTimer = 0;
    playToneSweep(135, 245, 0.11, 'sine', 0.07);
  }

  function setTool(tool) {
    state.tool = tool;
    vmSnowball.visible = tool === 1;
    vmRaygun.visible = tool === 2;
    btnTool.textContent = tool === 1 ? 'Switch to ray' : 'Switch to snowball';
    btnFire.textContent = tool === 1 ? 'Throw' : 'Fire';
  }

  const stop = () => setFpsMode(false);
  btnExit.addEventListener('click', stop);
  hudEl.querySelector('#usask-fps-over-exit').addEventListener('click', stop);
  btnSfx.addEventListener('click', () => {
    state.audioMuted = !state.audioMuted;
    btnSfx.setAttribute('aria-pressed', String(state.audioMuted));
    btnSfx.textContent = state.audioMuted ? 'Unmute' : 'Mute';
  });
  btnRestart.addEventListener('click', () => {
    resetPlayer();
    setZombiesActive(true);
    domCanvas.focus();
  });
  hudEl.querySelector('#usask-fps-peace').addEventListener('click', () => {
    setZombiesActive(false);
    domCanvas.focus();
  });
  hudEl.querySelector('#usask-fps-jump').addEventListener('click', jump);
  btnFire.addEventListener('click', fireTool);
  btnTool.addEventListener('click', () => setTool(state.tool === 1 ? 2 : 1));

  for (const button of hudEl.querySelectorAll('[data-key]')) {
    const code = button.dataset.key;
    button.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (state.gameOver) return;
      button.setPointerCapture(e.pointerId);
      keys[code] = true;
      ensureAudio();
    });
    button.addEventListener('lostpointercapture', () => { keys[code] = false; });
  }

  // ---------------------------------------------------------------------------
  // 8. Input Listeners (Scoped to When FPS Mode Is Active)
  // ---------------------------------------------------------------------------
  window.addEventListener('keydown', (e) => {
    if (!state.fpsActive || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.code === 'KeyV') {
      stop();
      return;
    }
    if (state.gameOver) return;
    if (e.code.startsWith('Arrow') || e.code === 'Space') {
      if (e.code === 'Space' && e.target instanceof HTMLButtonElement) return;
      e.preventDefault();
    }
    keys[e.code] = true;

    if (e.code === 'Space') jump();
    if (e.code === 'Digit1') setTool(1);
    if (e.code === 'Digit2') setTool(2);
    if (e.code === 'KeyC') player.crouching = true;
    if (e.code === 'KeyF' && !e.repeat) fireTool();
  });

  window.addEventListener('keyup', (e) => {
    keys[e.code] = false;
    if (e.code === 'KeyC') player.crouching = false;
  });

  window.addEventListener('blur', clearInput);
  domCanvas.addEventListener('contextmenu', (e) => {
    if (state.fpsActive) e.preventDefault();
  });

  document.addEventListener('pointerlockchange', () => {
    state.pointerLocked = (document.pointerLockElement === domCanvas);
  });

  domCanvas.addEventListener('mousedown', (e) => {
    if (!state.fpsActive || state.gameOver) return;
    ensureAudio();
    if (e.button === 2) {
      state.isZooming = true;
      return;
    }
    if (e.button === 0) {
      if (state.pointerLocked) {
        fireTool();
      } else {
        dragLook.active = true;
        dragLook.lastX = e.clientX;
        dragLook.lastY = e.clientY;
        dragLook.moved = false;
        if (domCanvas.requestPointerLock) {
          try { domCanvas.requestPointerLock()?.catch(() => {}); } catch (_) {}
        }
      }
    }
  });

  function look(dx, dy, sensitivity) {
    player.yaw -= dx * sensitivity;
    player.pitch = Math.max(-Math.PI * 0.47, Math.min(Math.PI * 0.47, player.pitch - dy * sensitivity));
  }

  domCanvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || !state.fpsActive || state.gameOver || dragLook.pointerId != null) return;
    e.preventDefault();
    domCanvas.setPointerCapture(e.pointerId);
    dragLook.pointerId = e.pointerId;
    dragLook.lastX = e.clientX;
    dragLook.lastY = e.clientY;
  });
  domCanvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== dragLook.pointerId || !state.fpsActive || state.gameOver) return;
    look(e.clientX - dragLook.lastX, e.clientY - dragLook.lastY, 0.006 * cfg.mouseSensitivity);
    dragLook.lastX = e.clientX;
    dragLook.lastY = e.clientY;
  });
  domCanvas.addEventListener('lostpointercapture', (e) => {
    if (e.pointerId === dragLook.pointerId) dragLook.pointerId = null;
  });

  window.addEventListener('mousemove', (e) => {
    if (!state.fpsActive || state.gameOver) return;
    const sens = 0.0022 * cfg.mouseSensitivity * (state.isZooming ? 0.45 : 1.0);
    if (state.pointerLocked) {
      look(e.movementX || 0, e.movementY || 0, sens);
    } else if (dragLook.active) {
      const dx = e.clientX - dragLook.lastX;
      const dy = e.clientY - dragLook.lastY;
      if (Math.abs(dx) + Math.abs(dy) > 4) dragLook.moved = true;
      dragLook.lastX = e.clientX;
      dragLook.lastY = e.clientY;
      look(dx, dy, sens * 1.4);
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (!state.fpsActive) return;
    if (e.button === 2) state.isZooming = false;
    if (e.button === 0 && dragLook.active) {
      const quickClick = !dragLook.moved && !state.pointerLocked;
      dragLook.active = false;
      if (quickClick) fireTool();
    }
  });

  // ---------------------------------------------------------------------------
  // 9. Frame Update Step (Call inside `animate()`)
  // ---------------------------------------------------------------------------
  function update(frameDt) {
    if (!state.fpsActive) return false;

    const dt = Math.min(frameDt, 0.05);
    elapsed += dt;

    // 1. Update Snowball Projectiles
    const allTargets = zombieHitMeshes.concat(worldMeshes);
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const pr = projectiles[i];
      pr.life -= dt;
      const prev = pr.mesh.position.clone();
      pr.vel.y -= cfg.gravity * dt;
      pr.mesh.position.addScaledVector(pr.vel, dt);

      const step = pr.mesh.position.clone().sub(prev);
      const dist = step.length();
      let hit = false;
      if (dist > 1e-4) {
        shootRay.set(prev, step.normalize());
        shootRay.far = dist + 0.12 * u;
        const hits = shootRay.intersectObjects(allTargets, false);
        if (hits.length > 0) {
          const h = hits[0];
          spawnBurst(h.point, 0xf8fbff, 11);
          playNoiseBurst(950, 0.8, 0.08, 0.07, 'lowpass');
          if (h.object.userData && h.object.userData.zombieObj) {
            const knock = pr.vel.clone().setY(0).normalize();
            damageZombie(h.object.userData.zombieObj, 1.35, knock, h.point, !!h.object.userData.isHead);
          }
          hit = true;
        }
      }
      if (!hit && pr.mesh.position.y <= terrainHeight(pr.mesh.position.x, pr.mesh.position.z)) {
        spawnBurst(pr.mesh.position, 0xf8fbff, 11);
        hit = true;
      }
      if (hit || pr.life <= 0) {
        removeEffect(pr.mesh);
        projectiles.splice(i, 1);
      }
    }

    // 2. Update Bursts & Tracers
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.life -= dt;
      b.vel.y -= 12 * u * dt;
      b.mesh.position.addScaledVector(b.vel, dt);
      b.mesh.scale.setScalar(Math.max(0.01, b.life * 2));
      if (b.life <= 0) {
        removeEffect(b.mesh);
        bursts.splice(i, 1);
      }
    }
    for (let i = tracers.length - 1; i >= 0; i--) {
      const t = tracers[i];
      t.life -= dt;
      t.line.material.opacity = Math.max(0, t.life / 0.18);
      if (t.life <= 0) {
        removeEffect(t.line);
        tracers.splice(i, 1);
      }
    }

    // 3. Update Snowman Zombies Horde
    if (state.zombiesActive && !state.gameOver) {
      if (state.waveCooldown > 0) {
        state.waveCooldown -= dt;
        if (state.waveCooldown <= 0) spawnWave(state.wave + 1);
      }

      for (let i = 0; i < zombies.length; i++) {
        const z = zombies[i];
        if (z.flashTimer > 0) {
          z.flashTimer -= dt;
          if (z.flashTimer <= 0) {
            z.bottom.material = zMats.snow;
            z.torso.material = zMats.snow;
            z.head.material = zMats.snow;
          }
        }
        if (z.attackCooldown > 0) z.attackCooldown -= dt;

        const zPhase = elapsed * 5.2 + z.phase;
        z.rig.rotation.z = Math.sin(zPhase) * 0.09;
        z.armL.rotation.x = Math.sin(zPhase * 1.1) * 0.22;
        z.armR.rotation.x = -Math.sin(zPhase * 1.1) * 0.22;

        const dx = player.pos.x - z.root.position.x;
        const dz = player.pos.z - z.root.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.01 * u) z.root.rotation.y = Math.atan2(dx, dz);

        const dirX = dist > 0.01 * u ? dx / dist : 0;
        const dirZ = dist > 0.01 * u ? dz / dist : 0;

        let sepX = 0;
        let sepZ = 0;
        for (let j = 0; j < zombies.length; j++) {
          if (i === j) continue;
          const oz = zombies[j];
          const sdx = z.root.position.x - oz.root.position.x;
          const sdz = z.root.position.z - oz.root.position.z;
          const sd = Math.hypot(sdx, sdz);
          const minSep = 1.45 * u;
          if (sd > 1e-4 && sd < minSep) {
            sepX += (sdx / sd) * (minSep - sd) * 2.5;
            sepZ += (sdz / sd) * (minSep - sd) * 2.5;
          }
        }

        z.velX *= Math.max(0, 1 - dt * 7);
        z.velZ *= Math.max(0, 1 - dt * 7);
        const chase = dist > 1.25 * z.scale ? 1 : 0;

        const nextX = z.root.position.x + (dirX * z.speed * chase + sepX + z.velX) * dt;
        const nextZ = z.root.position.z + (dirZ * z.speed * chase + sepZ + z.velZ) * dt;

        // Forward ray check so zombies slide around campus buildings
        const moveVec = new THREE.Vector3(nextX - z.root.position.x, 0, nextZ - z.root.position.z);
        const moveLen = moveVec.length();
        if (moveLen > 1e-5) {
          horizRay.set(
            new THREE.Vector3(z.root.position.x, z.root.position.y + 0.9 * z.scale, z.root.position.z),
            moveVec.clone().normalize()
          );
          horizRay.far = moveLen + 0.55 * z.scale;
          const bHits = horizRay.intersectObjects(worldMeshes, false);
          if (bHits.length === 0) {
            z.root.position.x = nextX;
            z.root.position.z = nextZ;
          }
        }

        const hop = chase * Math.abs(Math.sin(zPhase)) * 0.11 * u;
        z.root.position.y = sampleGroundY(z.root.position.x, z.root.position.z, z.root.position.y + 4 * u) + hop;

        if (dist <= 1.55 * z.scale && Math.abs(player.pos.y - z.root.position.y) < 2.2 * u && z.attackCooldown <= 0) {
          z.attackCooldown = 1.05;
          state.hp = Math.max(0, state.hp - (z.isBoss ? 22 : 12));
          syncHud();
          frostEl.style.opacity = '1';
          setTimeout(() => { frostEl.style.opacity = '0'; }, 200);
          playToneSweep(190, 75, 0.22, 'square', 0.08);
          player.vel.x += dirX * 5.5 * u;
          player.vel.z += dirZ * 5.5 * u;

          if (state.hp <= 0) {
            state.gameOver = true;
            if (document.pointerLockElement === domCanvas && document.exitPointerLock) {
              try { document.exitPointerLock(); } catch (_) {}
            }
            summaryEl.textContent = `Survived to Wave ${state.wave} and shattered ${state.kills} shambling snowmen.`;
            clearInput();
            modalEl.hidden = false;
            btnRestart.focus();
            break;
          }
        }
      }
    }

    // 4. Update Player Physics & Camera
    if (!state.gameOver) {
      const turn = (keys.KeyQ || keys.ArrowLeft ? 1 : 0) - (keys.KeyE || keys.ArrowRight ? 1 : 0);
      if (turn !== 0) player.yaw += turn * 1.85 * dt * cfg.mouseSensitivity;

      const fwdIn = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
      const rightIn = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
      const sprinting = !!(keys.ShiftLeft || keys.ShiftRight) && !player.crouching && fwdIn > 0;
      const spd = cfg.walkSpeed * (sprinting ? cfg.sprintMultiplier : 1) * (player.crouching ? 0.55 : 1);

      const fx = -Math.sin(player.yaw);
      const fz = -Math.cos(player.yaw);
      const rx = Math.cos(player.yaw);
      const rz = -Math.sin(player.yaw);

      let wx = fx * fwdIn + rx * rightIn;
      let wz = fz * fwdIn + rz * rightIn;
      const wLen = Math.hypot(wx, wz);
      if (wLen > 1) { wx /= wLen; wz /= wLen; }

      const accel = player.onGround ? 14.0 : 4.2;
      player.vel.x += (wx * spd - player.vel.x) * Math.min(1, accel * dt);
      player.vel.z += (wz * spd - player.vel.z) * Math.min(1, accel * dt);

      if (!player.onGround) player.coyoteTimer = Math.max(0, player.coyoteTimer - dt);
      player.vel.y -= cfg.gravity * dt;

      player.pos.addScaledVector(player.vel, dt);
      resolvePlayerWorldCollision();

      const targetEye = player.crouching ? cfg.crouchEyeHeight : cfg.standingEyeHeight;
      player.eyeH += (targetEye - player.eyeH) * Math.min(1, dt * 12);

      const hSpd = Math.hypot(player.vel.x, player.vel.z);
      let bobY = 0;
      if (player.onGround && hSpd > 0.45 * u) {
        player.bobPhase += dt * (sprinting ? 12.5 : 8.8);
        bobY = Math.sin(player.bobPhase) * 0.036 * u;
        player.stepAccum += hSpd * dt;
        if (player.stepAccum >= (sprinting ? 2.45 : 1.95) * u) {
          player.stepAccum = 0;
          playNoiseBurst(1400, 1.8, 0.08, sprinting ? 0.08 : 0.048);
        }
      }

      camera.position.set(player.pos.x, player.pos.y + player.eyeH + bobY, player.pos.z);
      camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');

      const portraitFov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(Math.PI / 8) / camera.aspect));
      const baseFov = Math.max(cfg.baseFov, Math.min(92, portraitFov));
      const wantFov = state.isZooming ? 34 : (baseFov + (sprinting ? 5 : 0));
      if (Math.abs(camera.fov - wantFov) > 0.1) {
        camera.fov += (wantFov - camera.fov) * Math.min(1, dt * 11);
        camera.updateProjectionMatrix();
      }

      player.recoil = Math.max(0, player.recoil - dt * 6.5);
      const viewmodelX = (Math.min(1, camera.aspect) - 1) * 0.25 * u;
      vmGroup.position.set(viewmodelX, bobY * 0.5, player.recoil * 0.1 * u);

      if (savedShadow.found && sunLight) {
        sunLight.target.position.set(player.pos.x, player.pos.y, player.pos.z);
        sunLight.position.copy(sunLight.target.position).add(savedShadow.positionOffset);
        sunLight.target.updateMatrixWorld();
      }
    }

    return true;
  }

  return {
    update,
    start() {
      if (state.fpsActive) return;
      clearInput();
      setTool(1);
      setFpsMode(true);
      setZombiesActive(true);
    },
    stop,
    isActive: () => state.fpsActive
  };
}
