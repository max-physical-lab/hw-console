"""Operator bar messages reach the live server session."""
import asyncio
import json

from aiohttp.test_utils import TestClient, TestServer
from hwc import wire
from tests.test_serve_app import serving, msg, ofType, toy

def test_operator_bar_commands_reach_live_session(biped):
    import subprocess
    from pathlib import Path

    script = Path(__file__).with_name("operator_commands.mjs")
    commands = json.loads(subprocess.check_output(["node", str(script)], text=True))
    assert commands == [
        {"type": "pause", "on": True}, {"type": "pause", "on": False},
        {"type": "power", "action": "release"}, {"type": "power", "action": "enable"},
    ]
    app, _ = serving(biped)

    async def go():
        async with TestClient(TestServer(app)) as c:
            ws = await c.ws_connect("/ws")
            await msg(ws, ofType("hello"))
            for command in commands:
                assert not wire.validate("wire", command, command["type"])
                await ws.send_json(command)
                if command["type"] == "pause":
                    expected = command["on"]
                    await msg(ws, lambda m, expected=expected: m["type"] == "frame" and m["paused"] == expected)
                else:
                    for _ in range(100):
                        if toy(app).power == ("off" if command["action"] == "release" else "on"):
                            break
                        await asyncio.sleep(.01)
                    assert toy(app).power == ("off" if command["action"] == "release" else "on")
            await ws.close()
    asyncio.run(go())
