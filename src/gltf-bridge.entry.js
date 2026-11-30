/**
 * Browser bridge for full Three.js source scenes rendered by MuTracer.
 * Bundled to src/gltf-bridge.bundle.js and copied to scene/gltf-bridge.js.
 *
 * - THREE / loaders are provided to the scene template.
 * - THREESync comes from the MuTracer UMD global, so converted meshes share
 *   class identity with the scene's Engine.
 * - GLB bytes are embedded data URLs; no file:// fetch is used.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

const fromTHREEScene = (...args) => window.MuTracer.fromTHREEScene(...args);

function normalize(root, opts) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const height = Math.max(1e-5, size.y || 1);
  const scale = (opts.height || 1.7) / height;
  root.scale.setScalar(scale);
  root.updateMatrixWorld(true);
  const box2 = new THREE.Box3().setFromObject(root);
  const center = box2.getCenter(new THREE.Vector3());
  root.position.set(
    (opts.x || 0) - center.x,
    (opts.y || 0) - box2.min.y,
    (opts.z || 0) - center.z
  );
  root.updateMatrixWorld(true);
  // Grip point in root-local space: bottom centre of the model's own bounds.
  // Assets are normalized so the handle/foot rests on local y=0.
  const localBox = new THREE.Box3();
  root.updateMatrixWorld(true);
  root.traverse(o => {
    if (!o.isMesh || !o.geometry) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    const rel = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(o.matrixWorld);
    const b = o.geometry.boundingBox.clone().applyMatrix4(rel);
    localBox.union(b);
  });
  const gripLocal = localBox.isEmpty()
    ? new THREE.Vector3(0, 0, 0)
    : new THREE.Vector3((localBox.min.x + localBox.max.x) / 2, localBox.min.y, (localBox.min.z + localBox.max.z) / 2);
  return { scale, size: [size.x * scale, size.y * scale, size.z * scale], gripLocal: gripLocal.toArray() };
}

window.CVGLTF = {
  version: 'gltf-bridge-2',
  THREE,
  GLTFLoader,
  RGBELoader,
  TextureLoader: THREE.TextureLoader,
  fromTHREEScene,

  /** Load a GLB data URL and return a Three.js scene graph plus conversion helpers. */
  async load(url, opts = {}) {
    const gltf = await new GLTFLoader().loadAsync(url);
    const root = gltf.scene || (gltf.scenes && gltf.scenes[0]);
    if (!root) throw new Error('GLB has no scene');
    const info = normalize(root, opts);
    const model = {
      root,
      animations: gltf.animations || [],
      info,
      _mixer: null,
      _action: null,
      _clipIndex: -1
    };

    model.setPose = function (clipIndex, time) {
      const clip = this.animations[clipIndex];
      if (!clip) return false;
      if (this._clipIndex !== clipIndex) {
        if (this._action) this._action.stop();
        this._mixer = this._mixer || new THREE.AnimationMixer(this.root);
        this._action = this._mixer.clipAction(clip);
        this._action.play();
        this._clipIndex = clipIndex;
      }
      this._mixer.setTime(Math.max(0, Number(time) || 0));
      this.root.updateMatrixWorld(true);
      return true;
    };

    model.getBone = function (name) {
      let found = null;
      this.root.traverse(o => { if (o.isBone && o.name === name) found = o; });
      if (!found) return null;
      found.updateWorldMatrix(true, false);
      return {
        name: found.name,
        matrix: found.matrixWorld.elements.slice(),
        position: found.getWorldPosition(new THREE.Vector3()).toArray(),
        quaternion: found.getWorldQuaternion(new THREE.Quaternion()).toArray()
      };
    };

    model.boneNames = function () {
      const names = [];
      this.root.traverse(o => { if (o.isBone) names.push(o.name); });
      return names;
    };

    model.findBone = function (name) {
      let found = null;
      this.root.traverse(o => { if (o.isBone && o.name === name) found = o; });
      return found;
    };

    /** Analytic two-bone IK. Aims shoulder->elbow->wrist at a world-space target. */
    model.ik = function (targetArr, poleArr) {
      const shoulder = this.findBone('RightArm');
      const elbow = this.findBone('RightForeArm');
      const wrist = this.findBone('RightHand');
      if (!shoulder || !elbow || !wrist) return false;
      this.root.updateMatrixWorld(true);
      const S = shoulder.getWorldPosition(new THREE.Vector3());
      const E0 = elbow.getWorldPosition(new THREE.Vector3());
      const W0 = wrist.getWorldPosition(new THREE.Vector3());
      const L1 = S.distanceTo(E0), L2 = E0.distanceTo(W0);
      const target = new THREE.Vector3().fromArray(targetArr);
      const dir = target.clone().sub(S);
      const d = Math.max(1e-3, Math.min(L1 + L2 - 1e-3, Math.max(Math.abs(L1 - L2) + 1e-3, dir.length())));
      dir.normalize();
      const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
      const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
      const pole = new THREE.Vector3().fromArray(poleArr || [0.6, 0.2, 0.4]);
      const rel = pole.clone().sub(S);
      const perp = rel.addScaledVector(dir, -rel.dot(dir)).normalize();
      const E = S.clone().addScaledVector(dir, a).addScaledVector(perp, h);

      const aim = (bone, child, desired) => {
        bone.updateWorldMatrix(true, false);
        const parentQ = bone.parent.getWorldQuaternion(new THREE.Quaternion());
        const origin = bone.getWorldPosition(new THREE.Vector3());
        const cur = child.getWorldPosition(new THREE.Vector3()).sub(origin).normalize();
        const want = desired.clone().sub(origin).normalize();
        const qW = new THREE.Quaternion().setFromUnitVectors(cur, want);
        const local = parentQ.clone().invert().multiply(qW).multiply(parentQ).multiply(bone.quaternion);
        bone.quaternion.copy(local.normalize());
        this.root.updateMatrixWorld(true);
      };
      aim(shoulder, elbow, E);
      aim(elbow, wrist, target);
      return true;
    };

    return model;
  },

  /** Convert an already-posed Three.js scene to MuTracer meshes (initial sync). */
  convert(scene) {
    return fromTHREEScene(scene, {});
  }
};
