import * as THREE from "three";

const WORLD_SIZE = 500;
const TERRAIN_SEGMENTS = 220;
const CITY_BLOCK_COUNT = 5;
const CITY_BLOCK_PITCH = 90;
const CITY_BLOCK_OUTER_SIZE = 70;
const CITY_LAWN_SIZE = 58;
const CITY_SIDEWALK_HEIGHT = 0.14;
const CITY_LAWN_HEIGHT = 0.18;
const CITY_BUILDING_EDGE_OFFSET = 4;
const CITY_LAMP_OFFSET = 26;
const GRASS_PATCH_SPACING = 3.1;
const GRASS_JITTER = 3.4;
const GRASS_PATCH_DENSITY = 0.985;
const GRASS_MAX_STEEPNESS = 1.72;
const GRASS_CHUNK_SIZE = 32;
const GRASS_RENDER_DISTANCE = 82;
const GRASS_CLUSTER_RADIUS = 1.18;
const TREE_PATCH_SPACING = 10;
const TREE_JITTER = 7.2;
const TREE_PATCH_DENSITY = 0.92;
const TREE_MAX_STEEPNESS = 1.08;
const TREE_CHUNK_SIZE = 40;
const TREE_RENDER_DISTANCE = 172;
const WATER_LEVEL = -4.4;
const WATER_SURFACE_Y = WATER_LEVEL + 0.34;
const BRIDGE_CENTER_X = 0;
const BRIDGE_CENTER_Z = 0;
const BRIDGE_DECK_Y = WATER_SURFACE_Y + 1.5;
const BRIDGE_LENGTH = 74;
const BRIDGE_WIDTH = 8;
const BRIDGE_MARGIN = 1.2;
const FOREST_HOUSE_X = -96;
const FOREST_HOUSE_Z = 92;
const FOREST_HOUSE_CLEAR_RADIUS = 20;
const PLAYER_HEIGHT = 1.55;
const AVATAR_BALL_RADIUS = 0.75;
const AVATAR_LABEL_Y = 1.15;
const GROUND_CONTACT_VISUAL_BIAS = 0.03;
const LABEL_PIXELS_TO_WORLD_X = 1.9 / 384;
const LABEL_PIXELS_TO_WORLD_Y = 0.48 / 96;
const AVATAR_PATTERNS = new Set(["stripes", "checker"]);
const DEFAULT_AVATAR_COLOR = "#3c74d4";
const DEFAULT_AVATAR_PATTERN = "stripes";
const MAX_PITCH = THREE.MathUtils.degToRad(75);
const FACE_PITCH_UP_BIAS = THREE.MathUtils.degToRad(4);
const LOOK_AHEAD_DISTANCE = 16.0;
const INPUT_SEND_HZ = 20;
const INPUT_SEND_DT = 1 / INPUT_SEND_HZ;
const INTERPOLATION_BACK_TICKS = 2;
const INPUT_BUTTON_JUMP = 1 << 0;
const INPUT_BUTTON_FORWARD = 1 << 1;
const INPUT_BUTTON_BACKWARD = 1 << 2;
const INPUT_BUTTON_LEFT = 1 << 3;
const INPUT_BUTTON_RIGHT = 1 << 4;
const INPUT_BUTTON_BOOST = 1 << 5;
const BASE_FOV = 75;
const BOOST_FOV = 90;
const DEBUG_NET = new URLSearchParams(window.location.search).get("debugNet") === "1";
const WS_PORT = parsePort(import.meta.env.VITE_WS_PORT, 9004);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9dc7df);
scene.fog = new THREE.FogExp2(0xa9cfe0, 0.0023);

const camera = new THREE.PerspectiveCamera(
  BASE_FOV,
  window.innerWidth / window.innerHeight,
  0.1,
  1000,
);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const ambient = new THREE.HemisphereLight(0xc8ffd7, 0x21311b, 0.95);
scene.add(ambient);

const sun = new THREE.DirectionalLight(0xfff1b0, 1.35);
sun.position.set(92, 190, 64);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -150;
sun.shadow.camera.right = 150;
sun.shadow.camera.top = 150;
sun.shadow.camera.bottom = -150;
scene.add(sun);

const bounce = new THREE.DirectionalLight(0x72c88f, 0.48);
bounce.position.set(-120, 80, -130);
scene.add(bounce);

const terrainGeometry = new THREE.PlaneGeometry(
  WORLD_SIZE,
  WORLD_SIZE,
  TERRAIN_SEGMENTS,
  TERRAIN_SEGMENTS,
);
terrainGeometry.rotateX(-Math.PI / 2);

const terrainPosition = terrainGeometry.attributes.position;
for (let i = 0; i < terrainPosition.count; i += 1) {
  const x = terrainPosition.getX(i);
  const z = terrainPosition.getZ(i);
  terrainPosition.setY(i, terrainHeight(x, z));
}
terrainGeometry.computeVertexNormals();
const terrainDetailTexture = createTerrainDetailTexture(renderer);

const terrainMaterial = new THREE.MeshStandardMaterial({
  color: 0x6b8f54,
  map: terrainDetailTexture,
  bumpMap: terrainDetailTexture,
  bumpScale: 0.16,
  roughness: 0.94,
  metalness: 0.02,
});

const terrain = new THREE.Mesh(terrainGeometry, terrainMaterial);
terrain.receiveShadow = true;
scene.add(terrain);
const citySystem = createCity();
scene.add(citySystem.root);
const grassSystem = { chunks: [] };
const forestSystem = { chunks: [] };

const skyDome = new THREE.Mesh(
  new THREE.SphereGeometry(900, 32, 16),
  new THREE.MeshBasicMaterial({
    color: 0xc7e0ef,
    side: THREE.BackSide,
  }),
);
scene.add(skyDome);

const keys = {
  forward: false,
  backward: false,
  left: false,
  right: false,
  boost: false,
};

const player = {
  position: new THREE.Vector3(0, PLAYER_HEIGHT + terrainHeight(0, 0), 0),
  courseYaw: 0,
  pitch: 0,
};

const audio = {
  context: null,
};

const net = {
  socket: null,
  connected: false,
  connecting: false,
  nickname: "pilot",
  avatarColor: DEFAULT_AVATAR_COLOR,
  avatarPattern: DEFAULT_AVATAR_PATTERN,
  playerId: null,
  tickRate: INPUT_SEND_HZ,
  interpolationDelayMs: (INTERPOLATION_BACK_TICKS / INPUT_SEND_HZ) * 1000,
  inputSeq: 0,
  inputAccumulator: 0,
  jumpQueued: false,
  playersById: new Map(),
  samplesByPlayerId: new Map(),
  playerAvatarsById: new Map(),
  latestServerTick: 0,
  lastStateAtMs: 0,
  sentInputs: 0,
  recvStates: 0,
  lastDebugLogAtMs: 0,
  reconnectTimer: null,
  restartExpectedUntilMs: 0,
  reconnectEnabled: false,
};

const cameraTarget = new THREE.Vector3();
const lookDirection = new THREE.Vector3();
const rollDelta = new THREE.Vector3();
const rollAxis = new THREE.Vector3();
const rollQuat = new THREE.Quaternion();
let dragLookActive = false;
let hasEverCapturedPointer = false;

const help = document.getElementById("help");
const helpTitle = document.getElementById("help-title");
const helpText = document.getElementById("help-text");
const devOverlay = document.getElementById("dev-overlay");
const devOverlayTitle = document.getElementById("dev-overlay-title");
const devOverlayText = document.getElementById("dev-overlay-text");
const nickInput = document.getElementById("nick-input");
const connectButton = document.getElementById("connect-btn");
const colorInput = document.getElementById("color-input");
const patternSelect = document.getElementById("pattern-select");
const avatarPreviewCanvas = document.getElementById("avatar-preview-canvas");
const CLIENT_UPDATE_OVERLAY_DEBOUNCE_MS = 160;

const onKey = (pressed) => (event) => {
  switch (event.code) {
    case "KeyW":
      keys.forward = pressed;
      break;
    case "KeyS":
      keys.backward = pressed;
      break;
    case "KeyA":
      keys.left = pressed;
      break;
    case "KeyD":
      keys.right = pressed;
      break;
    case "KeyQ":
      keys.boost = pressed;
      break;
    case "Space":
      if (pressed) net.jumpQueued = true;
      break;
    case "KeyL":
      if (pressed) togglePointerLock();
      break;
    default:
      break;
  }
};

document.addEventListener("keydown", onKey(true));
document.addEventListener("keyup", onKey(false));

function lockPointer() {
  if (!net.connected) {
    return;
  }
  ensureAudioContext();
  renderer.domElement.requestPointerLock();
}

function unlockPointer() {
  if (document.pointerLockElement === renderer.domElement) {
    document.exitPointerLock();
  }
}

function togglePointerLock() {
  if (document.pointerLockElement === renderer.domElement) {
    unlockPointer();
  } else {
    lockPointer();
  }
}

help.addEventListener("click", lockPointer);
if (connectButton) {
  connectButton.addEventListener("click", startConnectFromUi);
}
if (nickInput) {
  nickInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      startConnectFromUi();
    }
  });
}
if (colorInput) {
  colorInput.addEventListener("input", onAvatarOptionsChanged);
}
if (patternSelect) {
  patternSelect.addEventListener("change", onAvatarOptionsChanged);
}

document.addEventListener("pointerlockchange", () => {
  const locked = document.pointerLockElement === renderer.domElement;
  if (locked) {
    hasEverCapturedPointer = true;
    document.body.classList.add("playing");
    document.body.classList.remove("mouse-free");
    setHelpStatus("Mouse captured. Press Esc or L to release.", "Playing");
    return;
  }

  document.body.classList.remove("playing");
  if (hasEverCapturedPointer) {
    document.body.classList.add("mouse-free");
    setHelpStatus("Mouse released. Click panel or press L to capture again.", "Mouse Free");
  }
});

document.addEventListener("mousemove", (event) => {
  const pointerLocked = document.pointerLockElement === renderer.domElement;
  if (!pointerLocked && !dragLookActive) return;

  const sensitivity = 0.0022;
  player.courseYaw += event.movementX * sensitivity;
  player.pitch -= event.movementY * sensitivity;
  player.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, player.pitch));
});

renderer.domElement.addEventListener("mousedown", (event) => {
  if (event.button === 0 && document.pointerLockElement !== renderer.domElement) {
    dragLookActive = true;
  }
});

window.addEventListener("mouseup", () => {
  dragLookActive = false;
});

