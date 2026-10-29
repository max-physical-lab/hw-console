"""A lawn: stepping stones, a plank bridge and ramp, a pond, a tree and flowers."""

from __future__ import annotations

_FLOWER = [(f"flower{i}", 0.7 + 0.35 * i, -0.45 - 0.05 * (i % 2)) for i in range(6)]

SCENE = dict(
    floor=("grass", 10, 0.0, 100),
    sky=((0.5, 0.7, 0.95), (1.0, 0.82, 0.62)),
    materials={
        "m_water": (0.25, 0.55, 0.75, 0.8),
        "m_wood": (0.55, 0.38, 0.22, 1),
        "m_trunk": (0.38, 0.26, 0.18, 1),
        "m_leaf": (0.3, 0.58, 0.3, 1),
        "m_pink": (0.95, 0.55, 0.7, 1),
        "m_yellow": (1, 0.85, 0.3, 1),
    },
    textures=["stone", "wood2"],
    props=[("pond", "cylinder", (1.3, 0.9, 0.001), (0.55, 0.001), (0, 0, 0), "m_water", False)]
    + [
        (
            f"stone{i}",
            "cylinder",
            (0.35 + 0.22 * i, 0.04 * (-1) ** i, 0.005 + 0.002 * (i % 3)),
            (0.06, 0.005 + 0.002 * (i % 3)),
            (0, 0, 0),
            "tex:stone",
            True,
        )
        for i in range(7)
    ]
    + [
        ("plank", "box", (2.2, 0, 0.008), (0.35, 0.12, 0.008), (0, 0, 0), "tex:wood2", True),
        ("plank_ramp", "box", (1.8, 0, 0.004), (0.12, 0.12, 0.004), (0, -4, 0), "tex:wood2", True),
        ("trunk", "cylinder", (3.0, -1.2, 0.5), (0.1, 0.5), (0, 0, 0), "m_trunk", False),
        ("crown", "sphere", (3.0, -1.2, 1.1), (0.45,), (0, 0, 0), "m_leaf", False),
    ]
    + [(n, "sphere", (x, y, 0.045), (0.02,), (0, 0, 0), ["m_pink", "m_yellow"][i % 2], False) for i, (n, x, y) in enumerate(_FLOWER)]
    + [(f"stem{i}", "cylinder", (x, y, 0.02), (0.002, 0.02), (0, 0, 0), "m_leaf", False) for i, (_, x, y) in enumerate(_FLOWER)],
    lights=[
        dict(dir=(-0.4, -0.25, -0.55), pos=(2, 1.5, 3), diffuse=(1.0, 0.82, 0.6), specular=(0.6, 0.5, 0.4), shadow=True),
        dict(dir=(0.5, 0.4, -0.5), pos=(-2, -2, 2), diffuse=(0.3, 0.38, 0.55), specular=(0.1, 0.12, 0.2), shadow=False),
    ],
)
