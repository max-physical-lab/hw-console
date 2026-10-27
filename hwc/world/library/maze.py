"""Two walls with doors on a light floor: a room-scale test of route planning (start at the origin, the exit disc 2.6 m ahead)."""

from __future__ import annotations

from . import props as P

SCENE = dict(
    floor=("studio", 8, 0.05, 16),
    sky=((0.82, 0.86, 0.92), (0.96, 0.95, 0.93)),
    materials={"m_wall": (0.88, 0.62, 0.38, 1), "m_exit": (0.3, 0.7, 0.4, 1), "m_ball": (0.92, 0.3, 0.25, 1)},
    textures=[],
    props=[("ball", "sphere", (-0.3, 0.0, 0.03), (0.03,), (0, 0, 0), "m_ball", True, {"mass": 0.03, "rolling": 0.0012}),
           ("exit", "cylinder", (2.6, 0.0, 0.001), (0.2, 0.001), (0, 0, 0), "m_exit", False)]
    # wall 1 at x = 0.8: its door is y 0.35 .. 0.80; wall 2 at x = 1.8: its door is y -0.55 .. 0.05
    + P.wall("w1a", 0.8, -0.325, 1.35, 0.12, 90, "m_wall")
    + P.wall("w1b", 0.8, 0.95, 0.3, 0.12, 90, "m_wall")
    + P.wall("w2a", 1.8, 0.575, 1.05, 0.12, 90, "m_wall")
    + P.wall("w2b", 1.8, -0.775, 0.45, 0.12, 90, "m_wall"),
    lights=[
        dict(dir=(-0.4, 0.3, -1), pos=(1.2, -1, 3), diffuse=(0.95, 0.9, 0.82), specular=(0.35, 0.32, 0.28), shadow=True),
        dict(dir=(0.6, -0.5, -0.6), pos=(-1, 2, 1.5), diffuse=(0.28, 0.32, 0.42), specular=(0.08, 0.08, 0.1), shadow=False),
    ],
)
