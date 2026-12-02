import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import concreteFloorUrl from './assets/concrete-floor.webp?url';
import concreteCastUrl from './assets/concrete-cast.webp?url';
import {
  DIMENSIONS, PARK_SIZE, PARK_CURB_WIDTH, STAIR_STEPS, STAIR_HEIGHT, STAIR_RUN, STAIR_START,
  STAIR_TOP, RUNUP_END, ACCESS_END, STAIR_RAIL_MIN, STAIR_RAIL_MAX,
  stairHeight, stairRailHeight, type ParkTheme, type PropKind,
} from './types';

/**
 * All props stand on local Y = 0; their footprint is centered on X/Z and exactly
 * matches DIMENSIONS. A skateboard points toward +Z, with its axles along X.
 * Factories own every geometry, material, and procedural texture they create.
 * The scene/renderer owns illumination, cameras, shadows, and animation.
 */
const COLORS = {
  concrete: '#bdbbc0', cap: '#e6e3e5', metal: '#818693', darkMetal: '#525963',
  apricot: '#cf946d', wood: '#f0d0a5', woodEdge: '#d4ae7d', seam: '#c4a47f',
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

type TextureKind = 'grip' | 'wood' | 'brick' | 'graphic';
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
      if (kind === 'graphic') {
        const u = x / size, v = y / size;
        const stripe = Math.abs(v - (.14 + .68 * u)) < .033 || Math.abs(v - (.4 + .43 * u)) < .018;
        r = stripe ? 239 : 79 + noise * 4; g = stripe ? 222 : 74 + noise * 4; b = stripe ? 189 : 174 + noise * 5;
      } else if (kind === 'wood') {
        const grain = Math.sin(y * .48 + Math.sin(x * .045) * 1.7) * 5 + Math.sin(y * 1.8 + x * .012) * 2;
        const streak = Math.sin(y * .074 + Math.sin(x * .013)) * 4;
        r = 240 + grain + streak + noise * 10; g = r - 7; b = r - 20;
      } else if (kind === 'grip') {
        const grit = noise < .035 ? 245 : 159 + noise * 67;
        r = grit; g = grit; b = grit + 3;
      } else {
        const row = Math.floor(y / 32);
        const joint = y % 32 < 2 || (x + (row % 2) * 32) % 64 < 2;
        r = joint ? 231 : 206 + noise * 25;
        g = joint ? 224 : 196 + noise * 23;
        b = joint ? 211 : 178 + noise * 20;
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
const concreteMaps = {
  floor: concreteFloorUrl, // https://polyhaven.com/a/concrete_floor_worn_001
  cast: concreteCastUrl, // https://polyhaven.com/a/scuffed_cement
};
const concreteSources = new Map<keyof typeof concreteMaps, Promise<THREE.Texture>>();
const CAST_TEXTURE_METERS = 1.6;

function applyConcrete(
  kind: keyof typeof concreteMaps, materials: THREE.MeshStandardMaterial[], repeatX = 1, repeatY = 1,
) {
  let source = concreteSources.get(kind);
  if (!source) {
    source = new THREE.TextureLoader().loadAsync(concreteMaps[kind]);
    concreteSources.set(kind, source);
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
    if (concreteSources.get(kind) === source) concreteSources.delete(kind);
  });
}

function concreteBox(
  parent: THREE.Group, size: [number, number, number], position: [number, number, number],
  surface: THREE.MeshStandardMaterial, name = '',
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
    uv.setXY(i, u / CAST_TEXTURE_METERS, v / CAST_TEXTURE_METERS);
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
  const polygon = [new THREE.Vector2(first.x, 0), ...profile, new THREE.Vector2(last.x, 0)];
  const triangles = THREE.ShapeUtils.triangulateShape(polygon, []);
  for (const x of [-width / 2, width / 2]) {
    const sideGeometry = new THREE.BufferGeometry();
    const vertices: number[] = [];
    for (const triangle of triangles) {
      const ordered = x < 0 ? [...triangle].reverse() : triangle;
      for (const index of ordered) vertices.push(x, polygon[index].y, polygon[index].x);
    }
    sideGeometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    sideGeometry.computeVertexNormals();
    parent.add(mesh(sideGeometry, side, 'closed-side-panel'));
  }
  // End panels close the solid without extending the footprint or riding height.
  for (const point of [first, last]) {
    if (point.y > 0) box(parent, [width, point.y, .012], [0, point.y / 2, point.x + (point.x < 0 ? .006 : -.006)], side);
  }
}

function createLedge() {
  const group = new THREE.Group();
  const { width, depth, height } = DIMENSIONS.ledge;
  const concrete = material('#d3d0c9', .91);
  const cap = material('#efeeeb', .78);
  applyConcrete('cast', [concrete, cap]);
  const edge = material('#949ba4', .4, .5);
  concreteBox(group, [width - .035, height - .085, depth - .035], [0, (height - .085) / 2, 0], concrete);
  concreteBox(group, [width, .085, depth], [0, height - .0425, 0], cap);
  for (const z of [-depth / 2 + .006, depth / 2 - .006]) {
    box(group, [width - .01, .022, .014], [0, height - .035, z], edge);
  }
  return group;
}

function createRail() {
  const group = new THREE.Group();
  const { width, depth, height } = DIMENSIONS.rail;
  const steel = material(COLORS.metal, .36, .63);
  const feet = material('#777e88', .5, .45);
  cylinder(group, .055, width, [0, height - .055, 0], steel, 'x', 20);
  for (const x of [-width * .36, width * .36]) {
    box(group, [.27, .025, depth], [x, .0125, 0], feet);
    cylinder(group, .04, height - .08, [x, (height - .08) / 2 + .025, 0], steel);
    for (const offset of [-.09, .09]) cylinder(group, .01, .005, [x + offset, .028, 0], feet, 'y', 6);
  }
  return group;
}

function createWedge() {
  const group = new THREE.Group();
  const { width, depth, height } = DIMENSIONS.ramp;
  const cream = material(COLORS.wood);
  cream.map = proceduralTexture('wood');
  cream.map.repeat.set(1, 3);
  cream.map.center.set(.5, .5);
  cream.map.rotation = Math.PI / 2;
  const side = material(COLORS.apricot);
  side.side = THREE.DoubleSide;
  rampBody(group, width, [new THREE.Vector2(-depth / 2, 0), new THREE.Vector2(depth / 2, height)], cream, side);
  const seams: number[] = [];
  for (let i = 1; i < 5; i++) {
    const x = -width / 2 + width * i / 5;
    seams.push(x, .001, -depth / 2 + .004, x, height - .001, depth / 2 - .004);
  }
  lines(group, seams, COLORS.seam, .38);
  return group;
}

function createStairs(withRail = false) {
  const group = new THREE.Group();
  const { width } = DIMENSIONS.stairs;
  const concrete = material('#c9c7c1', .88);
  const cap = material('#e4e2dc', .81);
  applyConcrete('cast', [concrete, cap]);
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
  applyConcrete('cast', [bankSurface], width / CAST_TEXTURE_METERS,
    Math.hypot(ACCESS_END - RUNUP_END, STAIR_HEIGHT) / CAST_TEXTURE_METERS);
  const bankSide = material('#a09d96', .92);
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
    const radius = .045;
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
    for (const z of [STAIR_RAIL_MIN + .3, (STAIR_RAIL_MIN + STAIR_TOP) / 2, STAIR_RAIL_MAX - .2]) {
      const bottom = stairHeight(z);
      const top = stairRailHeight(z) - radius;
      cylinder(group, .032, top - bottom, [0, (bottom + top) / 2, z], steel, 'y', 12);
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
    ledge: createLedge, rail: createRail, ramp: createWedge,
    stairs: () => createStairs(), stairrail: () => createStairs(true), bin: createBin, table: createTable,
  };
  const group = factories[kind]();
  group.name = `prop-${kind}`;
  group.userData.kind = kind;
  return group;
}

function deckHalfWidth(z: number) {
  const rounded = Math.max(0, (Math.abs(z) - .39) / .21);
  return .19 * Math.sqrt(Math.max(0, 1 - rounded * rounded));
}

function deckCenterHeight(x: number, z: number) {
  const kick = Math.max(0, (Math.abs(z) - .38) / .22);
  const halfWidth = Math.max(.001, deckHalfWidth(z));
  return .25 + (z > 0 ? .066 : .057) * kick * kick + .016 * Math.min(1, (x / halfWidth) ** 2);
}

function deckSurface(scale: number, offset: number, bevelInset = 0) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const rows = 64, columns = 16;
  for (let row = 0; row <= rows; row++) {
    const z = (-.6 + 1.2 * row / rows) * scale;
    const outline = deckHalfWidth(z / scale) * scale;
    const halfWidth = Math.max(0, outline - bevelInset * Math.min(1, outline / .03));
    for (let column = 0; column <= columns; column++) {
      const x = (-1 + 2 * column / columns) * halfWidth;
      positions.push(x, deckCenterHeight(x, z) + offset, z);
      uvs.push((z + .6) / 1.2, .5 + x / .38);
    }
  }
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const a = row * (columns + 1) + column, b = a + columns + 1;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function createSkateboard(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'skateboard';
  const indigo = material('#625dd9', .48);
  indigo.side = THREE.DoubleSide;
  const grip = material('#353643', .98);
  grip.side = THREE.DoubleSide;
  grip.map = proceduralTexture('grip');
  grip.map.repeat.set(3, 1);
  grip.bumpMap = grip.map;
  grip.bumpScale = .0012;
  const silver = material('#b9c1cd', .24, .83);
  const axleSteel = material('#8b939f', .25, .88);
  const wheelMaterial = material('#f5e9d2', .63);
  const bearingMaterial = material('#777e88', .28, .82);
  const bushingMaterial = material('#666084', .7);
  const boltMaterial = material('#d0d4df', .26, .8);
  const black = material('#343743', .86);

  group.add(mesh(deckSurface(1, .0225, .003), indigo, 'indigo-deck'));
  const graphic = material('#ffffff', .52);
  graphic.side = THREE.DoubleSide;
  graphic.map = proceduralTexture('graphic');
  group.add(mesh(deckSurface(1, -.0225, .003), graphic, 'deck-underside'));
  group.add(mesh(deckSurface(.88, .024), grip, 'grip-inset'));

  const plyColors = ['#a4774c', '#e7c798', '#c49360', '#efce9c', '#b88555', '#e9c596', '#ba885a', '#e5bd89'];
  const woodTexture = proceduralTexture('wood');
  const layers = [-.0225, -.018, -.012, -.006, 0, .006, .012, .018, .0225];
  const edgeVertices: number[] = [], edgeUvs: number[] = [];
  const edgeGeometry = new THREE.BufferGeometry();
  const edgePoint = (sign: number, z: number, offset: number) => {
    const outline = deckHalfWidth(z);
    const bevel = .003 * Math.abs(offset / .0225) ** 8 * Math.min(1, outline / .03);
    const x = sign * Math.max(0, outline - bevel);
    return [x, deckCenterHeight(x, z) + offset, z];
  };
  const plyMaterials = plyColors.map(color => {
    const surface = material(color, .68);
    surface.map = woodTexture;
    surface.side = THREE.DoubleSide;
    return surface;
  });
  for (let layer = 0; layer < layers.length - 1; layer++) {
    const start = edgeVertices.length / 3;
    for (const sign of [-1, 1]) {
      for (let row = 0; row < 64; row++) {
        const za = -.6 + 1.2 * row / 64, zb = -.6 + 1.2 * (row + 1) / 64;
        const a = edgePoint(sign, za, layers[layer]), b = edgePoint(sign, zb, layers[layer]);
        const c = edgePoint(sign, za, layers[layer + 1]), d = edgePoint(sign, zb, layers[layer + 1]);
        edgeVertices.push(...a, ...b, ...c, ...c, ...b, ...d);
        for (const point of [a, b, c, c, b, d]) edgeUvs.push((point[2] + .6) / 1.2, (point[1] - .2) * 2);
      }
    }
    edgeGeometry.addGroup(start, edgeVertices.length / 3 - start, layer);
  }
  edgeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(edgeVertices, 3));
  edgeGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(edgeUvs, 2));
  edgeGeometry.computeVertexNormals();
  group.add(mesh(edgeGeometry, plyMaterials, 'rounded-maple-ply-edge'));

  const wheels: THREE.Group[] = [];
  const tireGeometry = new THREE.LatheGeometry([
    new THREE.Vector2(.018, -.0275), new THREE.Vector2(.04, -.0275),
    new THREE.Vector2(.058, -.027), new THREE.Vector2(.068, -.0235),
    new THREE.Vector2(.0735, -.015), new THREE.Vector2(.075, -.005),
    new THREE.Vector2(.075, .005), new THREE.Vector2(.0735, .015),
    new THREE.Vector2(.068, .0235), new THREE.Vector2(.058, .027),
    new THREE.Vector2(.04, .0275), new THREE.Vector2(.018, .0275),
  ], 32);
  const bearingGeometry = new THREE.TorusGeometry(.02, .0014, 6, 20);
  const wheelStripeGeometry = new THREE.TorusGeometry(.048, .0008, 5, 28);
  const wheelStripe = material('#d2bfa0', .75);
  for (const z of [-.36, .36]) {
    const towardCenter = z > 0 ? -1 : 1;
    roundedBox(group, [.145, .006, .125], [0, .224, z], black, .002, 'rubber-riser');
    roundedBox(group, [.14, .027, .12], [0, .208, z], silver, .007, 'truck-baseplate');
    beam(group, new THREE.Vector3(0, .192, z - towardCenter * .025), new THREE.Vector3(0, .105, z + towardCenter * .025), .039, silver);
    cylinder(group, .026, .029, [0, .159, z + towardCenter * .012], bushingMaterial, 'y', 16);
    cylinder(group, .029, .005, [0, .142, z + towardCenter * .012], axleSteel, 'y', 16);
    cylinder(group, .016, .065, [0, .149, z + towardCenter * .012], axleSteel, 'y', 12);
    cylinder(group, .013, .011, [0, .181, z + towardCenter * .012], boltMaterial, 'y', 6);
    roundedBox(group, [.245, .045, .057], [0, .105, z], silver, .012, 'cast-truck-hanger');
    cylinder(group, .022, .344, [0, .075, z], axleSteel, 'x', 20).name = 'truck-contact-axle';
    for (const x of [-.16, .16]) {
      const wheel = new THREE.Group();
      wheel.name = `wheel-${z > 0 ? 'front' : 'rear'}-${x < 0 ? 'left' : 'right'}`;
      wheel.userData.isWheel = true;
      wheel.userData.rotationAxis = 'x';
      wheel.position.set(x, .075, z);
      // Child geometry has an X axle; animate the parent group's rotation.x.
      const tire = mesh(tireGeometry, wheelMaterial, 'rounded-urethane-wheel');
      tire.rotation.z = Math.PI / 2;
      wheel.add(tire);
      cylinder(wheel, .0175, .058, [0, 0, 0], bearingMaterial, 'x', 16);
      for (const face of [-1, 1]) {
        const bearing = mesh(bearingGeometry, boltMaterial);
        bearing.rotation.y = Math.PI / 2;
        bearing.position.x = face * .0275;
        wheel.add(bearing);
        const stripe = mesh(wheelStripeGeometry, wheelStripe);
        stripe.rotation.y = Math.PI / 2;
        stripe.position.x = face * .0277;
        wheel.add(stripe);
        cylinder(wheel, .009, .003, [face * .028, 0, 0], boltMaterial, 'x', 6);
      }
      group.add(wheel);
      wheels.push(wheel);
    }
    for (const x of [-.06, .06]) {
      for (const offset of [-.035, .035]) {
        const boltZ = z + offset;
        const y = deckCenterHeight(x, boltZ) + .026;
        cylinder(group, .007, .003, [x, y, boltZ], boltMaterial, 'y', 12);
        const slot = box(group, [.007, .0006, .0014], [x, y + .0017, boltZ], black);
        slot.rotation.y = Math.PI / 4;
      }
    }
  }
  group.userData.wheels = wheels;
  group.userData.contactHeights = { truck: .053, deck: .2275 };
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

