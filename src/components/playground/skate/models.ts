import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import concreteFloorUrl from './assets/concrete-floor.webp?url';
import concreteCastUrl from './assets/concrete-cast.webp?url';
import brickUrl from './assets/street-brick.webp?url';
import asphaltUrl from './assets/street-asphalt.webp?url';
import {
  DIMENSIONS, BOARD_FOOTPRINT, SKATEBOARD, BOARD_CLEARANCE, BOARD_PIVOT,
  PARK_SIZE, PARK_CURB_WIDTH, STAIR_STEPS, STAIR_HEIGHT, STAIR_RUN, STAIR_START,
  STAIR_TOP, RUNUP_END, ACCESS_END, STAIR_RAIL_MIN, STAIR_RAIL_MAX,
  BANK_TOP_START, BANK_TOP_END, bankHeight, stairHeight, stairRailHeight, deckKickHeight,
  FLAT_BAR_TUBE_HEIGHT, FLAT_BAR_TUBE_DEPTH, FLAT_BAR_POST_HALF, RAIL_POST_SPACING,
  ROUND_RAIL_RADIUS, ROUND_RAIL_POST_RADIUS, STAIR_RAIL_RADIUS, STAIR_RAIL_POST_RADIUS, STAIR_RAIL_POSTS,
  type ParkTheme, type PropKind,
} from './types';

/**
 * All props stand on local Y = 0; their footprint is centered on X/Z and exactly
 * matches DIMENSIONS. A skateboard points toward +Z, with its axles along X.
 * Factories own every geometry, material, and procedural texture they create.
 * The scene/renderer owns illumination, cameras, shadows, and animation.
 */
const COLORS = {
  concrete: '#bdbbc0', cap: '#e6e3e5', metal: '#818693', darkMetal: '#525963',
  wood: '#f0d0a5', woodEdge: '#d4ae7d',
  indigo: '#5d59cc', grip: '#303344', ivory: '#eee7d5', silver: '#aab0b8',
};

const material = (color: THREE.ColorRepresentation, roughness = .78, metalness = 0) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });

function mesh(geometry: THREE.BufferGeometry, surface: THREE.Material | THREE.Material[], name = '') {
  const object = new THREE.Mesh(geometry, surface);
  object.name = name;
  object.castShadow = true;
  object.receiveShadow = true;
  return object;
}

function box(parent: THREE.Object3D, size: [number, number, number], position: [number, number, number], surface: THREE.Material, name = '') {
  const object = mesh(new THREE.BoxGeometry(...size), surface, name);
  object.position.set(...position);
  parent.add(object);
  return object;
}

function roundedBox(parent: THREE.Object3D, size: [number, number, number], position: [number, number, number], surface: THREE.Material, radius: number, name = '') {
  const object = mesh(new RoundedBoxGeometry(...size, 2, radius), surface, name);
  object.position.set(...position);
  parent.add(object);
  return object;
}

/** Fading materials are local to their mesh; a wall cannot fade the park floor. */
function cameraOccluder<T extends THREE.Mesh>(object: T): T {
  object.userData.cameraOccluder = true;
  object.material = Array.isArray(object.material) ? object.material.map(surface => surface.clone()) : object.material.clone();
  return object;
}

type BoxInstance = { position: [number, number, number]; size: [number, number, number]; color?: THREE.ColorRepresentation };
function instancedBoxes(parent: THREE.Object3D, instances: BoxInstance[], surface: THREE.Material, name = '') {
  const object = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), surface, instances.length);
  const transform = new THREE.Object3D();
  instances.forEach((instance, index) => {
    transform.position.set(...instance.position);
    transform.scale.set(...instance.size);
    transform.updateMatrix();
    object.setMatrixAt(index, transform.matrix);
    if (instance.color) object.setColorAt(index, new THREE.Color(instance.color));
  });
  object.name = name;
  object.castShadow = true;
  object.receiveShadow = true;
  object.computeBoundingSphere();
  parent.add(object);
  return object;
}

type TextureKind = 'grip' | 'wood';
const textureTemplates = new Map<TextureKind, THREE.DataTexture>();

function proceduralTexture(kind: TextureKind) {
  const template = textureTemplates.get(kind);
  if (template) return template.clone();
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  let seed = 34217;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 8) / 16777216;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const noise = random();
      let r: number, g: number, b: number;
      if (kind === 'wood') {
        const grain = Math.sin(y * .48 + Math.sin(x * .045) * 1.7) * 5 + Math.sin(y * 1.8 + x * .012) * 2;
        const streak = Math.sin(y * .074 + Math.sin(x * .013)) * 4;
        r = 240 + grain + streak + noise * 10; g = r - 7; b = r - 20;
      } else {
        const grit = noise > .985 ? 215 : 171 + noise * 29;
        r = grit; g = grit; b = grit + 3;
      }
      const index = (y * size + x) * 4;
      data[index] = Math.min(255, Math.max(0, r));
      data[index + 1] = Math.min(255, Math.max(0, g));
      data[index + 2] = Math.min(255, Math.max(0, b));
      data[index + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  textureTemplates.set(kind, texture);
  return texture.clone();
}

// Poly Haven CC0 diffuse maps, color graded and compressed for the skatepark.
const surfaceMaps = {
  floor: concreteFloorUrl, // https://polyhaven.com/a/concrete_floor_worn_001
  cast: concreteCastUrl, // https://polyhaven.com/a/scuffed_cement
  brick: brickUrl, // https://polyhaven.com/a/brick_wall_11
  asphalt: asphaltUrl, // https://polyhaven.com/a/asphalt_03
};
const surfaceSources = new Map<keyof typeof surfaceMaps, Promise<THREE.Texture>>();
const CAST_TEXTURE_METERS = 1.6;

function applySurfaceMap(
  kind: keyof typeof surfaceMaps, materials: THREE.MeshStandardMaterial[], repeatX = 1, repeatY = 1,
) {
  let source = surfaceSources.get(kind);
  if (!source) {
    source = new THREE.TextureLoader().loadAsync(surfaceMaps[kind]);
    surfaceSources.set(kind, source);
  }
  // Meshes own their texture settings and share the decoded image.
  void source.then(loaded => {
    const texture = loaded.clone();
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 4;
    texture.repeat.set(repeatX, repeatY);
    for (const surface of materials) {
      surface.map = texture;
      surface.needsUpdate = true;
    }
  }, () => {
    if (surfaceSources.get(kind) === source) surfaceSources.delete(kind);
  });
}

