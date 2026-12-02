import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
const moduleUrl = (source) =>
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const transpile = (source) =>
  ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  }).outputText;
const typesUrl = moduleUrl(
  transpile(
    await readFile(
      new URL("../src/components/playground/skate/types.ts", import.meta.url),
      "utf8",
    ),
  ),
);
const source = await readFile(
  new URL("../src/components/playground/skate/physics.ts", import.meta.url),
  "utf8",
);
const { SkateSimulation, sampleSurface } = await import(
  moduleUrl(
    transpile(source).replace(/['"]\.\/types['"]/g, JSON.stringify(typesUrl)),
  )
);
const {
  BOARD_FOOTPRINT,
  PARK_CURB_WIDTH,
  DIMENSIONS,
  PARK_SIZE,
  STAIR_START,
  STAIR_RAIL_MIN,
  STAIR_RAIL_MAX,
  RUNUP_END,
  ACCESS_END,
  stairHeight,
  stairGradient,
  stairRailHeight,
  toWorld,
  toLocal,
} = await import(typesUrl);
const coast = { forward: false, backward: false, left: false, right: false },
  forward = { ...coast, forward: true };
const advance = (sim, duration, input = coast, dt = 1 / 120) => {
  for (let time = 0; time < duration - 1e-8; time += dt)
    sim.step(Math.min(dt, duration - time), input);
};
const near = (actual, expected, epsilon = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);
const prop = (kind, rotation = 0) => ({
  id: `${kind}-test`,
  kind,
  x: 0,
  z: 0,
  rotation,
});
const place = (sim, obstacle, x, z, state = {}) =>
  Object.assign(sim.state, toWorld(obstacle, x, z), state);
const velocity = (state) => ({
  x: Math.sin(state.travelHeading) * Math.abs(state.speed),
  z: Math.cos(state.travelHeading) * Math.abs(state.speed),
});
const contactWorld = (state, y, z, x = 0) => {
  const h = state.heading,
    x1 = Math.cos(state.roll) * x - Math.sin(state.roll) * y,
    y1 = Math.sin(state.roll) * x + Math.cos(state.roll) * y;
  const y2 = Math.cos(state.pitch) * y1 - Math.sin(state.pitch) * z,
    z2 = Math.sin(state.pitch) * y1 + Math.cos(state.pitch) * z;
  return {
    x: state.x + Math.cos(h) * x1 + Math.sin(h) * z2,
    y: state.y + y2,
    z: state.z - Math.sin(h) * x1 + Math.cos(h) * z2,
  };
};

test("ground motion accelerates, steers, coasts, brakes and resets to a supplied spawn", () => {
  const sim = new SkateSimulation([]);
  advance(sim, 1, forward);
  assert.ok(sim.state.x > -2 && sim.state.speed > 7 && sim.state.speed <= 7.5);
  near(sim.state.z, 0.3);
  const speed = sim.state.speed,
    heading = sim.state.heading;
  advance(sim, 0.1, { ...coast, left: true });
  assert.ok(sim.state.heading > heading && sim.state.speed < speed);
  advance(sim, 1, { ...coast, backward: true });
  assert.ok(sim.state.speed < 0);
  const reference = sim.state;
  sim.reset({ x: 2, z: 7, heading: Math.PI });
  assert.equal(sim.state, reference);
  near(sim.state.x, 2);
  near(sim.state.z, 7);
  near(sim.state.speed, 0);
  near(sim.state.distance, 0);
  near(sim.state.travelHeading, Math.PI);
  sim.reset();
  near(sim.state.x, -5);
  near(sim.state.z, 0.3);
});

test("ollie uses natural gravity, clears table height, and extra pops never boost vertical speed", () => {
  const sim = new SkateSimulation([]);
  sim.jump();
  let peak = 0;
  for (let i = 0; i < 240; i++) {
    sim.step(1 / 120, coast);
    peak = Math.max(peak, sim.state.y);
    if (i === 20) {
      const vy = sim.state.vy;
      sim.jump();
      near(sim.state.vy, vy);
    }
  }
  assert.ok(peak > 1.2 && peak < 1.3);
  assert.equal(sim.state.grounded, true);
  near(sim.state.y, 0);
  near(sim.state.vy, 0);
  near(sim.state.flipAngle, 0);
});

test("kickflip and heelflip lift the nose before opposite rolls and settle on the wheels", () => {
  for (const [trick, sign] of [
    ["kickflip", 1],
    ["heelflip", -1],
  ]) {
    const sim = new SkateSimulation([]);
    sim.jump(trick);
    advance(sim, 0.06);
    assert.ok(sim.state.pitch < -0.1);
    near(sim.state.flipAngle, 0);
    advance(sim, 0.18);
    assert.ok(sim.state.flipAngle * sign > 1);
    const vy = sim.state.vy;
    sim.jump(trick);
    near(sim.state.vy, vy);
    advance(sim, 0.65);
    assert.equal(sim.state.grounded, true);
    near(sim.state.flipAngle, 0);
  }
});

test("flips preserve the same flight vector as an ollie", () => {
  const flip = new SkateSimulation([]),
    ollie = new SkateSimulation([]);
  for (const sim of [flip, ollie])
    Object.assign(sim.state, { x: 0, z: 0, heading: 0.3, speed: 6.8 });
  flip.jump("kickflip");
  ollie.jump();
  for (let i = 0; i < 95; i++) {
    flip.step(1 / 120, { ...forward, left: true });
    ollie.step(1 / 120, coast);
    near(flip.state.x, ollie.state.x);
    near(flip.state.z, ollie.state.z);
  }
  near(flip.state.travelHeading, 0.3);
  near(velocity(flip.state).x, velocity(ollie.state).x);
});

test("very late flip inputs are limited instead of introducing a half-flip at the ground", () => {
  const sim = new SkateSimulation([]);
  sim.jump();
  advance(sim, 0.76);
  const vy = sim.state.vy;
  sim.jump("kickflip");
  near(sim.state.vy, vy);
  near(sim.state.flipAngle, 0);
  advance(sim, 0.3);
  assert.equal(sim.state.grounded, true);
  near(sim.state.flipAngle, 0);
});

test("solid props block ground travel in rotated layouts; airborne riders can land on table tops", () => {
  for (const kind of ["ledge", "bin", "table"])
    for (const rotation of [0, Math.PI / 3]) {
      const obstacle = prop(kind, rotation),
        sim = new SkateSimulation([obstacle]);
      place(sim, obstacle, 0, -3.5, { speed: 7.5, heading: rotation });
      advance(sim, 1.2, forward);
      assert.ok(
        toLocal(obstacle, sim.state.x, sim.state.z).z <=
          -DIMENSIONS[kind].depth / 2,
      );
      near(sim.state.y, 0);
    }
  const table = prop("table"),
    sim = new SkateSimulation([table]);
  place(sim, table, -3.05, 0, { heading: Math.PI / 2, speed: 3.5 });
  sim.jump();
  for (let i = 0; i < 120 && !sim.state.grounded; i++) sim.step(1 / 120, coast);
  near(sim.state.y, 1.05);
  advance(sim, 2, forward);
  near(sim.state.y, 0);
});

test("the full nose and tail stay outside a rotated ledge even at full speed", () => {
  const ledge = prop("ledge", Math.PI / 3);
  for (const side of [-1, 1]) {
    for (const reverse of [false, true]) {
      const sim = new SkateSimulation([ledge]);
      const heading =
        ledge.rotation + (side < 0 ? 0 : Math.PI) + (reverse ? Math.PI : 0);
      place(sim, ledge, 0, side * 2, { heading, speed: reverse ? -7.5 : 7.5 });
      const throttle = reverse ? { ...coast, backward: true } : forward;
      advance(sim, 0.5, throttle, 1 / 30);
      const local = toLocal(ledge, sim.state.x, sim.state.z);
      near(
        local.z * side - BOARD_FOOTPRINT.halfLength,
        DIMENSIONS.ledge.depth / 2,
        0.005,
      );
      near(sim.state.speed, 0);
      near(sim.state.y, 0);
      advance(sim, 0.35, reverse ? forward : { ...coast, backward: true });
      assert.ok(
        toLocal(ledge, sim.state.x, sim.state.z).z * side >
          local.z * side + 0.3,
      );
    }
  }
});

test("a glancing hit retains enough along-wall speed to slide by a ledge", () => {
  const ledge = prop("ledge"),
    sim = new SkateSimulation([ledge]);
  place(sim, ledge, -1.7, -1.7, { heading: Math.PI / 3, speed: 6 });
  advance(sim, 0.39, forward);
  assert.ok(sim.state.x > 0.35 && sim.state.speed > 3);
  const nose =
    BOARD_FOOTPRINT.halfLength * Math.abs(Math.cos(sim.state.heading)) +
    BOARD_FOOTPRINT.halfWidth * Math.abs(Math.sin(sim.state.heading));
  assert.ok(sim.state.z + nose <= -DIMENSIONS.ledge.depth / 2 + 1e-6);
});

test("the curb stops the board at its inner face and allows turning or backing out", () => {
  const inside = PARK_SIZE.width / 2 - PARK_CURB_WIDTH;
  for (const turn of [false, true]) {
    const sim = new SkateSimulation([]);
    sim.reset({ x: inside - 2, z: 0, heading: Math.PI / 2 });
    advance(sim, 1.2, forward);
    near(sim.state.x + BOARD_FOOTPRINT.halfLength, inside, 0.005);
    near(sim.state.speed, 0);
    advance(
      sim,
      0.9,
      turn ? { ...forward, left: true } : { ...coast, backward: true },
    );
    if (turn) advance(sim, 0.35, forward);
    assert.ok(sim.state.x < inside - 1 && Math.abs(sim.state.speed) > 2);
  }
});

test("a diagonal approach slides along the curb and can leave a two-wall corner", () => {
  const inside = PARK_SIZE.depth / 2 - PARK_CURB_WIDTH;
  const sim = new SkateSimulation([]);
  sim.reset({ x: 13, z: inside - 1.5, heading: Math.PI / 3 });
  Object.assign(sim.state, { speed: 7.5 });
  advance(sim, 0.8, forward);
  assert.ok(sim.state.x > 17 && sim.state.speed > 3);
  advance(sim, 1.5, forward);
  assert.ok(Math.abs(sim.state.speed) < 0.15, JSON.stringify(sim.state));
  advance(sim, 0.85, { ...coast, backward: true });
  assert.ok(sim.state.x < 20 && sim.state.z < inside - 0.8);
});

test("a high-speed ollie collides with a ledge until it has clearance", () => {
  const ledge = prop("ledge");
  const low = new SkateSimulation([ledge]);
  place(low, ledge, 0, -1.35, { heading: 0, speed: 7.5 });
  low.jump();
  advance(low, 0.1);
  assert.ok(low.state.y > 0 && low.state.z < -1.125);
  near(low.state.speed, 0);

  const high = new SkateSimulation([ledge]);
  place(high, ledge, 0, -2.5, { heading: 0, speed: 7.5 });
  high.jump();
  advance(high, 0.7);
  assert.ok(high.state.z > 1.6 && high.state.speed > 6.5);
});

test("table benches and gaps retain their real support after rotation", () => {
  for (const rotation of [0, Math.PI / 3]) {
    const table = prop("table", rotation);
    for (const [z, height] of [
      [0, 1.05],
      [-0.85, 0.55],
      [0.85, 0.55],
    ]) {
      const point = toWorld(table, 0, z);
      near(sampleSurface(table, point.x, point.z).height, height);
      const sim = new SkateSimulation([table]);
      place(sim, table, 0, z, { y: 1.4, vy: -1, grounded: false });
      advance(sim, 1);
      near(sim.state.y, height);
    }
    for (const z of [-0.56, 0.56]) {
      const point = toWorld(table, 0, z);
      assert.equal(sampleSurface(table, point.x, point.z), null);
      const sim = new SkateSimulation([table]);
      place(sim, table, 0, z, { y: 1.4, vy: -1, grounded: false });
      advance(sim, 1);
      near(sim.state.y, 0);
      near(toLocal(table, sim.state.x, sim.state.z).z, z);
    }
  }
});

test("ramps ride continuously and supply the correct uphill pitch", () => {
  for (const rotation of [0, Math.PI / 2]) {
    const ramp = prop("ramp", rotation),
      sim = new SkateSimulation([ramp]);
    place(sim, ramp, 0, -2, { heading: rotation, speed: 3 });
    advance(sim, 0.45, forward);
    near(sim.state.y, sampleSurface(ramp, sim.state.x, sim.state.z).height);
    assert.ok(sim.state.pitch < -0.1);
    assert.equal(sim.state.grounded, true);
  }
});

test("compound stair support has six risers, a six-metre deck and a walkable rear bank", () => {
  for (const kind of ["stairs", "stairrail"])
    for (const rotation of [0, Math.PI / 3]) {
      const stairs = prop(kind, rotation);
      for (let i = 0; i < 6; i++) {
        const point = toWorld(stairs, 0.7, STAIR_START + 0.6 * (i + 0.5));
        near(sampleSurface(stairs, point.x, point.z).height, 0.2 * (i + 1));
      }
      for (const z of [-2.1, 0, 3]) {
        const point = toWorld(stairs, 0.7, z);
        near(sampleSurface(stairs, point.x, point.z).height, 1.2);
      }
      for (const z of [4, 4.8, 5.8]) {
        const point = toWorld(stairs, 0.7, z),
          surface = sampleSurface(stairs, point.x, point.z);
        near(surface.height, stairHeight(z));
        near(surface.gradientX, -0.5 * Math.sin(rotation));
        near(surface.gradientZ, -0.5 * Math.cos(rotation));
      }
      const outside = toWorld(stairs, 0, ACCESS_END + 0.1);
      assert.equal(sampleSurface(stairs, outside.x, outside.z), null);
    }
  near(stairGradient(0), 0);
  near(stairGradient(4.8), -0.5);
});

test("vertical stairs cannot be driven up and high side walls do not teleport riders onto the deck", () => {
  const stairs = prop("stairs");
  const front = new SkateSimulation([stairs]);
  place(front, stairs, 0.7, STAIR_START - 0.8, { heading: 0, speed: 4 });
  advance(front, 1, forward);
  assert.ok(front.state.z < STAIR_START);
  near(front.state.y, 0);
  const side = new SkateSimulation([stairs]);
  place(side, stairs, -3, 0, { heading: Math.PI / 2, speed: 5 });
  advance(side, 0.7, forward);
  assert.ok(side.state.x < -2.09);
  near(side.state.y, 0);
});

test("a real ground bank approach accelerates along the deck and ollies onto the bounded descending handrail", () => {
  for (const rotation of [0, Math.PI / 3]) {
    const rail = prop("stairrail", rotation),
      sim = new SkateSimulation([rail]);
    const start = toWorld(rail, 0.025, ACCESS_END + 1);
    sim.reset({ ...start, heading: rotation + Math.PI });
    let climbed = false;
    for (let i = 0; i < 500; i++) {
      sim.step(1 / 120, forward);
      const local = toLocal(rail, sim.state.x, sim.state.z);
      if (local.z < ACCESS_END && local.z > RUNUP_END) {
        near(sim.state.y, stairHeight(local.z));
        assert.equal(sim.state.grounded, true);
        climbed = true;
      }
      if (local.z <= 2.8) break;
    }
    assert.ok(climbed);
    near(sim.state.y, 1.2);
    assert.ok(sim.state.speed > 7);
    const takeoff = toLocal(rail, sim.state.x, sim.state.z).z;
    assert.ok(takeoff > 2.7 && takeoff <= 2.8);
    sim.jump();
    for (let i = 0; i < 120 && !sim.state.grind; i++)
      sim.step(1 / 120, forward);
    assert.equal(sim.state.grind?.propId, rail.id);
    assert.ok(
      sim.state.grind.position <= STAIR_RAIL_MAX &&
        sim.state.grind.position >= STAIR_RAIL_MIN,
    );
    const first = sim.state.grind.position;
    advance(sim, 0.2, forward);
    assert.ok(sim.state.grind && sim.state.grind.position < first);
    assert.ok(sim.state.y > 1.2);
    assert.ok(sim.state.pitch > 0.1);
    const contact = contactWorld(sim.state, 0.053, 0),
      local = toLocal(rail, contact.x, contact.z);
    near(contact.y, stairRailHeight(local.z));
  }
});

test("aligned rail contact keeps position and speed, and steering leaves the rail", () => {
  const rail = prop("rail");
  const sim = new SkateSimulation([rail]);
  place(sim, rail, -0.5, 0.04, {
    y: 0.645,
    vy: -1,
    speed: 1.1,
    heading: Math.PI / 2,
    grounded: false,
  });
  sim.step(1 / 120, coast);
  assert.ok(sim.state.grind);
  near(sim.state.z, 0.04);
  near(sim.state.x, -0.5 + (1.1 * Math.exp(-0.06 / 120)) / 120);
  const before = velocity(sim.state);
  sim.step(1 / 120, { ...coast, left: true });
  assert.equal(sim.state.grind, null);
  near(velocity(sim.state).x, before.x);
  near(velocity(sim.state).z, before.z);
});

test("a slightly off-center ground approach catches the rail without jumping sideways", () => {
  const steer = { ...coast, left: true };
  for (const rotation of [0, Math.PI / 3]) {
    const rail = prop("rail", rotation);
    const sim = new SkateSimulation([rail]);
    place(sim, rail, -6.1, 0.3, { heading: rotation + Math.PI / 2 + 0.035 });
    advance(sim, 0.66, forward);
    const takeoffSpeed = sim.state.speed;
    sim.jump();
    for (let i = 0; i < 120 && !sim.state.grind; i++) sim.step(1 / 120, steer);
    assert.equal(sim.state.grind?.propId, rail.id);
    const contact = toLocal(rail, sim.state.x, sim.state.z);
    assert.ok(contact.z > 0.095 && contact.z < 0.19);
    assert.ok(sim.state.speed < takeoffSpeed);
    sim.step(1 / 120, steer);
    const first = toLocal(rail, sim.state.x, sim.state.z);
    assert.ok(first.z > contact.z * 0.85 && first.z < contact.z);
    advance(sim, 0.15, steer);
    const aligned = toLocal(rail, sim.state.x, sim.state.z);
    assert.ok(Math.abs(aligned.z) < 0.025);
    assert.ok(sim.state.grind);
    sim.step(1 / 120, coast);
    sim.step(1 / 120, steer);
    assert.equal(sim.state.grind, null);
  }
});

test("an angled landing aligns over several frames and preserves the board direction", () => {
  for (const signedSpeed of [-2, 2]) {
    const rail = prop("rail");
    const sim = new SkateSimulation([rail]);
    place(sim, rail, -0.5, 0.15, {
      y: 0.645,
      vy: -1,
      grounded: false,
      heading: Math.PI / 2 + 0.45,
      speed: signedSpeed,
    });
    sim.step(1 / 120, coast);
    assert.ok(sim.state.grind);
    near(sim.state.heading, Math.PI / 2 + 0.45);
    advance(sim, 0.17, forward);
    assert.ok(sim.state.grind);
    near(sim.state.heading, Math.PI / 2, 0.06);
    near(sim.state.z, 0, 0.022);
  }
});

test("contact locks reject distant, transverse, rising, nearly stopped and uncaught boards without speed boosts", () => {
  const rail = prop("rail");
  for (const extra of [
    { z: 0.2 },
    { heading: Math.PI / 2 + 0.75 },
    { vy: 2 },
    { speed: 0.2 },
    { flipAngle: 1 },
  ]) {
    const sim = new SkateSimulation([rail]);
    Object.assign(
      sim.state,
      {
        x: -0.5,
        z: 0.02,
        y: 0.645,
        vy: -1,
        speed: 2,
        heading: Math.PI / 2,
        grounded: false,
      },
      extra,
    );
    sim.step(1 / 120, coast);
    assert.equal(sim.state.grind, null);
  }
  const slow = new SkateSimulation([rail]);
  Object.assign(slow.state, {
    x: -0.5,
    z: 0.02,
    y: 0.645,
    vy: -1,
    speed: 0.85,
    heading: Math.PI / 2,
    grounded: false,
  });
  slow.step(1 / 120, coast);
  assert.ok(slow.state.grind);
  assert.ok(slow.state.speed < 0.85);
  const speed = slow.state.speed;
  advance(slow, 0.1, forward);
  assert.ok(slow.state.speed < speed);
});

test("ledge grinds keep both trucks aligned beside the solid edge", () => {
  for (const side of [-1, 1]) {
    const ledge = prop("ledge", Math.PI / 3),
      sim = new SkateSimulation([ledge]);
    const edge = (side * DIMENSIONS.ledge.depth) / 2;
    place(sim, ledge, -0.9, edge + side * 0.33, {
      heading: Math.PI / 2 + ledge.rotation + side * 0.17,
      speed: 2,
    });
    sim.jump();
    for (let i = 0; i < 120 && !sim.state.grind; i++) sim.step(1 / 120, coast);
    assert.equal(sim.state.grind?.propId, ledge.id);
    const point = contactWorld(
      sim.state,
      sim.state.grind.contactY,
      0,
      side * 0.16,
    );
    near(point.y, DIMENSIONS.ledge.height);
    assert.ok(Math.abs(toLocal(ledge, point.x, point.z).z - edge) <= 0.16);
  }
});

test("removing a grind or supporting prop releases safely; reset clears airborne motion", () => {
  const rail = prop("rail"),
    sim = new SkateSimulation([rail]);
  Object.assign(sim.state, {
    x: -0.5,
    z: 0.02,
    y: 0.645,
    vy: -1,
    speed: 2,
    heading: Math.PI / 2,
    grounded: false,
  });
  sim.step(1 / 120, coast);
  assert.ok(sim.state.grind);
  sim.setProps([]);
  assert.equal(sim.state.grind, null);
  advance(sim, 1);
  near(sim.state.y, 0);
  sim.reset();
  sim.jump("heelflip");
  advance(sim, 0.2);
  sim.reset();
  near(sim.state.flipAngle, 0);
  near(sim.state.speed, 0);
  near(sim.state.distance, 0);
  const table = prop("table");
  sim.setProps([table]);
  Object.assign(sim.state, { x: 0, z: 0, y: 1.05, grounded: true });
  sim.setProps([]);
  assert.equal(sim.state.grounded, false);
  advance(sim, 1);
  near(sim.state.y, 0);
});

test("substeps agree across frame sizes and invalid or very large frame times stay finite and bounded", () => {
  const first = new SkateSimulation([]),
    second = new SkateSimulation([]);
  advance(first, 1, forward);
  advance(second, 1, forward, 1 / 30);
  near(first.state.x, second.state.x, 0.001);
  first.step(Infinity, forward);
  first.step(NaN, forward);
  first.step(-1, forward);
  first.step(1e10, forward);
  for (let i = 0; i < 100; i++) first.step(0.25, forward);
  for (const value of Object.values(first.state))
    if (typeof value === "number") assert.ok(Number.isFinite(value));
  assert.ok(
    Math.abs(first.state.x) <= PARK_SIZE.width / 2 - 0.3 &&
      Math.abs(first.state.z) <= PARK_SIZE.depth / 2 - 0.3,
  );
});
