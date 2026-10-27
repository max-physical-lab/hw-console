"""A small football pitch for a kicking robot: striped turf, a goal 1.1 m ahead (posts, bar, back net as decor), a ball on the spot."""

from __future__ import annotations

_POST = "m_post"
SCENE = dict(
    floor=("pitch", 8, 0.02, 4),  # a 16 m turf of 4 m fields
    sky=((0.55, 0.74, 0.95), (0.98, 0.92, 0.82)),
    materials={_POST: (0.96, 0.96, 0.94, 1), "m_net": (0.9, 0.92, 0.95, 0.35), "m_ball": (0.95, 0.95, 0.92, 1)},
    textures=[],
    props=[
        ("ball", "sphere", (0.16, 0.0, 0.03), (0.03,), (0, 0, 0), "m_ball", True, {"mass": 0.03, "solref": "0.02 4", "rolling": 0.0012}),
        ("post_l", "cylinder", (1.1, 0.35, 0.16), (0.012, 0.16), (0, 0, 0), _POST, True),
        ("post_r", "cylinder", (1.1, -0.35, 0.16), (0.012, 0.16), (0, 0, 0), _POST, True),
        ("crossbar", "cylinder", (1.1, 0.0, 0.32), (0.012, 0.35), (90, 0, 0), _POST, False),
        ("net_back", "box", (1.35, 0.0, 0.16), (0.004, 0.35, 0.16), (0, 0, 0), "m_net", True, {"solref": "0.02 4"}),
        ("net_l", "box", (1.225, 0.35, 0.16), (0.125, 0.004, 0.16), (0, 0, 0), "m_net", False),
        ("net_r", "box", (1.225, -0.35, 0.16), (0.125, 0.004, 0.16), (0, 0, 0), "m_net", False),
    ],
    lights=[
        dict(dir=(-0.45, 0.2, -1), pos=(1.5, -1, 3), diffuse=(1.0, 0.95, 0.85), specular=(0.4, 0.4, 0.35), shadow=True),
        dict(dir=(0.6, -0.4, -0.6), pos=(-1, 2, 1.5), diffuse=(0.28, 0.33, 0.48), specular=(0.08, 0.09, 0.12), shadow=False),
    ],
)