window.addEventListener("blur", () => {
  keys.forward = false;
  keys.backward = false;
  keys.left = false;
  keys.right = false;
  keys.boost = false;
  dragLookActive = false;
  net.jumpQueued = false;
});

const clock = new THREE.Clock();
initConnectUi();
initDevNotifications();

function animate() {
  requestAnimationFrame(animate);

  const dt = Math.min(clock.getDelta(), 0.05);
  sendInputTicks(dt);
  syncLocalPlayerFromServer();
  syncRenderedPlayersFromServer();
  updateNetDebug();

  lookDirection.set(
    Math.sin(player.courseYaw) * Math.cos(player.pitch),
    Math.sin(player.pitch),
    -Math.cos(player.courseYaw) * Math.cos(player.pitch),
  );
  camera.position.copy(player.position);
  cameraTarget.copy(camera.position).addScaledVector(lookDirection, LOOK_AHEAD_DISTANCE);
  camera.lookAt(cameraTarget);
  updateBoostFov(dt);
  updateGrassVisibility(player.position);
  updateForestVisibility(player.position);

  renderer.render(scene, camera);
}

animate();

function connectToServer() {
  clearReconnectTimer();
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  const host = window.location.hostname || "127.0.0.1";
  const url = `${protocol}://${host}:${WS_PORT}`;

  setHelpStatus(`Connecting as ${net.nickname} to ${url}...`, "Connecting");
  net.connecting = true;
  updateConnectUi();
  const socket = new WebSocket(url);
  net.socket = socket;

  socket.addEventListener("open", () => {
    net.connected = true;
    net.connecting = false;
    net.reconnectEnabled = true;
    net.restartExpectedUntilMs = 0;
    updateConnectUi();
    socket.send(
      JSON.stringify({
        type: "hello",
        name: net.nickname,
        avatar: {
          color: net.avatarColor,
          pattern: net.avatarPattern,
        },
      }),
    );
    hideDevOverlay();
    setHelpStatus("Connected. Click panel or press L to capture mouse.", "Connected");
  });

  socket.addEventListener("message", (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    onServerMessage(message);
  });

  socket.addEventListener("close", () => {
    const reconnectExpected = isReconnectExpected();
    net.connected = false;
    net.connecting = false;
    net.playerId = null;
    net.playersById.clear();
    net.samplesByPlayerId.clear();
    for (const playerId of net.playerAvatarsById.keys()) {
      removePlayerAvatar(playerId);
    }
    document.body.classList.remove("connected");
    document.body.classList.remove("playing");
    updateConnectUi();
    if (reconnectExpected && net.reconnectEnabled) {
      showDevOverlay("Server Restarting", "Server update in progress. Reconnecting soon.");
      scheduleReconnect(Math.max(250, net.restartExpectedUntilMs - performance.now()));
      setHelpStatus("Server restart in progress. Reconnecting soon.", "Reconnecting");
      return;
    }
    setHelpStatus("Disconnected from server.", "Disconnected");
  });

  socket.addEventListener("error", () => {
    net.connecting = false;
    updateConnectUi();
    if (!isReconnectExpected()) {
      setHelpStatus(`Connection error. Ensure server is running on port ${WS_PORT}.`, "Connection Error");
    }
  });
}

function onServerMessage(message) {
  if (!message || typeof message !== "object") {
    return;
  }

  if (message.type === "welcome") {
    net.playerId = message.playerId;
    if (typeof message.tickRate === "number" && Number.isFinite(message.tickRate) && message.tickRate > 0) {
      net.tickRate = message.tickRate;
      net.interpolationDelayMs = (INTERPOLATION_BACK_TICKS / net.tickRate) * 1000;
    }
    net.playersById.clear();
    net.samplesByPlayerId.clear();
    for (const playerId of net.playerAvatarsById.keys()) {
      removePlayerAvatar(playerId);
    }

    const snapshotPlayers = Array.isArray(message.snapshot?.players) ? message.snapshot.players : [];
    applyServerPlayerStates(snapshotPlayers, message.snapshot?.tick, { replaceAll: true });
    return;
  }

  if (message.type === "spawn") {
    if (message.state && typeof message.state.playerId === "string") {
      applyServerPlayerStates([message.state], message.tick);
    }
    return;
  }

  if (message.type === "despawn" && typeof message.playerId === "string") {
    net.playersById.delete(message.playerId);
    net.samplesByPlayerId.delete(message.playerId);
    removePlayerAvatar(message.playerId);
    return;
  }

  if (message.type === "snapshot") {
    const nextPlayers = Array.isArray(message.players) ? message.players : [];
    applyServerPlayerStates(nextPlayers, message.tick, { replaceAll: true });
    return;
  }

  if (message.type === "delta") {
    const nextPlayers = Array.isArray(message.players) ? message.players : [];
    applyServerPlayerStates(nextPlayers, message.tick);
    return;
  }

  if (message.type === "state") {
    const nextPlayers = Array.isArray(message.players) ? message.players : [];
    applyServerPlayerStates(nextPlayers, message.tick);
    return;
  }

  if (message.type === "collisions") {
    handleCollisionAudio(message.collisions);
    return;
  }

  if (message.type === "serverRestarting") {
    const delayMs = Number(message.delayMs);
    net.restartExpectedUntilMs = performance.now() + (Number.isFinite(delayMs) ? Math.max(250, delayMs) : 1400);
    showDevOverlay("Server Restarting", message.message || "Server update in progress. Reconnecting soon.");
  }
}

function applyServerPlayerStates(playerStates, tick, options = {}) {
  const replaceAll = options.replaceAll === true;
  const now = performance.now();

  if (replaceAll) {
    net.playersById.clear();
  }

  for (const state of playerStates) {
    if (!state || typeof state.playerId !== "string") {
      continue;
    }
    net.playersById.set(state.playerId, state);
    pushSample(state.playerId, state, tick, now);
  }

  if (typeof tick === "number" && Number.isFinite(tick)) {
    net.latestServerTick = Math.max(net.latestServerTick, tick);
  }

  if (replaceAll) {
    for (const playerId of net.samplesByPlayerId.keys()) {
      if (!net.playersById.has(playerId)) {
        net.samplesByPlayerId.delete(playerId);
      }
    }
    for (const playerId of net.playerAvatarsById.keys()) {
      if (!net.playersById.has(playerId)) {
        removePlayerAvatar(playerId);
      }
    }
  }

  net.lastStateAtMs = now;
  net.recvStates += 1;
}

function pushSample(playerId, state, tick, nowMs) {
  const position = state?.position;
  if (!position) {
    return;
  }

  const sample = {
    tick: Number.isFinite(tick) ? tick : net.latestServerTick,
    atMs: nowMs,
    x: Number(position.x) || 0,
    y: Number(position.y) || 0,
    z: Number(position.z) || 0,
  };

  let samples = net.samplesByPlayerId.get(playerId);
  if (!samples) {
    samples = [];
    net.samplesByPlayerId.set(playerId, samples);
  }

  const last = samples[samples.length - 1];
  if (last && last.tick === sample.tick) {
    samples[samples.length - 1] = sample;
  } else {
    samples.push(sample);
  }

  if (samples.length > 40) {
    samples.splice(0, samples.length - 40);
  }
}

function sendInputTicks(frameDt) {
  if (!net.connected || !net.socket || net.socket.readyState !== WebSocket.OPEN) {
    return;
  }

  net.inputAccumulator += frameDt;
  while (net.inputAccumulator >= INPUT_SEND_DT) {
    net.inputAccumulator -= INPUT_SEND_DT;
    const buttonsBitmask = buildButtonsBitmask();
    net.inputSeq += 1;
    net.socket.send(
      JSON.stringify({
        type: "input",
        seq: net.inputSeq,
        buttonsBitmask,
        yaw: player.courseYaw,
        pitch: player.pitch,
      }),
    );
    net.sentInputs += 1;
    net.jumpQueued = false;
  }
}

function buildButtonsBitmask() {
  let mask = 0;
  if (net.jumpQueued) mask |= INPUT_BUTTON_JUMP;
  if (keys.forward) mask |= INPUT_BUTTON_FORWARD;
  if (keys.backward) mask |= INPUT_BUTTON_BACKWARD;
  if (keys.left) mask |= INPUT_BUTTON_LEFT;
  if (keys.right) mask |= INPUT_BUTTON_RIGHT;
  if (keys.boost) mask |= INPUT_BUTTON_BOOST;
  return mask;
}

function updateBoostFov(dt) {
  const localState = net.playerId ? net.playersById.get(net.playerId) : null;
  const boosting = localState?.boostActive === true;
  const targetFov = boosting ? BOOST_FOV : BASE_FOV;
  camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-dt * 10));
  camera.updateProjectionMatrix();
}

function syncLocalPlayerFromServer() {
  if (!net.playerId) {
    return;
  }
  const authoritative = net.playersById.get(net.playerId);
  const sample = sampleInterpolatedPosition(net.playerId);
  if (!sample && !authoritative?.position) {
    if (DEBUG_NET && net.connected) {
      const now = performance.now();
      if (net.lastStateAtMs > 0 && now - net.lastStateAtMs > 2000) {
        setHelpStatus("Connected, but no fresh state updates from server (>2s).");
      }
    }
    return;
  }

  const x = sample ? sample.x : Number(authoritative.position.x) || 0;
  const z = sample ? sample.z : Number(authoritative.position.z) || 0;
  const y = sample ? sample.y : Number(authoritative.position.y) || 0;
  const terrainY = terrainBaseForSphereAt(x, z, AVATAR_BALL_RADIUS);
  const worldY = terrainY + resolveSurfaceOffsetY(x, z, y);
  player.position.set(x, worldY + PLAYER_HEIGHT, z);
}

function syncRenderedPlayersFromServer() {
  for (const [playerId, state] of net.playersById) {
    if (playerId === net.playerId) {
      continue;
    }

    const sample = sampleInterpolatedPosition(playerId);
    const position = sample ?? state?.position;
    if (!position) {
      continue;
    }

    const x = Number(position.x) || 0;
    const y = Number(position.y) || 0;
    const z = Number(position.z) || 0;
    const terrainY = terrainBaseForSphereAt(x, z, AVATAR_BALL_RADIUS);
    const worldY = terrainY + resolveSurfaceOffsetY(x, z, y);
    const avatar = getOrCreatePlayerAvatar(playerId);
    avatar.root.position.set(x, worldY + AVATAR_BALL_RADIUS, z);
    updateAvatarRolling(avatar);
    const yaw = Number(state?.yaw) || 0;
    const pitch = Number(state?.pitch) || 0;
    avatar.face.rotation.set(
      THREE.MathUtils.clamp(pitch, -MAX_PITCH, MAX_PITCH) + FACE_PITCH_UP_BIAS,
      -yaw,
      0,
      "YXZ",
    );
    applyAvatarAppearance(avatar, state?.avatar);
    updateAvatarLabel(avatar, state?.name);
  }
}