/** Architecture stays beyond the skateable rectangle; windows use instancing. */
function addBuilding(parent: THREE.Group, x: number, z: number, width: number, height: number, depth: number, color: string, rotation = 0, base = -.16) {
  const group = new THREE.Group();
  group.position.set(x, base, z);
  group.rotation.y = rotation;
  const facade = material(color, .9);
  const trim = material('#ded7cc', .85);
  const glass = material('#8d9ba2', .35, .18);
  cameraOccluder(box(group, [width, height, depth], [0, height / 2, 0], facade, 'city-building'));
  const windows: BoxInstance[] = [];
  const columns = Math.max(2, Math.floor(width / 1.45));
  for (let row = 0; row < Math.floor((height - 1.4) / 1.55); row++) {
    const y = 2.4 + row * 1.55;
    for (let column = 0; column < columns; column++) {
      windows.push({ position: [-width / 2 + (column + .5) * width / columns, y, depth / 2 + .025], size: [.64, .91, .04], color: (column + row) % 5 === 0 ? '#d3c8b4' : '#97a5ad' });
    }
    for (const side of [-1, 1]) {
      for (let column = 0; column < Math.floor(depth / 1.7); column++) {
        windows.push({ position: [side * (width / 2 + .025), y, -depth / 2 + (column + .5) * 1.7], size: [.04, .91, .64] });
      }
    }
  }
  const glazing = cameraOccluder(instancedBoxes(group, windows, glass, 'city-windows'));
  glazing.castShadow = false;
  const trims: BoxInstance[] = [
    { position: [0, height + .03, 0], size: [width + .22, .14, depth + .22] },
    { position: [0, .27, depth / 2 + .045], size: [width, .38, .09] },
    { position: [0, 1.93, depth / 2 + .13], size: [width - .16, .12, .3] },
  ];
  for (let y = 3.2; y < height; y += 3.1) trims.push({ position: [0, y, depth / 2 + .055], size: [width, .065, .13] });
  cameraOccluder(instancedBoxes(group, trims, trim, 'facade-cornices'));
  const doors = material('#798386', .63, .1);
  cameraOccluder(box(group, [.95, 1.75, .05], [0, .875, depth / 2 + .04], doors, 'street-entrance'));
  const awning = material('#9c9b8c', .82);
  cameraOccluder(box(group, [Math.min(width - .4, 3.6), .085, .7], [0, 2.09, depth / 2 + .29], awning));
  parent.add(group);
}

