# hw-console (`hwc`)

One toolset for robots simulated in MuJoCo that share a browser viewer, a websocket contract and a few numeric gates.
It is a set of plain JSON files, JSON Schemas, small Python modules and one CLI. There are no generators and no plug-in discovery.

A robot project (yours, in your repo) holds an MJCF, its meshes, a hand-written `hwc.json` and optionally a home-pose file.
hw-console holds only toy robots (`tests/fixtures/`).

## The contract, `hwc/1`

Frozen in `hwc/schema/`. Additions are allowed; renames, removals and unit changes mean `hwc/2`.

| File | Written by | Schema |
|---|---|---|
| `hwc.json` | you | hand validator (`hwc/project.py`), field-exact messages |
| `<assets>/robot.json` | `hwc build` (never by hand) | `robot.schema.json` |
| wire messages (websocket text frames) | the host | `wire.schema.json` |
| run files for replay (`hwc.run/1`) | the host (`hwc.run.make/write`) | `run.schema.json` |

Units: **mm, rad, s**, quaternions `[w,x,y,z]`, Z up. Physics stays in SI; conversion happens in `hwc.wire` and `hwc build` only.

### hwc.json

```json
{
  "schema": "hwc.config/1", "id": "biped_lite", "assets": "assets",
  "scenes": {"default": "biped.xml", "step": "biped_step.xml"},
  "base": {"kind": "free", "body": "pelvis"},
  "joints": null,
  "home": "home.json",
  "rate": {"frame_hz": 60, "ctrl_hz": 50},
  "actuators": {"kind": "external", "spec": "specs/actuators.json"},
  "specs": {"bus": "specs/bus.json", "mcu": "specs/mcu.json", "imu": "specs/imu.json"},
  "modes": ["stand", "walk"]
}
```

- `base.kind`: `fixed`, `free` (one `<freejoint>` on `base.body`) or `euler6`. The robot is `base.body` and its subtree; everything else in the MJCF is a prop.
- `joints`: `null` = every hinge/slide joint of the robot in MJCF order, or an explicit ordered list. Names match `[a-z0-9_]+`, unique, at most 40 characters. This order is the wire `q` order.
- `scenes`: named MJCFs, `default` required. The robot body tree must be identical in all of them; props differ and become static parts. `hello` carries `scene`.
- `actuators`: `{"kind": "mj_position"}` (each joint has a position actuator named like it) or `{"kind": "external", "spec": path}`. Specs (`bus`, `mcu`, `imu`, the external actuator) are opaque to hwc, except that a top-level `placeholders` list in a `.json` spec is reported by `hwc check`.
- `home`: `{"units": {"joints": "rad", "base.p": "m"}, "joints": {name: rad}, "base": {"p": [m], "quat": [w,x,y,z]}}`. It sets `q_home` and the base home; the MJCF qpos0 stays the frame the meshes are exported in. An optional `source` string says where the numbers come from.
- Optional: `modes`, `scenarios` (`name -> "module:function"`), `tol`, `parity.traj`.

### Wire

Server to page: `hello` on connect (robot, `robot_hash`, `joints`, `q_home`, `scene`, modes, rate) and `frame` at `frame_hz` (`t`, `w`, `q`, `base`, `mode`, `paused`, `k`).
Page to server, defined by hwc: `mode`, `power`, `pause`, `timescale`, `targets` (`q` as an array in `joints` order or a `{joint: rad}` object), `reset`.
**Every other `type` is consumer-defined and never rejected.** Extra top-level keys on `hello` and `frame` are consumer payload.
`hwc.wire.hello/frame` build messages from SI values; `hwc.wire.check(hello, frame, robot)` returns every problem with a field path and a fix.

## CLI

```
hwc check [DIR] [--json] [--hello F --frame F]   # config, MJCF scenes, home, specs, built assets, optional wire files
hwc build [DIR] [--json] [--no-verify]           # MJCF scenes -> <assets>/robot.json, model.glb, catalog.json, provenance.json
hwc status [DIR] [--json]                        # id, base, scenes, assets missing|fresh|stale|invalid, hashes
hwc run RUN.json… [--robot robot.json] [--json]  # check hwc.run/1 recordings (with --robot: id, hash, scene, joints, base)
hwc schema robot|wire|run                        # print a schema
hwc parity record -o a.json [--arg k=v]          # hash the consumer's parity.traj, per key
hwc parity diff a.json b.json [--json]           # exit 1, names the first differing key
```