function getOrCreatePlayerAvatar(playerId) {
  const existing = net.playerAvatarsById.get(playerId);
  if (existing) {
    return existing;
  }

  const root = new THREE.Group();
  const ball = new THREE.Group();
  root.add(ball);

  const bodyGeometry = new THREE.SphereGeometry(AVATAR_BALL_RADIUS, 28, 22);
  const bodyMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.08,
  });
  const body = new THREE.Mesh(bodyGeometry, bodyMaterial);
  body.castShadow = true;
  ball.add(body);

  const face = new THREE.Group();
  root.add(face);

  const eyeGeometry = new THREE.SphereGeometry(0.1, 16, 14);
  const eyeMaterial = new THREE.MeshStandardMaterial({
    color: 0xf6fbff,
    emissive: 0x93cfff,
    emissiveIntensity: 0.65,
    roughness: 0.18,
    metalness: 0.02,
  });
  const leftEye = new THREE.Mesh(eyeGeometry, eyeMaterial);
  leftEye.position.set(-0.23, 0.13, -AVATAR_BALL_RADIUS + 0.03);
  const rightEye = leftEye.clone();
  rightEye.position.x = 0.23;
  face.add(leftEye, rightEye);

  const mouthGeometry = new THREE.BoxGeometry(0.34, 0.07, 0.028);
  const mouthMaterial = new THREE.MeshStandardMaterial({ color: 0xc77b82, roughness: 0.28, metalness: 0.02 });
  const mouth = new THREE.Mesh(mouthGeometry, mouthMaterial);
  mouth.position.set(0, -0.2, -AVATAR_BALL_RADIUS + 0.043);
  mouth.rotation.z = 0.05;
  face.add(mouth);

  const toothGeometry = new THREE.BoxGeometry(0.05, 0.07, 0.025);
  const toothMaterial = new THREE.MeshStandardMaterial({ color: 0xf8fbff, roughness: 0.2, metalness: 0.01 });
  const leftTooth = new THREE.Mesh(toothGeometry, toothMaterial);
  leftTooth.position.set(-0.07, -0.19, -AVATAR_BALL_RADIUS + 0.052);
  leftTooth.rotation.z = 0.1;
  const midTooth = leftTooth.clone();
  midTooth.position.x = 0;
  midTooth.rotation.z = 0;
  const rightTooth = leftTooth.clone();
  rightTooth.position.x = 0.07;
  rightTooth.rotation.z = -0.1;
  face.add(leftTooth, midTooth, rightTooth);

  const browGeometry = new THREE.BoxGeometry(0.2, 0.03, 0.03);
  const browMaterial = new THREE.MeshStandardMaterial({ color: 0x101010, roughness: 0.45, metalness: 0.02 });
  const leftBrow = new THREE.Mesh(browGeometry, browMaterial);
  leftBrow.position.set(-0.23, 0.27, -AVATAR_BALL_RADIUS + 0.045);
  leftBrow.rotation.z = -0.55;
  const rightBrow = leftBrow.clone();
  rightBrow.position.x = 0.23;
  rightBrow.rotation.z = 0.55;
  face.add(leftBrow, rightBrow);

  const label = createAvatarLabelSprite();
  label.position.set(0, AVATAR_LABEL_Y, 0);
  root.add(label);

  scene.add(root);
  const avatar = {
    root,
    ball,
    face,
    bodyMaterial,
    label,
    labelTexture: label.material.map,
    labelCanvas: label.userData.labelCanvas,
    labelCtx: label.userData.labelCtx,
    labelName: "",
    appearanceKey: "",
    bodyPatternTexture: null,
    rollingReady: false,
  };
  net.playerAvatarsById.set(playerId, avatar);
  return avatar;
}

function updateAvatarRolling(avatar) {
  if (!avatar.rollingReady) {
    avatar.rollingReady = true;
    avatar.lastX = avatar.root.position.x;
    avatar.lastZ = avatar.root.position.z;
    return;
  }

  const dx = avatar.root.position.x - avatar.lastX;
  const dz = avatar.root.position.z - avatar.lastZ;
  avatar.lastX = avatar.root.position.x;
  avatar.lastZ = avatar.root.position.z;

  rollDelta.set(dx, 0, dz);
  const distance = rollDelta.length();
  if (distance <= 1e-6) {
    return;
  }

  rollAxis.set(rollDelta.z, 0, -rollDelta.x).normalize();
  const angle = distance / AVATAR_BALL_RADIUS;
  rollQuat.setFromAxisAngle(rollAxis, angle);
  avatar.ball.quaternion.premultiply(rollQuat);
}

function handleCollisionAudio(rawCollisions) {
  if (!Array.isArray(rawCollisions) || rawCollisions.length === 0) {
    return;
  }

  const context = ensureAudioContext();
  if (!context || context.state !== "running") {
    return;
  }

  const listenerX = player.position.x;
  const listenerY = player.position.y;
  const listenerZ = player.position.z;
  const maxDistance = 36;

  for (const collision of rawCollisions) {
    if (!collision || typeof collision !== "object") {
      continue;
    }

    const x = Number(collision.x) || 0;
    const y = Number(collision.y) || 0;
    const z = Number(collision.z) || 0;
    const intensity = Number(collision.intensity) || 0;
    if (intensity <= 0) {
      continue;
    }

    const distance = Math.hypot(x - listenerX, y - listenerY, z - listenerZ);
    if (distance > maxDistance) {
      continue;
    }

    const distanceGain = THREE.MathUtils.clamp(1 - distance / maxDistance, 0, 1);
    const gain = THREE.MathUtils.clamp(distanceGain * distanceGain * (0.08 + intensity * 0.065), 0, 0.42);
    if (gain <= 0.001) {
      continue;
    }

    playCollisionClick(context, gain, intensity);
  }
}

function ensureAudioContext() {
  if (!audio.context) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      return null;
    }
    audio.context = new AudioCtx();
  }

  if (audio.context.state === "suspended") {
    audio.context.resume().catch(() => {});
  }

  return audio.context;
}

function playCollisionClick(context, gainAmount, intensity) {
  const now = context.currentTime;
  const duration = 0.055;
  const oscillator = context.createOscillator();
  const gainNode = context.createGain();
  const highpass = context.createBiquadFilter();
  const pitch = 220 + Math.min(420, intensity * 120);

  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(pitch, now);
  oscillator.frequency.exponentialRampToValueAtTime(Math.max(90, pitch * 0.58), now + duration);

  highpass.type = "highpass";
  highpass.frequency.setValueAtTime(110, now);

  gainNode.gain.setValueAtTime(0.0001, now);
  gainNode.gain.exponentialRampToValueAtTime(gainAmount, now + 0.006);
  gainNode.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  oscillator.connect(highpass);
  highpass.connect(gainNode);
  gainNode.connect(context.destination);

  oscillator.start(now);
  oscillator.stop(now + duration + 0.01);
}

function applyAvatarAppearance(avatar, rawAvatarStyle) {
  const colorHex = normalizeAvatarColor(rawAvatarStyle?.color);
  const pattern = sanitizeAvatarPattern(rawAvatarStyle?.pattern);
  const key = `${colorHex}|${pattern}`;
  if (avatar.appearanceKey === key) {
    return;
  }
  avatar.appearanceKey = key;

  if (avatar.bodyPatternTexture) {
    avatar.bodyPatternTexture.dispose();
    avatar.bodyPatternTexture = null;
  }

  const texture = createAvatarBodyTexture(colorHex, pattern);
  avatar.bodyPatternTexture = texture;
  avatar.bodyMaterial.color.set(0xffffff);
  avatar.bodyMaterial.map = texture;
  avatar.bodyMaterial.needsUpdate = true;
}

function createAvatarBodyTexture(colorHex, pattern) {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }

  const base = new THREE.Color(colorHex);
  const dark = base.clone().multiplyScalar(0.42);
  const light = base.clone().lerp(new THREE.Color(0xffffff), 0.16);
  ctx.fillStyle = `#${base.getHexString()}`;
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = `#${dark.getHexString()}`;
  if (pattern === "stripes") {
    const stripe = 14;
    for (let x = 0; x < size; x += stripe * 2) {
      ctx.fillRect(x, 0, stripe, size);
    }
    ctx.fillStyle = `#${light.getHexString()}`;
    for (let x = stripe; x < size; x += stripe * 2) {
      ctx.fillRect(x, 0, Math.max(2, Math.floor(stripe * 0.24)), size);
    }
  } else if (pattern === "checker") {
    const cell = 14;
    for (let y = 0; y < size; y += cell) {
      for (let x = 0; x < size; x += cell) {
        if (((x / cell) + (y / cell)) % 2 === 0) {
          ctx.fillRect(x, y, cell, cell);
        }
      }
    }
    ctx.strokeStyle = `#${light.getHexString()}`;
    ctx.lineWidth = 1;
    for (let n = 0; n <= size; n += cell) {
      ctx.beginPath();
      ctx.moveTo(n, 0);
      ctx.lineTo(n, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, n);
      ctx.lineTo(size, n);
      ctx.stroke();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1.4, 1.4);
  return texture;
}

