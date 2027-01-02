"""The shared routines on a machine of two axes: compile, save, read back, and what is refused."""

import threading

import pytest

from hwc.serve.routines import compile as compiling
from hwc.serve.routines import model, registry, store
from hwc.serve.routines.generators import Axis, catalogue, standard
from hwc.serve.routines.rows import rows

AXES = (
    Axis("pan", "deg", 3600.0, 20.0, 180.0),
    Axis("tilt", "deg", 3600.0, 10.0, 180.0),
)
NAMES = ("pan", "tilt")
GENS = standard(AXES)
KIND = model.Kind(NAMES, "test.routine/1", lambda stamp: None)


@pytest.mark.parametrize("gen", sorted(GENS))
def test_every_generator_makes_a_table_of_the_machines_axes(gen):
    made = compiling.compile_routine(GENS, NAMES, gen, {})
    assert made.routine.samples.shape[1] == 2 and not made.routine.samples[0].any()
    assert made.routine.samples.any()


def test_the_catalogue_offers_the_machines_axes():
    said = {g["name"]: g["params"] for g in catalogue(GENS)}
    assert said["waves" if "waves" in said else "wave"][0]["default"] == [20.0, 10.0]
    assert [c["key"] for c in said["waypoints"][0]["columns"]][:2] == ["pan", "tilt"]


def test_a_saved_routine_reads_back_and_a_wrong_width_is_refused(tmp_path):
    shelf = store.Shelf(tmp_path, KIND)
    made = compiling.compile_routine(GENS, NAMES, "wave", {"secs": 4, "ramp": 1})
    doc = shelf.save("a", made.routine, made.recipe, {"v": 1})
    assert (
        shelf.load("a")[1].id == made.routine.id
        and shelf.listing()[0]["id"] == doc["id"]
    )
    with pytest.raises(model.RoutineError):
        store.Shelf(
            tmp_path, model.Kind(("x",), "test.routine/1", KIND.stamp_problem)
        ).load("a")
    shelf.delete("a")
    assert shelf.listing() == []


def test_a_page_compiles_saves_and_lists(tmp_path):
    told, answered = [], threading.Event()
    shelf = store.Shelf(tmp_path, KIND)

    def out(msg):
        told.append(msg)
        if msg["action"] == "compiled":
            answered.set()

    def build(gen, params, progress):
        made = compiling.compile_routine(GENS, NAMES, gen, params)
        return registry.Built(made.routine, made.recipe, made.roundtrip, {"v": 1})

    desk = registry.Registry(
        registry.Desk(out, lambda: shelf, build, lambda b: {"check": {}}, shelf.listing)
    )
    desk.verb(
        "p", {"action": "compile", "gen": "sweep", "params": {"secs": 4, "ramp": 1}}
    )
    assert answered.wait(20)
    desk.verb("p", {"action": "save", "name": "s", "compiled": told[-1]["data"]["id"]})
    desk.verb("p", {"action": "list"})
    assert [r["name"] for r in told[-1]["data"]["routines"]] == ["s"]


def test_the_rows_name_the_generators():
    assert [r.action for r in rows(", ".join(GENS))] == [
        "compile",
        "get",
        "list",
        "save",
        "delete",
    ]
