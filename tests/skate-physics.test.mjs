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
const fallbackUrl = moduleUrl(
  transpile(await readFile(
    new URL("../src/components/playground/skate/contacts-fallback.ts", import.meta.url),
    "utf8",
  )).replace(/['"]\.\/types['"]/g, JSON.stringify(typesUrl)),
);
const contactSource = transpile(await readFile(
  new URL("../src/components/playground/skate/contacts.ts", import.meta.url),
  "utf8",
))
  .replace(/['"]\.\/types['"]/g, JSON.stringify(typesUrl))
  .replace(/['"]\.\/contacts-fallback['"]/g, JSON.stringify(fallbackUrl));
const contactsModule = (rapierUrl) => moduleUrl(
  contactSource.replace(/['"]@dimforge\/rapier3d-compat['"]/g, JSON.stringify(rapierUrl)),
);
const contactsUrl = contactsModule(import.meta.resolve("@dimforge/rapier3d-compat"));
const { prepareSkatePhysics } = await import(contactsUrl);
await prepareSkatePhysics();
test("touch physics starts with local collision when WebAssembly is unavailable", async () => {
  const broken = moduleUrl('throw new Error("WASM unavailable")');
  const { prepareSkatePhysics, sweepProp, makeRailBeam, sweepRailBeam } =
    await import(contactsModule(broken));
  await prepareSkatePhysics(true);
  assert.ok(sweepProp(
    { x: 0, z: -2 }, { x: 0, z: 2 }, 0, 0.155, 0.6,
    { x: 0, minZ: -0.4, maxZ: 0.4, halfWidth: 1 },
  ));
  const beam = makeRailBeam("x", -2, 2, 0.44, 0.44, 0.07, 0.105);
  const pose = { heading: 0, pitch: 0, roll: 0, flipAngle: 0 };
  assert.equal(sweepRailBeam(beam, { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 }, pose), null);
  assert.ok(sweepRailBeam(beam, { x: 0, y: 0.3, z: -1 }, { x: 0, y: 0.3, z: 1 }, pose)?.normal.z < 0);
  const bench = makeRailBeam("x", -1.5, 1.5, 0.55, 0.55, 0.22, 0.085, 0.88);
  assert.ok(sweepRailBeam(bench, { x: 0, y: 0.72, z: 0.88 }, { x: 0, y: 0.3, z: 0.88 }, pose)?.normal.y > 0);
  assert.equal(sweepRailBeam(bench, { x: 0, y: 0.72, z: -0.88 }, { x: 0, y: 0.3, z: -0.88 }, pose), null);
});
const source = await readFile(
  new URL("../src/components/playground/skate/physics.ts", import.meta.url),
  "utf8",
);
const { SkateSimulation, sampleSurface } = await import(
  moduleUrl(
    transpile(source)
      .replace(/['"]\.\/types['"]/g, JSON.stringify(typesUrl))
      .replace(/['"]\.\/contacts['"]/g, JSON.stringify(contactsUrl)),
  )
);
const {
  BOARD_FOOTPRINT,
  BOARD_CONTACT,
  deckHalfWidth,
  deckKickHeight,
  SKATEBOARD,
  PARK_CURB_WIDTH,
  DIMENSIONS,
  DEFAULT_PROPS,
  PARK_SIZE,
  STAIR_START,
  STAIR_RAIL_MIN,
  STAIR_RAIL_MAX,
  RUNUP_END,
  ACCESS_END,
  stairHeight,
  stairGradient,
  stairRailHeight,
  railPracticeSpawn,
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
const angularDelta = (from, to) =>
  Math.atan2(Math.sin(to - from), Math.cos(to - from));
const steer = (turn) => ({ ...coast, left: turn > 0, right: turn < 0 });
const lift = (sim, input = coast) => {
  for (let i = 0; i < 20 && sim.state.grounded; i++)
    sim.step(1 / 120, input);
  assert.equal(sim.state.grounded, false);
};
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

// Start with real airborne momentum, then pose the board independently to
// exercise which part of the deck actually touches the obstacle.
const slideApproach = (obstacle, x, z, heading, y, speed = 3) => {
  const sim = new SkateSimulation([obstacle]);
  place(sim, obstacle, x, z, {
    heading: obstacle.rotation + Math.PI / 2,
    y: DIMENSIONS[obstacle.kind].height + 0.45,
    vy: -1,
    speed,
    grounded: false,
  });
  sim.step(1 / 120, coast);
  place(sim, obstacle, x, z, { y, heading, vy: -1.3 });
  return sim;
};

const slideRunUp = (sim, obstacle, cross, angle) => {
  const heading = Math.PI / 2 + angle;
  const point = toWorld(
    obstacle,
    -DIMENSIONS[obstacle.kind].width / 2 - 3.6 - 0.52 * Math.sin(heading),
    cross - 0.52 * Math.cos(heading),
  );
  sim.reset({ ...point, heading: obstacle.rotation + heading });
  advance(sim, 0.733, forward);
};

test("ground motion accelerates, steers, coasts, brakes and resets to a supplied spawn", () => {
  const sim = new SkateSimulation([]);
  advance(sim, 0.5, forward);
  near(sim.state.speed, 2.9, 0.035);
  assert.ok(sim.state.x < -4.2);
  advance(sim, 0.8, forward);
  near(sim.state.speed, 6.6);
  assert.ok(sim.state.x > -0.8);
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

test("tail pop raises the nose on the rear wheels before air steering and flips", () => {
  const dt = 1 / 120;
  for (const trick of ["ollie", "kickflip", "heelflip"]) {
    const sim = new SkateSimulation([]);
    const heading = sim.state.heading;
    sim.jump(trick);
    const tailZ = -BOARD_FOOTPRINT.halfLength;
    let tailGap = Infinity;
    let raised = false;
    let frames = 0;
    while (sim.state.grounded && frames < 20) {
      const pitch = sim.state.pitch;
      sim.step(dt, steer(1));
      frames++;
      if (!sim.state.grounded) break;
      assert.ok(sim.state.pitch <= pitch + 0.008);
      near(sim.state.vy, 0, 0.01);
      near(sim.state.flipAngle, 0);
      near(angularDelta(heading, sim.state.heading), 0, 0.03);
      const rear = contactWorld(sim.state, 0, -SKATEBOARD.axleZ);
      const nose = contactWorld(sim.state, 0, SKATEBOARD.axleZ);
      near(rear.y, 0, 0.017);
      const tail = contactWorld(
        sim.state, BOARD_CONTACT.deck + deckKickHeight(tailZ), tailZ,
      );
      tailGap = Math.min(tail.y, tailGap);
      raised ||= sim.state.pitch < -0.12 && nose.y > 0.06;
      if (frames === 2) sim.jump(trick);
    }
    assert.ok(raised, `${trick} should show a wheel-supported nose lift`);
    assert.ok(tailGap >= -0.017 && tailGap < 0.07, `tail gap: ${tailGap}`);
    assert.equal(sim.state.grounded, false);
    assert.ok(sim.state.vy > 5);
    assert.ok(sim.state.pitch < -0.12);
    near(sim.state.flipAngle, 0);
    const vy = sim.state.vy;
    sim.step(dt, steer(1));
    near(sim.state.vy, vy - 15 * dt, 0.01);
  }
});

test("kickflip and heelflip lift the nose before opposite rolls and settle on the wheels", () => {
  for (const [trick, sign] of [
    ["kickflip", -1],
    ["heelflip", 1],
  ]) {
    const sim = new SkateSimulation([]);
    sim.jump(trick);
    advance(sim, 0.06);
    assert.ok(sim.state.pitch < -0.1);
    near(sim.state.flipAngle, 0);
    advance(sim, 0.26);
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
  lift(flip);
  lift(ollie);
  for (let i = 0; i < 120 && !ollie.state.grounded; i++) {
    flip.step(1 / 120, { ...forward, left: true });
    ollie.step(1 / 120, coast);
    near(flip.state.x, ollie.state.x);
    near(flip.state.z, ollie.state.z);
    assert.equal(flip.state.grounded, ollie.state.grounded);
  }
  near(flip.state.travelHeading, 0.3);
  near(velocity(flip.state).x, velocity(ollie.state).x);
});

test("very late flip inputs are limited instead of introducing a half-flip at the ground", () => {
  const sim = new SkateSimulation([]);
  sim.jump();
  lift(sim);
  advance(sim, 0.76);
  const vy = sim.state.vy;
  sim.jump("kickflip");
  near(sim.state.vy, vy);
  near(sim.state.flipAngle, 0);
  advance(sim, 0.3);
  assert.equal(sim.state.grounded, true);
  near(sim.state.flipAngle, 0);
});

test("holding air steering reaches a left or right ollie 180 without turning travel", () => {
  for (const turn of [-1, 1]) {
    const sim = new SkateSimulation([]);
    const origin = sim.state.heading;
    advance(sim, 0.3, forward);
    sim.jump();
    lift(sim);
    advance(sim, 0.25, steer(turn));
    assert.equal(sim.state.grounded, false);
    assert.ok(turn * Math.sin(sim.state.heading - origin) > 0.5);
    near(sim.state.travelHeading, origin);
    for (let i = 0; i < 120 && !sim.state.grounded; i++)
      sim.step(1 / 120, steer(turn));
    assert.equal(sim.state.trickName, `${turn > 0 ? "FS" : "BS"} 180 OLLIE`);
    assert.equal(sim.state.grounded, true);
    near(Math.cos(sim.state.heading - origin), -1);
    near(sim.state.travelHeading, origin);
    const speed = Math.abs(sim.state.speed);
    const position = sim.state.x;
    advance(sim, 0.1, forward);
    assert.ok(sim.state.x > position && Math.abs(sim.state.speed) > speed);
    near(sim.state.travelHeading, origin);
  }
});

test("short and medium steering holds release progressively before a full 180", () => {
  const dt = 1 / 120;
  for (const turn of [-1, 1]) {
    const finalAngles = [];
    for (const heldFrames of [1, 10, 29, 74]) {
      const sim = new SkateSimulation([]);
      sim.state.speed = 4.2;
      const origin = sim.state.heading;
      sim.jump();
      lift(sim);
      near(sim.state.heading, origin);
      let atRelease = 0;
      let angle = 0;
      for (let i = 0; i < 120 && !sim.state.grounded; i++) {
        if (i === heldFrames) atRelease = angle;
        const previous = sim.state.heading;
        sim.step(dt, i < heldFrames ? steer(turn) : coast);
        angle += turn * angularDelta(previous, sim.state.heading);
      }
      assert.equal(sim.state.grounded, true);
      assert.ok(angle >= 0 && angle <= Math.PI + 0.05);
      assert.ok(angle - atRelease < 0.7);
      const heading = sim.state.heading;
      advance(sim, 0.12);
      assert.ok(Math.abs(angularDelta(heading, sim.state.heading)) < 0.2);
      finalAngles.push(angle);
    }
    const [tap, short, medium, full] = finalAngles;
    assert.ok(tap < 0.32, JSON.stringify(finalAngles));
    assert.ok(short > tap + 0.12 && short < Math.PI * 0.62, JSON.stringify(finalAngles));
    assert.ok(medium > short + 0.35 && medium < Math.PI * 0.95, JSON.stringify(finalAngles));
    assert.ok(full > medium + 0.2 && full > Math.PI * 0.9, JSON.stringify(finalAngles));
  }
});

test("air steering combines with an ollie or flip in either order while preserving flight", () => {
  const dt = 1 / 120;
  const origin = Math.PI / 2;
  for (const turn of [-1, 1]) {
    for (const [trick, flipFirst] of [
      ["ollie", false],
      ["kickflip", true],
      ["heelflip", true],
      ["kickflip", false],
      ["heelflip", false],
    ]) {
      const sim = new SkateSimulation([]);
      const line = new SkateSimulation([]);
      for (const instance of [sim, line])
        Object.assign(instance.state, { heading: origin, speed: 4.2 });
      sim.jump(flipFirst ? trick : "ollie");
      line.jump();
      lift(sim);
      lift(line);
      let turned = 0;
      let maxRoll = 0;
      let airborne = 0;
      while (airborne < 120 && !sim.state.grounded) {
        const oldHeading = sim.state.heading;
        if (airborne === 20 && !flipFirst && trick !== "ollie") {
          const vy = sim.state.vy;
          sim.jump(trick);
          near(sim.state.vy, vy);
        }
        const input = airborne >= 12 ? steer(turn) : coast;
        sim.step(dt, input);
        line.step(dt, coast);
        turned += angularDelta(oldHeading, sim.state.heading);
        maxRoll = Math.max(maxRoll, Math.abs(sim.state.flipAngle));
        for (const axis of ["x", "y", "z", "vy"])
          near(sim.state[axis], line.state[axis]);
        airborne++;
      }
      assert.equal(sim.state.grounded, true);
      near(turned, turn * Math.PI, 0.06);
      near(sim.state.travelHeading, origin);
      near(sim.state.flipAngle, 0);
      if (trick !== "ollie") assert.ok(maxRoll > Math.PI * 1.75);
      const side = turn > 0 ? "FS" : "BS";
      const trickLabel = trick === "ollie" ? "180 OLLIE" : trick.toUpperCase();
      assert.equal(sim.state.trickName, `${side} ${trickLabel}`);
    }
  }
});

test("solid props block ground travel in rotated layouts; airborne riders can land on table tops", () => {
  for (const kind of ["ledge", "bin"])
    for (const rotation of [0, Math.PI / 3]) {
      const obstacle = prop(kind, rotation),
        sim = new SkateSimulation([obstacle]);
      place(sim, obstacle, 0, -3.5, { speed: 6.6, heading: rotation });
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
  lift(sim);
  for (let i = 0; i < 120 && !sim.state.grounded; i++) sim.step(1 / 120, coast);
  near(sim.state.y, 1.05);
  advance(sim, 2, forward);
  near(sim.state.y, 0);
});

test("a glancing impact slides around the round bin", () => {
  const bin = prop("bin");
  assert.equal(sampleSurface(bin, 0.39, 0.39), null);
  const sim = new SkateSimulation([bin]);
  place(sim, bin, -2, -0.48, { heading: Math.PI / 2, speed: 4 });
  advance(sim, 0.8, forward);
  assert.ok(sim.state.x > -0.6 && sim.state.z < -0.59);
});

test("a rail post blocks the board while the gap between the posts stays open", () => {
  for (const kind of ["rail", "flatbar"]) {
    const obstacle = prop(kind, Math.PI / 4);
    const approach = (x) => {
      const sim = new SkateSimulation([obstacle]);
      place(sim, obstacle, x, -1.5, { heading: obstacle.rotation, speed: 4 });
      advance(sim, 0.6, forward);
      return {
        z: toLocal(obstacle, sim.state.x, sim.state.z).z,
        speed: sim.state.speed,
      };
    };
    const post = approach(-DIMENSIONS[kind].width * 0.36);
    assert.ok(post.z < -0.5);
    near(post.speed, 0, 0.12);
    const gap = approach(0);
    assert.ok(gap.z > 0.5 && gap.speed > 3);
  }
});

test("a transverse airborne miss contacts the beam instead of falling through the cap", () => {
  const dt = 1 / 120;
  for (const kind of ["rail", "flatbar", "stairrail"]) {
    for (const rotation of [0, Math.PI / 3]) {
      const obstacle = prop(kind, rotation);
      const stair = kind === "stairrail";
      const station = -4.3;
      const top = stair ? stairRailHeight(station) : DIMENSIONS[kind].height;
      const sim = new SkateSimulation([obstacle]);
      place(
        sim, obstacle, stair ? -0.35 : 0, stair ? station : -0.35,
        {
          heading: rotation + (stair ? Math.PI / 2 : 0),
          y: top + 0.18,
          vy: -3,
          speed: 3.2,
          grounded: false,
        },
      );
      let responded = false;
      for (let i = 0; i < 150 && !sim.state.grounded; i++) {
        const beforeVy = sim.state.vy;
        const beforeSpeed = Math.abs(sim.state.speed);
        sim.step(dt, coast);
        assert.equal(sim.state.grind, null);
        const local = toLocal(obstacle, sim.state.x, sim.state.z);
        if (Math.abs(stair ? local.x : local.z) < 0.14)
          assert.ok(sim.state.y + BOARD_CONTACT.deck > top - 0.055);
        if (!sim.state.grounded) {
          responded ||= sim.state.vy > beforeVy + 0.05 ||
            Math.abs(sim.state.speed) < beforeSpeed * 0.91;
        }
      }
      assert.ok(responded, `${kind} should react to a missed crossing`);
      assert.equal(sim.state.grounded, true);
      near(sim.state.y, sim.surfaceAt(sim.state.x, sim.state.z).height);
    }
  }
});

test("an airborne beam-side hit sheds transverse speed and keeps moving along the bar", () => {
  const dt = 1 / 120;
  const rotation = Math.PI / 3;
  for (const kind of ["rail", "flatbar"]) {
    const obstacle = prop(kind, rotation);
    const top = DIMENSIONS[kind].height;
    const sim = new SkateSimulation([obstacle]);
    place(sim, obstacle, -0.55, -0.78, {
      heading: rotation + Math.PI / 6,
      y: top - 0.13,
      vy: 0,
      speed: 3.4,
      grounded: false,
    });
    let deflected = false;
    for (let i = 0; i < 30 && !sim.state.grounded; i++) {
      sim.step(dt, coast);
      assert.equal(sim.state.grind, null);
      const v = velocity(sim.state);
      const along = Math.cos(rotation) * v.x - Math.sin(rotation) * v.z;
      const cross = Math.sin(rotation) * v.x + Math.cos(rotation) * v.z;
      if (Math.abs(cross) < 1.25) {
        assert.ok(along > 1.22 && along < 1.71);
        deflected = true;
        break;
      }
    }
    assert.ok(deflected, `${kind} should interrupt an airborne side hit`);
  }
});

test("the full nose and tail stay outside a rotated ledge even at full speed", () => {
  const ledge = prop("ledge", Math.PI / 3);
  for (const side of [-1, 1]) {
    for (const reverse of [false, true]) {
      const sim = new SkateSimulation([ledge]);
      const heading =
        ledge.rotation + (side < 0 ? 0 : Math.PI) + (reverse ? Math.PI : 0);
      place(sim, ledge, 0, side * 2, { heading, speed: reverse ? -6.6 : 6.6 });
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
      turn ? 1.05 : 0.9,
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
  Object.assign(sim.state, { speed: 6.6 });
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
  place(low, ledge, 0, -1.35, { heading: 0, speed: 6.6 });
  low.jump();
  advance(low, 0.1);
  assert.ok(low.state.y > 0 && low.state.z < -1.125);
  near(low.state.speed, 0);

  const high = new SkateSimulation([ledge]);
  place(high, ledge, 0, -2.5, { heading: 0, speed: 6.6 });
  high.jump();
  advance(high, 0.7);
  assert.ok(high.state.z > 1.6 && high.state.speed > 6.1);
});

test("table panels support the board while their gaps and frame remain distinct after rotation", () => {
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
      place(sim, table, 0, z, {
        heading: rotation + Math.PI / 2, y: 1.4, vy: -1, grounded: false,
      });
      advance(sim, 1);
      near(sim.state.y, height);
    }
    for (const z of [-0.56, 0.56]) {
      const point = toWorld(table, 0, z);
      assert.equal(sampleSurface(table, point.x, point.z), null);
      const sim = new SkateSimulation([table]);
      place(sim, table, 0, z, {
        heading: rotation + Math.PI / 2, y: 1.4, vy: -1, grounded: false,
      });
      advance(sim, 1.5);
      assert.ok(sim.state.y <= 0.554);
      assert.ok(Math.abs(toLocal(table, sim.state.x, sim.state.z).z) > 0.66);
    }
    for (const x of [0, -1.04]) {
      const sim = new SkateSimulation([table]);
      place(sim, table, x, -3.5, { heading: rotation, speed: 5 });
      advance(sim, 1.2, forward);
      near(sim.state.y, 0, 0.0025);
      const { z } = toLocal(table, sim.state.x, sim.state.z);
      if (x === 0) assert.ok(z > 1.1);
      else assert.ok(z < -1.1 && sim.state.speed < 0.1);
    }
  }
});

test("a descending board can pass the table seam and ride clear without losing its forward motion", () => {
  for (const rotation of [0, Math.PI / 3]) {
    const table = prop("table", rotation);
    const sim = new SkateSimulation([table]);
    place(sim, table, -1.2, 0.568, {
      heading: rotation + Math.PI / 2, speed: 2.2, y: 1.02, vy: -1, grounded: false,
    });
    advance(sim, 1.65);
    assert.ok(toLocal(table, sim.state.x, sim.state.z).x > 1.65);
    assert.ok(sim.state.speed > 1.4);
    advance(sim, 0.8, forward);
    assert.equal(sim.state.grounded, true);
    near(sim.state.y, 0);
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

test("angled toe entries and shoulder approaches roll up rotated slopes", () => {
  for (const kind of ["ramp", "bank", "stairs", "stairrail"]) {
    const obstacle = prop(kind, Math.PI / 3);
    const { width, depth } = DIMENSIONS[kind];
    const direction = kind === "stairs" || kind === "stairrail" ? -1 : 1;
    const baseHeading = obstacle.rotation + (direction < 0 ? Math.PI : 0);
    for (const [x, z, turn, duration] of [
      [width / 2 - 0.12, -direction * (depth / 2 + 0.38), -0.27 * direction, 0.58],
      [width / 2 - 0.08, -direction * (depth / 2 - 0.85), 0.04 * direction, 0.32],
    ]) {
      const sim = new SkateSimulation([obstacle]);
      const point = toWorld(obstacle, x, z);
      sim.reset({ ...point, heading: baseHeading + turn });
      sim.state.y = sim.surfaceAt(point.x, point.z).height;
      sim.state.speed = 2.7;
      advance(sim, duration, forward);
      const local = toLocal(obstacle, sim.state.x, sim.state.z);
      assert.equal(sim.state.grounded, true, kind);
      assert.ok((local.z - z) * direction > 0.85, kind);
      assert.ok(Math.abs(local.x) < width / 2, kind);
      assert.ok(sim.state.y > 0.3 && sim.state.speed > 2.7, kind);
    }
  }
});

test("wheels lead the deck pose across slope toes and crests without clipping either kick", () => {
  const dt = 1 / 120;
  for (const [kind, direction] of [["ramp", 1], ["bank", 1], ["bank", -1], ["stairs", -1], ["stairrail", -1]]) {
    const obstacle = prop(kind, Math.PI / 3);
    const { width, depth } = DIMENSIONS[kind];
    const toe = -direction * depth / 2;
    for (const steer of [0, -0.28]) {
      const sim = new SkateSimulation([obstacle]);
      const startX = steer ? width / 2 - 0.12 : 0;
      const heading = obstacle.rotation + (direction < 0 ? Math.PI : 0) + steer * direction;
      place(sim, obstacle, startX, toe - 0.42 * direction, { heading, speed: 5.6 });
      let raisedBeforeToe = false;
      let crossed = false;
      for (let step = 0; step < 240; step++) {
        sim.step(dt, forward);
        const { z: center } = toLocal(obstacle, sim.state.x, sim.state.z);
        const finish = kind === "ramp" || kind === "bank"
          ? center * direction > depth / 2
          : center < RUNUP_END - 0.5;
        if (finish) {
          crossed = true;
          break;
        }
        assert.equal(sim.state.grounded, true, `${kind} at ${center}`);
        raisedBeforeToe ||= (center - toe) * direction < 0 && sim.state.pitch < -0.06;
        const checkClearance = (point) => {
          const ground = sampleSurface(obstacle, point.x, point.z)?.height ?? 0;
          assert.ok(point.y >= ground - 0.002, `${kind}: ${point.y - ground} at ${center}`);
        };
        for (const axle of [-SKATEBOARD.axleZ, SKATEBOARD.axleZ])
          for (const x of [-SKATEBOARD.wheelX, SKATEBOARD.wheelX])
            checkClearance(contactWorld(sim.state, 0, axle, x));
        for (let i = -15; i <= 15; i++) {
          const z = (i / 15) * BOARD_FOOTPRINT.halfLength;
          const y = BOARD_CONTACT.deck + deckKickHeight(z);
          const edge = deckHalfWidth(z);
          for (const x of [-edge, 0, edge]) checkClearance(contactWorld(sim.state, y, z, x));
        }
      }
      assert.ok(raisedBeforeToe && crossed, kind);
    }
  }
  const ramp = prop("ramp", Math.PI / 3);
  const sim = new SkateSimulation([ramp]);
  place(sim, ramp, 0, DIMENSIONS.ramp.depth / 2 + 1.2, { heading: ramp.rotation + Math.PI, speed: 5.6 });
  advance(sim, 0.9, forward);
  near(sim.state.y, 0);
  assert.ok(toLocal(ramp, sim.state.x, sim.state.z).z > DIMENSIONS.ramp.depth / 2);
});

test("rolling off a rotated kicker carries uphill velocity past its lip", () => {
  const dt = 1 / 120;
  for (const rotation of [0, Math.PI / 3]) {
    const ramp = prop("ramp", rotation);
    const sim = new SkateSimulation([ramp]);
    const lip = DIMENSIONS.ramp.depth / 2;
    const slope = DIMENSIONS.ramp.height / DIMENSIONS.ramp.depth;
    place(sim, ramp, 0, -2, { heading: rotation, speed: 3 });
    for (let i = 0; i < 180 && sim.state.grounded; i++) sim.step(dt, forward);
    assert.equal(sim.state.grounded, false);
    const release = toLocal(ramp, sim.state.x, sim.state.z);
    assert.ok(release.z >= lip && release.z < lip + 0.07);
    near(release.x, 0);
    near(sim.state.vy, sim.state.speed * slope - 15 * dt, 0.02);
    assert.ok(sim.state.y >= DIMENSIONS.ramp.height - 0.002);
    const height = sim.state.y;
    const speed = sim.state.speed;
    sim.step(dt, coast);
    assert.ok(sim.state.y > height && sim.state.speed > speed - 0.02);
    const upwardVelocity = sim.state.vy;
    sim.jump("kickflip");
    assert.equal(sim.state.trickName, "KICKFLIP");
    near(sim.state.vy, upwardVelocity);
    advance(sim, 1);
    assert.equal(sim.state.grounded, true);
    near(sim.state.y, 0);
  }
});

test("ollie and kickflip from a kicker preserve the same uphill takeoff trajectory", () => {
  const dt = 1 / 120;
  for (const rotation of [0, Math.PI / 3]) {
    const ramp = prop("ramp", rotation);
    const ollie = new SkateSimulation([ramp]);
    const flip = new SkateSimulation([ramp]);
    const flat = new SkateSimulation([]);
    flat.jump();
    lift(flat);
    for (const [sim, trick] of [
      [ollie, "ollie"],
      [flip, "kickflip"],
    ]) {
      place(sim, ramp, 0, -2, { heading: rotation, speed: 3 });
      for (let i = 0; i < 120; i++) {
        sim.step(dt, forward);
        if (toLocal(ramp, sim.state.x, sim.state.z).z >= 0) break;
      }
      const height = sim.state.y;
      const speed = sim.state.speed;
      const run = toLocal(ramp, sim.state.x, sim.state.z).z;
      assert.ok(height > 0.5 && height < 0.6);
      assert.equal(sim.state.grounded, true);
      sim.jump(trick);
      lift(sim);
      near(
        sim.state.vy - flat.state.vy,
        (sim.state.speed * DIMENSIONS.ramp.height) / DIMENSIONS.ramp.depth,
        0.06,
      );
      sim.step(dt, coast);
      assert.ok(toLocal(ramp, sim.state.x, sim.state.z).z > run);
      assert.ok(sim.state.y > height && sim.state.speed > speed - 0.02);
    }
    let completeRoll = false;
    for (let i = 0; i < 200 && !ollie.state.grounded; i++) {
      ollie.step(dt, coast);
      flip.step(dt, coast);
      for (const axis of ["x", "y", "z", "vy"])
        near(flip.state[axis], ollie.state[axis]);
      assert.equal(flip.state.grounded, ollie.state.grounded);
      completeRoll ||= Math.abs(flip.state.flipAngle) > Math.PI * 1.75;
    }
    assert.equal(flip.state.grounded, true);
    assert.ok(completeRoll);
    near(flip.state.flipAngle, 0);
  }
});

test("a late kicker pop still launches when the rear wheels are on the incline", () => {
  const ramp = prop("ramp", Math.PI / 3);
  const sim = new SkateSimulation([ramp]);
  const { height, depth } = DIMENSIONS.ramp;
  const lip = depth / 2;
  const grade = height / depth;
  const z = lip - 0.13;
  place(sim, ramp, 0, z, {
    y: height - (lip - z) * grade,
    heading: ramp.rotation,
    travelHeading: ramp.rotation,
    pitch: -Math.atan(grade),
    speed: 5.4,
  });
  sim.jump("kickflip");
  lift(sim);
  const local = toLocal(ramp, sim.state.x, sim.state.z);
  assert.ok(local.z > lip);
  assert.ok(sim.state.vy > 6.5, JSON.stringify(sim.state));
  assert.equal(sim.state.trickName, "KICKFLIP");
});

test("bank can be ridden continuously from both toes through a rotated park", () => {
  const bank = prop("bank", Math.PI / 3);
  const { width, depth, height } = DIMENSIONS.bank;
  for (const direction of [-1, 1]) {
    const sim = new SkateSimulation([bank]);
    place(sim, bank, 0, -direction * (depth / 2 + 0.5), {
      heading: bank.rotation + (direction < 0 ? Math.PI : 0),
      speed: 3,
    });
    let top = false;
    let finished = false;
    for (let i = 0; i < 260; i++) {
      sim.step(1 / 120, forward);
      assert.equal(sim.state.grounded, true);
      const surface = sampleSurface(bank, sim.state.x, sim.state.z);
      near(sim.state.y, surface?.height ?? 0, 0.09);
      top ||= sim.state.y === height;
      if (toLocal(bank, sim.state.x, sim.state.z).z * direction > depth / 2) {
        finished = true;
        break;
      }
    }
    assert.ok(top && finished);
  }
  const side = new SkateSimulation([bank]);
  place(side, bank, -width / 2 - 1, 0, {
    heading: bank.rotation + Math.PI / 2,
    speed: 5,
  });
  advance(side, 0.65, forward);
  near(side.state.y, 0);
  assert.ok(toLocal(bank, side.state.x, side.state.z).x <= -width / 2);
});

test("a low manual pad stops ground approaches and supports an above-deck landing", () => {
  const pad = prop("manualpad", Math.PI / 3);
  const { width, height } = DIMENSIONS.manualpad;
  const approach = new SkateSimulation([pad]);
  place(approach, pad, -width / 2 - 1, 0, {
    heading: pad.rotation + Math.PI / 2,
    speed: 5,
  });
  advance(approach, 0.65, forward);
  near(approach.state.y, 0);
  assert.ok(toLocal(pad, approach.state.x, approach.state.z).x <= -width / 2);

  const landing = new SkateSimulation([pad]);
  place(landing, pad, 0, 0, { y: height + 0.4, vy: -1, grounded: false });
  advance(landing, 0.6);
  assert.equal(landing.state.grounded, true);
  near(landing.state.y, height);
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
        near(sim.state.y, stairHeight(local.z), 0.09);
        assert.equal(sim.state.grounded, true);
        climbed = true;
      }
      if (local.z <= 2.2) break;
    }
    assert.ok(climbed);
    near(sim.state.y, 1.2);
    assert.ok(sim.state.speed > 5.2 && sim.state.speed <= 6.6);
    const takeoff = toLocal(rail, sim.state.x, sim.state.z).z;
    assert.ok(takeoff > 2.1 && takeoff <= 2.2);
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
    const contact = contactWorld(sim.state, BOARD_CONTACT.truck, 0),
      local = toLocal(rail, contact.x, contact.z);
    near(contact.y, stairRailHeight(local.z), 0.002);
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

test("a rail exit retains contact until the trailing truck runs off the end", () => {
  const rail = prop("rail", Math.PI / 3);
  const dt = 1 / 120;
  const end = DIMENSIONS.rail.width / 2 - 0.04;
  for (const direction of [-1, 1]) {
    const sim = new SkateSimulation([rail]);
    place(sim, rail, direction * (end - 0.5), 0, {
      heading: rail.rotation + direction * Math.PI / 2,
      y: DIMENSIONS.rail.height - BOARD_CONTACT.truck,
      vy: -1,
      speed: 2,
      grounded: false,
    });
    sim.step(dt, coast);
    assert.ok(sim.state.grind);
    let contactPastCenter = false;
    for (let i = 0; i < 120 && sim.state.grind; i++) {
      const previousVelocity = velocity(sim.state);
      sim.step(dt, coast);
      const position = direction * toLocal(rail, sim.state.x, sim.state.z).x;
      if (sim.state.grind && position > end + 0.1) contactPastCenter = true;
      if (!sim.state.grind) {
        assert.ok(position >= end + SKATEBOARD.axleZ - 0.002);
        assert.ok(position < end + SKATEBOARD.axleZ + 0.03);
        near(velocity(sim.state).x, previousVelocity.x, 0.01);
        near(velocity(sim.state).z, previousVelocity.z, 0.01);
        near(sim.state.vy, 0);
      }
    }
    assert.ok(contactPastCenter);
    assert.equal(sim.state.grind, null);
    advance(sim, 0.6);
    assert.equal(sim.state.grounded, true);
  }
});

test("a slightly off-center ground approach catches the rail without jumping sideways", () => {
  const steer = { ...coast, left: true };
  for (const rotation of [0, Math.PI / 3]) {
    const rail = prop("rail", rotation);
    const sim = new SkateSimulation([rail]);
    place(sim, rail, -6.95, 0.33, { heading: rotation + Math.PI / 2 + 0.035 });
    advance(sim, 0.967, forward);
    const takeoffSpeed = sim.state.speed;
    sim.jump();
    for (let i = 0; i < 120 && !sim.state.grind; i++)
      sim.step(1 / 120, coast);
    assert.equal(sim.state.grind?.propId, rail.id);
    assert.equal(sim.state.grind?.label, "50–50");
    const contact = toLocal(rail, sim.state.x, sim.state.z);
    assert.ok(contact.z > 0.095 && contact.z < 0.19);
    assert.ok(sim.state.speed < takeoffSpeed);
    sim.step(1 / 120, coast);
    const first = toLocal(rail, sim.state.x, sim.state.z);
    assert.ok(first.z > contact.z * 0.85 && first.z < contact.z);
    advance(sim, 0.15, coast);
    const aligned = toLocal(rail, sim.state.x, sim.state.z);
    assert.ok(Math.abs(aligned.z) < 0.025);
    assert.ok(sim.state.grind);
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

test("a crosswise deck slides on its belly and rolls off the end without a speed jump", () => {
  const dt = 1 / 120;
  for (const rotation of [0, Math.PI / 3]) {
    for (const turn of [-1, 1]) {
      const rail = prop("rail", rotation);
      const sim = slideApproach(
        rail,
        -0.85,
        0.025,
        rotation + (turn > 0 ? Math.PI : 0),
        DIMENSIONS.rail.height - BOARD_CONTACT.deck + 0.01,
      );
      sim.step(dt, coast);
      assert.equal(sim.state.grind?.label.toLowerCase(), "boardslide");
      assert.ok(Math.abs(sim.state.grind.contactZ) < 0.22);
      const first = toLocal(rail, sim.state.x, sim.state.z);
      assert.ok(first.x > -0.85 && first.x < -0.81);
      assert.ok(Math.abs(first.z - 0.025) < 0.015);
      near(Math.cos(sim.state.heading - sim.state.travelHeading), 0, 0.02);
      let exit;
      for (let i = 0; i < 240 && sim.state.grind; i++) {
        const previousVelocity = velocity(sim.state);
        sim.step(dt, coast);
        if (!sim.state.grind) {
          exit = toLocal(rail, sim.state.x, sim.state.z);
          near(velocity(sim.state).x, previousVelocity.x, 0.025);
          near(velocity(sim.state).z, previousVelocity.z, 0.025);
          near(sim.state.vy, 0, 0.04);
        }
      }
      assert.ok(exit && exit.x > DIMENSIONS.rail.width / 2 - 0.1);
      assert.ok(Math.abs(exit.z) < 0.07);
      advance(sim, 0.65);
      assert.equal(sim.state.grounded, true);
      assert.equal(sim.state.grind, null);
      assert.ok(
        Math.abs(Math.cos(sim.state.heading - sim.state.travelHeading)) > 0.9,
      );
    }
  }
});

test("an inward-facing nose reaches a rotated ledge without pulling in the board center", () => {
  const ledge = prop("manualpad", Math.PI / 3);
  const { depth, height } = DIMENSIONS.manualpad;
  for (const side of [-1, 1]) {
    const cross = side * (depth / 2 + 0.46);
    const heading = ledge.rotation + (side > 0 ? Math.PI : 0);
    const impactHeight = height - BOARD_CONTACT.deck - 0.032;
    const sim = slideApproach(
      ledge, -1.2, cross, heading, impactHeight,
    );
    const tail = slideApproach(
      ledge, -1.2, cross, heading + Math.PI, impactHeight,
    );
    sim.step(1 / 120, coast);
    tail.step(1 / 120, coast);
    assert.equal(sim.state.grind?.label.toLowerCase(), "noseslide");
    assert.equal(tail.state.grind, null);
    assert.ok(sim.state.grind.contactZ > SKATEBOARD.axleZ);
    const first = toLocal(ledge, sim.state.x, sim.state.z);
    assert.ok(first.x > -1.21 && first.x < -1.155);
    assert.ok(Math.abs(first.z - cross) < 0.025);
    advance(sim, 0.18);
    assert.equal(sim.state.grind?.label.toLowerCase(), "noseslide");
    const during = toLocal(ledge, sim.state.x, sim.state.z);
    assert.ok(side * during.z - depth / 2 > SKATEBOARD.axleZ);
    near(Math.cos(sim.state.heading - sim.state.travelHeading), 0, 0.08);
  }
});

test("a partial air turn slides only when the deck reaches real contact", () => {
  const dt = 1 / 120;
  const flatbar = prop("flatbar", Math.PI / 3);
  const pad = prop("manualpad", Math.PI / 3);
  for (const [obstacle, cross, turn, trick, label] of [
    [flatbar, 0.74, 1, "ollie", "boardslide"],
    [flatbar, 0.74, 1, "kickflip", "boardslide"],
    [pad, DIMENSIONS.manualpad.depth / 2 + 0.9, 1, "ollie", "noseslide"],
    [pad, DIMENSIONS.manualpad.depth / 2 + 0.9, 1, "heelflip", "noseslide"],
    [pad, -DIMENSIONS.manualpad.depth / 2 - 0.9, -1, "ollie", "noseslide"],
    [flatbar, 2, 1, "ollie", null],
  ]) {
    const sim = new SkateSimulation([obstacle]);
    const along = obstacle.rotation + Math.PI / 2;
    const angle = turn * (obstacle.kind === "flatbar" ? 0.155 : 0.1);
    const heading = along + angle;
    slideRunUp(sim, obstacle, cross, angle);
    const entrySpeed = Math.abs(sim.state.speed);
    sim.jump(trick);
    lift(sim);
    let rolled = false;
    for (let i = 0; i < 120 && !sim.state.grind && !sim.state.grounded; i++) {
      sim.step(dt, !label || i < 29 ? steer(turn) : coast);
      rolled ||= Math.abs(sim.state.flipAngle) > Math.PI * 1.7;
    }
    if (!label) {
      assert.equal(sim.state.grind, null);
      assert.equal(sim.state.grounded, true);
      near(Math.cos(sim.state.heading - heading), -1, 0.03);
      continue;
    }
    assert.equal(sim.state.grind?.label.toLowerCase(), label);
    near(Math.cos(sim.state.heading - along), 0, 0.18);
    near(Math.cos(sim.state.travelHeading - along), 1);
    assert.ok(Math.abs(sim.state.speed) <= entrySpeed);
    if (trick !== "ollie") assert.ok(rolled && sim.state.flipAngle === 0);
  }
});

test("frontside and backside slides use the approach side and unwind continuously on exit", () => {
  const dt = 1 / 120;
  for (const [kind, label, offset, angle] of [
    ["flatbar", "BOARDSLIDE", 0.74, 0.155],
    ["manualpad", "NOSESLIDE", DIMENSIONS.manualpad.depth / 2 + 0.9, 0.1],
  ]) {
    for (const turn of [-1, 1]) {
      const obstacle = prop(kind, Math.PI / 3);
      const sim = new SkateSimulation([obstacle]);
      const along = obstacle.rotation + Math.PI / 2;
      slideRunUp(sim, obstacle, turn * offset, turn * angle);
      sim.jump();
      lift(sim);
      for (let i = 0; i < 120 && !sim.state.grind && !sim.state.grounded; i++)
        sim.step(dt, i < 29 ? steer(turn) : coast);
      // For this regular-stance line, +local Z puts the obstacle heel-side.
      const side = turn > 0 ? "BS" : "FS";
      assert.equal(sim.state.grind?.propId, obstacle.id);
      assert.equal(sim.state.grind?.label, label);
      assert.equal(sim.state.grind?.side, side);
      assert.equal(sim.state.trickName, `${side} ${label}`);
      const speedAlong = () => {
        const { x, z } = velocity(sim.state);
        return x * Math.sin(along) + z * Math.cos(along);
      };
      for (let i = 0; i < 220 && sim.state.grind; i++) {
        const before = speedAlong();
        const heading = sim.state.heading;
        sim.step(dt, coast);
        if (!sim.state.grind) {
          near(speedAlong(), before, 0.026);
          near(angularDelta(heading, sim.state.heading), 0, 0.05);
        }
      }
      assert.equal(sim.state.grind, null);
      assert.equal(sim.state.grounded, false);
      let yaw = 0;
      for (let i = 0; i < 140 && !sim.state.grounded; i++) {
        const previousHeading = sim.state.heading;
        sim.step(dt, coast);
        const frameTurn = angularDelta(previousHeading, sim.state.heading);
        assert.ok(Math.abs(frameTurn) < 0.32);
        yaw += frameTurn;
      }
      assert.equal(sim.state.grounded, true);
      near(yaw, -turn * Math.PI / 2, 0.24);
      assert.ok(speedAlong() > 2.5);
    }
  }
});

test("a turn after flip takeoff uses the projected slide contact on either side", () => {
  const dt = 1 / 120;
  for (const [kind, label, trick, clearance, angle] of [
    ["flatbar", "BOARDSLIDE", "kickflip", 0.74, 0.155],
    [
      "manualpad",
      "NOSESLIDE",
      "heelflip",
      DIMENSIONS.manualpad.depth / 2 + 0.9,
      0.1,
    ],
  ]) {
    for (const turn of [-1, 1]) {
      const obstacle = prop(kind, Math.PI / 3);
      const sim = new SkateSimulation([obstacle]);
      slideRunUp(sim, obstacle, turn * clearance, turn * angle);
      sim.jump(trick);
      lift(sim);
      advance(sim, 0.1);
      let maxRoll = 0;
      for (let i = 0; i < 120 && !sim.state.grind && !sim.state.grounded; i++) {
        sim.step(dt, i < 24 ? steer(turn) : coast);
        maxRoll = Math.max(maxRoll, Math.abs(sim.state.flipAngle));
      }
      const side = turn > 0 ? "BS" : "FS";
      assert.equal(sim.state.grind?.propId, obstacle.id);
      assert.equal(sim.state.trickName, `${side} ${label}`);
      assert.ok(maxRoll > Math.PI * 1.75);
      near(sim.state.flipAngle, 0);
    }
  }
});

test("both default practice lanes tolerate a range of takeoff times", () => {
  for (const [kind, label] of [["flatbar", "BOARDSLIDE"], ["manualpad", "NOSESLIDE"]]) {
    const obstacle = DEFAULT_PROPS.find((prop) => prop.kind === kind);
    let hits = 0;
    for (const duration of [0.66, 0.76, 0.86]) {
      const sim = new SkateSimulation(DEFAULT_PROPS);
      sim.reset(railPracticeSpawn(obstacle));
      advance(sim, duration, forward);
      sim.jump();
      lift(sim);
      for (let step = 0; step < 180 && !sim.state.grind && !sim.state.grounded; step++)
        sim.step(1 / 120, step < 29 ? steer(1) : coast);
      if (sim.state.grind?.propId === obstacle.id && sim.state.grind.label === label)
        hits++;
    }
    assert.ok(hits >= 2, `${kind} practice successes: ${hits}/3`);
  }
});

test("a plain ollie can catch a 50–50 from the ledge or table practice approach", () => {
  for (const kind of ["ledge", "table"]) {
    const obstacle = DEFAULT_PROPS.find((prop) => prop.kind === kind);
    let hits = 0;
    for (const duration of [0.67, 0.75, 0.83]) {
      const sim = new SkateSimulation(DEFAULT_PROPS);
      sim.reset(railPracticeSpawn(obstacle));
      advance(sim, duration, forward);
      sim.jump();
      lift(sim);
      for (let step = 0; step < 160 && !sim.state.grounded && !sim.state.grind; step++)
        sim.step(1 / 120, coast);
      if (sim.state.grind?.propId === obstacle.id && sim.state.grind.label === "50–50")
        hits++;
    }
    assert.ok(hits >= 2, `${kind} practice successes: ${hits}/3`);
  }
});

test("tabletop and bench edges support the wheels, belly, or nose and release each at the end", () => {
  const rotation = Math.PI / 3;
  const table = prop("table", rotation);
  for (const [cross, height] of [[0.475, 1.05], [1.1, 0.55]]) {
    for (const [label, side, spacing, heightOffset] of [
      ["50–50", 1, 0.105, 0.01],
      ["BOARDSLIDE", 1, 0.035, 0.13],
      ["NOSESLIDE", -1, 0.46, -BOARD_CONTACT.deck - 0.022],
    ]) {
      const heading = rotation + (label === "50–50" ? Math.PI / 2 : side > 0 ? Math.PI : 0);
      const sim = slideApproach(table, -1.08, side * (cross + spacing), heading, height + heightOffset);
      for (let i = 0; i < 140 && !sim.state.grind && !sim.state.grounded; i++)
        sim.step(1 / 120, coast);
      assert.equal(sim.state.grind?.label, label, `${label} at ${height}`);
      near(angularDelta(heading, sim.state.heading), 0, 0.02);
      advance(sim, 0.25);
      const { contactX, contactY, contactZ } = sim.state.grind;
      const point = contactWorld(sim.state, contactY, contactZ, contactX);
      near(point.y, height, 0.045);
      near(toLocal(table, point.x, point.z).z, side * cross, 0.045);
      for (let i = 0; i < 200 && sim.state.grind; i++) sim.step(1 / 120, coast);
      assert.equal(sim.state.grind, null);
      assert.ok(toLocal(table, sim.state.x, sim.state.z).x > 1.45);
      assert.ok(Math.abs(sim.state.speed) > 1.1);
      advance(sim, 0.7);
      assert.equal(sim.state.grounded, true);
      near(sim.state.y, 0);
    }
  }
});

test("a slightly rotated board can settle into a flat-bar grind on contact", () => {
  const bar = prop("flatbar", Math.PI / 3);
  const heading = bar.rotation + Math.PI / 2 + 0.58;
  const sim = slideApproach(bar, -1, 0.12, heading, 0.68);
  for (let i = 0; i < 75 && !sim.state.grind && !sim.state.grounded; i++)
    sim.step(1 / 120, coast);
  assert.equal(sim.state.grind?.label, "50–50");
  assert.ok(Math.abs(angularDelta(heading, sim.state.heading)) < 0.04);
  advance(sim, 0.18);
  assert.ok(Math.abs(angularDelta(bar.rotation + Math.PI / 2, sim.state.heading)) < 0.10);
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
      side * SKATEBOARD.wheelX,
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

test("carving loads progressively, reverses continuously and relaxes after release", () => {
  const sim = new SkateSimulation([]);
  sim.state.speed = 4;
  sim.step(1 / 120, steer(1));
  const first = sim.state.carve;
  assert.ok(first > 0 && first < 0.25);
  advance(sim, 0.2, steer(1));
  assert.ok(sim.state.carve > 0.9);
  sim.step(1 / 120, steer(-1));
  assert.ok(sim.state.carve > 0 && sim.state.carve < 0.9);
  advance(sim, 0.2, steer(-1));
  assert.ok(sim.state.carve < -0.9);
  advance(sim, 0.35);
  near(sim.state.carve, 0, 0.001);
  sim.reset();
  near(sim.state.carve, 0);
});

test("full-speed carves limit lateral acceleration and scrub more speed than straight coasting", () => {
  const straight = new SkateSimulation([]);
  straight.state.speed = 6.6;
  advance(straight, 0.5);
  for (const side of [-1, 1]) {
    const sim = new SkateSimulation([]);
    sim.state.speed = 6.6;
    for (let i = 0; i < 60; i++) {
      const { heading, speed } = sim.state;
      sim.step(1 / 120, steer(side));
      const yaw = angularDelta(heading, sim.state.heading) * 120;
      assert.ok(yaw * side > 0 && Math.abs(yaw * speed) <= 10.501);
    }
    assert.ok(sim.state.speed < straight.state.speed - 0.2);
  }
});

test("a buffered ollie waits for wheel contact, fires once and never boosts midair speed", () => {
  const sim = new SkateSimulation([]);
  sim.jump("kickflip");
  lift(sim);
  for (let i = 0; i < 120 && (sim.state.vy >= 0 || sim.state.y > 0.35); i++)
    sim.step(1 / 120, coast);
  assert.ok(sim.state.vy < 0 && sim.state.y > 0);
  const vy = sim.state.vy;
  sim.jump();
  sim.jump();
  near(sim.state.vy, vy);
  assert.equal(sim.state.popCount, 1);
  advance(sim, 0.06);
  assert.equal(sim.state.landingCount, 1);
  assert.ok(sim.state.impactSpeed > 5);
  advance(sim, 0.15);
  assert.equal(sim.state.popCount, 2);
  advance(sim, 1.2);
  assert.equal(sim.state.popCount, 2);
  assert.equal(sim.state.landingCount, 2);
});

test("early taps expire and a reset cancels the pending jump and impact", () => {
  const sim = new SkateSimulation([]);
  sim.jump();
  advance(sim, 0.6);
  assert.ok(sim.state.vy < 0);
  sim.jump();
  advance(sim, 0.6);
  assert.equal(sim.state.popCount, 1);
  assert.ok(sim.state.grounded);
  sim.jump();
  advance(sim, 0.82);
  sim.jump();
  sim.reset();
  advance(sim, 0.3);
  assert.equal(sim.state.popCount, 0);
  assert.equal(sim.state.landingCount, 0);
  near(sim.state.impactSpeed, 0);
});

test("landing feedback follows impact speed, independently of render frequency", () => {
  const drop = (height, fps) => {
    const sim = new SkateSimulation([]);
    Object.assign(sim.state, { grounded: false, y: height });
    advance(sim, 0.75, coast, 1 / fps);
    assert.equal(sim.state.landingCount, 1);
    return sim.state.impactSpeed;
  };
  assert.ok(drop(0.2, 60) < drop(1, 60));
  near(drop(1.4, 30), drop(1.4, 120));
});