function concreteBox(
  parent: THREE.Group, size: [number, number, number], position: [number, number, number],
  surface: THREE.MeshStandardMaterial, name = '', textureMeters = CAST_TEXTURE_METERS,
) {
  const object = box(parent, size, position, surface, name);
  const [x, y, z] = position;
  const positions = object.geometry.getAttribute('position');
  const normals = object.geometry.getAttribute('normal');
  const uv = object.geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    const side = normals.getX(i) !== 0;
    const top = normals.getY(i) !== 0;
    const u = side ? positions.getZ(i) + z : positions.getX(i) + x;
    const v = top ? positions.getZ(i) + z : positions.getY(i) + y;
    uv.setXY(i, u / textureMeters, v / textureMeters);
  }
  return object;
}

function cylinder(parent: THREE.Object3D, radius: number, length: number, position: [number, number, number], surface: THREE.Material, axis: 'x' | 'y' | 'z' = 'y', segments = 16) {
  const object = mesh(new THREE.CylinderGeometry(radius, radius, length, segments), surface);
  if (axis === 'x') object.rotation.z = Math.PI / 2;
  if (axis === 'z') object.rotation.x = Math.PI / 2;
  object.position.set(...position);
  parent.add(object);
  return object;
}

function lines(parent: THREE.Object3D, points: number[], color: THREE.ColorRepresentation, opacity = 1) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  const object = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }));
  parent.add(object);
  return object;
}

function beam(parent: THREE.Object3D, start: THREE.Vector3, end: THREE.Vector3, thickness: number, surface: THREE.Material) {
  const object = mesh(new THREE.BoxGeometry(thickness, start.distanceTo(end), thickness), surface);
  object.position.copy(start).add(end).multiplyScalar(.5);
  object.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(start).normalize());
  parent.add(object);
  return object;
}

/** A solid extrusion along X, with a separate smooth, cream riding surface. */
function rampBody(parent: THREE.Group, width: number, profile: THREE.Vector2[], top: THREE.Material, side: THREE.Material) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const point of profile) {
    positions.push(-width / 2, point.y, point.x, width / 2, point.y, point.x);
    const v = (point.x - profile[0].x) / (profile[profile.length - 1].x - profile[0].x);
    uvs.push(0, v, 1, v);
  }
  for (let i = 0; i < profile.length - 1; i++) {
    const a = i * 2;
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  parent.add(mesh(geometry, top, 'riding-surface'));

  const first = profile[0];
  const last = profile[profile.length - 1];
  const polygon = [...profile];
  if (first.y > 0) polygon.unshift(new THREE.Vector2(first.x, 0));
  if (last.y > 0) polygon.push(new THREE.Vector2(last.x, 0));
  const triangles = THREE.ShapeUtils.triangulateShape(polygon, []);
  for (const x of [-width / 2, width / 2]) {
    const sideGeometry = new THREE.BufferGeometry();
    const vertices: number[] = [], surfaceUV: number[] = [];
    for (const triangle of triangles) {
      const ordered = x < 0 ? [...triangle].reverse() : triangle;
      for (const index of ordered) {
        const point = polygon[index];
        vertices.push(x, point.y, point.x);
        surfaceUV.push(point.x / CAST_TEXTURE_METERS, point.y / CAST_TEXTURE_METERS);
      }
    }
    sideGeometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    sideGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(surfaceUV, 2));
    sideGeometry.computeVertexNormals();
    parent.add(mesh(sideGeometry, side, 'closed-side-panel'));
  }
  // End panels close the solid without extending the footprint or riding height.
  for (const point of [first, last]) {
    if (point.y > 0) box(parent, [width, point.y, .012], [0, point.y / 2, point.x + (point.x < 0 ? .006 : -.006)], side);
  }
}

function createLedge(kind: 'ledge' | 'manualpad') {
  const group = new THREE.Group();
  const { width, depth, height } = DIMENSIONS[kind];
  const capHeight = kind === 'manualpad' ? .045 : .085;
  const concrete = material(kind === 'manualpad' ? '#b8ada0' : '#d3d0c9', .91);
  const cap = material(kind === 'manualpad' ? '#dfd7c9' : '#efeeeb', .78);
  applySurfaceMap('cast', [concrete, cap]);
  const edge = material('#949ba4', .4, .5);
  concreteBox(group, [width - .035, height - capHeight, depth - .035], [0, (height - capHeight) / 2, 0], concrete);
  concreteBox(group, [width, capHeight, depth], [0, height - capHeight / 2, 0], cap);
  for (const z of [-depth / 2 + .007, depth / 2 - .007]) {
    box(group, [width - .01, .022, .014], [0, height - capHeight * .42, z], edge);
  }
  return group;
}

function createRail() {
  const group = new THREE.Group();
  const { width, depth, height } = DIMENSIONS.rail;
  const steel = material(COLORS.metal, .36, .63);
  const feet = material('#777e88', .5, .45);
  cylinder(group, ROUND_RAIL_RADIUS, width, [0, height - ROUND_RAIL_RADIUS, 0], steel, 'x', 20);
  for (const x of [-width * RAIL_POST_SPACING, width * RAIL_POST_SPACING]) {
    box(group, [.27, .025, depth], [x, .0125, 0], feet);
    const postHeight = height - ROUND_RAIL_RADIUS - .025;
    cylinder(group, ROUND_RAIL_POST_RADIUS, postHeight, [x, postHeight / 2 + .025, 0], steel);
    for (const offset of [-.09, .09]) cylinder(group, .01, .005, [x + offset, .028, 0], feet, 'y', 6);
  }
  return group;
}

function createFlatBar() {
  const group = new THREE.Group();
  const { width, depth, height } = DIMENSIONS.flatbar;
  const steel = material('#626870', .42, .65);
  const wornTop = material('#a4a9ac', .37, .72);
  const feet = material('#535a60', .55, .50);
  const topThickness = .016;
  const tubeBottom = height - FLAT_BAR_TUBE_HEIGHT;
  const tubeBodyHeight = FLAT_BAR_TUBE_HEIGHT - topThickness;
  roundedBox(
    group, [width, tubeBodyHeight, FLAT_BAR_TUBE_DEPTH],
    [0, tubeBottom + tubeBodyHeight / 2, 0], steel, .008, 'flat-bar-steel-tube',
  );
  roundedBox(
    group, [width, topThickness, FLAT_BAR_TUBE_DEPTH],
    [0, height - topThickness / 2, 0], wornTop, .005, 'flat-bar-worn-top',
  );
  const plateHeight = .025;
  const postWidth = FLAT_BAR_POST_HALF * 2;
  const postHeight = tubeBottom - plateHeight;
  for (const side of [-1, 1]) {
    const x = side * width * RAIL_POST_SPACING;
    roundedBox(group, [.21, plateHeight, depth], [x, plateHeight / 2, 0], feet, .007, 'flat-bar-footplate');
    box(group, [postWidth, postHeight, postWidth], [x, plateHeight + postHeight / 2, 0], steel, 'flat-bar-post');
    for (const z of [-.105, .105])
      cylinder(group, .012, .007, [x, plateHeight + .0035, z], wornTop, 'y', 6);
  }
  return group;
}

