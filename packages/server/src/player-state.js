import { minimumPlayerYAt } from "./water-boundary.js";

export class PlayerState {
  constructor({
    playerId,
    position,
    velocity,
    onGround,
    name,
    jumpRequested,
    jumpCooldownRemaining,
    moveX,
    moveZ,
    yaw,
    pitch,
    boostRequested,
    boostActive,
    boostRemainingSeconds,
    boostCooldownRemainingSeconds,
    avatar,
  }) {
    this.playerId = playerId;
    this.position = { ...position };
    this.velocity = { ...velocity };
    this.onGround = onGround;
    this.name = name;
    this.jumpRequested = jumpRequested;
    this.jumpCooldownRemaining = jumpCooldownRemaining;
    this.moveX = moveX;
    this.moveZ = moveZ;
    this.yaw = yaw;
    this.pitch = pitch;
    this.boostRequested = boostRequested;
    this.boostActive = boostActive;
    this.boostRemainingSeconds = boostRemainingSeconds;
    this.boostCooldownRemainingSeconds = boostCooldownRemainingSeconds;
    this.avatar = {
      color: normalizeAvatarColor(avatar?.color),
      pattern: sanitizeAvatarPattern(avatar?.pattern),
    };
  }

  static createInitial(playerId) {
    return new PlayerState({
      playerId,
      position: { x: 0, y: 0, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
      onGround: true,
      name: undefined,
      jumpRequested: false,
      jumpCooldownRemaining: 0,
      moveX: 0,
      moveZ: 0,
      yaw: 0,
      pitch: 0,
      boostRequested: false,
      boostActive: false,
      boostRemainingSeconds: 15,
      boostCooldownRemainingSeconds: 0,
      avatar: {
        color: "#3c74d4",
        pattern: "stripes",
      },
    });
  }

  setName(rawName) {
    if (typeof rawName !== "string") {
      return;
    }
    this.name = rawName.slice(0, 32);
  }

  setAvatar(rawAvatar) {
    if (!rawAvatar || typeof rawAvatar !== "object") {
      return;
    }
    this.avatar = {
      color: normalizeAvatarColor(rawAvatar.color),
      pattern: sanitizeAvatarPattern(rawAvatar.pattern),
    };
  }

  requestJump() {
    this.jumpRequested = true;
  }

  applyInput(input) {
    this.yaw = normalizeAngle(input.yaw);
    this.pitch = clamp(input.pitch, -Math.PI / 2, Math.PI / 2);
    const localX = clamp(input.moveX, -1, 1);
    const localZ = clamp(input.moveZ, -1, 1);
    const normalized = normalizeStick(localX, localZ);
    const sinYaw = Math.sin(this.yaw);
    const cosYaw = Math.cos(this.yaw);

    this.moveX = normalized.x * cosYaw + normalized.z * sinYaw;
    this.moveZ = normalized.x * sinYaw - normalized.z * cosYaw;

    if (input.jumpRequested) {
      this.requestJump();
    }

    this.boostRequested = input.boostRequested === true;
  }

  simulateTick(dtSeconds, config) {
    const nextBoostCooldown = Math.max(0, this.boostCooldownRemainingSeconds - dtSeconds);
    this.boostCooldownRemainingSeconds = nextBoostCooldown;

    if (!this.boostActive && this.boostCooldownRemainingSeconds <= 0) {
      this.boostRemainingSeconds = config.boostDurationSeconds;
    }

    if (
      this.boostRequested &&
      !this.boostActive &&
      this.boostRemainingSeconds > 0 &&
      this.boostCooldownRemainingSeconds <= 0
    ) {
      this.boostActive = true;
    }

    if (this.boostActive) {
      this.boostRemainingSeconds = Math.max(0, this.boostRemainingSeconds - dtSeconds);
      if (!this.boostRequested || this.boostRemainingSeconds <= 0) {
        this.boostActive = false;
        this.boostRemainingSeconds = 0;
        this.boostCooldownRemainingSeconds = config.boostCooldownSeconds;
      }
    }

    const speedMultiplier = this.boostActive ? config.boostMultiplier : 1;
    const control = this.onGround ? 1 : config.airControl;
    const accelStep = config.maxAcceleration * speedMultiplier * control * dtSeconds;

    this.velocity.x += this.moveX * accelStep;
    this.velocity.z += this.moveZ * accelStep;

    const frictionMultiplier = this.boostActive ? (config.boostFrictionMultiplier ?? 1) : 1;
    const friction = (this.onGround ? config.friction : config.airFriction) * frictionMultiplier;
    applyHorizontalFriction(this.velocity, friction * dtSeconds);

    clampHorizontalSpeed(
      this.velocity,
      (config.maxBumpSpeed ?? config.maxSpeed) * speedMultiplier,
    );

    const cooldown = Math.max(0, this.jumpCooldownRemaining - dtSeconds);
    this.jumpCooldownRemaining = cooldown;

    if (this.jumpRequested && this.onGround && this.jumpCooldownRemaining <= 0) {
      this.velocity.y = config.jumpSpeed;
      this.onGround = false;
      this.jumpCooldownRemaining = config.jumpCooldownSeconds;
    }
    this.jumpRequested = false;

    this.velocity.y -= config.gravity * dtSeconds;
    this.position.x += this.velocity.x * dtSeconds;
    this.position.y += this.velocity.y * dtSeconds;
    this.position.z += this.velocity.z * dtSeconds;

    const minY = Math.max(config.groundY, minimumPlayerYAt(this.position.x, this.position.z));
    if (this.position.y <= minY) {
      this.position.y = minY;
      this.velocity.y = 0;
      this.onGround = true;
    } else {
      this.onGround = false;
    }

    this.enforceWorldBounds(config);
    this.resolveStaticCollisions(config);
  }

  enforceWorldBounds(config) {
    const boundedX = clamp(this.position.x, -config.worldHalfExtent, config.worldHalfExtent);
    if (boundedX !== this.position.x) {
      this.position.x = boundedX;
      this.velocity.x = 0;
    }

    const boundedZ = clamp(this.position.z, -config.worldHalfExtent, config.worldHalfExtent);
    if (boundedZ !== this.position.z) {
      this.position.z = boundedZ;
      this.velocity.z = 0;
    }
  }

  toJSON() {
    return {
      playerId: this.playerId,
      position: this.position,
      velocity: this.velocity,
      onGround: this.onGround,
      name: this.name,
      yaw: this.yaw,
      pitch: this.pitch,
      boostActive: this.boostActive,
      boostRemainingSeconds: this.boostRemainingSeconds,
      boostCooldownRemainingSeconds: this.boostCooldownRemainingSeconds,
      avatar: this.avatar,
    };
  }

  resolveStaticCollisions(config) {
    const colliders = Array.isArray(config.staticColliders) ? config.staticColliders : [];
    const radius = config.playerCollisionRadius ?? 0.75;
    const tiny = 1e-6;

    for (let pass = 0; pass < 2; pass += 1) {
      for (const collider of colliders) {
        if (collider?.kind === "box") {
          resolveBoxCollision(this, collider, radius, tiny);
          continue;
        }
        if (collider?.kind === "circle") {
          resolveCircleCollision(this, collider, radius, tiny);
        }
      }
    }
  }
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(min, Math.min(max, value));
}

function normalizeAngle(value) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const wrapped = ((value + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  return wrapped;
}

function applyHorizontalFriction(velocity, amount) {
  const speed = Math.hypot(velocity.x, velocity.z);
  if (speed === 0) {
    return;
  }
  const reduced = Math.max(0, speed - amount);
  if (reduced === 0) {
    velocity.x = 0;
    velocity.z = 0;
    return;
  }
  const scale = reduced / speed;
  velocity.x *= scale;
  velocity.z *= scale;
}

function clampHorizontalSpeed(velocity, maxSpeed) {
  const horizontalSpeed = Math.hypot(velocity.x, velocity.z);
  if (horizontalSpeed <= maxSpeed) {
    return;
  }
  const scale = maxSpeed / horizontalSpeed;
  velocity.x *= scale;
  velocity.z *= scale;
}

function resolveBoxCollision(player, collider, radius, tiny) {
  const nearestX = clamp(player.position.x, collider.minX, collider.maxX);
  const nearestZ = clamp(player.position.z, collider.minZ, collider.maxZ);
  let dx = player.position.x - nearestX;
  let dz = player.position.z - nearestZ;
  let distanceSq = dx * dx + dz * dz;
  if (distanceSq >= radius * radius) {
    return;
  }

  if (distanceSq <= tiny) {
    const leftGap = Math.abs(player.position.x - collider.minX);
    const rightGap = Math.abs(collider.maxX - player.position.x);
    const topGap = Math.abs(player.position.z - collider.minZ);
    const bottomGap = Math.abs(collider.maxZ - player.position.z);
    const minGap = Math.min(leftGap, rightGap, topGap, bottomGap);

    if (minGap === leftGap) {
      player.position.x = collider.minX - radius;
      player.velocity.x = Math.min(0, player.velocity.x);
      return;
    }
    if (minGap === rightGap) {
      player.position.x = collider.maxX + radius;
      player.velocity.x = Math.max(0, player.velocity.x);
      return;
    }
    if (minGap === topGap) {
      player.position.z = collider.minZ - radius;
      player.velocity.z = Math.min(0, player.velocity.z);
      return;
    }

    player.position.z = collider.maxZ + radius;
    player.velocity.z = Math.max(0, player.velocity.z);
    return;
  }

  const distance = Math.sqrt(distanceSq);
  const penetration = radius - distance;
  dx /= distance;
  dz /= distance;
  player.position.x += dx * penetration;
  player.position.z += dz * penetration;
  if (Math.abs(dx) >= Math.abs(dz)) {
    player.velocity.x = 0;
    return;
  }
  player.velocity.z = 0;
}

function resolveCircleCollision(player, collider, radius, tiny) {
  const dx = player.position.x - collider.x;
  const dz = player.position.z - collider.z;
  const combinedRadius = radius + collider.radius;
  const distanceSq = dx * dx + dz * dz;
  if (distanceSq >= combinedRadius * combinedRadius) {
    return;
  }

  if (distanceSq <= tiny) {
    player.position.x = collider.x + combinedRadius;
    player.velocity.x = Math.max(0, player.velocity.x);
    return;
  }

  const distance = Math.sqrt(distanceSq);
  const penetration = combinedRadius - distance;
  const nx = dx / distance;
  const nz = dz / distance;
  player.position.x += nx * penetration;
  player.position.z += nz * penetration;
  if (Math.abs(nx) >= Math.abs(nz)) {
    player.velocity.x = 0;
    return;
  }
  player.velocity.z = 0;
}

function normalizeStick(x, z) {
  const length = Math.hypot(x, z);
  if (length <= 1 || length === 0) {
    return { x, z };
  }
  return { x: x / length, z: z / length };
}

function normalizeAvatarColor(rawColor) {
  if (typeof rawColor !== "string") {
    return "#3c74d4";
  }
  const trimmed = rawColor.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  return "#3c74d4";
}

function sanitizeAvatarPattern(rawPattern) {
  if (rawPattern === "stripes" || rawPattern === "checker") {
    return rawPattern;
  }
  return "stripes";
}