function updateAvatarLabel(avatar, rawName) {
  const safeName = sanitizeNickname(rawName);
  if (avatar.labelName === safeName) {
    return;
  }
  avatar.labelName = safeName;

  const ctx = avatar.labelCtx;
  const canvas = avatar.labelCanvas;
  if (!ctx || !canvas) {
    return;
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = "bold 60px Segoe UI";
  const textWidth = ctx.measureText(safeName).width;
  const boxWidth = Math.max(120, Math.min(canvas.width - 8, Math.ceil(textWidth + 40)));
  const boxHeight = 92;
  const boxX = Math.floor((canvas.width - boxWidth) * 0.5);
  const boxY = Math.floor((canvas.height - boxHeight) * 0.5);

  drawRoundRect(ctx, boxX, boxY, boxWidth, boxHeight, 14);
  ctx.fillStyle = "rgba(7, 12, 20, 0.72)";
  ctx.fill();
  ctx.strokeStyle = "rgba(210, 232, 255, 0.7)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = "#f3f8ff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(safeName, canvas.width / 2, canvas.height / 2);
  avatar.label.scale.set(boxWidth * LABEL_PIXELS_TO_WORLD_X, boxHeight * LABEL_PIXELS_TO_WORLD_Y, 1);
  avatar.labelTexture.needsUpdate = true;
}

function createAvatarLabelSprite() {
  const canvas = document.createElement("canvas");
  canvas.width = 384;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(1.9, 0.48, 1);
  sprite.renderOrder = 3;
  sprite.userData.labelCanvas = canvas;
  sprite.userData.labelCtx = ctx;
  return sprite;
}

function removePlayerAvatar(playerId) {
  const avatar = net.playerAvatarsById.get(playerId);
  if (!avatar) {
    return;
  }

  scene.remove(avatar.root);
  avatar.root.traverse((node) => {
    if (node.geometry) {
      node.geometry.dispose();
    }
    if (node.material) {
      if (Array.isArray(node.material)) {
        for (const material of node.material) {
          if (material.map) {
            material.map.dispose();
          }
          material.dispose();
        }
      } else {
        if (node.material.map) {
          node.material.map.dispose();
        }
        node.material.dispose();
      }
    }
  });
  if (avatar.labelTexture) {
    avatar.labelTexture.dispose();
  }
  net.playerAvatarsById.delete(playerId);
}

function sampleInterpolatedPosition(playerId) {
  const samples = net.samplesByPlayerId.get(playerId);
  if (!samples || samples.length < 2) {
    return null;
  }

  const renderAtMs = performance.now() - net.interpolationDelayMs;
  if (renderAtMs <= samples[0].atMs) {
    return samples[0];
  }

  const lastSample = samples[samples.length - 1];
  if (renderAtMs >= lastSample.atMs) {
    return lastSample;
  }

  for (let i = 1; i < samples.length; i += 1) {
    const current = samples[i];
    if (renderAtMs > current.atMs) {
      continue;
    }
    const previous = samples[i - 1];
    const spanMs = Math.max(1, current.atMs - previous.atMs);
    const alpha = THREE.MathUtils.clamp((renderAtMs - previous.atMs) / spanMs, 0, 1);
    return {
      x: THREE.MathUtils.lerp(previous.x, current.x, alpha),
      y: THREE.MathUtils.lerp(previous.y, current.y, alpha),
      z: THREE.MathUtils.lerp(previous.z, current.z, alpha),
    };
  }

  return lastSample;
}

function setHelpStatus(text, title = "Click to Play") {
  const nextText = text;
  const nextTitle = title;

  if (helpTitle) {
    helpTitle.textContent = nextTitle;
  }
  if (helpText) {
    helpText.textContent = nextText;
  }
}

function initConnectUi() {
  const savedNickname = window.localStorage.getItem("hra.nickname");
  const savedAvatarColor = window.localStorage.getItem("hra.avatarColor");
  const savedAvatarPattern = window.localStorage.getItem("hra.avatarPattern");
  if (typeof savedNickname === "string" && savedNickname.trim() !== "") {
    net.nickname = sanitizeNickname(savedNickname);
  }
  if (typeof savedAvatarColor === "string") {
    net.avatarColor = normalizeAvatarColor(savedAvatarColor);
  }
  if (typeof savedAvatarPattern === "string") {
    net.avatarPattern = sanitizeAvatarPattern(savedAvatarPattern);
  }
  if (nickInput) {
    nickInput.value = net.nickname;
  }
  if (colorInput) {
    colorInput.value = net.avatarColor;
  }
  if (patternSelect) {
    patternSelect.value = net.avatarPattern;
  }
  renderAvatarPreview(net.avatarColor, net.avatarPattern);
  updateConnectUi();
  setHelpStatus("Enter nickname and connect. Then click panel or press L to capture mouse.", "Ready");
}

function startConnectFromUi() {
  if (net.connected || net.connecting) {
    return;
  }
  net.reconnectEnabled = true;
  ensureAudioContext();
  net.nickname = sanitizeNickname(nickInput?.value);
  net.avatarColor = normalizeAvatarColor(colorInput?.value);
  net.avatarPattern = sanitizeAvatarPattern(patternSelect?.value);
  renderAvatarPreview(net.avatarColor, net.avatarPattern);
  if (nickInput) {
    nickInput.value = net.nickname;
  }
  if (colorInput) {
    colorInput.value = net.avatarColor;
  }
  if (patternSelect) {
    patternSelect.value = net.avatarPattern;
  }
  window.localStorage.setItem("hra.nickname", net.nickname);
  window.localStorage.setItem("hra.avatarColor", net.avatarColor);
  window.localStorage.setItem("hra.avatarPattern", net.avatarPattern);
  connectToServer();
}

function initDevNotifications() {
  if (!import.meta.hot) {
    return;
  }

  let clientUpdateOverlayTimer = null;
  import.meta.hot.on("dev:client-update-pending", (data) => {
    clearTimeout(clientUpdateOverlayTimer);
    clientUpdateOverlayTimer = setTimeout(() => {
      const delayMs = Number(data?.delayMs);
      const seconds = Math.max(1, Math.round((Number.isFinite(delayMs) ? delayMs : 1400) / 100) / 10);
      showDevOverlay("Client Updating", `Client changes detected. Reloading this tab in about ${seconds}s.`);
    }, CLIENT_UPDATE_OVERLAY_DEBOUNCE_MS);
  });
}

function showDevOverlay(title, text) {
  unlockPointer();
  if (devOverlayTitle) {
    devOverlayTitle.textContent = title;
  }
  if (devOverlayText) {
    devOverlayText.textContent = text;
  }
  if (devOverlay) {
    devOverlay.hidden = false;
  }
}

function hideDevOverlay() {
  if (devOverlay) {
    devOverlay.hidden = true;
  }
}

function scheduleReconnect(delayMs) {
  if (!net.reconnectEnabled) {
    return;
  }

  clearReconnectTimer();
  net.reconnectTimer = window.setTimeout(() => {
    net.reconnectTimer = null;
    if (!net.connected && !net.connecting) {
      connectToServer();
    }
  }, delayMs);
}

function clearReconnectTimer() {
  if (net.reconnectTimer !== null) {
    window.clearTimeout(net.reconnectTimer);
    net.reconnectTimer = null;
  }
}

function isReconnectExpected() {
  return net.restartExpectedUntilMs > performance.now();
}

function onAvatarOptionsChanged() {
  const color = normalizeAvatarColor(colorInput?.value);
  const pattern = sanitizeAvatarPattern(patternSelect?.value);
  renderAvatarPreview(color, pattern);
}

function renderAvatarPreview(colorHex, pattern) {
  if (!(avatarPreviewCanvas instanceof HTMLCanvasElement)) {
    return;
  }

  const ctx = avatarPreviewCanvas.getContext("2d");
  if (!ctx) {
    return;
  }

  const size = avatarPreviewCanvas.width;
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.beginPath();
  ctx.arc(size * 0.5, size * 0.5, size * 0.5 - 1, 0, Math.PI * 2);
  ctx.clip();

  const base = new THREE.Color(colorHex);
  const dark = base.clone().multiplyScalar(0.42);
  const light = base.clone().lerp(new THREE.Color(0xffffff), 0.16);

  ctx.fillStyle = `#${base.getHexString()}`;
  ctx.fillRect(0, 0, size, size);

  if (pattern === "stripes") {
    const stripe = 10;
    ctx.fillStyle = `#${dark.getHexString()}`;
    for (let x = 0; x < size; x += stripe * 2) {
      ctx.fillRect(x, 0, stripe, size);
    }
    ctx.fillStyle = `#${light.getHexString()}`;
    for (let x = stripe; x < size; x += stripe * 2) {
      ctx.fillRect(x, 0, 2, size);
    }
  } else if (pattern === "checker") {
    const cell = 9;
    ctx.fillStyle = `#${dark.getHexString()}`;
    for (let y = 0; y < size; y += cell) {
      for (let x = 0; x < size; x += cell) {
        if (((x / cell) + (y / cell)) % 2 === 0) {
          ctx.fillRect(x, y, cell, cell);
        }
      }
    }
  }

  const gloss = ctx.createRadialGradient(size * 0.34, size * 0.28, 2, size * 0.34, size * 0.28, size * 0.46);
  gloss.addColorStop(0, "rgba(255,255,255,0.42)");
  gloss.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gloss;
  ctx.fillRect(0, 0, size, size);

  ctx.restore();
}

function updateConnectUi() {
  document.body.classList.toggle("connected", net.connected);
  const disabled = net.connected || net.connecting;
  if (nickInput) {
    nickInput.disabled = disabled;
  }
  if (colorInput) {
    colorInput.disabled = disabled;
  }
  if (patternSelect) {
    patternSelect.disabled = disabled;
  }
  if (connectButton) {
    connectButton.disabled = disabled;
    connectButton.textContent = net.connecting ? "Connecting..." : "Connect";
  }
}

function updateNetDebug() {
  if (!DEBUG_NET) {
    return;
  }

  const now = performance.now();
  if (now - net.lastDebugLogAtMs < 1000) {
    return;
  }
  net.lastDebugLogAtMs = now;

  const stateAgeMs = net.lastStateAtMs > 0 ? Math.round(now - net.lastStateAtMs) : -1;
  console.debug(
    "[client][net]",
    `connected=${net.connected}`,
    `inputsSent=${net.sentInputs}`,
    `statesRecv=${net.recvStates}`,
    `stateAgeMs=${stateAgeMs}`,
  );
}

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

function terrainHeight(x, z) {
  void x;
  void z;
  return 0;
}

function terrainBaseForSphereAt(x, z, radius) {
  void x;
  void z;
  void radius;
  return 0 - GROUND_CONTACT_VISUAL_BIAS;
}

function minimumSurfaceOffsetAt(x, z) {
  void x;
  void z;
  return 0;
}

function resolveSurfaceOffsetY(x, z, rawY) {
  const minOffset = minimumSurfaceOffsetAt(x, z);
  const y = Number(rawY) || 0;
  return Math.max(minOffset, y);
}

function createGrass() {
  const bladeGeometry = createGrassBladeGeometry();

  const material = new THREE.MeshStandardMaterial({
    color: 0x8fd15e,
    roughness: 0.98,
    metalness: 0.0,
    side: THREE.DoubleSide,
    vertexColors: true,
  });

  const color = new THREE.Color();
  const tint = new THREE.Color();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const rotation = new THREE.Euler();
  const quaternion = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();
  const root = new THREE.Group();
  const chunks = [];
  const worldMin = -WORLD_SIZE * 0.5;
  const worldMax = WORLD_SIZE * 0.5;

  for (let chunkX = worldMin; chunkX < worldMax; chunkX += GRASS_CHUNK_SIZE) {
    for (let chunkZ = worldMin; chunkZ < worldMax; chunkZ += GRASS_CHUNK_SIZE) {
      const matrices = [];
      const colors = [];

      const chunkMaxX = Math.min(chunkX + GRASS_CHUNK_SIZE, worldMax);
      const chunkMaxZ = Math.min(chunkZ + GRASS_CHUNK_SIZE, worldMax);

      for (let x = chunkX; x < chunkMaxX; x += GRASS_PATCH_SPACING) {
        for (let z = chunkZ; z < chunkMaxZ; z += GRASS_PATCH_SPACING) {
          if (rand2(x * 0.37, z * 0.37) > GRASS_PATCH_DENSITY) {
            continue;
          }

          const px = x + (rand2(x * 0.11, z * 0.19) * 2 - 1) * GRASS_JITTER;
          const pz = z + (rand2(x * 0.23, z * 0.07) * 2 - 1) * GRASS_JITTER;
          if (isWaterArea(px, pz) || isInsideForestHouseClearing(px, pz)) {
            continue;
          }
          const slope = terrainSteepness(px, pz);
          if (slope > GRASS_MAX_STEEPNESS) {
            continue;
          }

          const clusterCount = 14 + Math.floor(rand2(x * 0.17, z * 0.17) * 14);
          for (let bladeIndex = 0; bladeIndex < clusterCount; bladeIndex += 1) {
            const localSeed = bladeIndex + 1;
            const angle = rand2(x * (0.31 + localSeed), z * (0.29 + localSeed)) * Math.PI * 2;
            const distance = rand2(x * (0.43 + localSeed), z * (0.47 + localSeed)) * GRASS_CLUSTER_RADIUS;
            const bx = px + Math.cos(angle) * distance;
            const bz = pz + Math.sin(angle) * distance;

            if (bx < chunkX || bx >= chunkMaxX || bz < chunkZ || bz >= chunkMaxZ) {
              continue;
            }
            if (isWaterArea(bx, bz) || isInsideForestHouseClearing(bx, bz)) {
              continue;
            }

            const bladeSlope = terrainSteepness(bx, bz);
            if (bladeSlope > GRASS_MAX_STEEPNESS) {
              continue;
            }

            const height = terrainHeight(bx, bz);
            position.set(bx, height - 0.01, bz);

            const width = THREE.MathUtils.lerp(0.86, 1.2, rand2(x * (0.41 + localSeed), z * (0.37 + localSeed)));
            const bladeHeight = THREE.MathUtils.lerp(1.05, 1.74, rand2(x * (0.53 + localSeed), z * (0.59 + localSeed)));
            scale.set(width, bladeHeight, 1);

            rotation.set(
              THREE.MathUtils.degToRad(THREE.MathUtils.lerp(-10, 10, rand2(x * (0.61 + localSeed), z * (0.67 + localSeed)))),
              rand2(x * (0.29 + localSeed), z * (0.23 + localSeed)) * Math.PI * 2,
              THREE.MathUtils.degToRad(THREE.MathUtils.lerp(-8, 8, rand2(x * (0.71 + localSeed), z * (0.73 + localSeed)))),
            );
            quaternion.setFromEuler(rotation);

            matrix.compose(position, quaternion, scale);
            matrices.push(matrix.clone());

            color.setRGB(0.42, 0.68, 0.25);
            tint.setRGB(
              THREE.MathUtils.lerp(0.84, 1.16, rand2(x * (0.83 + localSeed), z * (0.79 + localSeed))),
              THREE.MathUtils.lerp(0.94, 1.28, rand2(x * (0.97 + localSeed), z * (0.89 + localSeed))),
              THREE.MathUtils.lerp(0.72, 0.98, rand2(x * (1.09 + localSeed), z * (0.91 + localSeed))),
            );
            colors.push(color.clone().multiply(tint));
          }
        }
      }

      if (matrices.length === 0) {
        continue;
      }

      const grass = new THREE.InstancedMesh(bladeGeometry, material, matrices.length);
      grass.castShadow = true;
      grass.receiveShadow = false;
      grass.frustumCulled = false;
      for (let i = 0; i < matrices.length; i += 1) {
        grass.setMatrixAt(i, matrices[i]);
        grass.setColorAt(i, colors[i]);
      }
      grass.instanceMatrix.needsUpdate = true;
      if (grass.instanceColor) {
        grass.instanceColor.needsUpdate = true;
      }

      root.add(grass);
      chunks.push({
        mesh: grass,
        centerX: chunkX + (chunkMaxX - chunkX) * 0.5,
        centerZ: chunkZ + (chunkMaxZ - chunkZ) * 0.5,
      });
    }
  }

  return { root, chunks };
}

function createGrassBladeGeometry() {
  const positions = new Float32Array([
    -0.065, 0.0, 0.0,
    0.065, 0.0, 0.0,
    -0.052, 0.15, 0.02,
    0.052, 0.15, -0.02,
    -0.042, 0.35, 0.026,
    0.042, 0.35, -0.026,
    -0.022, 0.52, 0.012,
    0.022, 0.52, -0.012,
    0.0, 0.74, 0.0,
  ]);

  const indices = [
    0, 1, 2,
    1, 3, 2,
    2, 3, 4,
    3, 5, 4,
    4, 5, 6,
    5, 7, 6,
    6, 7, 8,
  ];

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function createForest() {
  const trunkGeometry = new THREE.CylinderGeometry(0.18, 0.34, 1, 9, 1);
  const canopyGeometry = new THREE.SphereGeometry(1, 10, 8);
  const lowerCanopyGeometry = new THREE.SphereGeometry(1, 9, 7);
  const vineGeometry = new THREE.CylinderGeometry(0.018, 0.03, 1, 5, 1);
  const trunkMaterial = new THREE.MeshStandardMaterial({
    color: 0x5e3d22,
    roughness: 0.94,
    metalness: 0.01,
  });
  const canopyMaterial = new THREE.MeshStandardMaterial({
    color: 0x285e25,
    roughness: 0.95,
    metalness: 0.0,
  });
  const lowerCanopyMaterial = new THREE.MeshStandardMaterial({
    color: 0x3f7a28,
    roughness: 0.94,
    metalness: 0.0,
  });
  const vineMaterial = new THREE.MeshStandardMaterial({
    color: 0x49752b,
    roughness: 0.98,
    metalness: 0.0,
  });

  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const rotation = new THREE.Euler();
  const quaternion = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();
  const root = new THREE.Group();
  const chunks = [];
  const worldMin = -WORLD_SIZE * 0.5;
  const worldMax = WORLD_SIZE * 0.5;

  for (let chunkX = worldMin; chunkX < worldMax; chunkX += TREE_CHUNK_SIZE) {
    for (let chunkZ = worldMin; chunkZ < worldMax; chunkZ += TREE_CHUNK_SIZE) {
      const trunkMatrices = [];
      const canopyMatrices = [];
      const lowerCanopyMatrices = [];
      const vineMatrices = [];

      const chunkMaxX = Math.min(chunkX + TREE_CHUNK_SIZE, worldMax);
      const chunkMaxZ = Math.min(chunkZ + TREE_CHUNK_SIZE, worldMax);

      for (let x = chunkX; x < chunkMaxX; x += TREE_PATCH_SPACING) {
        for (let z = chunkZ; z < chunkMaxZ; z += TREE_PATCH_SPACING) {
          if (rand2(x * 0.051, z * 0.043) > TREE_PATCH_DENSITY) {
            continue;
          }

          const px = x + (rand2(x * 0.13, z * 0.17) * 2 - 1) * TREE_JITTER;
          const pz = z + (rand2(x * 0.19, z * 0.11) * 2 - 1) * TREE_JITTER;
          if (isWaterArea(px, pz) || isInsideForestHouseClearing(px, pz)) {
            continue;
          }
          const slope = terrainSteepness(px, pz);
          if (slope > TREE_MAX_STEEPNESS) {
            continue;
          }

          const groundY = terrainHeight(px, pz);
          const yaw = rand2(x * 0.23, z * 0.29) * Math.PI * 2;
          const trunkHeight = THREE.MathUtils.lerp(13.5, 24, rand2(x * 0.31, z * 0.37));
          const trunkWidth = THREE.MathUtils.lerp(0.9, 1.7, rand2(x * 0.41, z * 0.47));
          const crownHeight = THREE.MathUtils.lerp(5.8, 10.8, rand2(x * 0.53, z * 0.59));
          const crownWidth = THREE.MathUtils.lerp(4.8, 8.8, rand2(x * 0.61, z * 0.67));
          const lowerCrownHeight = crownHeight * THREE.MathUtils.lerp(0.65, 0.95, rand2(x * 0.79, z * 0.83));
          const lowerCrownWidth = crownWidth * THREE.MathUtils.lerp(0.82, 1.08, rand2(x * 0.89, z * 0.97));

          rotation.set(0, yaw, 0);
          quaternion.setFromEuler(rotation);

          position.set(px, groundY + trunkHeight * 0.5, pz);
          scale.set(trunkWidth, trunkHeight, trunkWidth);
          matrix.compose(position, quaternion, scale);
          trunkMatrices.push(matrix.clone());

          position.set(px, groundY + trunkHeight + crownHeight * 0.2, pz);
          scale.set(crownWidth, crownHeight * 0.62, crownWidth * 0.92);
          matrix.compose(position, quaternion, scale);
          canopyMatrices.push(matrix.clone());

          position.set(px, groundY + trunkHeight + crownHeight * 0.54, pz);
          scale.set(lowerCrownWidth * 0.88, lowerCrownHeight * 0.5, lowerCrownWidth);
          matrix.compose(position, quaternion, scale);
          lowerCanopyMatrices.push(matrix.clone());

          if (rand2(x * 1.07, z * 1.13) > 0.34) {
            position.set(
              px + THREE.MathUtils.lerp(-1.2, 1.2, rand2(x * 1.17, z * 1.23)),
              groundY + trunkHeight * THREE.MathUtils.lerp(0.48, 0.72, rand2(x * 1.29, z * 1.31)),
              pz + THREE.MathUtils.lerp(-1.2, 1.2, rand2(x * 1.37, z * 1.41)),
            );
            scale.set(
              THREE.MathUtils.lerp(0.85, 1.25, rand2(x * 1.43, z * 1.47)),
              THREE.MathUtils.lerp(4.4, 8.8, rand2(x * 1.53, z * 1.59)),
              THREE.MathUtils.lerp(0.85, 1.25, rand2(x * 1.61, z * 1.67)),
            );
            matrix.compose(position, quaternion, scale);
            vineMatrices.push(matrix.clone());
          }
        }
      }

      if (trunkMatrices.length === 0) {
        continue;
      }

      const trunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, trunkMatrices.length);
      trunks.castShadow = true;
      trunks.receiveShadow = true;
      trunks.frustumCulled = false;

      const canopies = new THREE.InstancedMesh(canopyGeometry, canopyMaterial, canopyMatrices.length);
      canopies.castShadow = true;
      canopies.receiveShadow = true;
      canopies.frustumCulled = false;

      const lowerCanopies = new THREE.InstancedMesh(
        lowerCanopyGeometry,
        lowerCanopyMaterial,
        lowerCanopyMatrices.length,
      );
      lowerCanopies.castShadow = true;
      lowerCanopies.receiveShadow = true;
      lowerCanopies.frustumCulled = false;

      const vines = new THREE.InstancedMesh(vineGeometry, vineMaterial, vineMatrices.length);
      vines.castShadow = true;
      vines.receiveShadow = true;
      vines.frustumCulled = false;

      for (let i = 0; i < trunkMatrices.length; i += 1) {
        trunks.setMatrixAt(i, trunkMatrices[i]);
        canopies.setMatrixAt(i, canopyMatrices[i]);
      }
      for (let i = 0; i < lowerCanopyMatrices.length; i += 1) {
        lowerCanopies.setMatrixAt(i, lowerCanopyMatrices[i]);
      }
      for (let i = 0; i < vineMatrices.length; i += 1) {
        vines.setMatrixAt(i, vineMatrices[i]);
      }

      trunks.instanceMatrix.needsUpdate = true;
      canopies.instanceMatrix.needsUpdate = true;
      lowerCanopies.instanceMatrix.needsUpdate = true;
      vines.instanceMatrix.needsUpdate = true;

      root.add(trunks, canopies, lowerCanopies, vines);
      chunks.push({
        trunks,
        canopies,
        lowerCanopies,
        vines,
        centerX: chunkX + (chunkMaxX - chunkX) * 0.5,
        centerZ: chunkZ + (chunkMaxZ - chunkZ) * 0.5,
      });
    }
  }

  return { root, chunks };
}

function createWater() {
  const root = new THREE.Group();
  const waterMaterial = new THREE.MeshStandardMaterial({
    color: 0x255b3c,
    roughness: 0.18,
    metalness: 0.08,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.92,
  });

  const riverShape = new THREE.Shape();
  const riverStartX = -WORLD_SIZE * 0.5 - 20;
  const riverEndX = WORLD_SIZE * 0.5 + 20;
  const riverStep = 10;
  const riverUpper = [];
  const riverLower = [];

  for (let x = riverStartX; x <= riverEndX; x += riverStep) {
    const centerZ = riverCenterZ(x);
    const halfWidth = riverHalfWidth(x);
    riverUpper.push(new THREE.Vector2(x, centerZ + halfWidth));
    riverLower.push(new THREE.Vector2(x, centerZ - halfWidth));
  }

  riverShape.moveTo(riverUpper[0].x, riverUpper[0].y);
  for (let i = 1; i < riverUpper.length; i += 1) {
    riverShape.lineTo(riverUpper[i].x, riverUpper[i].y);
  }
  for (let i = riverLower.length - 1; i >= 0; i -= 1) {
    riverShape.lineTo(riverLower[i].x, riverLower[i].y);
  }
  riverShape.closePath();

  const riverGeometry = createWaterVolumeGeometry(riverShape, 8);
  const river = new THREE.Mesh(riverGeometry, waterMaterial);
  river.position.y = WATER_SURFACE_Y;
  river.receiveShadow = true;
  river.castShadow = true;
  root.add(river);

  const lakes = [
    { x: -168, z: -112, radiusX: 44, radiusZ: 32, rotation: 0.28 },
    { x: 146, z: -134, radiusX: 38, radiusZ: 29, rotation: -0.42 },
    { x: -126, z: 128, radiusX: 34, radiusZ: 36, rotation: 0.16 },
    { x: 124, z: 106, radiusX: 48, radiusZ: 31, rotation: -0.24 },
  ];

  for (const lake of lakes) {
    const lakeShape = new THREE.Shape();
    const segments = 64;
    for (let i = 0; i <= segments; i += 1) {
      const angle = (i / segments) * Math.PI * 2;
      const localX = Math.cos(angle) * lake.radiusX;
      const localZ = Math.sin(angle) * lake.radiusZ;
      const rotatedX = localX * Math.cos(lake.rotation) - localZ * Math.sin(lake.rotation);
      const rotatedZ = localX * Math.sin(lake.rotation) + localZ * Math.cos(lake.rotation);
      if (i === 0) {
        lakeShape.moveTo(rotatedX, rotatedZ);
      } else {
        lakeShape.lineTo(rotatedX, rotatedZ);
      }
    }
    lakeShape.closePath();

    const geometry = createWaterVolumeGeometry(lakeShape, 9);
    const mesh = new THREE.Mesh(geometry, waterMaterial);
    mesh.position.set(lake.x, WATER_SURFACE_Y - 0.02, lake.z);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    root.add(mesh);
  }

  return root;
}

function createBridge() {
  const root = new THREE.Group();
  root.position.set(BRIDGE_CENTER_X, BRIDGE_DECK_Y, BRIDGE_CENTER_Z);

  const deck = new THREE.Mesh(
    new THREE.BoxGeometry(BRIDGE_WIDTH, 0.8, BRIDGE_LENGTH),
    new THREE.MeshStandardMaterial({
      color: 0x7a522c,
      roughness: 0.96,
      metalness: 0.02,
    }),
  );
  deck.castShadow = true;
  deck.receiveShadow = true;
  root.add(deck);

  const railMaterial = new THREE.MeshStandardMaterial({
    color: 0x5d3b1f,
    roughness: 0.94,
    metalness: 0.02,
  });
  const railGeometry = new THREE.BoxGeometry(0.36, 1.2, BRIDGE_LENGTH);
  const leftRail = new THREE.Mesh(railGeometry, railMaterial);
  leftRail.position.set(-(BRIDGE_WIDTH * 0.5) - 0.28, 0.72, 0);
  leftRail.castShadow = true;
  leftRail.receiveShadow = true;
  const rightRail = leftRail.clone();
  rightRail.position.x *= -1;
  root.add(leftRail, rightRail);

  const postGeometry = new THREE.BoxGeometry(0.34, 2.4, 0.34);
  for (let z = -BRIDGE_LENGTH * 0.5 + 3; z <= BRIDGE_LENGTH * 0.5 - 3; z += 6) {
    const leftPost = new THREE.Mesh(postGeometry, railMaterial);
    leftPost.position.set(-(BRIDGE_WIDTH * 0.5) - 0.28, -0.1, z);
    leftPost.castShadow = true;
    leftPost.receiveShadow = true;
    const rightPost = leftPost.clone();
    rightPost.position.x *= -1;
    root.add(leftPost, rightPost);
  }

  return root;
}

function createForestHouse() {
  const root = new THREE.Group();
  const groundY = terrainHeight(FOREST_HOUSE_X, FOREST_HOUSE_Z);
  root.position.set(FOREST_HOUSE_X, groundY + 0.2, FOREST_HOUSE_Z);
  root.rotation.y = -0.42;

  const wallMaterial = new THREE.MeshStandardMaterial({
    color: 0x7c633a,
    roughness: 0.94,
    metalness: 0.02,
  });
  const roofMaterial = new THREE.MeshStandardMaterial({
    color: 0x4f2d16,
    roughness: 0.92,
    metalness: 0.03,
  });
  const trimMaterial = new THREE.MeshStandardMaterial({
    color: 0xd1c08f,
    roughness: 0.9,
    metalness: 0.02,
  });
  const darkWoodMaterial = new THREE.MeshStandardMaterial({
    color: 0x4b341c,
    roughness: 0.95,
    metalness: 0.02,
  });
  const glassMaterial = new THREE.MeshStandardMaterial({
    color: 0xc6f3c6,
    emissive: 0x7ecf80,
    emissiveIntensity: 0.15,
    roughness: 0.18,
    metalness: 0.08,
  });

  const platform = new THREE.Mesh(
    new THREE.BoxGeometry(20, 1.2, 16),
    darkWoodMaterial,
  );
  platform.position.set(0, 0.6, 0);
  platform.castShadow = true;
  platform.receiveShadow = true;
  root.add(platform);

  const mainBody = new THREE.Mesh(
    new THREE.BoxGeometry(15, 9, 11),
    wallMaterial,
  );
  mainBody.position.set(0, 6.1, -1.2);
  mainBody.castShadow = true;
  mainBody.receiveShadow = true;
  root.add(mainBody);

  const porch = new THREE.Mesh(
    new THREE.BoxGeometry(18, 0.8, 5.5),
    trimMaterial,
  );
  porch.position.set(0, 1.4, 8.4);
  porch.castShadow = true;
  porch.receiveShadow = true;
  root.add(porch);

  const roof = new THREE.Mesh(
    new THREE.ConeGeometry(13.5, 6.5, 4),
    roofMaterial,
  );
  roof.position.set(0, 13.2, -1.2);
  roof.rotation.y = Math.PI * 0.25;
  roof.castShadow = true;
  roof.receiveShadow = true;
  root.add(roof);

  const upperRoof = new THREE.Mesh(
    new THREE.ConeGeometry(9.2, 4.4, 4),
    roofMaterial,
  );
  upperRoof.position.set(0, 16.9, -1.2);
  upperRoof.rotation.y = Math.PI * 0.25;
  upperRoof.castShadow = true;
  upperRoof.receiveShadow = true;
  root.add(upperRoof);

  const door = new THREE.Mesh(
    new THREE.BoxGeometry(2.6, 5.2, 0.3),
    darkWoodMaterial,
  );
  door.position.set(0, 4.1, 4.46);
  door.castShadow = true;
  door.receiveShadow = true;
  root.add(door);

  const awning = new THREE.Mesh(
    new THREE.BoxGeometry(5.2, 0.3, 1.6),
    roofMaterial,
  );
  awning.position.set(0, 7.3, 5.3);
  awning.castShadow = true;
  awning.receiveShadow = true;
  root.add(awning);

  const porchRoof = new THREE.Mesh(
    new THREE.BoxGeometry(18.8, 0.45, 4.2),
    roofMaterial,
  );
  porchRoof.position.set(0, 8.6, 7.8);
  porchRoof.rotation.x = -0.16;
  porchRoof.castShadow = true;
  porchRoof.receiveShadow = true;
  root.add(porchRoof);

  const supportGeometry = new THREE.BoxGeometry(0.65, 7.2, 0.65);
  for (const x of [-7.6, -2.8, 2.8, 7.6]) {
    const support = new THREE.Mesh(supportGeometry, darkWoodMaterial);
    support.position.set(x, 4.4, 8.35);
    support.castShadow = true;
    support.receiveShadow = true;
    root.add(support);
  }

  const sideWindowGeometry = new THREE.BoxGeometry(2.4, 2.8, 0.28);
  for (const x of [-4.8, 4.8]) {
    const frontWindow = new THREE.Mesh(sideWindowGeometry, glassMaterial);
    frontWindow.position.set(x, 5.4, 4.43);
    const backWindow = frontWindow.clone();
    backWindow.position.z = -6.83;
    root.add(frontWindow, backWindow);
  }

  const longWindowGeometry = new THREE.BoxGeometry(0.28, 2.8, 2.8);
  for (const z of [-4.4, -0.7, 3.0]) {
    const leftWindow = new THREE.Mesh(longWindowGeometry, glassMaterial);
    leftWindow.position.set(-7.63, 5.4, z);
    const rightWindow = leftWindow.clone();
    rightWindow.position.x = 7.63;
    root.add(leftWindow, rightWindow);
  }

  const stairGeometry = new THREE.BoxGeometry(4.6, 0.4, 1.2);
  for (let i = 0; i < 4; i += 1) {
    const stair = new THREE.Mesh(stairGeometry, trimMaterial);
    stair.position.set(0, 1.1 - i * 0.34, 11.1 + i * 0.95);
    stair.castShadow = true;
    stair.receiveShadow = true;
    root.add(stair);
  }

  return root;
}

function createWaterVolumeGeometry(shape, depth) {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    curveSegments: 48,
  });
  geometry.rotateX(Math.PI / 2);
  geometry.translate(0, 0, depth);
  return geometry;
}

