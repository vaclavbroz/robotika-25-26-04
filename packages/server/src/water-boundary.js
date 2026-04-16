const WORLD_SIZE = 500;
const WATER_LEVEL = -4.4;
const WATER_SURFACE_Y = WATER_LEVEL + 0.34;
const PLAYER_RADIUS = 0.75;
const GROUND_CONTACT_VISUAL_BIAS = 0.03;
const BRIDGE_CENTER_X = 0;
const BRIDGE_CENTER_Z = 0;
const BRIDGE_DECK_Y = WATER_SURFACE_Y + 1.5;
const BRIDGE_LENGTH = 74;
const BRIDGE_WIDTH = 8;
const BRIDGE_MARGIN = 1.2;

export function minimumPlayerYAt(x, z) {
  const terrainBase = terrainBaseForSphereAt(x, z, PLAYER_RADIUS);
  const bridgeSurfaceY = bridgeDeckSurfaceYAt(x, z);
  if (bridgeSurfaceY === null) {
    return 0;
  }
  return Math.max(0, bridgeSurfaceY - terrainBase);
}

function terrainHeight(x, z) {
  const distanceFromCenter = Math.hypot(x, z);
  const centerRadius = WORLD_SIZE * 0.34;
  const transition = WORLD_SIZE * 0.22;
  const t = clamp((distanceFromCenter - centerRadius) / transition, 0, 1);
  const edgeLift = smoothstep(t);

  const broad = fbm(x * 0.006, z * 0.006, 2, 2.0, 0.5) * 1.2;
  const soft = fbm(x * 0.016, z * 0.016, 2, 2.0, 0.5) * 0.55;
  const baseHeight = 1.9 + broad + soft + edgeLift * 1.8;
  const riverbed = carveRiver(x, z);
  const lakes = carveLakes(x, z);

  return Math.min(baseHeight, riverbed, lakes);
}

function terrainBaseForSphereAt(x, z, radius) {
  let requiredCenterY = terrainHeight(x, z) + radius;
  const rings = [
    { scale: 0.5, samples: 8 },
    { scale: 0.95, samples: 12 },
  ];

  for (const ring of rings) {
    const d = radius * ring.scale;
    const centerLift = Math.sqrt(Math.max(0, radius * radius - d * d));
    for (let i = 0; i < ring.samples; i += 1) {
      const angle = (i / ring.samples) * Math.PI * 2;
      const sx = x + Math.cos(angle) * d;
      const sz = z + Math.sin(angle) * d;
      const h = terrainHeight(sx, sz);
      requiredCenterY = Math.max(requiredCenterY, h + centerLift);
    }
  }

  return requiredCenterY - radius - GROUND_CONTACT_VISUAL_BIAS;
}

function carveRiver(x, z) {
  const centerZ = riverCenterZ(x);
  const halfWidth = riverHalfWidth(x);
  const normalizedDistance = Math.abs(z - centerZ) / halfWidth;
  if (normalizedDistance >= 1.15) {
    return Infinity;
  }

  const channel = smoothPulse(1 - clamp(normalizedDistance, 0, 1));
  const bank = smoothPulse(1 - clamp((normalizedDistance - 1) / 0.15, 0, 1));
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

    const basin = smoothPulse(1 - clamp(normalized, 0, 1));
    const shore = 1 - clamp((normalized - 1) / (lake.shore / Math.max(lake.radiusX, lake.radiusZ)), 0, 1);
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

  const nx0 = lerp(n00, n10, u);
  const nx1 = lerp(n01, n11, u);
  return lerp(nx0, nx1, v) * 2 - 1;
}

function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

function smoothPulse(t) {
  const clamped = clamp(t, 0, 1);
  return clamped * clamped * (3 - 2 * clamped);
}

function rand2(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}
