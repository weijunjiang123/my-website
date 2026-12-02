import {
  BOARD_CONTACT,
  BOARD_FOOTPRINT,
  PARK_CURB_WIDTH,
  DIMENSIONS,
  PARK_SIZE,
  STAIR_HEIGHT,
  STAIR_STEPS,
  STAIR_START,
  STAIR_TOP,
  STAIR_RUN,
  RUNUP_END as STAIR_RUNUP_END,
  ACCESS_END as STAIR_ACCESS_END,
  STAIR_RAIL_MIN,
  STAIR_RAIL_MAX,
  stairHeight,
  stairGradient,
  stairRailHeight,
  toLocal,
  toWorld,
} from "./types";
import type { ParkProp } from "./types";

export type SimulationInput = {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
};
export type Trick = "ollie" | "kickflip" | "heelflip";
export type GrindState = {
  propId: string;
  label: string;
  axis: "x" | "z";
  position: number;
  cross: number;
  targetCross: number;
  min: number;
  max: number;
  direction: 1 | -1;
  speed: number;
  travelHeading: number;
  boardAngle: number;
  contactY: number;
  entrySteer: number;
  pitchOffset: number;
  rollOffset: number;
  slope: number;
};
export type SkateState = {
  x: number;
  z: number;
  y: number;
  heading: number;
  travelHeading: number;
  speed: number;
  vy: number;
  grounded: boolean;
  pitch: number;
  roll: number;
  flipAngle: number;
  trickName: string;
  trickTime: number;
  grind: GrindState | null;
  distance: number;
};
export type Surface = {
  height: number;
  gradientX: number;
  gradientZ: number;
  propId: string | null;
};
type RailPath = { axis: "x" | "z"; cross: number; min: number; max: number };
type RotationTrack = {
  from: number;
  to: number;
  start: number;
  duration: number;
  velocity: number;
};
const GRAVITY = 15,
  OLLIE_SPEED = 6.2,
  MAX_SPEED = 7.5,
  STEP_HEIGHT = 0.13;
const SUBSTEP = 1 / 120,
  TAU = Math.PI * 2,
  RAIL_CATCH_REACH = 0.19,
  RAIL_ALIGNMENT = Math.cos(Math.PI / 6),
  LEDGE_ALIGNMENT = Math.cos(Math.PI / 7);
const TABLE_TOP_HALF_DEPTH = 0.475,
  TABLE_BENCH_INNER = 0.66,
  TABLE_BENCH_HEIGHT = 0.55;
const TRUCK_Z = 0.36,
  WHEEL_X = 0.16,
  EPSILON = 1e-8;
const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));
const approach = (value: number, target: number, rate: number, dt: number) =>
  target + (value - target) * Math.exp(-rate * dt);
const wrapAngle = (value: number) =>
  Math.atan2(Math.sin(value), Math.cos(value));
const isStairs = (prop: ParkProp) =>
  prop.kind === "stairs" || prop.kind === "stairrail";
const FLOOR: Surface = { height: 0, gradientX: 0, gradientZ: 0, propId: null };
function localHeight(prop: ParkProp, z: number) {
  if (isStairs(prop)) return stairHeight(z);
  const size = DIMENSIONS[prop.kind];
  if (prop.kind === "ramp")
    return clamp(z / size.depth + 0.5, 0, 1) * size.height;
  if (prop.kind === "table")
    return Math.abs(z) <= TABLE_TOP_HALF_DEPTH + EPSILON
      ? size.height
      : Math.abs(z) >= TABLE_BENCH_INNER - EPSILON
        ? TABLE_BENCH_HEIGHT
        : 0;
  return size.height;
}

export function sampleSurface(
  prop: ParkProp,
  x: number,
  z: number,
): Surface | null {
  if (prop.kind === "rail") return null;
  const local = toLocal(prop, x, z),
    size = DIMENSIONS[prop.kind];
  if (
    Math.abs(local.x) > size.width / 2 + EPSILON ||
    Math.abs(local.z) > size.depth / 2 + EPSILON
  )
    return null;
  if (
    prop.kind === "table" &&
    Math.abs(local.z) > TABLE_TOP_HALF_DEPTH + EPSILON &&
    Math.abs(local.z) < TABLE_BENCH_INNER - EPSILON
  )
    return null;
  const gradient = isStairs(prop)
    ? stairGradient(local.z)
    : prop.kind === "ramp"
      ? size.height / size.depth
      : 0;
  return {
    height: localHeight(prop, local.z),
    gradientX: gradient * Math.sin(prop.rotation),
    gradientZ: gradient * Math.cos(prop.rotation),
    propId: prop.id,
  };
}