function carveRiver(x, z) {
  const centerZ = riverCenterZ(x);
  const halfWidth = riverHalfWidth(x);
  const normalizedDistance = Math.abs(z - centerZ) / halfWidth;
  if (normalizedDistance >= 1.15) {
    return Infinity;
  }

  const channel = smoothPulse(1 - THREE.MathUtils.clamp(normalizedDistance, 0, 1));
  const bank = smoothPulse(1 - THREE.MathUtils.clamp((normalizedDistance - 1) / 0.15, 0, 1));
  return WATER_LEVEL - 0.72 * channel - 0.12 * bank;
}

function carveLakes(x, z) {
  const lakes = [
    { x: -168, z: -112, radiusX: 44, radiusZ: 32, floor: WATER_LEVEL - 0.66, shore: 10, rotation: 0.28 },
    { x: 146, z: -134, radiusX: 38, radiusZ: 29, floor: WATER_LEVEL - 0.66, shore: 10, rotation: -0.42 },
    { x: -126, z: 128, radiusX: 34, radiusZ: 36, floor: WATER_LEVEL - 0.62, shore: 10, rotation: 0.16 },
    { x: 124, z: 106, radiusX: 48, radiusZ: 31, floor: WATER_LEVEL - 0.72, shore: 11, rotation: -0.24 },
  ];

  let carvedHeight = Infinity;
  for (const lake of lakes) {
    const dx = x - lake.x;
    const dz = z - lake.z;
    const cos = Math.cos(lake.rotation);
    const sin = Math.sin(lake.rotation);
    const lx = dx * cos - dz * sin;
    const lz = dx * sin + dz * cos;
    const normalized = Math.hypot(lx / lake.radiusX, lz / lake.radiusZ);
    if (normalized > 1.18) {
      continue;
    }

    const basin = smoothPulse(1 - THREE.MathUtils.clamp(normalized, 0, 1));
    const shore = 1 - THREE.MathUtils.clamp((normalized - 1) / (lake.shore / Math.max(lake.radiusX, lake.radiusZ)), 0, 1);
    carvedHeight = Math.min(
      carvedHeight,
      lake.floor * basin + (WATER_LEVEL + 0.06) * (1 - basin) - 0.1 * shore,
    );
  }

  return carvedHeight;
}

