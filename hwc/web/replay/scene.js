// A replay whose runs carry a scene and free props (a thrown object): startReplay({ ...sceneReplay(), ... }). A run plays in its own scene
// (its static parts are chosen at boot, so another scene's run reloads the page with ?scene=). A prop is `meta.props` (its build
// pose, as a hello's) with `extra.<name>_p` [mm] and `extra.<name>_quat` [w,x,y,z] per frame.
import { makeProps } from '../operator/props.js';

export function sceneReplay({ quats = [] } = {}) {
  const scene = new URLSearchParams(location.search).get('scene') ?? 'default';
  let props = null, names = [];
  return {
    scene,
    setup(ctx) { props = makeProps(ctx); },
    onLoad(run) {
      if ((run.scene ?? 'default') !== scene) {
        location.search = `?run=${encodeURIComponent(run.name)}&scene=${encodeURIComponent(run.scene ?? 'default')}`;
        return 'switching scene…';
      }
      names = Object.keys(run.meta?.props ?? {}).filter((n) => run.extra?.[`${n}_p`]);
      props.hello({ props: run.meta?.props ?? {} });
    },
    onFrame(s) {
      if (names.length) props.frame({ props: Object.fromEntries(names.map((n) => [n, { p: s.extra[`${n}_p`], quat: s.extra[`${n}_quat`] }])) });
    },
    interp: Object.fromEntries(quats.map((n) => [n, 'quat'])),
  };
}
