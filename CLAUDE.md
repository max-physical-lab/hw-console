# hw-console (`hwc`) — Agent 守則

> `AGENTS.md` → 本檔（symlink）。細節在 [`README.md`](README.md)；契約本體是 `hwc/schema/*.schema.json`。

## 身分

多個 MuJoCo 機器人共用的一套工具：契約（hwc.json、robot.json、wire、run）、檢查器、CLI、importer（`hwc build`）、viewer／FK、serve、run／replay、gates（tol／parity／stamp／mj）。**是工具箱，不是框架**：沒有 generator、scaffolding、plug-in discovery、base class registry。拿不定主意就取小的。

使用者：stewart-platform-2-0（研究專案，`~/project/max-physical-lab/stewart-platform-2-0`）、duck-sim（Microduck，`~/project/max-physical-lab/duck-sim`）。機器人資產（MJCF、mesh、hwc.json、home 檔）一律放在**消費者**的 repo，hw-console 只有 `tests/fixtures/` 的玩具機器人。

## 鐵律

1. **Python 一律 `uv run`／`uv add`**，禁用 `python`/`python3`；Node 只跑 ESM 測試、tsc、靜態檔。
2. **每個 .py/.js/.mjs ≤ 300 行**（`tests/test_repo_rules.py` 強制），超過就拆模組。
3. **耗時操作背景跑**（> ~10 s）。
4. **每次 commit 立刻 `git push`**。推之前跑：`npm run lint`（ruff + tsc + basedpyright）、`uv run pytest`、`node --test tests/*.test.mjs`，全綠才推。
5. **hwc/1 契約已凍結**：`hwc/schema/*.schema.json` 只能**加法**（新的選填欄位／新的 well-known type）；改名、刪欄、改單位、收緊 = hwc/2，要兩個消費者一起遷。改 schema 時同步改 `hwc/wire.py`／`robot.py` 與 golden（`HWC_UPDATE=1 uv run pytest`，看 diff 才 commit）。
6. **單位**：wire 與 robot.json 是 mm／rad／s，四元數 `[w,x,y,z]`；物理端留 SI；轉換只在 `hwc.wire` 與 `hwc build`。
7. **agent 頁唯讀**（`hwc/web/agent.js` 與它共用的模組）：不加按鈕、滑桿、OrbitControls、事件處理器；**頁面不跑 IK**，只依主機送來的關節向量組 FK；操作 UI 只放在 operator／replay 頁。`tests/test_repo_rules.py` 掃它。
8. **生成物不准手改**：`<assets>/`（robot.json、model.glb、catalog.json）只由 `hwc build` 寫；golden 只由 `HWC_UPDATE=1` 寫。
9. **hwc 內不出現特定機器人的詞**（stewart／crank(s)／plate／plate_top／leg_／leg<數字>），repo-rule 測試掃；**pyproject 在 main 不准有 path source**（消費者以 git rev 釘 hwc，lane 機器抓不到 `../hw-console`）。
10. **錯誤訊息是介面**：每個檢查錯誤必須指出欄位（`kin.bodies[3].parent`）、實際值、與一個修法範例；回傳 `Problem(where, message, fix)`，不丟裸 assert／KeyError 給使用者。
11. **數據說話**：閘門是數值（容差、餘量、雜湊），結論附量測值；不確定就說不確定。
12. repo 是公開的（組織 max-physical-lab，2026-12-02）：消費者的 CI 與 lane 機器以 git rev 安裝免憑證；不放個人基礎設施識別（VPC、帳號 ID）。

> `tests/` 刻意沒有 `__init__.py`（`test_tests_is_a_namespace_package`）：消費者以 path source editable 安裝 hwc 時，repo 根會進 sys.path，regular package 的 `tests` 會蓋掉消費者自己的 namespace `tests`。

## 指令