function riverCenterZ(x) {
  return Math.sin(x * 0.01) * 18 + Math.sin(x * 0.024) * 7;
}

function riverHalfWidth(x) {
  return 28 + Math.sin(x * 0.014 + 0.9) * 2;
}

function isWaterArea(x, z) {
  return terrainHeight(x, z) <= WATER_LEVEL + 0.2;
}

function isInsideForestHouseClearing(x, z) {
  return Math.hypot(x - FOREST_HOUSE_X, z - FOREST_HOUSE_Z) < FOREST_HOUSE_CLEAR_RADIUS;
}

function bridgeDeckSurfaceYAt(x, z) {
  const localX = x - BRIDGE_CENTER_X;
  const localZ = z - BRIDGE_CENTER_Z;
  if (Math.abs(localX) > (BRIDGE_WIDTH * 0.5) + BRIDGE_MARGIN) {
    return null;
  }
  if (Math.abs(localZ) > (BRIDGE_LENGTH * 0.5) + BRIDGE_MARGIN) {
    return null;
  }
  return BRIDGE_DECK_Y + 0.4;
}

function fbm(x, z, octaves, lacunarity, gain) {
  let sum = 0;
  let amp = 1;
  let freq = 1;

  for (let i = 0; i < octaves; i += 1) {
    sum += amp * valueNoise(x * freq, z * freq);
    freq *= lacunarity;
    amp *= gain;
  }

  return sum;
}

