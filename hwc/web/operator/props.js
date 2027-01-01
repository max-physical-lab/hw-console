// Free bodies of the scene besides the robot (a sphere, a block) drawn where the host says. The host's hello lists them
// ({props: {name: {home: {p, quat}}}}, the pose the scene was built in: the glb holds them there), its frames carry where they are now
// ({props: {name: {p, quat}}}, mm and [w,x,y,z]). The parts of a prop are the catalog's `<body name>/…`; each is placed by Tnow · Thome⁻¹.
export function makeProps(ctx) {
  const { v, parts } = ctx, { THREE } = v;
  const home = new Map(); // name -> { meshes, inv } (inverse of the build pose)
  const matrix = ({ p, quat }) => new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion(quat[1], quat[2], quat[3], quat[0]), new THREE.Vector3(1, 1, 1));
  return {
    /** the hello: find each prop's mesh */
    hello(h) {
      home.clear();
      for (const [name, { home: pose }] of Object.entries(h.props ?? {})) {
        const meshes = parts.find(`${name}/**`).map((n) => parts.parts.get(n).mesh);
        if (!meshes.length) { console.warn(`prop ${name}: no part under ${name}/ in the catalog`); continue; }
        for (const mesh of meshes) mesh.matrixAutoUpdate = false;
        home.set(name, { meshes, inv: matrix(pose).invert() });
      }
    },
    /** a frame: put each prop where it is */
    frame(m) {
      if (!m.props) return;
      let any = false;
      for (const [name, pose] of Object.entries(m.props)) {
        const h = home.get(name);
        if (!h) continue;
        const T = matrix(pose).multiply(h.inv);
        for (const mesh of h.meshes) { mesh.matrix.copy(T); mesh.matrixWorldNeedsUpdate = true; }
        any = true;
      }
      if (any) { v.moved(); v.render(); }
    },
  };
}
