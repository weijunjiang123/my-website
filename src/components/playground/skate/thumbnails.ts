import * as THREE from "three";
import { createProp, disposeObject } from "./models";
import { DIMENSIONS, PROP_KINDS, type PropKind } from "./types";

/** Catalogue images are rendered from the same actual 3D models used in the park. */
export function createThumbnails(): Record<PropKind, string> {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setSize(240, 170, false);
  renderer.setPixelRatio(1);
  renderer.setClearColor(0xf7f7f5, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.35;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0xaaa4a0, 2.6));
  const light = new THREE.DirectionalLight(0xffffff, 3);
  light.position.set(-4, 8, 5);
  scene.add(light);
  const camera = new THREE.OrthographicCamera(-1, 1, 0.71, -0.71, 0.01, 100);
  const result = {} as Record<PropKind, string>;
  try {
    for (const kind of PROP_KINDS) {
      const model = createProp(kind);
      scene.add(model);
      const box = new THREE.Box3().setFromObject(model);
      const center = box.getCenter(new THREE.Vector3());
      const size = DIMENSIONS[kind];
      const radius = Math.max(size.width, size.depth, size.height) * 0.73;
      camera.left = -radius;
      camera.right = radius;
      camera.top = radius * 0.71;
      camera.bottom = -radius * 0.71;
      camera.position.copy(center).add(new THREE.Vector3(5, 4, 6));
      camera.lookAt(center);
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
      result[kind] = renderer.domElement.toDataURL("image/png");
      scene.remove(model);
      disposeObject(model);
    }
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
  return result;
}