function valueNoise(x, z) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const tx = x - x0;
  const tz = z - z0;

  const u = smoothstep(tx);
  const v = smoothstep(tz);

  const n00 = rand2(x0, z0);
  const n10 = rand2(x0 + 1, z0);
  const n01 = rand2(x0, z0 + 1);
  const n11 = rand2(x0 + 1, z0 + 1);

  const nx0 = THREE.MathUtils.lerp(n00, n10, u);
  const nx1 = THREE.MathUtils.lerp(n01, n11, u);
  return THREE.MathUtils.lerp(nx0, nx1, v) * 2 - 1;
}

function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

function smoothPulse(t) {
  const clamped = THREE.MathUtils.clamp(t, 0, 1);
  return clamped * clamped * (3 - 2 * clamped);
}

function rand2(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function terrainSteepness(x, z) {
  const sampleOffset = 1.4;
  const dx = terrainHeight(x + sampleOffset, z) - terrainHeight(x - sampleOffset, z);
  const dz = terrainHeight(x, z + sampleOffset) - terrainHeight(x, z - sampleOffset);
  return Math.hypot(dx, dz);
}

function updateGrassVisibility(targetPosition) {
  void targetPosition;
}

function updateForestVisibility(targetPosition) {
  void targetPosition;
}

function sanitizeNickname(rawName) {
  if (typeof rawName !== "string") {
    return "pilot";
  }
  const cleaned = rawName.replace(/\s+/g, " ").trim().slice(0, 20);
  return cleaned.length > 0 ? cleaned : "pilot";
}

function normalizeAvatarColor(rawColor) {
  if (typeof rawColor !== "string") {
    return DEFAULT_AVATAR_COLOR;
  }
  const trimmed = rawColor.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  return DEFAULT_AVATAR_COLOR;
}

function sanitizeAvatarPattern(rawPattern) {
  if (typeof rawPattern !== "string") {
    return DEFAULT_AVATAR_PATTERN;
  }
  return AVATAR_PATTERNS.has(rawPattern) ? rawPattern : DEFAULT_AVATAR_PATTERN;
}

function parsePort(value, fallback) {
  const parsed = Number(value);
  if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) {
    return parsed;
  }
  return fallback;
}

function drawRoundRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width * 0.5, height * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function createTerrainDetailTexture(rendererInstance) {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }

  ctx.fillStyle = "#6d9356";
  ctx.fillRect(0, 0, size, size);

  const macro = 28;
  for (let y = 0; y < size; y += macro) {
    for (let x = 0; x < size; x += macro) {
      const even = ((x / macro) + (y / macro)) % 2 === 0;
      ctx.fillStyle = even ? "rgba(129, 167, 100, 0.22)" : "rgba(76, 109, 57, 0.18)";
      ctx.fillRect(x, y, macro, macro);
    }
  }

  for (let i = 0; i < 5200; i += 1) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const shade = 92 + Math.floor(Math.random() * 44);
    ctx.fillStyle = `rgb(${shade - 34}, ${shade}, ${shade - 24})`;
    ctx.fillRect(x, y, 1, 1);
  }

  ctx.strokeStyle = "rgba(58, 88, 42, 0.18)";
  ctx.lineWidth = 1;
  for (let i = -size; i < size * 2; i += 24) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i - size, size);
    ctx.stroke();
  }

  ctx.strokeStyle = "rgba(171, 201, 143, 0.12)";
  for (let i = 0; i <= size; i += 32) {
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(56, 56);
  texture.anisotropy = rendererInstance.capabilities.getMaxAnisotropy();
  return texture;
}