| 指令 | 用途 |
|---|---|
| `uv run hwc check [DIR] [--json] [--hello F --frame F]` | 驗 hwc.json、MJCF 場景、home 檔、specs、已建資產；可選驗 wire 訊息檔 |
| `uv run hwc build [DIR] [--json] [--no-verify]` | MJCF 場景 → `<assets>/{robot.json, model.glb, catalog.json, provenance.json}`；預設跑 FK 閘門（對 MuJoCo，1e-6 m） |
| `uv run hwc status [DIR] [--json]` | id、base、scenes、資產 missing/fresh/stale/invalid、雜湊 |
| `uv run hwc run RUN.json… [--robot robot.json] [--json]` | 驗 `hwc.run/1` 錄製檔（加 `--robot` 另驗 id／hash／scene／關節數／base 種類） |
| `uv run hwc ops check [FILE]`／`url\|port\|bind SERVICE`／`ssh HOST`／`state`／`table`／`gate SERVICE [--url U] [--force-human REASON]` | 驗 `deploy/ops.json`（`hwc.ops/1`）／問端點與 state 路徑／問部署閘（退出碼 0 通過、2 拒絕）（檔：`--file`、`$HWC_OPS_FILE`、否則由 cwd 向上找 `deploy/ops.json`） |
| `uv run hwc ops deploy\|install\|backup\|prune\|harvest\|host\|crash …` | 執行 `hwc/ops/sh/` 的運維 shell 工具（`os.execve`，帶 `HWC_OPS_FILE`／`HWC_OPS_SH`；專案的 `deploy/*.sh` 只是接到這裡的薄殼；`hwc path ops` 印工具目錄） |
| `uv run hwc schema robot\|wire\|run` | 印 schema |
| `uv run hwc parity record -o a.json [--arg k=v]`／`parity diff a.json b.json [--json]` | 跑 hwc.json `parity.traj`，存 `{key: sha256}`；diff 非零退出並點名第一個不同的 key（config 不同只警告） |
| `npm run lint` | ruff + tsc + basedpyright |
| `uv run pytest`／`node --test tests/*.test.mjs` | Python／Node 測試 |

## 檔案地圖

