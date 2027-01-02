"""hwc.display.bake: the same model baked by the same code is copied from the cache, not baked again."""

from hwc import display


def test_the_second_bake_of_one_model_copies_the_first_and_another_model_bakes(tmp_path, monkeypatch):
    calls = []

    def node(args, **_):
        calls.append(args)
        for path in (args[3], args[5]):
            open(path, "w").write(f"baked {len(calls)}")
        return type("Done", (), {"returncode": 0, "stdout": '{"file": "x"}\n', "stderr": ""})()

    monkeypatch.setattr(display.subprocess, "run", node)
    monkeypatch.setenv("HWC_DISPLAY_CACHE", str(tmp_path / "cache"))
    model = tmp_path / "model.glb"
    for i, content in enumerate(("a", "a", "b")):
        model.write_text(content)
        made = display.bake(model, tmp_path / f"out{i}", tmp_path / f"preview{i}")
        assert made == [{"file": "x"}]
    assert len(calls) == 2
    assert (tmp_path / "out1").read_text() == (tmp_path / "preview1").read_text() == "baked 1"
    assert (tmp_path / "out2").read_text() == "baked 2"