function addPlaza(group: THREE.Group, halfX: number, halfZ: number) {
  const paving = material('#d2ccc3', .95);
  box(group, [PARK_SIZE.width + 13, .12, 3.3], [0, -.09, -halfZ - 1.8], paving, 'plaza-sidewalk');
  const asphalt = material('#a3a1a0', .98);
  box(group, [PARK_SIZE.width + 30, .04, 6.6], [0, -.16, -halfZ - 7], asphalt, 'street');
  const lanePaint = material('#e2dcd0', .95);
  const dashes: BoxInstance[] = [];
  for (let x = -halfX - 12; x < halfX + 12; x += 4.2) dashes.push({ position: [x, -.136, -halfZ - 7], size: [1.7, .003, .1] });
  instancedBoxes(group, dashes, lanePaint);
  const colors = ['#c4bfb4', '#bfc4c2', '#d1c0ad', '#c1bdc0', '#b9c2c3', '#ccc5ba', '#c0bdb4'];
  for (let i = 0; i < 7; i++) {
    const x = (i - 3) * 8.5;
    addBuilding(group, x, -halfZ - 13.5, 7.8, 7.4 + (i * 7 % 5) * 1.35, 5.2, colors[i]);
  }
  addBuilding(group, -halfX - 8, 5, 10.5, 8.5, 5, '#cac3b6', Math.PI / 2);
  addBuilding(group, halfX + 8, -3, 11, 9.8, 5, '#c8c5c2', -Math.PI / 2);
  for (const sign of [-1, 1]) {
    addPlanter(group, sign * (halfX + 2), -halfZ + 4, true);
    addPlanter(group, sign * (halfX + 2), 3.5, true);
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
  wall.map = proceduralTexture('brick');
  wall.map.repeat.set(15, 3.5);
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
  const colors = ['#c3c2c1', '#c0c5c7', '#cbc3bc', '#bbc2c5', '#cac6c2', '#c1bdbb', '#c6c7c5'];
  for (let i = 0; i < 7; i++) {
    addBuilding(group, (i - 3) * 10.8, -halfZ - 13 - (i % 2) * 3, 7.7 + i % 3, 12 + (i * 7 % 6) * 2.1, 6, colors[i], 0, -12);
  }
  addBuilding(group, -halfX - 12, 0, 12.5, 17, 7, '#c2c5c4', Math.PI / 2, -12);
  addBuilding(group, halfX + 12, 4, 10, 14.5, 7, '#c8c5c4', -Math.PI / 2, -12);
  const distant: BoxInstance[] = [];
  for (let i = 0; i < 15; i++) distant.push({ position: [(i - 7) * 6.4, -5.5 + (i % 4), -halfZ - 28 - i % 3 * 3], size: [4.5 + i % 3, 13 + i % 5 * 2, 5] });
  const skyline = instancedBoxes(group, distant, material('#d4d0cd'), 'distant-skyline');
  skyline.castShadow = false;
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
  const floor = material(theme === 'warehouse' ? '#e7e2d8' : '#eeefed', .88);
  applyConcrete('floor', [floor]);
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
  const backdrop = material(theme === 'rooftop' ? '#cfc8c1' : '#ded9d0', 1);
  box(group, [PARK_SIZE.width + 90, .12, PARK_SIZE.depth + 90], [0, theme === 'rooftop' ? -13 : -.24, 0], backdrop, 'surrounding-ground');

  const curb = material('#aaa9af', .9);
  const curbTop = material('#d4d0ce', .84);
  const curbHeight = theme === 'rooftop' ? .42 : .25;
  const thickness = PARK_CURB_WIDTH;
  const bodyHeight = curbHeight - .035;
  for (const x of [-halfX + thickness / 2, halfX - thickness / 2]) {
    box(group, [thickness, bodyHeight, PARK_SIZE.depth], [x, bodyHeight / 2, 0], curb, 'boundary-curb');
    box(group, [thickness, .035, PARK_SIZE.depth], [x, curbHeight - .0175, 0], curbTop);
  }
  for (const z of [-halfZ + thickness / 2, halfZ - thickness / 2]) {
    box(group, [PARK_SIZE.width - thickness * 2, bodyHeight, thickness], [0, bodyHeight / 2, z], curb, 'boundary-curb');
    box(group, [PARK_SIZE.width - thickness * 2, .035, thickness], [0, curbHeight - .0175, z], curbTop);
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