Exit code 0 = ok, 1 = problems, 2 = bad usage. With `--json` stdout is one object: `{"ok", "errors": [{"where", "message", "fix"}], "warnings", "placeholders", "summary"}`.

## A new machine in ten minutes

No python and no web of its own: `hwc.json` (generated once, kept) is the only settings file. Needed: Node 22+, uv, and a design
that says what moves (its joints), or a few lines per joint that `hwc new` writes for you. Run `hwc` in the folder that holds your machines.

1. **From a 3D Builds link**, save the files with the artifact tools (`list_files`, then `read_file` with `paths`, 32 files and 4 MiB
   a call). The folder they are saved in is `F`; keep their paths. The whole list, the calls sent together:
   - alone in its own call (it is over 4 MiB): `artifact-type/cli.mjs`
   - `SKILL.md`
   - one call each: `artifact-type/v3/kernel/` + `cad.mjs`, `piece-1.txt` to `piece-5.txt`
   - `project/`: `main.asm.txt`, `manifest.txt`, `design.json`, every `*.part.txt` and `*.step*.txt` (no `*.mesh|stress|test.txt`)
2. Set up `$cad` as `SKILL.md` says (only its section `## To make or change the design` is needed: the setup line), then export (one long kernel run, in the background): `$cad model.export F/project
   '{"file":"x.json","minutes":20}'`. `x.json` lands in the directory you run it from. If it says `This needs more of the kernel`, fetch
   the files it names and run again.
   **From URDF / MJCF** instead: skip 1 and 2; the meshes lie beside the file. A GLB alone has no joints: write an MJCF for it.
3. `uvx --refresh --from git+https://github.com/max-physical-lab/hw-console hwc new <name> --from x.json --port <port> --like <machine>`
   (`--like nododuck`: the folder of a machine already deployed, for its hosts and allowed addresses). It prints every joint, range and servo.
4. `cd <name> && uv run hwc sim` prints `ready: http://127.0.0.1:<port>/control.html`: dials and drag move the joints.
5. To the host: `git add -A && git commit -m import && uv run hwc ops deploy --prepare-only main && uv run hwc ops deploy sim main`.
   The live deploy puts the machine into the console's list by itself. To take it off again: `uv run hwc ops remove <name>` (stops
   the service, deletes the deploy folder, keeps the state under `~/.hwc/removed/`, drops it from the list; your folder stays).

**"no moving joint"** (every part fixed together): `hwc new` lists every part with its centre, and for a round one its radius and
exact axis, then the joints its coaxial round parts suggest. Run it again with `--accept` to take those, or paste and edit them in
`hwc.json` `sim`: `"joints": {"hip": {"parts": ["*.thigh*", "*.shin*"], "point": [x,y,z], "axis": [1,0,0], "limits": [-45,45]}}`.
Check which side turns, add what is bolted to it to `parts`, give limits; `uv run hwc sim` rebuilds. A joint on a joint:
`"parent": "hip"`. Other keys: `slides, servo` (`hwc/sim/servos.json`)`, gear, park, home, vmax, label, passive`; beside `joints`:
`omit, stand_mm, title`. Closed loops are held by the design's own motors. A new export: repeat 1 to 3, `hwc.json` is kept.

**`IMPORT-IN-DOUBT`** ("An imported file couldn't be read completely") is the 3D Builds kernel's word about a STEP file imported into
the design, not hwc's: the export holds what the kernel could read, which may miss parts or have them solid or misplaced. Look at the
machine on its page; if a part is wrong, mend it in the design and export again.

## `hwc build`

Reads every scene of `hwc.json` through MuJoCo's compiler and writes, into `<assets>`:

- `robot.json` (`hwc.robot/1`): joints in wire order, kinematic bodies (joint line in qpos0 world coordinates, mm), base poses, per-scene static parts.
- `model.glb`: mm, world coordinates at qpos0, identity node transforms, one node per visible geom (MuJoCo groups 0 to 2), ids `<body>-<k>` (k counts all geoms of the body, so hiding one never renumbers). Props and floors are static parts; a part that differs between scenes gets the id `<scene>#<id>`.
- `catalog.json` (`hwc.catalog/1`): id -> hierarchical display name (`root/arm/forearm/wedge_b`) and kind.
- `provenance.json`: source hash, robot hash, per-file sha256, hwc and mujoco versions.

