"""A wooden desk top: oak planks, a rug, books, blocks, a ball, a ramp, a potted plant and a lamp (scale: a 25 cm robot)."""

from __future__ import annotations

SCENE = dict(
    floor=("oak", 6, 0.12, 28),
    sky=((0.58, 0.72, 0.92), (1.0, 0.88, 0.76)),
    materials={
        "m_red": (0.72, 0.2, 0.2, 1),
        "m_teal": (0.2, 0.55, 0.55, 1),
        "m_mustard": (0.9, 0.66, 0.2, 1),
        "m_green": (0.28, 0.55, 0.3, 1),
        "m_lamp": (1, 0.86, 0.6, 1),
        "m_white": (0.93, 0.93, 0.9, 1),
        "m_blue": (0.35, 0.5, 0.85, 1),
    },
    textures=["rug", "terracotta"],
    props=[
        # (name, type, pos, size (half extents | radius, half-height), euler deg, material, collides)
        ("rug", "cylinder", (0.85, 0.1, 0.002), (0.42, 0.002), (0, 0, 0), "tex:rug", True),
        ("book1", "box", (1.55, -0.3, 0.006), (0.10, 0.13, 0.006), (0, 0, 8), "m_red", True),
        ("book2", "box", (1.57, -0.29, 0.018), (0.085, 0.11, 0.006), (0, 0, -6), "m_teal", True),
        ("book3", "box", (1.45, 0.5, 0.005), (0.09, 0.12, 0.005), (0, 0, -10), "m_mustard", True),
        ("ramp", "box", (2.1, 0, 0.012), (0.3, 0.2, 0.004), (0, -5, 0), "m_white", True),
        ("block_a", "box", (0.55, 0.5, 0.02), (0.02, 0.02, 0.02), (0, 0, 20), "m_blue", True),
        ("block_b", "box", (0.6, 0.55, 0.02), (0.02, 0.02, 0.02), (0, 0, -25), "m_mustard", True),
        ("ball", "sphere", (1.0, -0.7, 0.03), (0.03,), (0, 0, 0), "m_red", True),
        ("pot", "cylinder", (2.5, 0.8, 0.07), (0.08, 0.07), (0, 0, 0), "tex:terracotta", False),
        ("leaf1", "sphere", (2.5, 0.8, 0.2), (0.11,), (0, 0, 0), "m_green", False),
        ("leaf2", "sphere", (2.45, 0.74, 0.3), (0.08,), (0, 0, 0), "m_green", False),
        ("lamp_base", "cylinder", (-0.3, 1.1, 0.01), (0.1, 0.01), (0, 0, 0), "m_white", False),
        ("lamp_pole", "cylinder", (-0.3, 1.1, 0.3), (0.012, 0.3), (0, 0, 0), "m_white", False),
        ("lamp_bulb", "sphere", (-0.3, 1.1, 0.62), (0.07,), (0, 0, 0), "m_lamp", False),
    ],
    lights=[
        dict(dir=(-0.5, 0.35, -1), pos=(1.5, -1, 3), diffuse=(1.0, 0.9, 0.72), specular=(0.5, 0.45, 0.35), shadow=True),
        dict(dir=(0.6, -0.5, -0.6), pos=(-1, 2, 1.5), diffuse=(0.25, 0.3, 0.45), specular=(0.1, 0.1, 0.15), shadow=False),
    ],
)