function createWedge() {
  const group = new THREE.Group();
  const { width, depth, height } = DIMENSIONS.ramp;
  const top = material('#d5c7b5', .81, .05);
  applySurfaceMap('cast', [top], width / CAST_TEXTURE_METERS, depth / CAST_TEXTURE_METERS);
  const side = material('#929c8c', .88);
  applySurfaceMap('cast', [side]);
  side.side = THREE.DoubleSide;
  rampBody(group, width, [new THREE.Vector2(-depth / 2, 0), new THREE.Vector2(depth / 2, height)], top, side);
  const trim = material('#818987', .42, .45);
  box(group, [width - .02, .025, .035], [0, height - .017, depth / 2 - .02], trim);
  return group;
}

function createBank() {
  const group = new THREE.Group();
  const { width, depth } = DIMENSIONS.bank;
  const top = material('#d9d5ca', .87);
  const side = material('#aca79a', .92);
  side.side = THREE.DoubleSide;
  applySurfaceMap('cast', [top], width / CAST_TEXTURE_METERS, depth / CAST_TEXTURE_METERS);
  applySurfaceMap('cast', [side]);
  const profile = [-depth / 2, BANK_TOP_START, BANK_TOP_END, depth / 2]
    .map(z => new THREE.Vector2(z, bankHeight(z)));
  rampBody(group, width, profile, top, side);
  return group;
}

function createStairs(withRail = false) {
  const group = new THREE.Group();
  const { width } = DIMENSIONS.stairs;
  const concrete = material('#c9c7c1', .88);
  const cap = material('#e4e2dc', .81);
  applySurfaceMap('cast', [concrete, cap]);
  const nosing = material('#b6b8bd', .42, .3);
  const stepDepth = STAIR_RUN / STAIR_STEPS;
  for (let step = 0; step < STAIR_STEPS; step++) {
    const z = STAIR_START + (step + .5) * stepDepth;
    const height = stairHeight(z);
    concreteBox(group, [width, height - .035, stepDepth], [0, (height - .035) / 2, z], concrete, `stair-riser-${step + 1}`);
    const tread = concreteBox(group, [width, .035, stepDepth], [0, height - .0175, z], cap, `stair-tread-${step + 1}`);
    tread.userData.treadHeight = height;
    box(group, [width, .018, .022], [0, height - .009, z - stepDepth / 2 + .011], nosing);
  }

  // A complete skateable line: rear access bank → six-metre run-up → steps.
  // Both top surfaces use the same breakpoints and heights as stairHeight(z).
  const runupLength = RUNUP_END - STAIR_TOP;
  const runupCenter = (RUNUP_END + STAIR_TOP) / 2;
  concreteBox(group, [width, STAIR_HEIGHT - .035, runupLength], [0, (STAIR_HEIGHT - .035) / 2, runupCenter], concrete, 'runup-deck-body');
  concreteBox(group, [width, .035, runupLength], [0, STAIR_HEIGHT - .0175, runupCenter], cap, 'runup-deck');
  const bank = new THREE.Group();
  bank.name = 'access-bank';
  const bankSurface = material('#dfddd7', .89);
  applySurfaceMap('cast', [bankSurface], width / CAST_TEXTURE_METERS,
    Math.hypot(ACCESS_END - RUNUP_END, STAIR_HEIGHT) / CAST_TEXTURE_METERS);
  const bankSide = material('#c0bbb1', .91);
  applySurfaceMap('cast', [bankSide]);
  bankSide.side = THREE.DoubleSide;
  rampBody(bank, width, [new THREE.Vector2(RUNUP_END, STAIR_HEIGHT), new THREE.Vector2(ACCESS_END, 0)], bankSurface, bankSide);
  group.add(bank);

  // Flush, understated paint gives direction without extending the physical bounds.
  const paint = material('#827b93', .95);
  paint.transparent = true;
  paint.opacity = .62;
  paint.depthWrite = false;
  paint.polygonOffset = true;
  paint.polygonOffsetFactor = -2;
  paint.polygonOffsetUnits = -2;
  const arrow = new THREE.Shape();
  arrow.moveTo(-.055, -.33);
  arrow.lineTo(.055, -.33);
  arrow.lineTo(.055, .035);
  arrow.lineTo(.2, .035);
  arrow.lineTo(0, .34);
  arrow.lineTo(-.2, .035);
  arrow.lineTo(-.055, .035);
  arrow.closePath();
  const arrowGeometry = new THREE.ShapeGeometry(arrow);
  for (const x of [-.9, .9]) {
    for (const z of [RUNUP_END - 1.05, STAIR_TOP + 2.1]) {
      const marking = mesh(arrowGeometry, paint, 'runup-direction-arrow');
      marking.rotation.x = -Math.PI / 2;
      marking.position.set(x, STAIR_HEIGHT, z);
      marking.castShadow = false;
      marking.receiveShadow = false;
      group.add(marking);
    }
  }
  const takeoff = mesh(new THREE.PlaneGeometry(width - .48, .075), paint, 'stair-takeoff-line');
  takeoff.rotation.x = -Math.PI / 2;
  takeoff.position.set(0, STAIR_HEIGHT, withRail ? 2.8 : STAIR_TOP + .4);
  takeoff.castShadow = false;
  takeoff.receiveShadow = false;
  group.add(takeoff);

  if (withRail) {
    const steel = material('#8d939f', .29, .74);
    const radius = STAIR_RAIL_RADIUS;
    // Vertical section rings make the upper envelope exactly stairRailHeight(z),
    // including the end planes; no rail geometry escapes the stair footprint.
    const vertices: number[] = [], indices: number[] = [];
    const sections = 20;
    const ringPositions = [STAIR_RAIL_MIN, (STAIR_RAIL_MIN + STAIR_TOP) / 2, STAIR_TOP, STAIR_RAIL_MAX];
    for (const z of ringPositions) {
      for (let i = 0; i <= sections; i++) {
        const angle = 2 * Math.PI * i / sections;
        vertices.push(Math.cos(angle) * radius, stairRailHeight(z) - radius + Math.sin(angle) * radius, z);
      }
    }
    for (let ring = 0; ring < ringPositions.length - 1; ring++) {
      for (let i = 0; i < sections; i++) {
        const start = ring * (sections + 1) + i;
        const next = start + sections + 1;
        indices.push(start, start + 1, next, start + 1, next + 1, next);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const rail = mesh(geometry, steel, 'sloping-handrail');
    group.add(rail);
    for (const z of [STAIR_RAIL_MIN, STAIR_RAIL_MAX]) {
      const cap = mesh(new THREE.CircleGeometry(radius, sections), steel);
      cap.position.set(0, stairRailHeight(z) - radius, z);
      if (z === STAIR_RAIL_MIN) cap.rotation.y = Math.PI;
      group.add(cap);
    }
    for (const z of STAIR_RAIL_POSTS) {
      const bottom = stairHeight(z);
      const top = stairRailHeight(z) - radius;
      cylinder(group, STAIR_RAIL_POST_RADIUS, top - bottom, [0, (bottom + top) / 2, z], steel, 'y', 12);
      box(group, [.18, .024, .18], [0, bottom + .012, z], steel);
    }
  }
  return group;
}

function createBin() {
  const group = new THREE.Group();
  const { width, height } = DIMENSIONS.bin;
  const steel = material('#606570', .55, .35);
  const recess = material('#343a43', .85);
  recess.side = THREE.DoubleSide;
  const liner = mesh(new THREE.CylinderGeometry(.342, .342, .83, 24, 1, true), recess);
  liner.position.y = .5;
  group.add(liner);
  cylinder(group, .404, .035, [0, .0175, 0], steel, 'y', 32);
  cylinder(group, .342, .012, [0, .08, 0], recess, 'y', 24);
  for (let i = 0; i < 24; i++) {
    const angle = i * Math.PI * 2 / 24;
    const slat = box(group, [.055, .875, .035], [Math.sin(angle) * .387, .505, Math.cos(angle) * .387], steel);
    slat.rotation.y = angle;
  }
  for (const [y, tube] of [[height - .04, .04], [.065, .035]] as const) {
    const ring = mesh(new THREE.TorusGeometry(width / 2 - tube, tube, 8, 40), steel);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = y;
    group.add(ring);
  }
  return group;
}

function createTable() {
  const group = new THREE.Group();
  const { width, height } = DIMENSIONS.table;
  const wood = material('#eac69c');
  const alternateWood = material('#e2bb8d');
  wood.map = proceduralTexture('wood');
  alternateWood.map = wood.map;
  const frame = material('#666e77', .53, .32);
  const topDepth = .95;
  const gap = .016;
  const plankDepth = (topDepth - 3 * gap) / 4;
  for (let i = 0; i < 4; i++) {
    box(group, [width, .095, plankDepth], [0, height - .0475, -topDepth / 2 + plankDepth / 2 + i * (plankDepth + gap)], i % 2 ? alternateWood : wood);
  }
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 2; i++) {
      box(group, [width, .085, .212], [0, .55 - .0425, sign * (.766 + i * .228)], i ? alternateWood : wood);
    }
  }
  for (const x of [-1.04, 1.04]) {
    box(group, [.085, .075, 2.08], [x, .0375, 0], frame);
    box(group, [.085, .07, 2.08], [x, .465, 0], frame);
    box(group, [.085, .07, .82], [x, .915, 0], frame);
    for (const z of [-.35, .35]) box(group, [.085, .87, .085], [x, .48, z], frame);
    for (const z of [-.88, .88]) box(group, [.085, .42, .085], [x, .265, z], frame);
  }
  box(group, [2.16, .075, .075], [0, .28, 0], frame);
  return group;
}

