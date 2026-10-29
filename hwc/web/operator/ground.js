// Pointing at the ground: a click (not a drag: the orbit camera owns those) on the floor gives a point in world mm, and a marker draws the
// points a host is walking to. The page decides what a click means (a walker: go there); this only says where.
//   groundClicks(v, (x, y) => …, { z })   z: the plane's height in mm (default 0); returns a function that removes the listeners
//   makeMarkers(v, { radius })            .show([[x, y] …] mm): a ring at each point, the next one solid; .show([]) clears
const SLOP = 5, MS = 350; // px and ms a press may move and last to count as a click

/** The point (mm) where the ray through normalized device coordinates (nx, ny) meets the plane z = `z`; null when it does not (looking up). */
export function rayToPlane(THREE, camera, nx, ny, z = 0) {
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(nx, ny), camera);
  const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), new THREE.Vector3());
  return hit ? [hit.x, hit.y] : null;
}

export function groundClicks(v, onPoint, { z = 0 } = {}) {
  const el = v.renderer.domElement;
  let down = null;
  const press = (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; };
  const release = (e) => {
    const d = down;
    down = null;
    if (!d || e.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > SLOP || performance.now() - d.t > MS) return;
    const r = el.getBoundingClientRect();
    const p = rayToPlane(v.THREE, v.camera, ((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1), z);
    if (p) onPoint(p[0], p[1]);
  };
  el.addEventListener('pointerdown', press);
  el.addEventListener('pointerup', release);
  return () => { el.removeEventListener('pointerdown', press); el.removeEventListener('pointerup', release); };
}

export function makeMarkers(v, { radius = 35, z = 1.5 } = {}) {
  const { THREE } = v;
  const group = new THREE.Group();
  group.name = 'markers';
  v.scene.add(group);
  const ring = new THREE.RingGeometry(radius * 0.7, radius, 40);
  const mats = [0xa5631f, 0xd8a45f].map((color) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false }));
  let shown = '';
  return {
    show(points) {
      const key = JSON.stringify(points);
      if (key === shown) return; // a frame repeats the same list for seconds
      shown = key;
      group.clear();
      points.forEach(([x, y], i) => {
        const m = new THREE.Mesh(ring, mats[i === 0 ? 0 : 1]);
        m.position.set(x, y, z);
        group.add(m);
      });
      v.render();
    },
  };
}