function pathsFor(prop: ParkProp): RailPath[] {
  const size = DIMENSIONS[prop.kind];
  if (prop.kind === "rail")
    return [
      {
        axis: "x",
        cross: 0,
        min: -size.width / 2 + 0.04,
        max: size.width / 2 - 0.04,
      },
    ];
  if (prop.kind === "ledge")
    return [-1, 1].map((side) => ({
      axis: "x",
      cross: (side * size.depth) / 2,
      min: -size.width / 2 + 0.04,
      max: size.width / 2 - 0.04,
    }));
  if (prop.kind === "stairrail")
    return [{ axis: "z", cross: 0, min: STAIR_RAIL_MIN, max: STAIR_RAIL_MAX }];
  return [];
}

function rotatedContact(
  heading: number,
  pitch: number,
  roll: number,
  y: number,
  z: number,
  x = 0,
) {
  const x1 = Math.cos(roll) * x - Math.sin(roll) * y,
    y1 = Math.sin(roll) * x + Math.cos(roll) * y;
  const y2 = Math.cos(pitch) * y1 - Math.sin(pitch) * z;
  const z2 = Math.sin(pitch) * y1 + Math.cos(pitch) * z;
  return {
    x: Math.cos(heading) * x1 + Math.sin(heading) * z2,
    y: y2,
    z: -Math.sin(heading) * x1 + Math.cos(heading) * z2,
  };
}

type Motion = { x: number; z: number };
type SweepHit = { time: number; normal: Motion; depth: number; curb?: boolean };
type WallPart = {
  minZ: number;
  maxZ: number;
  height: number;
  bank?: "front" | "rear";
};

function wallParts(prop: ParkProp): WallPart[] {
  const { depth, height } = DIMENSIONS[prop.kind];
  switch (prop.kind) {
    case "rail":
      return [];
    case "table":
      return [
        { minZ: -TABLE_TOP_HALF_DEPTH, maxZ: TABLE_TOP_HALF_DEPTH, height },
        {
          minZ: -depth / 2,
          maxZ: -TABLE_BENCH_INNER,
          height: TABLE_BENCH_HEIGHT,
        },
        {
          minZ: TABLE_BENCH_INNER,
          maxZ: depth / 2,
          height: TABLE_BENCH_HEIGHT,
        },
      ];
    case "stairs":
    case "stairrail":
      return [
        ...Array.from({ length: STAIR_STEPS }, (_, i) => ({
          minZ: STAIR_START + (i * STAIR_RUN) / STAIR_STEPS,
          maxZ: STAIR_START + ((i + 1) * STAIR_RUN) / STAIR_STEPS,
          height: ((i + 1) * STAIR_HEIGHT) / STAIR_STEPS,
        })),
        { minZ: STAIR_TOP, maxZ: STAIR_RUNUP_END, height: STAIR_HEIGHT },
        {
          minZ: STAIR_RUNUP_END,
          maxZ: STAIR_ACCESS_END,
          height: STAIR_HEIGHT,
          bank: "rear",
        },
      ];
    default:
      return [
        {
          minZ: -depth / 2,
          maxZ: depth / 2,
          height,
          bank: prop.kind === "ramp" ? "front" : undefined,
        },
      ];
  }
}

// Continuous SAT for a board-sized oriented box and one static prop in prop space.
function sweepBox(
  start: Motion,
  move: Motion,
  halfX: number,
  minZ: number,
  maxZ: number,
  angle: number,
  halfWidth: number,
  halfLength: number,
): SweepHit | null {
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const centerZ = (minZ + maxZ) / 2,
    halfZ = (maxZ - minZ) / 2;
  const axes = [
    { x: 1, z: 0 },
    { x: 0, z: 1 },
    { x: c, z: -s },
    { x: s, z: c },
  ];
  let entry = -Infinity,
    exit = 1,
    contact = axes[0],
    push = axes[0],
    depth = Infinity;
  for (const axis of axes) {
    const d = axis.x * start.x + axis.z * (start.z - centerZ);
    const v = axis.x * move.x + axis.z * move.z;
    const radius =
      Math.abs(axis.x) * halfX +
      Math.abs(axis.z) * halfZ +
      halfWidth * Math.abs(axis.x * c - axis.z * s) +
      halfLength * Math.abs(axis.x * s + axis.z * c);
    const overlap = radius - Math.abs(d);
    if (overlap < depth) {
      depth = overlap;
      const side = Math.sign(d) || -Math.sign(v) || 1;
      push = { x: axis.x * side, z: axis.z * side };
    }
    if (Math.abs(v) < EPSILON) {
      if (overlap <= 0) return null;
      continue;
    }
    const a = (-radius - d) / v,
      b = (radius - d) / v;
    const enter = Math.min(a, b);
    if (enter > entry) {
      entry = enter;
      const side = v > 0 ? -1 : 1;
      contact = { x: axis.x * side, z: axis.z * side };
    }
    exit = Math.min(exit, Math.max(a, b));
    if (entry > exit || exit < 0) return null;
  }
  if (depth > 0) return { time: 0, normal: push, depth };
  return entry >= -EPSILON && entry <= 1
    ? { time: Math.max(0, entry), normal: contact, depth: 0 }
    : null;
}

