"""An obstacle course on a wood floor: a slalom, speed bumps, a 6 degree ramp, a low fence and a ball (the walk policy's playground)."""

from __future__ import annotations

from . import props as P

SCENE = dict(
    floor=("wood2", 8, 0.06, 20),
    sky=((0.6, 0.74, 0.92), (1.0, 0.9, 0.78)),
    materials={"m_cone": (0.95, 0.45, 0.1, 1), "m_bump": (0.25, 0.25, 0.28, 1), "m_ramp": (0.85, 0.85, 0.8, 1), "m_fence": (0.35, 0.55, 0.75, 1), "m_ball": (0.92, 0.3, 0.25, 1)},
    textures=["wood2"],
    props=[("ball", "sphere", (0.16, 0.0, 0.03), (0.03,), (0, 0, 0), "m_ball", True, {"mass": 0.03, "rolling": 0.0012})]
    + P.pylons("cone", [(0.5, 0.0), (0.9, 0.18), (1.3, -0.18), (1.7, 0.18), (2.1, -0.18)], "m_cone")
    + P.bumps("bump", 2.6, 0.0, 3, 0.2, 0.6, 0.008, "m_bump")
    + P.ramp("ramp", 3.6, 0.0, 0.7, 0.5, 6.0, "m_ramp")
    + P.wall("fence", 1.1, 0.7, 1.4, 0.05, 0, "m_fence"),
    lights=[
        dict(dir=(-0.4, 0.3, -1), pos=(1.5, -1, 3), diffuse=(1.0, 0.92, 0.78), specular=(0.45, 0.4, 0.3), shadow=True),
        dict(dir=(0.6, -0.5, -0.6), pos=(-1, 2, 1.5), diffuse=(0.26, 0.3, 0.42), specular=(0.08, 0.08, 0.12), shadow=False),
    ],
)