function createCity() {
  const root = new THREE.Group();
  const roadMaterial = new THREE.MeshStandardMaterial({
    color: 0x30343a,
    roughness: 0.92,
    metalness: 0.02,
  });
  const sidewalkMaterial = new THREE.MeshStandardMaterial({
    color: 0xbeb9ae,
    roughness: 0.97,
    metalness: 0.0,
  });
  const lawnMaterial = new THREE.MeshStandardMaterial({
    color: 0x7ea85a,
    roughness: 0.98,
    metalness: 0.0,
  });

  const road = new THREE.Mesh(
    new THREE.BoxGeometry(WORLD_SIZE * 0.92, 0.08, WORLD_SIZE * 0.92),
    roadMaterial,
  );
  road.position.y = 0.04;
  road.receiveShadow = true;
  root.add(road);

  addRoadMarkings(root);

  const blocks = getCityBlocks();
  for (const block of blocks) {
    const sidewalk = new THREE.Mesh(
      new THREE.BoxGeometry(CITY_BLOCK_OUTER_SIZE, CITY_SIDEWALK_HEIGHT, CITY_BLOCK_OUTER_SIZE),
      sidewalkMaterial,
    );
    sidewalk.position.set(block.centerX, CITY_SIDEWALK_HEIGHT * 0.5, block.centerZ);
    sidewalk.castShadow = true;
    sidewalk.receiveShadow = true;
    root.add(sidewalk);

    const lawn = new THREE.Mesh(
      new THREE.BoxGeometry(CITY_LAWN_SIZE, CITY_LAWN_HEIGHT, CITY_LAWN_SIZE),
      lawnMaterial,
    );
    lawn.position.set(block.centerX, CITY_LAWN_HEIGHT * 0.5, block.centerZ);
    lawn.castShadow = true;
    lawn.receiveShadow = true;
    root.add(lawn);

    addBlockBuildings(root, block.centerX, block.centerZ);
    addBlockLamps(root, block.centerX, block.centerZ);
  }

  return { root };
}

function addRoadMarkings(root) {
  const lineMaterial = new THREE.MeshStandardMaterial({
    color: 0xf4ecd6,
    roughness: 0.76,
    metalness: 0.0,
  });
  const center = -((CITY_BLOCK_COUNT - 1) * CITY_BLOCK_PITCH) * 0.5;

  for (let index = 0; index < CITY_BLOCK_COUNT; index += 1) {
    const axis = center + index * CITY_BLOCK_PITCH;
    const horizontal = new THREE.Mesh(
      new THREE.BoxGeometry(WORLD_SIZE * 0.86, 0.03, 0.9),
      lineMaterial,
    );
    horizontal.position.set(0, 0.065, axis + CITY_BLOCK_OUTER_SIZE * 0.5 + 10);
    horizontal.receiveShadow = true;
    root.add(horizontal);

    const vertical = new THREE.Mesh(
      new THREE.BoxGeometry(0.9, 0.03, WORLD_SIZE * 0.86),
      lineMaterial,
    );
    vertical.position.set(axis + CITY_BLOCK_OUTER_SIZE * 0.5 + 10, 0.065, 0);
    vertical.receiveShadow = true;
    root.add(vertical);
  }
}

function getCityBlocks() {
  const blocks = [];
  const start = -((CITY_BLOCK_COUNT - 1) * CITY_BLOCK_PITCH) * 0.5;

  for (let row = 0; row < CITY_BLOCK_COUNT; row += 1) {
    for (let col = 0; col < CITY_BLOCK_COUNT; col += 1) {
      blocks.push({
        centerX: start + col * CITY_BLOCK_PITCH,
        centerZ: start + row * CITY_BLOCK_PITCH,
      });
    }
  }

  return blocks;
}

function addBlockBuildings(root, centerX, centerZ) {
  const corners = [
    { xSign: -1, zSign: -1, seed: 1 },
    { xSign: 1, zSign: -1, seed: 2 },
    { xSign: -1, zSign: 1, seed: 3 },
    { xSign: 1, zSign: 1, seed: 4 },
  ];

  for (const corner of corners) {
    const width = THREE.MathUtils.lerp(
      14,
      21,
      rand2(centerX * 0.013 + corner.seed, centerZ * 0.017 + corner.seed),
    );
    const depth = THREE.MathUtils.lerp(
      14,
      21,
      rand2(centerX * 0.021 + corner.seed, centerZ * 0.019 + corner.seed),
    );
    const height = THREE.MathUtils.lerp(
      16,
      42,
      rand2(centerX * 0.027 + corner.seed, centerZ * 0.031 + corner.seed),
    );
    const x =
      centerX + corner.xSign * ((CITY_LAWN_SIZE * 0.5) - (width * 0.5) - CITY_BUILDING_EDGE_OFFSET);
    const z =
      centerZ + corner.zSign * ((CITY_LAWN_SIZE * 0.5) - (depth * 0.5) - CITY_BUILDING_EDGE_OFFSET);
    root.add(createBuilding(width, depth, height, x, z, corner.seed));
  }

  const centerWidth = THREE.MathUtils.lerp(16, 24, rand2(centerX * 0.039, centerZ * 0.043));
  const centerDepth = THREE.MathUtils.lerp(10, 15, rand2(centerX * 0.047, centerZ * 0.049));
  const centerHeight = THREE.MathUtils.lerp(10, 18, rand2(centerX * 0.053, centerZ * 0.059));
  root.add(createBuilding(centerWidth, centerDepth, centerHeight, centerX, centerZ, 8));
}

function createBuilding(width, depth, height, x, z, seed) {
  const root = new THREE.Group();
  root.position.set(x, 0, z);

  const hueSeed = rand2(x * 0.11 + seed, z * 0.09 + seed);
  const wallColor = new THREE.Color().setHSL(
    THREE.MathUtils.lerp(0.02, 0.12, hueSeed),
    THREE.MathUtils.lerp(0.18, 0.32, hueSeed),
    THREE.MathUtils.lerp(0.46, 0.68, hueSeed),
  );
  const wallMaterial = new THREE.MeshStandardMaterial({
    color: wallColor,
    roughness: 0.88,
    metalness: 0.04,
  });
  const roofMaterial = new THREE.MeshStandardMaterial({
    color: 0x5e3e31,
    roughness: 0.84,
    metalness: 0.02,
  });
  const glassMaterial = new THREE.MeshStandardMaterial({
    color: 0xc7eefb,
    emissive: 0x9fd2f0,
    emissiveIntensity: 0.12,
    roughness: 0.22,
    metalness: 0.08,
  });

  const body = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), wallMaterial);
  body.position.y = height * 0.5;
  body.castShadow = true;
  body.receiveShadow = true;
  root.add(body);

  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(width + 1.1, 1.1, depth + 1.1),
    roofMaterial,
  );
  roof.position.y = height + 0.55;
  roof.castShadow = true;
  roof.receiveShadow = true;
  root.add(roof);

  const windowRows = Math.max(2, Math.floor(height / 6));
  const leftEdge = -width * 0.5 + 1.4;
  const bottom = 2.2;
  for (let row = 0; row < windowRows; row += 1) {
    const y = bottom + row * 4.5;
    const frontWindow = new THREE.Mesh(new THREE.BoxGeometry(2.1, 2.5, 0.2), glassMaterial);
    frontWindow.position.set(leftEdge + (row % 3) * ((width - 2.8) / 3), y, depth * 0.5 + 0.11);
    root.add(frontWindow);

    const backWindow = frontWindow.clone();
    backWindow.position.z *= -1;
    root.add(backWindow);
  }

  return root;
}

function addBlockLamps(root, centerX, centerZ) {
  const positions = [
    { x: centerX - CITY_LAMP_OFFSET, z: centerZ - CITY_BLOCK_OUTER_SIZE * 0.5 + 6 },
    { x: centerX + CITY_LAMP_OFFSET, z: centerZ - CITY_BLOCK_OUTER_SIZE * 0.5 + 6 },
    { x: centerX - CITY_LAMP_OFFSET, z: centerZ + CITY_BLOCK_OUTER_SIZE * 0.5 - 6 },
    { x: centerX + CITY_LAMP_OFFSET, z: centerZ + CITY_BLOCK_OUTER_SIZE * 0.5 - 6 },
    { x: centerX - CITY_BLOCK_OUTER_SIZE * 0.5 + 6, z: centerZ - CITY_LAMP_OFFSET },
    { x: centerX - CITY_BLOCK_OUTER_SIZE * 0.5 + 6, z: centerZ + CITY_LAMP_OFFSET },
    { x: centerX + CITY_BLOCK_OUTER_SIZE * 0.5 - 6, z: centerZ - CITY_LAMP_OFFSET },
    { x: centerX + CITY_BLOCK_OUTER_SIZE * 0.5 - 6, z: centerZ + CITY_LAMP_OFFSET },
  ];

  for (const position of positions) {
    root.add(createStreetLamp(position.x, position.z));
  }
}

function createStreetLamp(x, z) {
  const root = new THREE.Group();
  root.position.set(x, 0, z);

  const postMaterial = new THREE.MeshStandardMaterial({
    color: 0x40444b,
    roughness: 0.7,
    metalness: 0.22,
  });
  const lampMaterial = new THREE.MeshStandardMaterial({
    color: 0xfff5cb,
    emissive: 0xffde7b,
    emissiveIntensity: 0.85,
    roughness: 0.4,
    metalness: 0.02,
  });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.48, 0.45, 10), postMaterial);
  base.position.y = 0.22;
  base.castShadow = true;
  base.receiveShadow = true;
  root.add(base);

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 7.2, 10), postMaterial);
  pole.position.y = 3.9;
  pole.castShadow = true;
  pole.receiveShadow = true;
  root.add(pole);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 1.2), postMaterial);
  arm.position.set(0, 7.2, 0.45);
  arm.castShadow = true;
  root.add(arm);

  const glow = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 10), lampMaterial);
  glow.position.set(0, 6.85, 1);
  root.add(glow);

  return root;
}

function createJungleCanopy() {
  const root = new THREE.Group();
  const leafGeometry = new THREE.SphereGeometry(1, 8, 6);
  const leafMaterial = new THREE.MeshBasicMaterial({
    color: 0x1f4d26,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });

  for (let i = 0; i < 220; i += 1) {
    const leaf = new THREE.Mesh(leafGeometry, leafMaterial);
    const radius = THREE.MathUtils.lerp(18, WORLD_SIZE * 0.46, rand2(i * 1.31, i * 1.79));
    const angle = rand2(i * 2.13, i * 2.47) * Math.PI * 2;
    leaf.position.set(
      Math.cos(angle) * radius,
      THREE.MathUtils.lerp(34, 74, rand2(i * 2.81, i * 3.17)),
      Math.sin(angle) * radius,
    );
    const horizontalScale = THREE.MathUtils.lerp(10, 28, rand2(i * 3.59, i * 3.83));
    leaf.scale.set(
      horizontalScale,
      THREE.MathUtils.lerp(2.8, 6.8, rand2(i * 4.19, i * 4.43)),
      horizontalScale * THREE.MathUtils.lerp(0.7, 1.25, rand2(i * 4.71, i * 4.97)),
    );
    root.add(leaf);
  }

  return root;
}