function rotationAt(track: RotationTrack, time: number) {
  const t = clamp((time - track.start) / track.duration, 0, 1),
    d = track.duration;
  if (time < track.start)
    return { value: track.from, velocity: 0, done: false };
  const t2 = t * t,
    t3 = t2 * t;
  return {
    value:
      (2 * t3 - 3 * t2 + 1) * track.from +
      (t3 - 2 * t2 + t) * d * track.velocity +
      (-2 * t3 + 3 * t2) * track.to,
    velocity:
      ((6 * t2 - 6 * t) * track.from +
        (3 * t2 - 4 * t + 1) * d * track.velocity +
        (-6 * t2 + 6 * t) * track.to) /
      d,
    done: t >= 1,
  };
}

function initialState(): SkateState {
  return {
    x: -5,
    z: 0.3,
    y: 0,
    heading: Math.PI / 2,
    travelHeading: Math.PI / 2,
    speed: 0,
    vy: 0,
    grounded: true,
    pitch: 0,
    roll: 0,
    flipAngle: 0,
    trickName: "",
    trickTime: 0,
    grind: null,
    distance: 0,
  };
}

export class SkateSimulation {
  readonly state: SkateState = initialState();
  private props: ParkProp[] = [];
  private walls: { prop: ParkProp; parts: WallPart[]; radius: number }[] = [];
  private pressedAgainstWall = false;
  private slideHeading: number | null = null;
  private time = 0;
  private grindCooldown = 0;
  private flightActive = false;
  private flightX = 0;
  private flightZ = 0;
  private flip: RotationTrack | null = null;
  private catching = false;
  private flippedThisJump = false;
  private lastPopAt = -Infinity;

  constructor(props: ParkProp[]) {
    this.setProps(props);
  }

  setProps(props: ParkProp[]) {
    this.props = props
      .filter(
        (prop) =>
          prop.kind in DIMENSIONS &&
          Number.isFinite(prop.x) &&
          Number.isFinite(prop.z) &&
          Number.isFinite(prop.rotation),
      )
      .map((prop) => ({ ...prop }));
    this.walls = this.props.flatMap((prop) => {
      const parts = wallParts(prop);
      const { width, depth } = DIMENSIONS[prop.kind];
      return parts.length
        ? [{ prop, parts, radius: Math.hypot(width, depth) / 2 }]
        : [];
    });
    if (
      this.state.grind &&
      !this.props.some((prop) => prop.id === this.state.grind?.propId)
    )
      this.leaveGrind();
    if (
      this.state.grounded &&
      this.state.y >
        this.surfaceAt(this.state.x, this.state.z).height + STEP_HEIGHT
    ) {
      this.state.grounded = false;
      this.state.vy = 0;
    }
  }

  reset(spawn?: { x: number; z: number; heading: number }) {
    Object.assign(this.state, initialState());
    this.time = 0;
    this.grindCooldown = 0;
    this.pressedAgainstWall = false;
    this.slideHeading = null;
    this.flightActive = false;
    this.flip = null;
    this.catching = false;
    this.flippedThisJump = false;
    this.lastPopAt = -Infinity;
    if (
      spawn &&
      Number.isFinite(spawn.x) &&
      Number.isFinite(spawn.z) &&
      Number.isFinite(spawn.heading)
    ) {
      this.state.x = spawn.x;
      this.state.z = spawn.z;
      this.state.heading = wrapAngle(spawn.heading);
      this.state.travelHeading = this.state.heading;
    }
  }

  jump(trick: Trick = "ollie") {
    const state = this.state;
    const popping = state.grounded || !!state.grind;
    if (
      this.catching ||
      (!popping && (trick === "ollie" || this.flippedThisJump))
    )
      return;
    if (state.grind) this.leaveGrind();
    if (popping) {
      this.ensureFlight();
      state.vy = OLLIE_SPEED;
      state.grounded = false;
      this.lastPopAt = this.time;
      this.flippedThisJump = false;
    }
    if (trick !== "ollie") {
      if (
        !popping &&
        (this.remainingFlight() < 0.44 || this.time - this.lastPopAt > 0.26)
      )
        return;
      this.flippedThisJump = true;
      this.flip = {
        from: 0,
        to: (trick === "kickflip" ? 1 : -1) * TAU,
        start: Math.max(this.time, this.lastPopAt + 0.075),
        duration: 0.4,
        velocity: 0,
      };
    }
    state.trickName = trick.toUpperCase();
    state.trickTime = 1.2;
  }