Poses and mesh vertices are MuJoCo's own (`mj_forward` at qpos0), so `pos|quat|euler|axisangle|fromto`, `<compiler angle|eulerseq|meshdir>`, `childclass`, `ref` and mesh `scale` need no re-implementation. Same sources give byte-identical `robot.json` and `model.glb`.
After writing, the build reads the files back and compares FK (`hwc.kin.fk` on the glb vertices, random joints and base pose) with `mj_forward`; it fails above 1e-6 m.

Material mapping (lossy): rgba -> baseColorFactor (sRGB-coded values converted to linear), `1 - shininess` -> roughness, `reflectance` -> metalness (MJCF 3.3 `roughness`/`metallic` win when set), `2 x specular` -> KHR_materials_specular, 2D textures -> baseColorTexture on primitives (UVs generated; a mesh geom gets the texture's mean colour). A geom `rgba` that differs from MuJoCo's default overrides its material.

Not imported (reported as warnings): hfield and sdf geoms, tendons, equality constraints (joint couplings), flex, skin; ball joints and bodies with two wire joints are errors. Lights and skyboxes are the viewer's business. An endless plane (size 0) becomes a 10 m patch.

## Browser modules (`hwc/web/`, package data)

`shared/` (viewer, parts, batch, boot, render, theme, provenance, `kin/` FK), `look/` (design tokens, components, stage), `operator/camera.js` (orbit camera, docks), `replay/` (the replay page, below), `agent.js` (the read-only agent page: `?q=`, `?base=`, `view`, `iso`, `follow`, `eye`; `window.twin`, whose `ready` is true only when the whole URL parsed and `error` holds the failure otherwise; `numsFromParam(text, name)` is exported and strict: every comma-separated field must be a number, an empty or non-numeric field throws, never reads as 0 or NaN; a consumer's own URL parameters use it too).
`boot` returns `robotHash`, the build's hash of `robot.json` from `provenance.json` (`null` without one), for pages that compare it with a host's or a recording's.
No bundler: the consumer's HTML names three.js and hwc in its importmap, and mounts the files.

```python
from hwc import serve
serve.mount(app, "/hwc/")          # hwc/web/ at /hwc/, Cache-Control: no-cache
```
```html
<script type="importmap">{ "imports": { "three": "…/three.module.js", "three/addons/": "…/jsm/", "hwc/": "/hwc/" } }</script>
<link rel="stylesheet" href="/hwc/look/tokens.css">
<script type="module">import { startAgent } from 'hwc/agent.js'; startAgent();</script>   <!-- #status element for the readout -->
```

FK is one function over `robot.json` `kin.bodies` + `q` + `base` (`shared/kin/fk.js`, `q − qpos0`, bases `fixed | free {p, quat} | euler6 {pose}`); a legacy v1 `rig.json` is read through `shared/kin/rigv1.js` (`fromRigV1`). A walker gets an endless grid ground (`ground: 'endless'`, default for a free base) and a follow camera (`viewer.follow(true)`; `viewer.track(p)` is fed by `attachRobot`).
Node and tsc see the same modules: `uv run hwc path web` (a tsc `paths` target) and `node --import "$(uv run hwc path resolver)" --test …` (maps `hwc/…`).

## App shell: the machine module's contract

One page for every machine of the lab: `/` of any hub serves the shell (`web/shell/`): a bar (machine, SIM | REAL, view, state, driver,
Stop) over the machine's own page in a frame. A link says the place: `/?m=<project>&hub=<service>&view=<view>`.

A machine is its own hub process and brings only this:
1. **`deploy/ops.json`**: `title` (its name in the bar); each `services.<sim|real>` has `host`, `port`, `page` (the Control view) and
   optionally `views: {"motions": "/x.html", "recordings": "/y.html"}` (System is the shell's own view). Nothing else lists machines.
2. **`hwc ops deploy`**: a live deploy registers those hubs in the host's lab file (`~/.hwc/lab.json`, `$HWC_LAB_FILE`), which
   `GET /api/hubs` (`serve/hubs.py`) serves as `machines`. Not running: shown as off.
3. **`GET /api/deploy`** (`serve/deployinfo.py`), which the list asks; no `X-Frame-Options` / `frame-ancestors`.
4. **The page**, opened as `<page>?embed=1`: its stage and panels. It draws no machine switcher, SIM | REAL switch or title card.
   A page built on `control/console.js` does this and reports state, driver and Stop by itself. Any other page:
   `import {embed} from 'hwc/shell/embed.js'; const bar = embed({stop}); bar?.report({state: 'on', tone: 'fine', driver: 'you'})`
   (tone: fine | cool | hot | alarm; `embed` is null outside the shell).
5. A page behind another holds no lease (`shown()`); the shell sends the theme.
6. Old addresses: a server that passes `add_pages(…, ops=ops)` sends `<page>` (without `?embed=1`) to that view of the shell, its other
   query kept. Tests and tools that want the bare page ask `<page>?embed=1`.

## Serve and replay

```python
from hwc.serve.app import Config, make_app, run_app
app = make_app(Config(build=my_session_factory), prewarm=True)   # /ws, the pages' session, hwc's modules at /hwc/
run_app(app, host="127.0.0.1", port=8710)                        # web.run_app with Config.shutdown as the shutdown timeout
```

`Config.build(emit)` returns a `Session` (`hwc/serve/app.py`; `tests/toy_session.py` is the smallest one). Call `run_app`, not `web.run_app`: aiohttp's own shutdown timeout is not the Config's.

Whether a machine stays where it is once its motors are released (by a command, or by the device itself when its link goes quiet) is a fact each project declares: `"power": {"release_holds_pose": true}` in `deploy/ops.json`.
Not declared is false, a machine that may fall: `hwc ops gate real` then refuses a restart while the machine's state is not known, and a `release` needs control and waits its turn, as any command that drives.
A session speaking hwc/1 passes the same fact on, to its `Inbox` too: `Config(build=…, policy=hwc_policy(release_holds_pose(ops)))` (`hwc.serve.policy`, `hwc.ops.config`).

A recording is `hwc.run/1` (`hwc/run.py`): `make` builds the document (`q` and `extra` may be numpy arrays: kept as arrays until written), `write`/`read` check it (NaN refused, old formats refused with a fix), `hwc.runindex.write_index(dir)` writes `index.json` (`[{name, label}]`, newest first; a file that is truncated or not an object is listed with `invalid: why`, shown disabled, and does not stop the rest; written atomically). The replay page (`hwc/web/replay/page.js`, `startReplay`) plays a directory of them on the robot with the tree FK; `player.js` interpolates between samples: numbers linearly, quaternions the short way, a euler6 pose's angles the short way (deg), strings/booleans/objects step, `q` is never wrapped. A recording whose `robot_hash` differs from the loaded build's plays with a warning.

## Develop

```
uv sync && npm ci
git config core.hooksPath .githooks  # once per clone: a push with a lint error of CI's is refused
npm run lint                         # ruff, tsc, basedpyright, stylelint
npm run check:pages                  # every view of gallery/ (the shared components): no sideways scroll, no overlap, axe
uv run pytest && node --test tests/*.test.mjs
HWC_UPDATE=1 uv run pytest           # re-record tests/golden/ after an intended contract change; review the diff
```

Consumers pin hwc by git rev: `[tool.uv.sources] hwc = { git = "https://github.com/max-physical-lab/hw-console", rev = "<sha>" }`. Rules for contributors: `CLAUDE.md`.

### Position-drive operator

Serve `hwc.serve.WEB / "operator/position/control.html"` at `/control.html` with
`hwc.serve.app.make_app`, local three.js under `/three/`, built files under
`/assets/` and `/operator.json` returning a title, optional viewer home
`view: [azimuth, elevation, distance_mm, [x_mm,y_mm,z_mm]]` and optional
`panels: ["now","targets","tracking"]` for initial visibility. User layout is
remembered per title. The page is a simulation client. It owns orbit, view cube,
window placement, controls and measured readouts. It never advances physics.

The host supplies the usual hwc/1 hello plus `controls`, an ordered list of
`{name,joint,min,max,unit}` for driven scalar joints, and frames with `actual`
and `target` arrays in that same order, plus power, paused, k and t. Units are
mm and rad. The page sends named joint targets so passive viewer joints need no
commands. The host owns validation, mapping and dynamics. These extra fields
are specific to this page, not requirements for existing hwc/1 clients.
For a custom operator import `viewCube(v, orbit)` from `hwc/operator/viewcube.js`
and use `hwc/look/viewcube.css`. Camera and keyboard handlers are disposed
with the returned handle's dispose method.