export function createProp(kind: PropKind): THREE.Group {
  const factories: Record<PropKind, () => THREE.Group> = {
    ledge: () => createLedge('ledge'), manualpad: () => createLedge('manualpad'),
    rail: createRail, flatbar: createFlatBar, ramp: createWedge, bank: createBank,
    stairs: () => createStairs(), stairrail: () => createStairs(true), bin: createBin, table: createTable,
  };
  const group = factories[kind]();
  group.name = `prop-${kind}`;
  group.userData.kind = kind;
  return group;
}

const deckHalfLength = BOARD_FOOTPRINT.halfLength;
const deckBevel = .0018;
const deckRows = 72;

function deckHalfWidth(z: number) {
  const shoulder = z >= 0 ? .423 : .441;
  const round = Math.max(0, (Math.abs(z) - shoulder) / (deckHalfLength - shoulder));
  const taper = z >= 0 ? .02 : .045;
  return BOARD_FOOTPRINT.halfWidth * (1 - taper * (z / deckHalfLength) ** 2)
    * Math.sqrt(Math.max(0, 1 - round ** 2));
}

function deckCenterHeight(x: number, z: number) {
  const halfWidth = Math.max(.0001, deckHalfWidth(z));
  const shoulderBlend = 1 - THREE.MathUtils.smoothstep(Math.abs(z), .395, deckHalfLength);
  const concave = .0105 * Math.min(1, (x / halfWidth) ** 2) * shoulderBlend;
  return BOARD_PIVOT + deckKickHeight(z) + concave;
}

function deckEdgeX(z: number, offset: number) {
  const outline = deckHalfWidth(z);
  const bevel = deckBevel * Math.abs(offset / (SKATEBOARD.thickness / 2)) ** 3;
  return Math.max(0, outline - bevel * Math.min(1, outline / .02));
}