  step(dt: number, input: SimulationInput) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    let remaining = Math.min(dt, 0.25);
    while (remaining > 1e-8) {
      const delta = Math.min(remaining, SUBSTEP);
      this.substep(delta, input);
      remaining -= delta;
    }
  }

  private surfaceAt(x: number, z: number) {
    let surface = FLOOR;
    for (const prop of this.props) {
      const candidate = sampleSurface(prop, x, z);
      if (candidate && candidate.height >= surface.height) surface = candidate;
    }
    return surface;
  }

  private ensureFlight() {
    if (this.flightActive) return;
    const heading =
      this.slideHeading ??
      this.state.heading + (this.state.speed < 0 ? Math.PI : 0);
    this.flightX = Math.sin(heading) * Math.abs(this.state.speed);
    this.flightZ = Math.cos(heading) * Math.abs(this.state.speed);
    this.slideHeading = null;
    this.flightActive = true;
    this.syncFlightSpeed();
  }

  private syncFlightSpeed() {
    const magnitude = Math.hypot(this.flightX, this.flightZ);
    if (magnitude > 0.001)
      this.state.travelHeading = Math.atan2(this.flightX, this.flightZ);
    this.state.speed =
      magnitude *
      (Math.cos(this.state.heading - this.state.travelHeading) < 0 ? -1 : 1);
  }

  private remainingFlight() {
    const height = Math.max(
      0,
      this.state.y - this.surfaceAt(this.state.x, this.state.z).height,
    );
    return Math.max(
      0,
      (this.state.vy + Math.sqrt(this.state.vy ** 2 + 2 * GRAVITY * height)) /
        GRAVITY,
    );
  }

  private animateFlip() {
    if (!this.flip) return;
    const current = rotationAt(this.flip, this.time);
    this.state.flipAngle = current.done ? 0 : current.value;
    if (current.done) this.flip = null;
  }

  private settleLanding() {
    const state = this.state;
    if (this.flip) {
      const current = rotationAt(this.flip, this.time);
      if (!this.catching) {
        state.trickName = "";
        state.trickTime = 0;
        this.flightX *= 0.3;
        this.flightZ *= 0.3;
        const level = Math.round(current.value / TAU) * TAU;
        this.flip = {
          from: current.value,
          to: level,
          start: this.time,
          duration: Math.max(0.16, Math.abs(level - current.value) / 14),
          velocity: 0,
        };
      }
      const angle = state.flipAngle;
      // Approximate the board envelope as it rocks back onto its wheels.
      state.y +=
        Math.max(
          0,
          0.25 * Math.abs(Math.cos(angle)) +
            0.235 * Math.abs(Math.sin(angle)) -
            0.25,
        ) + 0.012;
      state.grounded = false;
      state.vy = 0;
      this.catching = true;
      return;
    }
    this.catching = false;
    this.flightActive = false;
  }

  private substep(dt: number, input: SimulationInput) {
    const state = this.state;
    this.time += dt;
    this.grindCooldown = Math.max(0, this.grindCooldown - dt);
    state.trickTime = Math.max(0, state.trickTime - dt);
    if (!state.trickTime) state.trickName = "";
    this.animateFlip();
    if (state.grind) {
      this.advanceGrind(dt, input);
      return;
    }
    const previousX = state.x,
      previousZ = state.z,
      previousY = state.y,
      oldSurface = this.surfaceAt(state.x, state.z);
    if (state.grounded && state.y > oldSurface.height + STEP_HEIGHT) {
      state.grounded = false;
      state.vy = 0;
    }
    if (!state.grounded) this.ensureFlight();
    let dx: number, dz: number;
    if (state.grounded) {
      const steering =
        (Number(input.left) - Number(input.right)) *
        (this.pressedAgainstWall
          ? 3.2
          : 1 + Math.min(Math.abs(state.speed) / 4, 1) * 1.15) *
        dt;
      state.heading = wrapAngle(state.heading + steering);
      if (input.forward && !input.backward)
        state.speed += (state.speed < 0 ? 14 : 8.5) * dt;
      else if (input.backward && !input.forward)
        state.speed -= (state.speed > 0.15 ? 13 : 5.5) * dt;
      else state.speed = approach(state.speed, 0, 0.75, dt);
      state.speed -=
        (oldSurface.gradientX * Math.sin(state.heading) +
          oldSurface.gradientZ * Math.cos(state.heading)) *
        GRAVITY *
        0.55 *
        dt;
      state.speed = clamp(state.speed, -MAX_SPEED, MAX_SPEED);
      if (Math.abs(state.speed) < 0.006) state.speed = 0;
      const intended = state.heading + (state.speed < 0 ? Math.PI : 0);
      if (this.slideHeading !== null) {
        const delta = wrapAngle(intended - this.slideHeading);
        this.slideHeading =
          !state.speed ||
          Math.abs(delta) > Math.PI / 2 ||
          Math.abs(delta) < 0.003
            ? null
            : wrapAngle(this.slideHeading + approach(0, delta, 9, dt));
      }
      state.travelHeading = state.speed
        ? wrapAngle(this.slideHeading ?? intended)
        : wrapAngle(state.travelHeading + steering);
      dx = Math.sin(state.travelHeading) * Math.abs(state.speed) * dt;
      dz = Math.cos(state.travelHeading) * Math.abs(state.speed) * dt;
    } else {
      const drag = Math.exp(-0.06 * dt);
      this.flightX *= drag;
      this.flightZ *= drag;
      this.syncFlightSpeed();
      dx = this.flightX * dt;
      dz = this.flightZ * dt;
    }
    this.moveBoard(dx, dz, dt, oldSurface);
    const surface = this.surfaceAt(state.x, state.z);
    if (state.grounded && surface.height >= state.y - STEP_HEIGHT) {
      state.y = surface.height;
      state.vy = 0;
    } else {
      if (state.grounded) {
        state.grounded = false;
        this.ensureFlight();
      }
      state.vy -= GRAVITY * dt;
      state.y += state.vy * dt;
      this.prepareContact(dt);
      if (
        !this.tryGrind(input) &&
        state.vy <= 0 &&
        state.y <= surface.height &&
        previousY >= surface.height - STEP_HEIGHT
      ) {
        state.y = surface.height;
        state.vy = 0;
        state.grounded = true;
        this.settleLanding();
      }
      if (!state.grind && state.y < 0) {
        state.y = 0;
        state.vy = 0;
        state.grounded = true;
        this.settleLanding();
      }
    }
    if (!state.grind && state.grounded) {
      const forwardSlope =
        surface.gradientX * Math.sin(state.heading) +
        surface.gradientZ * Math.cos(state.heading);
      const rightSlope =
        surface.gradientX * Math.cos(state.heading) -
        surface.gradientZ * Math.sin(state.heading);
      state.pitch = approach(state.pitch, -Math.atan(forwardSlope), 18, dt);
      state.roll = approach(state.roll, Math.atan(rightSlope), 18, dt);
    }
    state.distance += Math.hypot(state.x - previousX, state.z - previousZ);
  }

  private moveBoard(
    dx: number,
    dz: number,
    dt: number,
    support: Surface,
    grindPropId?: string,
  ) {
    const state = this.state;
    let position = { x: state.x, z: state.z };
    let remaining = { x: dx, z: dz };
    const velocity = { x: dx / dt, z: dz / dt };
    const clearance = 0.002;
    const halfWidth =
      BOARD_FOOTPRINT.halfWidth + Math.abs(Math.sin(state.flipAngle)) * 0.075;
    const halfLength = BOARD_FOOTPRINT.halfLength;
    const c = Math.cos(state.heading),
      s = Math.sin(state.heading);
    const limits = {
      x:
        PARK_SIZE.width / 2 -
        PARK_CURB_WIDTH -
        Math.abs(c) * halfWidth -
        Math.abs(s) * halfLength,
      z:
        PARK_SIZE.depth / 2 -
        PARK_CURB_WIDTH -
        Math.abs(s) * halfWidth -
        Math.abs(c) * halfLength,
    };
    const trimVelocity = (v: Motion, normal: Motion) => {
      const inward = v.x * normal.x + v.z * normal.z;
      if (inward >= 0) return;
      v.x -= inward * normal.x;
      v.z -= inward * normal.z;
    };

    this.pressedAgainstWall = false;
    for (let pass = 0; pass < 4; pass++) {
      let hit: SweepHit | null = null;
      for (const axis of ["x", "z"] as const) {
        const start = position[axis],
          delta = remaining[axis],
          limit = limits[axis];
        if (Math.abs(start) <= limit && Math.abs(start + delta) <= limit)
          continue;
        const side = Math.sign(Math.abs(start) > limit ? start : start + delta);
        const depth = Math.max(0, Math.abs(start) - limit);
        const time = depth > 0 ? 0 : (side * limit - start) / delta;
        const normal = axis === "x" ? { x: -side, z: 0 } : { x: 0, z: -side };
        if (!hit || time < hit.time) hit = { time, normal, depth, curb: true };
      }
      const reach =
        Math.hypot(halfWidth, halfLength) +
        Math.hypot(remaining.x, remaining.z);
      for (const { prop, parts, radius } of this.walls) {
        if (
          prop.id === grindPropId ||
          Math.abs(position.x - prop.x) > radius + reach ||
          Math.abs(position.z - prop.z) > radius + reach
        )
          continue;
        const size = DIMENSIONS[prop.kind];
        const local = toLocal(prop, position.x, position.z);
        const end = toLocal(
          prop,
          position.x + remaining.x,
          position.z + remaining.z,
        );
        const move = { x: end.x - local.x, z: end.z - local.z };
        const boardAngle = state.heading - prop.rotation;
        const across =
          Math.abs(local.x) +
            halfWidth * Math.abs(Math.cos(boardAngle)) +
            halfLength * Math.abs(Math.sin(boardAngle)) <=
          size.width / 2;
        const climbingRearBank =
          state.grounded &&
          across &&
          isStairs(prop) &&
          support.propId === prop.id &&
          local.z >= STAIR_RUNUP_END &&
          move.z < 0;
        for (const part of parts) {
          let { minZ, maxZ } = part;
          if (climbingRearBank && maxZ === STAIR_RUNUP_END) continue;
          // Wheels can follow a continuous incline from its low end.
          if (part.bank) {
            const front = part.bank === "front";
            const toe = front ? minZ : maxZ;
            const along = front ? move.z : -move.z;
            const onBank =
              support.propId === prop.id && local.z >= minZ && local.z <= maxZ;
            const enteringToe =
              along > Math.abs(move.x) * 0.6 &&
              (front ? local.z <= toe + clearance : local.z >= toe - clearance);
            if (state.grounded && across && (onBank || enteringToe)) continue;
            const fraction = clamp((state.y + 0.04) / part.height, 0, 1);
            if (front) minZ += (maxZ - minZ) * fraction;
            else maxZ -= (maxZ - minZ) * fraction;
          }
          if (state.y >= part.height - clearance || maxZ - minZ < clearance)
            continue;
          const candidate = sweepBox(
            local,
            move,
            size.width / 2,
            minZ,
            maxZ,
            boardAngle,
            halfWidth,
            halfLength,
          );
          if (!candidate || (hit && candidate.time >= hit.time)) continue;
          // The table's thin seat/top gaps provide no centre support.
          if (
            prop.kind === "table" &&
            candidate.depth > 0 &&
            Math.hypot(move.x, move.z) < EPSILON
          )
            continue;
          const world = toWorld(prop, candidate.normal.x, candidate.normal.z);
          hit = {
            ...candidate,
            normal: { x: world.x - prop.x, z: world.z - prop.z },
          };
        }
      }
      if (!hit) {
        position.x += remaining.x;
        position.z += remaining.z;
        break;
      }
      this.pressedAgainstWall = true;
      const separation = hit.depth + (hit.curb ? 0 : clearance);
      position.x += remaining.x * hit.time + hit.normal.x * separation;
      position.z += remaining.z * hit.time + hit.normal.z * separation;
      remaining.x *= 1 - hit.time;
      remaining.z *= 1 - hit.time;
      trimVelocity(remaining, hit.normal);
      trimVelocity(velocity, hit.normal);
    }
    state.x = clamp(position.x, -limits.x, limits.x);
    state.z = clamp(position.z, -limits.z, limits.z);
    if (!this.pressedAgainstWall) return;
    if (state.grounded) {
      const speed = Math.hypot(velocity.x, velocity.z) * 0.985;
      state.speed = speed > 0.006 ? Math.sign(state.speed) * speed : 0;
      this.slideHeading = state.speed
        ? Math.atan2(velocity.x, velocity.z)
        : null;
      if (this.slideHeading !== null) state.travelHeading = this.slideHeading;
    } else {
      this.flightX = velocity.x * 0.985;
      this.flightZ = velocity.z * 0.985;
      this.syncFlightSpeed();
    }
  }

  private pathSlope(prop: ParkProp, position: number) {
    return prop.kind === "stairrail" && position < STAIR_TOP
      ? STAIR_HEIGHT / STAIR_RUN
      : 0;
  }
  private railHeight(prop: ParkProp, position: number) {
    return prop.kind === "stairrail"
      ? stairRailHeight(position)
      : DIMENSIONS[prop.kind].height;
  }
  private planePose(
    prop: ParkProp,
    axis: "x" | "z",
    position: number,
    heading: number,
  ) {
    const positive = prop.rotation + (axis === "x" ? Math.PI / 2 : 0),
      slope = this.pathSlope(prop, position);
    const pitch = -Math.atan(slope * Math.cos(heading - positive));
    return {
      pitch,
      roll: Math.atan(slope * Math.sin(positive - heading) * Math.cos(pitch)),
    };
  }

  private prepareContact(dt: number) {
    const state = this.state;
    let targetPitch = 0,
      targetRoll = 0;
    // Anticipate the slope only on a falling, aligned route to a nearby rail.
    if (state.vy < 0 && !this.flip) {
      const nextX = state.x + this.flightX * 0.09;
      const nextZ = state.z + this.flightZ * 0.09;
      for (const prop of this.props) {
        if (prop.kind !== "stairrail") continue;
        const local = toLocal(prop, nextX, nextZ);
        if (
          Math.abs(local.x) > RAIL_CATCH_REACH + 0.08 ||
          local.z < STAIR_RAIL_MIN ||
          local.z > STAIR_RAIL_MAX
        )
          continue;
        if (Math.abs(Math.cos(state.heading - prop.rotation)) < RAIL_ALIGNMENT)
          continue;
        if (
          Math.abs(state.y + BOARD_CONTACT.truck - stairRailHeight(local.z)) >
          0.5
        )
          continue;
        ({ pitch: targetPitch, roll: targetRoll } = this.planePose(
          prop,
          "z",
          local.z,
          state.heading,
        ));
        break;
      }
    }
    const popAge = this.time - this.lastPopAt;
    if (popAge >= 0 && popAge < 0.18)
      targetPitch -= 0.37 * Math.sin((Math.PI * popAge) / 0.18);
    state.pitch = approach(state.pitch, targetPitch, 15, dt);
    state.roll = approach(state.roll, targetRoll, 15, dt);
  }

  private tryGrind(input: SimulationInput) {
    const state = this.state;
    if (
      state.grounded ||
      state.vy > 0 ||
      this.grindCooldown > 0 ||
      Math.abs(state.flipAngle) > 0.12 ||
      this.flip ||
      this.catching
    )
      return false;
    const heading = state.heading;
    const speed = Math.hypot(this.flightX, this.flightZ);
    for (const prop of this.props)
      for (const path of pathsFor(prop)) {
        const positiveHeading =
          prop.rotation + (path.axis === "x" ? Math.PI / 2 : 0);
        const alongVelocity =
          this.flightX * Math.sin(positiveHeading) +
          this.flightZ * Math.cos(positiveHeading);
        const ledge = prop.kind === "ledge";
        const alignment = ledge ? LEDGE_ALIGNMENT : RAIL_ALIGNMENT;
        if (
          Math.abs(alongVelocity) < 0.55 ||
          Math.abs(alongVelocity) < speed * alignment ||
          Math.abs(Math.cos(heading - positiveHeading)) < alignment
        )
          continue;
        // The inside wheels ride the solid cap. A round rail can catch one axle first.
        const contactY = ledge ? 0 : BOARD_CONTACT.truck;
        const offset = rotatedContact(
          heading,
          state.pitch,
          state.roll,
          contactY,
          0,
        );
        const local = toLocal(prop, state.x + offset.x, state.z + offset.z);
        const along = path.axis === "x" ? local.x : local.z;
        const cross = path.axis === "x" ? local.z : local.x;
        if (along < path.min || along > path.max) continue;
        const side = Math.sign(path.cross);
        const crossError = cross - path.cross;
        if (
          ledge
            ? crossError * side < 0
            : Math.abs(crossError) > RAIL_CATCH_REACH
        )
          continue;
        const wheel = ledge
          ? side * Math.sign(Math.sin(heading - prop.rotation)) * WHEEL_X
          : 0;
        const axleTouches = (z: number) => {
          const truck = rotatedContact(
            heading,
            state.pitch,
            state.roll,
            contactY,
            z,
            wheel,
          );
          const point = toLocal(prop, state.x + truck.x, state.z + truck.z);
          const transverse = path.axis === "x" ? point.z : point.x;
          const length = path.axis === "x" ? point.x : point.z;
          const gap = transverse - path.cross;
          return (
            length >= path.min - 0.36 &&
            length <= path.max + 0.36 &&
            (ledge ? gap * side <= 0.035 : Math.abs(gap) <= RAIL_CATCH_REACH)
          );
        };
        const frontTouches = axleTouches(TRUCK_Z);
        const rearTouches = axleTouches(-TRUCK_Z);
        if (
          ledge
            ? !(frontTouches && rearTouches)
            : !(frontTouches || rearTouches)
        )
          continue;
        const slope = this.pathSlope(prop, along);
        if (state.vy > slope * alongVelocity) continue;
        const error = state.y + offset.y - this.railHeight(prop, along);
        if (error < -0.065 || error > 0.035) continue;
        const base = this.planePose(prop, path.axis, along, heading);
        const pitchTolerance = prop.kind === "stairrail" ? 0.34 : 0.16;
        if (
          Math.abs(state.pitch - base.pitch) > pitchTolerance ||
          Math.abs(state.roll - base.roll) > 0.18
        )
          continue;
        const direction: 1 | -1 = alongVelocity > 0 ? 1 : -1;
        const travelHeading = wrapAngle(
          positiveHeading + (direction < 0 ? Math.PI : 0),
        );
        const grind: GrindState = {
          propId: prop.id,
          label: "50–50",
          axis: path.axis,
          position: along,
          cross,
          targetCross: ledge
            ? path.cross + side * (WHEEL_X - 0.03)
            : path.cross,
          min: path.min,
          max: path.max,
          direction,
          speed: Math.abs(alongVelocity),
          travelHeading,
          boardAngle: wrapAngle(heading - travelHeading),
          contactY,
          entrySteer: Number(input.left) - Number(input.right),
          pitchOffset: state.pitch - base.pitch,
          rollOffset: state.roll - base.roll,
          slope,
        };
        // Resolve height on contact. The short alignment runs over subsequent
        // frames and preserves the component of speed along the rail.
        state.y -= error;
        state.grind = grind;
        state.speed = grind.speed;
        state.travelHeading = travelHeading;
        state.vy = grind.slope * direction * grind.speed;
        state.trickName = grind.label;
        state.trickTime = 0.35;
        return true;
      }
    return false;
  }

  private advanceGrind(dt: number, input: SimulationInput) {
    const state = this.state,
      grind = state.grind;
    if (!grind) return;
    const prop = this.props.find((candidate) => candidate.id === grind.propId);
    const steer = Number(input.left) - Number(input.right);
    if (!prop || (steer && steer !== grind.entrySteer)) {
      this.leaveGrind();
      return;
    }
    grind.entrySteer = steer;
    const oldX = state.x,
      oldZ = state.z;
    grind.slope = this.pathSlope(prop, grind.position);
    const gravity =
      (-GRAVITY * grind.slope * grind.direction) /
      (1 + grind.slope * grind.slope);
    grind.speed = clamp(
      grind.speed + ((input.backward ? -6 : -0.35) + gravity) * dt,
      0,
      MAX_SPEED,
    );
    grind.position += grind.direction * grind.speed * dt;
    grind.cross = approach(grind.cross, grind.targetCross, 13, dt);
    const angle =
      Math.abs(grind.boardAngle) > Math.PI / 2
        ? Math.sign(grind.boardAngle) * Math.PI
        : 0;
    grind.boardAngle = approach(grind.boardAngle, angle, 13, dt);
    grind.pitchOffset = approach(grind.pitchOffset, 0, 13, dt);
    grind.rollOffset = approach(grind.rollOffset, 0, 13, dt);
    const heading = wrapAngle(grind.travelHeading + grind.boardAngle);
    const base = this.planePose(prop, grind.axis, grind.position, heading);
    state.pitch = base.pitch + grind.pitchOffset;
    state.roll = base.roll + grind.rollOffset;
    const offset = rotatedContact(
        heading,
        state.pitch,
        state.roll,
        grind.contactY,
        0,
      ),
      point =
        grind.axis === "x"
          ? toWorld(prop, grind.position, grind.cross)
          : toWorld(prop, grind.cross, grind.position);
    state.y = this.railHeight(prop, grind.position) - offset.y;
    state.heading = heading;
    this.moveBoard(
      point.x - offset.x - oldX,
      point.z - offset.z - oldZ,
      dt,
      FLOOR,
      prop.id,
    );
    state.distance += Math.hypot(state.x - oldX, state.z - oldZ);
    if (this.pressedAgainstWall) {
      this.leaveGrind({ x: this.flightX, z: this.flightZ });
      return;
    }
    state.speed = grind.speed;
    state.travelHeading = grind.travelHeading;
    state.vy =
      this.pathSlope(prop, grind.position) * grind.direction * grind.speed;
    state.grounded = false;
    state.trickName = grind.label;
    state.trickTime = 0.35;
    if (
      grind.position < grind.min ||
      grind.position > grind.max ||
      grind.speed < 0.18
    )
      this.leaveGrind();
  }

  private leaveGrind(velocity?: Motion) {
    const state = this.state,
      grind = state.grind;
    if (!grind) return;
    state.travelHeading = grind.travelHeading;
    this.flightX = velocity?.x ?? Math.sin(grind.travelHeading) * grind.speed;
    this.flightZ = velocity?.z ?? Math.cos(grind.travelHeading) * grind.speed;
    this.syncFlightSpeed();
    this.flightActive = true;
    state.vy = grind.slope * grind.direction * grind.speed;
    state.grind = null;
    state.grounded = false;
    this.grindCooldown = 0.3;
  }
}
