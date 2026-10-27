"""A library scene -> a complete scene MJCF that includes the consumer's robot file.

    write_scene("desk", "duck.xml", "models/x/scene_desk.xml")   # also writes the scene's textures to models/x/tex/

Scene fields: floor=(texture, half size m, reflectance, texrepeat), sky=(top rgb, bottom rgb), materials={name: rgba},
textures=[names of extra textures, used as material "tex:<name>"], props=[(name, box|cylinder|sphere, pos, size, euler deg, material, collides[, opts])],
opts: {"mass": kg} makes the prop a free body (a ball to kick, a block to push): a body "<name>" with a free joint "<name>_free", colliding;
{"solref": "t d"} on a prop sets its contact softness (a damping ratio d > 1 takes the bounce out: a ball that stays in a net);
{"rolling": mu} gives a prop rolling resistance (condim 6, rolling friction mu in m: a ball stops by itself, decel ~ mu*g/r).
lights=[{dir, pos, diffuse, specular, shadow}]. Physics: floor and colliding props take `friction` (default 0.8 0.01 0.001); the rest is decor (no contact).
"""

from __future__ import annotations

import pathlib

import numpy as np

from hwc.world import textures
from hwc.world.library import SCENES

FRICTION = "0.8 0.01 0.001"  # the floor and the colliding props; a project whose physics was trained on another passes its own


def _f(values) -> str:
    return " ".join(str(v) for v in values)


def scene_names() -> list[str]:
    return list(SCENES)


def _scene(name: str) -> dict:
    if name not in SCENES:
        raise KeyError(f"unknown scene {name!r}; hwc.world has {sorted(SCENES)}")
    return SCENES[name]


def needed_textures(name: str) -> set[str]:
    sc = _scene(name)
    return {sc["floor"][0], *sc["textures"]}


def _parts(sc: dict, friction: str) -> tuple[str, str]:
    floor, size, refl, rep = sc["floor"]
    top, bot = sc["sky"]
    asset = [
        f'<texture name="sky" type="skybox" builtin="gradient" rgb1="{_f(top)}" rgb2="{_f(bot)}" width="128" height="128"/>',
        f'<texture name="t_floor" type="2d" file="{floor}.png"/>',
        f'<material name="floor" texture="t_floor" texrepeat="{rep} {rep}" texuniform="false" reflectance="{refl}" specular="0.2" shininess="0.3"/>',
    ]
    for t in sc["textures"]:
        asset += [
            f'<texture name="t_{t}" type="2d" file="{t}.png"/>',
            f'<material name="tex_{t}" texture="t_{t}" texrepeat="1 1" specular="0.15" shininess="0.2"/>',
        ]
    asset += [f'<material name="{m}" rgba="{_f(c)}" specular="0.3" shininess="0.4"/>' for m, c in sc["materials"].items()]
    world = [f'<geom name="floor" type="plane" size="{size} {size} 0.1" material="floor" contype="1" conaffinity="1" friction="{friction}"/>']
    for L in sc["lights"]:
        world.append(
            f'<light directional="true" castshadow="{str(L["shadow"]).lower()}" pos="{_f(L["pos"])}" dir="{_f(L["dir"])}" '
            f'diffuse="{_f(L["diffuse"])}" specular="{_f(L["specular"])}"/>'
        )
    for name, typ, pos, size_, eul, mat, collide, *opts in sc["props"]:
        mat = "tex_" + mat[4:] if mat.startswith("tex:") else mat
        contact = f'contype="1" conaffinity="1" friction="{friction}"' if collide else 'contype="0" conaffinity="0"'
        geom = f'type="{typ}" size="{_f(size_)}" material="{mat}" {contact}'
        o = opts[0] if opts else {}
        mass = o.get("mass")
        geom += f' solref="{o["solref"]}"' if "solref" in o else ""
        if "rolling" in o:
            a, b, _ = (friction.split() + ["0", "0", "0"])[:3]
            geom = geom.replace(f'friction="{friction}"', f'friction="{a} {b} {o["rolling"]}" condim="6"')
        if mass:  # a free body: the pose is the body's, the geom sits at its origin
            world.append(
                f'<body name="{name}" pos="{_f(pos)}" euler="{_f(np.radians(e) for e in eul)}"><freejoint name="{name}_free"/>'
                f'<geom name="{name}" {geom} mass="{mass}"/></body>'
            )
        else:
            world.append(f'<geom name="{name}" pos="{_f(pos)}" euler="{_f(np.radians(e) for e in eul)}" {geom}/>')
    return "\n    ".join(asset), "\n    ".join(world)


def scene_xml(name: str, robot_file: str, texturedir: str = "tex", friction: str = FRICTION) -> str:
    sc = _scene(name)
    asset, world = _parts(sc, friction)
    top, bot = sc["sky"]
    fog = " ".join(f"{(a + b) / 2:.2f}" for a, b in zip(top, bot, strict=True)) + " 1"
    return f"""<mujoco model="hwc world {name}">
  <compiler texturedir="{texturedir}"/>
  <include file="{robot_file}"/>
  <statistic center="0 0 0.1" extent="0.5"/>
  <visual>
    <headlight diffuse="0.35 0.35 0.35" ambient="0.35 0.35 0.38" specular="0 0 0"/>
    <quality shadowsize="8192"/>
    <map fogstart="2" fogend="9"/>
    <rgba fog="{fog}"/>
  </visual>
  <asset>
    {asset}
  </asset>
  <worldbody>
    {world}
  </worldbody>
</mujoco>
"""


def write_scene(name: str, robot_file: str, out: str | pathlib.Path, friction: str = FRICTION) -> pathlib.Path:
    """Write `out` (the scene MJCF) and the textures it needs to `<out dir>/tex/`; robot_file is relative to `out`."""
    out = pathlib.Path(out)
    textures.write(needed_textures(name), out.parent / "tex")
    out.write_text(scene_xml(name, robot_file, friction=friction))
    return out