function deckSurface(offset: number, underside = false) {
  const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
  const columns = 16;
  for (let row = 0; row <= deckRows; row++) {
    const z = deckHalfLength * (2 * row / deckRows - 1);
    const halfWidth = deckEdgeX(z, offset);
    for (let column = 0; column <= columns; column++) {
      const x = (2 * column / columns - 1) * halfWidth;
      positions.push(x, deckCenterHeight(x, z) + offset, z);
      uvs.push(.5 + z / (2 * deckHalfLength), .5 + x / (2 * BOARD_FOOTPRINT.halfWidth));
    }
  }
  for (let row = 0; row < deckRows; row++) {
    for (let column = 0; column < columns; column++) {
      const a = row * (columns + 1) + column, b = a + columns + 1;
      if (underside) indices.push(a, a + 1, b, a + 1, b + 1, b);
      else indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function deckPly() {
  const shades = ['#b49170', '#d2b28b', '#bd9a76', '#dac19a', '#bf9d78', '#d3b48a', '#c5a582'];
  const thickness = SKATEBOARD.thickness;
  const positions: number[] = [], uv: number[] = [], colors: number[] = [];
  const point = (side: number, z: number, offset: number) => {
    const x = side * deckEdgeX(z, offset);
    return [x, deckCenterHeight(x, z) + offset, z];
  };
  for (let layer = 0; layer < shades.length; layer++) {
    const color = new THREE.Color(shades[layer]);
    const lower = thickness * (layer / shades.length - .5);
    const upper = lower + thickness / shades.length;
    for (const side of [-1, 1]) {
      for (let row = 0; row < deckRows; row++) {
        const aZ = deckHalfLength * (2 * row / deckRows - 1);
        const bZ = deckHalfLength * (2 * (row + 1) / deckRows - 1);
        const a = point(side, aZ, lower), b = point(side, bZ, lower);
        const c = point(side, aZ, upper), d = point(side, bZ, upper);
        for (const vertex of [a, b, c, c, b, d]) {
          positions.push(...vertex);
          uv.push(.5 + vertex[2] / (2 * deckHalfLength), 4 * vertex[1]);
          colors.push(color.r, color.g, color.b);
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const maple = material('#ffffff', .76);
  maple.side = THREE.DoubleSide;
  maple.vertexColors = true;
  maple.map = proceduralTexture('wood');
  return mesh(geometry, maple, 'rounded-maple-ply-edge');
}

function truckPart(
  parent: THREE.Group, from: THREE.Vector3, to: THREE.Vector3,
  radiusFrom: number, radiusTo: number, surface: THREE.Material, name: string, segments = 16,
) {
  const direction = to.clone().sub(from);
  const part = mesh(new THREE.CylinderGeometry(radiusTo, radiusFrom, direction.length(), segments), surface, name);
  part.position.copy(from).lerp(to, .5);
  part.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  parent.add(part);
}

export function createSkateboard(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'skateboard';
  const { thickness, wheelRadius, wheelHalfWidth, wheelX, mountZ, axleZ, hangerRadius } = SKATEBOARD;
  const grip = material('#30312f', .97);
  grip.map = proceduralTexture('grip');
  grip.map.repeat.set(3, 1);
  grip.bumpMap = grip.map;
  grip.bumpScale = .00055;
  const underside = material('#3e5750', .64);
  const aluminum = material('#a7aba5', .37, .7);
  const steel = material('#848986', .35, .82);
  const urethane = material('#e4dac6', .72);
  const bearing = material('#555956', .36, .72);
  const bushings = material('#655246', .78);
  const rubber = material('#383a35', .91);

  group.add(mesh(deckSurface(thickness / 2), grip, 'matte-grip-deck'));
  group.add(mesh(deckSurface(-thickness / 2, true), underside, 'satin-deck-underside'));
  group.add(deckPly());

  const tireGeometry = new THREE.LatheGeometry([
    new THREE.Vector2(.0105, -wheelHalfWidth), new THREE.Vector2(.025, -wheelHalfWidth),
    new THREE.Vector2(.034, -.015), new THREE.Vector2(.0385, -.011),
    new THREE.Vector2(wheelRadius, -.006), new THREE.Vector2(wheelRadius, .006),
    new THREE.Vector2(.0385, .011), new THREE.Vector2(.034, .015),
    new THREE.Vector2(.025, wheelHalfWidth), new THREE.Vector2(.0105, wheelHalfWidth),
  ], 32);
  const hangerGeometry = new THREE.LatheGeometry([
    new THREE.Vector2(.009, -.108), new THREE.Vector2(.011, -.104),
    new THREE.Vector2(.012, -.068), new THREE.Vector2(hangerRadius, -.024),
    new THREE.Vector2(hangerRadius, .024), new THREE.Vector2(.012, .068),
    new THREE.Vector2(.011, .104), new THREE.Vector2(.009, .108),
  ], 24);
  const wheels: THREE.Group[] = [];
  const axle = axleZ - mountZ;

  // Both standard trucks use the same casting. Pivot cups face the kicks
  // and the kingpins sit on the wheelbase side of each hanger.
  for (const side of [1, -1]) {
    const truck = new THREE.Group();
    truck.name = side > 0 ? 'nose-truck' : 'tail-truck';
    truck.rotation.y = side > 0 ? 0 : Math.PI;
    truck.position.z = side * mountZ;
    group.add(truck);

    roundedBox(truck, [.114, .012, .109], [0, BOARD_CLEARANCE - .006, 0], aluminum, .0028, 'four-hole-baseplate');
    const pivotSeat = new THREE.Vector3(0, BOARD_CLEARANCE - .007, .048);
    const pivotMouth = new THREE.Vector3(0, BOARD_CLEARANCE - .030, .043);
    truckPart(truck, pivotSeat, pivotMouth, .019, .014, aluminum, 'cast-pivot-socket');
    truckPart(truck, pivotMouth, new THREE.Vector3(0, .085, .041), .012, .010, rubber, 'pivot-cup');

    const hanger = mesh(hangerGeometry, aluminum, 'tapered-cast-hanger');
    hanger.rotation.z = Math.PI / 2;
    hanger.position.set(0, wheelRadius, axle);
    truck.add(hanger);
    truckPart(truck, new THREE.Vector3(0, wheelRadius + .006, axle),
      new THREE.Vector3(0, .089, .042), .018, .007, aluminum, 'hanger-pivot-stem');

    const pinTop = new THREE.Vector3(0, BOARD_CLEARANCE - .009, -.041);
    const pinTip = new THREE.Vector3(0, .026, -.018);
    const pin = (t: number) => pinTop.clone().lerp(pinTip, t);
    truckPart(truck, pinTop, pinTip, .0058, .0058, steel, 'inclined-kingpin');
    truckPart(truck, pin(.10), pin(.43), .017, .0145, bushings, 'boardside-bushing');
    truckPart(truck, pin(.43), pin(.61), .016, .015, aluminum, 'hanger-bushing-seat');
    truckPart(truck, new THREE.Vector3(0, wheelRadius + .009, axle),
      pin(.50), .016, .0145, aluminum, 'hanger-yoke');
    truckPart(truck, pin(.61), pin(.86), .014, .0103, bushings, 'roadside-bushing');
    truckPart(truck, pin(.86), pin(.91), .0118, .0118, steel, 'bushing-washer');
    truckPart(truck, pin(.91), pinTip, .0085, .0085, steel, 'kingpin-locknut', 6);

    cylinder(truck, .006, 2 * (wheelX + wheelHalfWidth + .004), [0, wheelRadius, axle], steel, 'x', 16).name = 'continuous-steel-axle';
    for (const direction of [-1, 1]) {
      const wheel = new THREE.Group();
      wheel.name = `wheel-${side > 0 ? 'front' : 'rear'}-${direction < 0 ? 'left' : 'right'}`;
      wheel.position.set(direction * wheelX, wheelRadius, axle);
      wheel.userData.spinDirection = side;
      const tire = mesh(tireGeometry, urethane, 'rounded-urethane-wheel');
      tire.rotation.z = Math.PI / 2;
      wheel.add(tire);
      for (const face of [-1, 1]) {
        const x = face * (wheelHalfWidth - .0015);
        cylinder(wheel, .0125, .0033, [x, 0, 0], bearing, 'x', 20);
      }
      cylinder(wheel, .008, .004, [direction * (wheelHalfWidth + .001), 0, 0], steel, 'x', 6).name = 'axle-locknut';
      wheels.push(wheel);
      truck.add(wheel);
    }
    for (const x of [-.039, .039]) {
      for (const offset of [-.04, .04]) {
        const boltZ = side * (mountZ + offset);
        const y = deckCenterHeight(x, boltZ) + thickness / 2;
        cylinder(group, .0047, .0014, [x, y, boltZ], steel, 'y', 12).name = 'flush-mounting-bolt';
      }
    }
  }
  group.userData.wheels = wheels;
  return group;
}

function addPlanter(parent: THREE.Group, x: number, z: number, tall = false) {
  const concrete = material('#c8c3b9', .92);
  const soil = material('#615e50');
  const foliage = material('#95a184', .94);
  box(parent, [1.5, .62, 1.5], [x, .15, z], concrete, 'street-planter');
  box(parent, [1.3, .035, 1.3], [x, .46, z], soil);
  if (tall) {
    const bark = material('#8d7d69');
    cylinder(parent, .095, 2.3, [x, 1.62, z], bark, 'y', 9);
    beam(parent, new THREE.Vector3(x, 1.9, z), new THREE.Vector3(x - .4, 2.8, z + .2), .065, bark);
    beam(parent, new THREE.Vector3(x, 2.15, z), new THREE.Vector3(x + .43, 3, z - .12), .055, bark);
    const crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), foliage, 4);
    const transform = new THREE.Object3D();
    const clusters = [[-.47, 3, .15, .85], [.45, 3.24, -.15, .92], [0, 3.87, 0, .87], [0, 3.2, .5, .72]];
    clusters.forEach(([dx, y, dz, radius], index) => {
      transform.position.set(x + dx, y, z + dz);
      transform.scale.set(radius, radius * 1.05, radius);
      transform.rotation.y = index * .72;
      transform.updateMatrix();
      crown.setMatrixAt(index, transform.matrix);
      crown.setColorAt(index, new THREE.Color(['#9ca98c', '#8b9d7f', '#a4af92', '#95a386'][index]));
    });
    crown.castShadow = true;
    crown.receiveShadow = true;
    parent.add(cameraOccluder(crown));
  } else {
    const shrubs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), foliage, 3);
    const transform = new THREE.Object3D();
    [[-.3, -.19, .41], [.3, .14, .44], [-.12, .3, .36]].forEach(([dx, dz, radius], index) => {
      transform.position.set(x + dx, .67, z + dz);
      transform.scale.set(radius, radius * .85, radius);
      transform.updateMatrix();
      shrubs.setMatrixAt(index, transform.matrix);
    });
    shrubs.castShadow = true;
    shrubs.receiveShadow = true;
    parent.add(shrubs);
  }
}

function addLamp(parent: THREE.Group, x: number, z: number, height = 4.5) {
  const steel = material('#777c85', .56, .35);
  cylinder(parent, .055, height, [x, height / 2 - .12, z], steel, 'y', 12);
  cylinder(parent, .11, .18, [x, -.03, z], steel, 'y', 12);
  beam(parent, new THREE.Vector3(x, height - .33, z), new THREE.Vector3(x + .52, height - .12, z), .045, steel);
  roundedBox(parent, [.72, .07, .3], [x + .54, height - .12, z], steel, .025);
  const diffuser = material('#f3e9d5');
  diffuser.emissive.set('#f3dfb9');
  diffuser.emissiveIntensity = .5;
  box(parent, [.6, .014, .23], [x + .54, height - .16, z], diffuser);
}

function addBench(parent: THREE.Group, x: number, z: number, rotation = 0) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = rotation;
  const wood = material('#c6ad8b', .86);
  wood.map = proceduralTexture('wood');
  const steel = material('#6c747d', .6, .45);
  const slats: BoxInstance[] = [];
  for (let i = 0; i < 3; i++) slats.push({ position: [0, .48, -.2 + i * .2], size: [2.4, .07, .18] });
  instancedBoxes(group, slats, wood);
  for (const x of [-.86, .86]) {
    box(group, [.065, .48, .48], [x, .205, 0], steel);
    box(group, [.28, .045, .57], [x, -.012, 0], steel);
  }
  parent.add(group);
}

function addPlaza(group: THREE.Group, halfX: number, halfZ: number) {
  const paving = material('#c6c1b3', .92);
  applySurfaceMap('cast', [paving], 20, 2);
  box(group, [PARK_SIZE.width + 10, .12, 3.3], [0, -.09, -halfZ - 1.8], paving, 'plaza-sidewalk');
  const asphalt = material('#a5a5a1', .92);
  applySurfaceMap('asphalt', [asphalt], 26, 2.9);
  box(group, [PARK_SIZE.width + 30, .04, 6.6], [0, -.16, -halfZ - 7], asphalt, 'street');
  const lanePaint = material('#d2c9ac', .88);
  const dashes: BoxInstance[] = [];
  for (let x = -halfX - 12; x < halfX + 12; x += 4.2) dashes.push({ position: [x, -.136, -halfZ - 7], size: [1.7, .003, .1] });
  instancedBoxes(group, dashes, lanePaint);

  const brick = material('#e1cbb4', .86);
  applySurfaceMap('brick', [brick]);
  concreteBox(group, [7.6, .52, .42], [halfX - 5.8, .13, -halfZ - 2.8], brick, 'brick retaining wall', 3.9);
  concreteBox(group, [7.6, .52, .42], [-halfX + 5.8, .13, -halfZ - 2.8], brick, 'brick retaining wall', 3.9);

  const planted = material('#777967', .98);
  applySurfaceMap('asphalt', [planted], 1.5, 9);
  for (const sign of [-1, 1]) {
    box(group, [2.65, .045, 31], [sign * (halfX + 4.5), -.15, .2], planted, 'planted verge');
  }
  const steel = material('#3a4545', .54, .52);
  const railings: BoxInstance[] = [];
  const wires: number[] = [];
  for (const sign of [-1, 1]) {
    const x = sign * (halfX + .78);
    const minZ = -halfZ + .8, maxZ = halfZ - .8;
    for (let z = minZ; z < maxZ + .01; z += (maxZ - minZ) / 12)
      railings.push({ position: [x, .55, z], size: [.072, 1.3, .072] });
    for (const y of [.13, 1.19])
      railings.push({ position: [x, y, 0], size: [.037, .041, maxZ - minZ] });
    for (let z = minZ + .065; z < maxZ; z += .13)
      wires.push(x, .13, z, x, 1.19, z);
  }
  cameraOccluder(instancedBoxes(group, railings, steel, 'plaza perimeter railing'));
  // Lines remain cheap at a distance and do not dominate the play view.
  lines(group, wires, '#34433f', .24);
  for (const sign of [-1, 1]) {
    addPlanter(group, sign * (halfX + 2.45), -halfZ + 4);
    addPlanter(group, sign * (halfX + 2.45), 3.5);
    addPlanter(group, sign * (halfX + 1.8), halfZ - 3);
    addBench(group, sign * (halfX + 2), -5, Math.PI / 2);
    addLamp(group, sign * (halfX + 1.2), -halfZ - 1.9);
    addLamp(group, sign * (halfX + 1.7), halfZ - 1);
  }
  addPlanter(group, 0, -halfZ - 1.8);
  addBench(group, -7, -halfZ - 1.8);
  addBench(group, 7, -halfZ - 1.8);
}

function addWarehouse(group: THREE.Group, halfX: number, halfZ: number) {
  const height = 8.4;
  const backZ = -halfZ - 1.6, leftX = -halfX - 1.6;
  const wall = material('#d5c8b5', .96);
  applySurfaceMap('brick', [wall], 12, 2.1);
  const steel = material('#727c82', .54, .44);
  const paleSteel = material('#a3aaad', .6, .24);
  cameraOccluder(box(group, [PARK_SIZE.width + 4, height, .28], [0, height / 2 - .16, backZ], wall, 'warehouse-back-wall'));
  cameraOccluder(box(group, [.28, height, PARK_SIZE.depth + 3.3], [leftX, height / 2 - .16, -.1], wall, 'warehouse-side-wall'));
  // The near and right roof/walls are intentionally cut away. Only a shallow
  // strip of the far roof survives, and all roof/wall pieces can fade for camera.
  cameraOccluder(box(group, [PARK_SIZE.width + 4, .16, 2.7], [0, height, backZ + .6], paleSteel, 'cutaway-roof'));
  const columns: BoxInstance[] = [], flanges: BoxInstance[] = [], glazing: BoxInstance[] = [], windowFrames: BoxInstance[] = [];
  const bays = 7;
  const bayWidth = (PARK_SIZE.width + 3) / bays;
  for (let bay = 0; bay <= bays; bay++) {
    const x = -halfX - 1.5 + bay * bayWidth;
    columns.push({ position: [x, height / 2, backZ + .2], size: [.17, height, .25] });
    flanges.push({ position: [x, height - .3, backZ + .4], size: [.15, .22, 3.1] });
    flanges.push({ position: [x, height - .16, backZ + .4], size: [.36, .065, 3.1] });
    if (bay < bays) {
      const cx = x + bayWidth / 2;
      glazing.push({ position: [cx, 6, backZ + .16], size: [bayWidth - .45, 1.55, .035] });
      for (const y of [5.2, 6, 6.8]) windowFrames.push({ position: [cx, y, backZ + .2], size: [bayWidth - .4, .055, .06] });
      for (let mullion = 1; mullion < 4; mullion++) windowFrames.push({ position: [x + bayWidth * mullion / 4, 6, backZ + .2], size: [.055, 1.6, .06] });
    }
  }
  for (let z = -halfZ + 3; z <= halfZ; z += 6) columns.push({ position: [leftX + .2, height / 2, z], size: [.25, height, .17] });
  cameraOccluder(instancedBoxes(group, columns, steel, 'warehouse-columns'));
  cameraOccluder(instancedBoxes(group, flanges, steel, 'warehouse-roof-girders'));
  const windows = material('#b4c6ca', .36, .15);
  windows.emissive.set('#b9c6bf');
  windows.emissiveIntensity = .12;
  cameraOccluder(instancedBoxes(group, glazing, windows, 'warehouse-clerestory'));
  cameraOccluder(instancedBoxes(group, windowFrames, paleSteel, 'warehouse-window-frames'));
  cameraOccluder(box(group, [PARK_SIZE.width + 3.5, .22, .22], [0, height - .35, backZ + .25], steel));
  const shutter = material('#a6ada9', .81, .13);
  cameraOccluder(box(group, [5.4, 3.35, .07], [halfX * .55, 1.675, backZ + .2], shutter, 'loading-door'));
  const grooves: number[] = [];
  for (let y = .08; y < 3.35; y += .14) grooves.push(halfX * .55 - 2.68, y, backZ + .24, halfX * .55 + 2.68, y, backZ + .24);
  lines(group, grooves, '#788581', .55);
  const lamps = material('#ede7d6');
  lamps.emissive.set('#fff0c6');
  lamps.emissiveIntensity = .8;
  const lampBodies: BoxInstance[] = [], diffusers: BoxInstance[] = [];
  for (let i = 0; i < 6; i++) {
    const x = -halfX + (i + .5) * PARK_SIZE.width / 6;
    lampBodies.push({ position: [x, 7.65, backZ + .75], size: [3, .12, .36] });
    diffusers.push({ position: [x, 7.58, backZ + .75], size: [2.8, .018, .29] });
  }
  cameraOccluder(instancedBoxes(group, lampBodies, steel, 'warehouse-light-housings'));
  cameraOccluder(instancedBoxes(group, diffusers, lamps, 'warehouse-lights'));
  const lockers = material('#a0aaa5', .86);
  const lockerInstances: BoxInstance[] = [];
  for (let i = 0; i < 6; i++) lockerInstances.push({ position: [-halfX * .6 + i * .47, .84, backZ + .52], size: [.45, 1.68, .52] });
  cameraOccluder(instancedBoxes(group, lockerInstances, lockers, 'warehouse-lockers'));
  const warning = material('#bfac79', .91);
  const serviceMarks: BoxInstance[] = [];
  for (let z = -halfZ; z <= halfZ; z += 2) serviceMarks.push({ position: [-halfX - .65, -.145, z], size: [.12, .01, .9] });
  instancedBoxes(group, serviceMarks, warning);
  addBench(group, -halfX * .2, backZ + .65);
}

function addRooftop(group: THREE.Group, halfX: number, halfZ: number) {
  const base = material('#bbb6b3', .96);
  box(group, [PARK_SIZE.width + .15, 10, PARK_SIZE.depth + .15], [0, -5.18, 0], base, 'roof-building-base');
  box(group, [PARK_SIZE.width + 7, .15, PARK_SIZE.depth + 7], [0, -.235, 0], base, 'roof-service-apron');
  const steel = material('#89949e', .37, .55);
  const posts: BoxInstance[] = [];
  for (let x = -halfX + .25; x <= halfX; x += 3.5) for (const z of [-halfZ + .12, halfZ - .12]) posts.push({ position: [x, .8, z], size: [.035, .76, .035] });
  for (let z = -halfZ + .25; z <= halfZ; z += 3.5) for (const x of [-halfX + .12, halfX - .12]) posts.push({ position: [x, .8, z], size: [.035, .76, .035] });
  cameraOccluder(instancedBoxes(group, posts, steel, 'roof-guardrail-posts'));
  for (const y of [.83, 1.18]) {
    for (const z of [-halfZ + .12, halfZ - .12]) cameraOccluder(cylinder(group, .022, PARK_SIZE.width, [0, y, z], steel, 'x', 10));
    for (const x of [-halfX + .12, halfX - .12]) cameraOccluder(cylinder(group, .022, PARK_SIZE.depth, [x, y, 0], steel, 'z', 10));
  }
  const housing = material('#b3b9b5', .68, .25);
  const vent = material('#7f8b8f', .55, .4);
  for (const x of [-7, 7]) {
    const z = -halfZ - 2.05;
    cameraOccluder(box(group, [3.3, .95, 1.4], [x, .315, z], housing, 'roof-ventilation-unit'));
    const fins: BoxInstance[] = [];
    for (let i = 0; i < 10; i++) fins.push({ position: [x - 1.35 + i * .3, .42, z + .715], size: [.12, .5, .025] });
    cameraOccluder(instancedBoxes(group, fins, vent));
    const fan = mesh(new THREE.TorusGeometry(.36, .025, 6, 24), vent);
    fan.rotation.x = Math.PI / 2;
    fan.position.set(x, .81, z);
    group.add(fan);
  }
  const accessX = -halfX - 2.1;
  cameraOccluder(box(group, [2.7, 2.6, 3.1], [accessX, 1.14, -halfZ + 2.8], material('#c6c2b9'), 'roof-access-room'));
  cameraOccluder(box(group, [.06, 1.95, .9], [accessX + 1.37, .815, -halfZ + 2.8], vent));
  for (const sign of [-1, 1]) {
    addPlanter(group, sign * (halfX + 1.7), -5);
    addPlanter(group, sign * (halfX + 1.7), 6);
    addLamp(group, sign * (halfX + 1.8), halfZ - 2, 3.6);
  }
}

function addParkFloor(group: THREE.Group, theme: ParkTheme) {
  const { width, depth } = PARK_SIZE;
  const columns = 8, rows = 7;
  const slabWidth = width / columns, slabDepth = depth / rows;
  const halfJoint = .008;
  const positions: number[] = [], uvs: number[] = [], colors: number[] = [], indices: number[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      const left = -width / 2 + col * slabWidth + (col > 0 ? halfJoint : 0);
      const right = -width / 2 + (col + 1) * slabWidth - (col + 1 < columns ? halfJoint : 0);
      const near = -depth / 2 + row * slabDepth + (row > 0 ? halfJoint : 0);
      const far = -depth / 2 + (row + 1) * slabDepth - (row + 1 < rows ? halfJoint : 0);
      const start = positions.length / 3;
      // Rotate and offset the same image per pour so scratches don't line up across joints.
      const angle = ((col * 3 + row * 5 + col * row) % 4) * Math.PI / 2;
      const c = Math.cos(angle), s = Math.sin(angle);
      const shade = 1 - ((row * 17 + col * 13 + row * col * 3) % 11) * .004;
      for (const [x, z] of [[left, near], [right, near], [left, far], [right, far]]) {
        positions.push(x, 0, z);
        uvs.push((x * c - z * s) / 3 + col * .37, (x * s + z * c) / 3 + row * .61);
        colors.push(shade, shade, shade);
      }
      indices.push(start, start + 2, start + 1, start + 1, start + 2, start + 3);
    }
  }
  const floor = material(theme === 'warehouse' ? '#c6c4ba' : '#dfddd6', .83);
  applySurfaceMap('floor', [floor]);
  floor.vertexColors = true;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const slabs = mesh(geometry, floor, 'park-floor');
  slabs.castShadow = false;
  group.add(slabs);

  // The shallow reveal beneath the cuts reads as a seam only at close range.
  const joints = box(group, [width, .154, depth], [0, -.083, 0], material('#6f6e69', .96), 'floor-joints');
  joints.castShadow = false;
}

export function createEnvironment(theme: ParkTheme): THREE.Group {
  const group = new THREE.Group();
  group.name = `environment-${theme}`;
  const halfX = PARK_SIZE.width / 2, halfZ = PARK_SIZE.depth / 2;
  addParkFloor(group, theme);
  const backdrop = material(theme === 'rooftop' ? '#8d8780' : '#c3c0b8', .94);
  if (theme === 'plaza') applySurfaceMap('asphalt', [backdrop], 39, 36);
  const apron = box(group, [PARK_SIZE.width + 75, .12, PARK_SIZE.depth + 66], [0, theme === 'rooftop' ? -13 : -.24, 0], backdrop, 'surrounding-ground');
  apron.castShadow = false;

  const curb = material('#d2ccc0', .91);
  const curbTop = material('#ebe7de', .84);
  applySurfaceMap('cast', [curb, curbTop]);
  const curbHeight = theme === 'rooftop' ? .42 : .25;
  const thickness = PARK_CURB_WIDTH;
  const bodyHeight = curbHeight - .035;
  for (const x of [-halfX + thickness / 2, halfX - thickness / 2]) {
    concreteBox(group, [thickness, bodyHeight, PARK_SIZE.depth], [x, bodyHeight / 2, 0], curb, 'boundary-curb');
    concreteBox(group, [thickness, .035, PARK_SIZE.depth], [x, curbHeight - .0175, 0], curbTop);
  }
  for (const z of [-halfZ + thickness / 2, halfZ - thickness / 2]) {
    concreteBox(group, [PARK_SIZE.width - thickness * 2, bodyHeight, thickness], [0, bodyHeight / 2, z], curb, 'boundary-curb');
    concreteBox(group, [PARK_SIZE.width - thickness * 2, .035, thickness], [0, curbHeight - .0175, z], curbTop);
  }
  const curbSeams: number[] = [];
  for (let x = -halfX + 2; x < halfX; x += 2) for (const z of [-halfZ + thickness + .001, halfZ - thickness - .001]) curbSeams.push(x, .01, z, x, curbHeight, z);
  for (let z = -halfZ + 2; z < halfZ; z += 2) for (const x of [-halfX + thickness + .001, halfX - thickness - .001]) curbSeams.push(x, .01, z, x, curbHeight, z);
  lines(group, curbSeams, '#8e8e96', .4);
  if (theme === 'plaza') addPlaza(group, halfX, halfZ);
  else if (theme === 'warehouse') addWarehouse(group, halfX, halfZ);
  else addRooftop(group, halfX, halfZ);
  return group;
}

/** Dispose unique owned resources once, even when many meshes reuse them. */
export function disposeObject(object: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const visited = new Set<object>();
  const collectTextures = (value: unknown) => {
    if (!value || typeof value !== 'object' || visited.has(value)) return;
    visited.add(value);
    if ((value as THREE.Texture).isTexture) {
      textures.add(value as THREE.Texture);
      return;
    }
    if (Array.isArray(value)) value.forEach(collectTextures);
    else if ('value' in value) collectTextures((value as { value: unknown }).value);
  };
  object.traverse(child => {
    const renderable = child as THREE.Mesh;
    if (renderable.geometry) geometries.add(renderable.geometry);
    const surfaces = Array.isArray(renderable.material) ? renderable.material : [renderable.material];
    for (const surface of surfaces) {
      if (!surface || materials.has(surface)) continue;
      materials.add(surface);
      Object.values(surface).forEach(collectTextures);
      if ('uniforms' in surface) Object.values(surface.uniforms as Record<string, unknown>).forEach(collectTextures);
    }
  });
  textures.forEach(texture => texture.dispose());
  geometries.forEach(geometry => geometry.dispose());
  materials.forEach(surface => surface.dispose());
}
