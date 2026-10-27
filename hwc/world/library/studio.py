"""A bare studio floor: the default look for a machine with no scenery (matte light tiles, a soft key and a cool fill)."""

from __future__ import annotations

SCENE = dict(
    floor=("studio", 10, 0.05, 20),  # a 20 m floor of 1 m tiles
    sky=((0.82, 0.86, 0.92), (0.96, 0.95, 0.93)),
    materials={"m_ball": (0.9, 0.42, 0.12, 1)},
    textures=[],
    props=[("ball", "sphere", (0.16, 0.0, 0.03), (0.03,), (0, 0, 0), "m_ball", True, {"mass": 0.03, "rolling": 0.0012})],
    lights=[
        dict(dir=(-0.4, 0.3, -1), pos=(1.2, -1, 3), diffuse=(0.95, 0.9, 0.82), specular=(0.35, 0.32, 0.28), shadow=True),
        dict(dir=(0.6, -0.5, -0.6), pos=(-1, 2, 1.5), diffuse=(0.28, 0.32, 0.42), specular=(0.08, 0.08, 0.1), shadow=False),
    ],
)
