import * as THREE from 'three';

export const PLAZA_SUN = [-34, 25, 20] as const;
export const PLAZA_HORIZON = 0xd7e4ee;

function skyNoise(x: number, z: number) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const dx = x - ix, dz = z - iz;
  const sx = dx * dx * (3 - 2 * dx), sz = dz * dz * (3 - 2 * dz);
  const sample = (u: number, v: number) => {
    const hash = Math.imul(u, 374761393) + Math.imul(v, 668265263) | 0;
    return ((Math.imul(hash ^ (hash >>> 13), 1274126177) >>> 12) & 0xfffff) / 0xfffff;
  };
  const { lerp } = THREE.MathUtils;
  return lerp(
    lerp(sample(ix, iz), sample(ix + 1, iz), sx),
    lerp(sample(ix, iz + 1), sample(ix + 1, iz + 1), sx),
    sz,
  );
}

export function createPlazaSky() {
  const width = 512, height = 256;
  const pixels = new Uint8Array(width * height * 4);
  const horizon = new THREE.Color(PLAZA_HORIZON);
  const blue = new THREE.Color(0x6094c3);
  const cloud = new THREE.Color(0xf8f5ee);
  const glow = new THREE.Color(0xffe0b9);
  const color = new THREE.Color();
  const direction = new THREE.Vector3(...PLAZA_SUN).normalize();
  const { smoothstep } = THREE.MathUtils;
  for (let y = 0; y < height; y++) {
    const elevation = Math.PI * ((y + .5) / height - .5);
    const up = Math.sin(elevation), flat = Math.cos(elevation);
    const blueWeight = smoothstep(up, -.05, .5) ** .48;
    const cloudFade = smoothstep(up, .018, .12) * (1 - smoothstep(up, .58, .93));
    for (let x = 0; x < width; x++) {
      const azimuth = 2 * Math.PI * ((x + .5) / width - .5);
      const east = flat * Math.cos(azimuth), north = flat * Math.sin(azimuth);
      const towardsSun = east * direction.x + north * direction.z + up * direction.y;

      color.copy(horizon).lerp(blue, blueWeight);
      color.lerp(glow, .27 * Math.max(0, towardsSun) ** 8 * smoothstep(up, -.035, .25));
      if (cloudFade > 0) {
        // Sample a horizontal cloud layer so the wisps recede toward the horizon.
        const u = east / (up + .12), v = north / (up + .12);
        const cover = skyNoise(u * 1.2 + 4.1, v * 2.9 - 3.7) * .76 +
          skyNoise(u * 3.4 + 8.3, v * 7.2 + 5.6) * .24;
        color.lerp(cloud, smoothstep(cover, .46, .74) * cloudFade * .67);
      }
      color.lerp(cloud, smoothstep(towardsSun, .9991, .9998) * smoothstep(up, .08, .2));
      color.convertLinearToSRGB();

      const i = (y * width + x) * 4;
      pixels[i] = Math.round(color.r * 255);
      pixels[i + 1] = Math.round(color.g * 255);
      pixels[i + 2] = Math.round(color.b * 255);
      pixels[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(pixels, width, height);
  texture.name = 'plaza-daylight-sky';
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function addPlazaBuildings(parent: THREE.Group) {
  const blocks = [
    { x: -15, z: -54, width: 10.5, height: 3.8, depth: 6.8, color: 0xb4ac98 },
    { x: 18, z: -59, width: 14.3, height: 4.4, depth: 8, color: 0xa4aba1 },
    { x: 60, z: -18, width: 11, height: 4.2, depth: 12.2, color: 0xb3ad9e },
    { x: -58, z: 20, width: 9, height: 3.5, depth: 12, color: 0xb2aca1 },
  ];
  const shells = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ roughness: .93 }), blocks.length);
  shells.name = 'low-neighborhood-buildings';
  const openings: { x: number; y: number; z: number; side: boolean }[] = [];
  const transform = new THREE.Object3D();
  blocks.forEach(({ x, z, width, height, depth, color }, i) => {
    transform.position.set(x, height / 2 - .16, z);
    transform.scale.set(width, height, depth);
    transform.updateMatrix();
    shells.setMatrixAt(i, transform.matrix);
    shells.setColorAt(i, new THREE.Color(color));
    const side = Math.abs(x) > 30;
    const bays = Math.floor((side ? depth : width) / 2.1);
    for (const y of [1.52, 3.4, 5.26]) {
      if (y > height - .5) continue;
      for (let bay = 0; bay < bays; bay++) {
        const offset = (bay + .5 - bays / 2) * 2.1;
        openings.push({
          x: side ? x - Math.sign(x) * (width / 2 + .01) : x + offset,
          y,
          z: side ? z + offset : z + depth / 2 + .01,
          side,
        });
      }
    }
  });
  const windows = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({
    color: 0x8d9b9b, roughness: .63, metalness: .09,
  }), openings.length);
  windows.name = 'distant-recessed-windows';
  openings.forEach(({ x, y, z, side }, i) => {
    transform.position.set(x, y, z);
    transform.scale.set(side ? .03 : .94, .83, side ? .94 : .03);
    transform.updateMatrix();
    windows.setMatrixAt(i, transform.matrix);
  });
  parent.add(shells, windows);
}