`hwc/project.py` hwc.json 載入與手寫驗證 · `hwc/schemas.py` schema 載入、`Problem` · `hwc/robot.py` robot.json 雜湊與交叉檢查 · `hwc/wire.py` hello／frame 編碼與 `check` · `hwc/mjmodel.py` 讀 MJCF 結構 · `hwc/build.py` importer 主流程、`mjscene.py`（geom → 世界座標網格）、`mjkin.py`（關節/本體/基座 → robot.json）、`materials.py`（MJCF 材質 → PBR）、`tessellate.py`（基本幾何）、`glb.py`（確定性 GLB/PNG 寫入）、`kin.py`（參考 FK，不含 mujoco）、`fkgate.py`（讀回 glb+robot.json 對 mujoco 的閘門）；import mujoco 的只有 mjmodel／mjscene／mjkin／materials／build／fkgate · `hwc/check.py`、`home.py`、`source.py` · `hwc/cli.py` · `hwc/tol.py`（tol.json：`agree` = \|a−b\| ≤ max(rel·\|b\|, floor)）· `hwc/parity.py` · `hwc/stamp.py`（`stamp(inputs, code_roots)` = 輸入內容 + AST import closure + hwc 套件自身雜湊；`check(path, expected)` 比產物的 `"stamp"`）· `hwc/mj.py`（`Scene`：wire 順序 qpos/qvel 位址、free base 讀值、`frame()`、`snapshot/restore`） · `tests/fixtures/{arm2,biped_lite}` 玩具機器人 · `tests/fixtures/zoo` 特徵動物園（degree＋eulerseq zyx、ref、slide、傾斜軸、childclass、貼圖、雙場景）· `tests/toy_robot.py` 舊測試用的 robot.json 產生器（**不是**importer，真用途走 `hwc build`；`tests/builder.py` 用真 importer 建 fixture）· `tests/golden/` 凍結的 wire／robot 範例，node 測試用 ajv 驗同一份 schema。`hwc/serve/`：`__init__` 只有 `WEB` 與惰性的 `mount`（不 import aiohttp：spawn 的 worker 只要 `qos` 時不付 ~250 ms／~25 MB；實作在 `static.py`）、`app.py` ws 伺服骨架（`make_app(Config(build=…))`＋`run_app(app, …)`＝帶 `Config.shutdown` 的 `web.run_app`、`Hub` 持有頁面與 `Session` Protocol：hello/command/gate/thread/still/fatal/start/stop；心跳、BACKLOG 跳幀、`to` 路由、lease）、`policy.py`（`Policy`：urgent/coalesced/drives/free/pausing 的指令表，`HWC` 為 hwc/1 預設）、`inbox/lease/gate/access/gzipped/qos/progress/warming`（allow-list 與 env 由呼叫端傳入，hwc 預設 `HWC_ALLOW`）；`tests/toy_session.py` 是最小 Session 參考實作 · `hwc/ops/`（運維工具箱，`py.typed`＋strict，只 stdlib＋psutil、不 import mujoco/aiohttp/numpy/jsonschema，`tests/test_ops_imports.py` 驗：`config.py` `hwc.ops/1` 驗證器與 `find_ops`/`find_root`/`load_ops`（單一聲明檔 `deploy/ops.json`；`accept=` 讀舊 schema 的最小表）、`endpoints.py` 端點與 `state_dir` 查詢（純函式，吃載入後的 ops dict）、`durable.py` 原子寫檔、`proc.py` 行程群組、`owner.py` 單一擁有者裝置便條 `Note(name, thing, run_dir, repo_root)`、`jsonlog.py` 結構化日誌、`deploygate.py` 部署閘（`verdict`／`fetch`／`label_state`／`main(argv, ops, extra_rules)`：內建 sim／real 規則，消費者以 `extra_rules` 加自己的；只 stdlib）、`preflight.py` `--check` 執行器（`run(checks, facts)`＋積木 `imports`／`writable`／`table`；檢查掛成 `fn(facts)->[problem]`，崩潰＝一行問題）、`ops_cli.py` `hwc ops check|url|port|bind|ssh|state|table|gate`＋`<tool>` 轉 exec 下列 shell 工具；`sh/`：`ops-lib.sh`（表讀取、`hwc_env KEY`＝`HWC_<KEY>` 否則 `<PREFIX>_<KEY>`、`ops_service_env`）· `plat.sh`（機器事實、`plat_machine` 由表的 `hosts.ip`）· `lockf.sh` · `remote-lib.sh`（`felix`／`oscar` 類遠端執行詞彙的底層，來自表的 `hosts`）· `deploy.sh`（暫存 worktree → 資產／檢查 → 切 symlink → 探測 → 回滾；`not_ahead_of`／`post_deploy`／`deploy.gated|check_cmd|legacy`）· `harvest-assets.sh` · `prune-deploys.sh` · `install.sh`（launchd 單元，專案步驟在 `deploy/hooks/install.sh`）· `backup.sh`（`backup.dest|log_max_mb|archive`）· `service-host.sh`（服務包裝，專案的啟動參數在 `deploy/hooks/launch.sh`、環境在 `env.sh`）· `crashreport.sh`；每個都 ≤300 行並受 repo-rule 掃機器人詞）· `hwc/serve/deployinfo.py`（`GET /api/deploy`：`handler(root, state_dir, extra_facts=, live_status=, schema=)`、唯一的 `energized` 述詞）· `hwc/serve/hubs.py`（`GET /api/hubs`：`table(ops)`／`siblings(ops, port)`／`hubs`／`handler(load)`，吃載入後的 ops dict；import aiohttp）· `hwc/serve/lifecycle.py`（服務退出碼契約：0／128+N／75、`serve_with_signals`，aiohttp 呼叫時才 import）· `hwc/run.py`（`hwc.run/1`：`make` 組檔、`check(doc, robot)` 對 schema＋機器人交叉檢查、`read`／`write`（緊湊 JSON、NaN 拒收）、`write_index`：壞檔不擋整個 index，以 `invalid` 理由列出，原子寫入；舊格式檔拒收並說明重錄；`hwc run FILE… [--robot robot.json] [--json]`）· `hwc/web/replay/`（`page.js` `startReplay`：boot＋run 列表＋傳輸卡＋軌道相機，消費者以 setup／controls／ready／onLoad／onFrame 疊自己的層；`player.js` 通用內插 q／base／extra（非數字值自動 step、euler6 角度走最短路、q 不 wrap）；`run.js` 頁面端檢查（runProblem，kit 格式訊息）＋`runWarning`（robot_hash 不符只警告）· `list.js` index 形狀（listOf）· `time.js`（TIME_STEP、spanOf、nextUp））· `hwc/web/ui/`（ui kit：`dom` DOM 建構、`checkAttrs`、`ownAttrs`、`svgFrom`（圖示標記→SVG 節點，元素白名單，其餘按名拒收；每個 href 只准 `#id`、每個 url() 只准 `#id`、無 style、無反斜線）、JSON 讀寫 · `errors` 唯一錯誤格式（`fail`、`describe`）· `value` 數字控件的值路徑（`gridEnd` 格線上界、`roundFrom` 限制後的單步取整、`checkFn`）· `controls` 按鈕（`shape: 'pill'`＝.opt）/ 切換鈕 `toggle`（state: pressed｜checked｜expanded，aria-pressed/aria-checked/aria-expanded）（並再匯出 `number`、`slider`、`fields` 的 select/checkbox/textField）· `fields` 欄位與標籤（`labelOf`：字串＝外殼 label.field/label.check；`{ text, hidden: true }`＝裸控件，root 即 input/select、無外殼無空格，`number`/`textField`/`select`/`checkbox` 皆然）· `meter` 條（`.meter`，role=meter，tone）· `slider_check` 滑桿參數檢查（readout/format/valuetext/overflow/precision/attrs）· `number` 數字框 · `slider` 滑桿（readout number／output（format＋單位）／none、span、overflow；`scale.js` 的 logScale／mapOf；`slider_step.js` 格比位置粗時鍵盤的一步／持平（拖曳不用，取最近格點）；`slider_text.js` 讀數文字）· `seg` 分段選擇（`options` 或 `groups`、`refire`）· `status` 狀態行與進度列（role=status 只在 `{ live: true }`） · `format` 固定寬度數字（`round`、`sig`；`sig` 是唯一寫指數式的：≥1e21 與 <1e-6） · `table` 資料表（`head`、`rowHeadLabel`；有節點的格用 `cell().append`，不用 `set`）· `card` 卡片 · `lock` 鎖定與原標題（`lock(why)`；原因節點只在 owner 不可達或解鎖時釋放，分離的控件保留其節點；按鈕 aria-disabled，原因節點在控件外的隱藏容器 `[data-kit="reasons"]`、經 aria-describedby 指向；輸入框原生 disabled；`clickGuard` 是按鈕與 seg 選項共用的 click 守衛）· `busy` 忙碌態（`busy(node, text)` 寫 aria-busy 與標籤、釋放時還原、保留擁有者最後寫入；`busy_announce.js` 的 `busyAnnounce(node, text, name, outcome)` 是頁面唯一的開始/結束播報（FIFO 佇列、同一節點的待播訊息以最新狀態覆蓋（coalesce）、待播開始最多 `MAX_STARTS`=3 則（超出丟最舊的開始，結束不丟）、一次一則、先清後寫、結束只在開始真的播出過才播（`spoken`）、控件已移除不播開始；outcome：done/refused/timed out）；busy 本身不寫 aria-live；clickGuard 忙時吞點擊，只看控件自己的屬性）· `index` 匯出全部，改按鈕 title 只走它的 `retitle`）· `hwc/web/operator/camera.js`（OrbitControls、`centerBetweenDocks`、`frameIn`：操作頁與回放頁共用）· `hwc/web/{shared,look,agent.js}` 瀏覽器模組（`shared/kin/fk.js` 樹狀 FK、`rigv1.js` 舊 rig 轉接、`robot.js` 把 body 綁到 mesh、`boot.js`（回傳 `robotHash`，讀 `provenance.js`）、`look/stage.js` 含無盡地面）· `hwc/web/node-resolve.mjs` node 的 `hwc/` 解析 hook · `tests/test_web_fk.py` JS FK 對 MuJoCo、`tests/test_web_kin.py` JS FK 對 `hwc.kin`。`tests/web_reach.test.mjs`：es-module-lexer（3.0.5，釘死）走 import 圖，agent.js 與 shared/look 不達 ui/control/operator/replay；非字面動態 import 拒收（allow-list 只有 shared/simplify.js）。

## 路線

已完成：契約、viewer＋FK、importer、tol／parity／stamp／mj、serve、run／replay（P4）。未做：operator 頁的通用外殼（`link|playout|win/*` 等，設計備忘 D3，Microduck 要才做）、Stewart 的 stamp／closure 改用 hwc 的（設計備忘 phase 6，建議不排）。細節在 stewart-platform-2-0 的 hw-console 設計備忘。
