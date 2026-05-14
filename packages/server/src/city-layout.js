const CITY_BLOCK_COUNT = 5;
const BLOCK_PITCH = 90;
const BLOCK_OUTER_SIZE = 70;
const BLOCK_LAWN_SIZE = 58;
const BUILDING_EDGE_OFFSET = 4;
const LAMP_OFFSET = 26;

export function createStaticCityColliders() {
  const colliders = [];

  for (const block of getCityBlocks()) {
    colliders.push(...createBlockBuildingColliders(block.centerX, block.centerZ));
    colliders.push(...createBlockLampColliders(block.centerX, block.centerZ));
  }

  return colliders;
}

function getCityBlocks() {
  const blocks = [];
  const start = -((CITY_BLOCK_COUNT - 1) * BLOCK_PITCH) * 0.5;

  for (let row = 0; row < CITY_BLOCK_COUNT; row += 1) {
    for (let col = 0; col < CITY_BLOCK_COUNT; col += 1) {
      blocks.push({
        centerX: start + col * BLOCK_PITCH,
        centerZ: start + row * BLOCK_PITCH,
      });
    }
  }

  return blocks;
}

function createBlockBuildingColliders(centerX, centerZ) {
  const colliders = [];
  const corners = [
    { xSign: -1, zSign: -1, seed: 1 },
    { xSign: 1, zSign: -1, seed: 2 },
    { xSign: -1, zSign: 1, seed: 3 },
    { xSign: 1, zSign: 1, seed: 4 },
  ];

  for (const corner of corners) {
    const width = lerp(14, 21, rand2(centerX * 0.013 + corner.seed, centerZ * 0.017 + corner.seed));
    const depth = lerp(14, 21, rand2(centerX * 0.021 + corner.seed, centerZ * 0.019 + corner.seed));
    const x =
      centerX + corner.xSign * ((BLOCK_LAWN_SIZE * 0.5) - (width * 0.5) - BUILDING_EDGE_OFFSET);
    const z =
      centerZ + corner.zSign * ((BLOCK_LAWN_SIZE * 0.5) - (depth * 0.5) - BUILDING_EDGE_OFFSET);

    colliders.push({
      kind: "box",
      minX: x - width * 0.5,
      maxX: x + width * 0.5,
      minZ: z - depth * 0.5,
      maxZ: z + depth * 0.5,
    });
  }

  const midWidth = lerp(16, 24, rand2(centerX * 0.027, centerZ * 0.031));
  const midDepth = lerp(10, 15, rand2(centerX * 0.039, centerZ * 0.037));
  colliders.push({
    kind: "box",
    minX: centerX - midWidth * 0.5,
    maxX: centerX + midWidth * 0.5,
    minZ: centerZ - midDepth * 0.5,
    maxZ: centerZ + midDepth * 0.5,
  });

  return colliders;
}

function createBlockLampColliders(centerX, centerZ) {
  const colliders = [];
  const positions = [
    { x: centerX - LAMP_OFFSET, z: centerZ - BLOCK_OUTER_SIZE * 0.5 + 6 },
    { x: centerX + LAMP_OFFSET, z: centerZ - BLOCK_OUTER_SIZE * 0.5 + 6 },
    { x: centerX - LAMP_OFFSET, z: centerZ + BLOCK_OUTER_SIZE * 0.5 - 6 },
    { x: centerX + LAMP_OFFSET, z: centerZ + BLOCK_OUTER_SIZE * 0.5 - 6 },
    { x: centerX - BLOCK_OUTER_SIZE * 0.5 + 6, z: centerZ - LAMP_OFFSET },
    { x: centerX - BLOCK_OUTER_SIZE * 0.5 + 6, z: centerZ + LAMP_OFFSET },
    { x: centerX + BLOCK_OUTER_SIZE * 0.5 - 6, z: centerZ - LAMP_OFFSET },
    { x: centerX + BLOCK_OUTER_SIZE * 0.5 - 6, z: centerZ + LAMP_OFFSET },
  ];

  for (const position of positions) {
    colliders.push({
      kind: "circle",
      x: position.x,
      z: position.z,
      radius: 0.7,
    });
  }

  return colliders;
}

function rand2(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}
