"""hwc.serve.runs: a hub hands on another hub's recorded runs and their documents (`?hub=NAME`), and says which one did not answer."""

import asyncio
import json

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from hwc import runs
from hwc.serve import runs as served


def test_a_hub_hands_on_another_hubs_runs(tmp_path, monkeypatch):
    async def run() -> None:
        async def catalogue(_request: web.Request) -> web.Response:
            return web.json_response({"kind": "real", "runs": [{"name": "b"}]})

        async def document(request: web.Request) -> web.Response:
            return web.json_response({"of": request.match_info["name"], "hub": request.query.get("hub")})

        other = web.Application()
        other.router.add_get("/api/runs", catalogue)
        other.router.add_get("/runs/{name}", document)
        async with TestServer(other, host="127.0.0.1") as far:
            table = {"hosts": {"h": {"ip": "127.0.0.1"}}, "services": {
                "real": {"host": "h", "port": far.port, "page": "/c"}, "gone": {"host": "h", "port": 1, "page": "/c"}}}
            near = web.Application()
            files = runs.Folder(tmp_path)
            near.router.add_get("/api/runs", served.catalogue_handler("x.runs/1", "emu", lambda: [], ops=lambda: table))
            near.router.add_get("/runs/{name:.+}", served.files_handler(lambda: files, lambda: [], ops=lambda: table))
            async with TestClient(TestServer(near)) as client:
                async def asked(url: str) -> tuple[int, str]:
                    r = await client.get(url)
                    return r.status, await r.text()

                assert json.loads((await asked("/api/runs"))[1]) == {"schema": "x.runs/1", "kind": "emu", "runs": []}
                assert json.loads((await asked("/api/runs?hub=real"))[1]) == {"kind": "real", "runs": [{"name": "b"}]}
                assert json.loads((await asked("/runs/b.json?hub=real"))[1]) == {"of": "b.json", "hub": None}
                status, said = await asked("/api/runs?hub=gone")
                assert status == 502 and "gone did not answer" in said
                assert (await asked("/api/runs?hub=nowhere"))[0] == 404
                assert (await asked("/runs/..%2Fb.json?hub=real"))[0] == 404

                async def never(_request: web.Request) -> web.Response:
                    await asyncio.sleep(30)
                    return web.Response()

                slow = web.Application()
                slow.router.add_get("/api/runs", never)
                monkeypatch.setattr(served.hubs, "TIMEOUT_S", 0.2)
                async with TestServer(slow, host="127.0.0.1") as stuck:
                    table["services"]["real"]["port"] = stuck.port
                    status, said = await asked("/api/runs?hub=real")
                    assert status == 502 and "real did not answer" in said

    asyncio.run(run())
