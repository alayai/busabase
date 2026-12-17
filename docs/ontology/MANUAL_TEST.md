# New Ontology 三方联调图文测试手册

**第一次打开，先做 [Case 1](#case1) 和 [Case 2](#case2)。** 只需浏览器，约 10 分钟。想直接测真实目录和文档如何一起建模，请先[启动隔离工作台](#sandbox)，再从 [Case 6](#case6) 开始。

图中橙色数字对应要看的位置，灰色遮罩隐藏凭据、地址或文件标识。输入值以正文为准。每步末尾的**下一站**告诉你去哪个系统、哪个页面看结果。

| 你想验证什么 | 按顺序执行 | 完成时应该看到 |
|---|---|---|
| 已有系统能否联通 | [Case 1 双来源](#case1) → [Case 2 问答](#case2) | `newdb` 有 2 个对象，WeKnora 可回读，独立演示正例 1 条、反例 0 条 |
| 练一遍完整流程，无需 AI 或外部令牌 | [隔离环境](#sandbox) → [Case 3 建模发布](#case3) → [Case 4 录入抽取](#case4) → [Case 5 批准回查](#case5) | 中文模型 v1，`M01 涉及 Q01` 有原文 |
| 从头接入三方 | [Case 6 目录和令牌](#case6) → [Case 7 测试文档](#case7) → [Case 8 连接登记](#case8) | 同一目标本体下的两张卡片均能读取 |
| 验证目录、文档和本机 AI | [Case 9 联合建模](#case9) → [Case 10 事实闭环](#case10) | 两个对象和外键，`Q01 涉及 M01` 可回查 |
| 检查规则持续更新 | [Case 11 原位修订](#case11) → [八项回归](#regression) | 描述由选填改为必填，v1、v2 均保留 |

[系统与启动](#environment) · [复核上次真实预览](#last-preview) · [排错](#trouble) · [填写验收记录](#record)

> **先看地址栏。** `15420` 是日常工作台，`15443` 是独立演示，`15446` 是你单独启动的隔离工作台。创建、导入、保存、发布及停用连接只在 `15446` 进行。`newdb` 只读取目录，`MyWiki01` 只浏览。测试文档请上传至专用测试库。

## 测试文件和截图怎么用

**版本说明**　2026-12-16 · Windows / Edge。已运行时先做 Case 1；端口连不上时先看[系统与启动](#environment)。外部 PostgreSQL 多源采购有[独立联调步骤](M12_EXTERNAL.md)。

- 在 VS Code 打开 `MANUAL_TEST.md`，按 `Ctrl+Shift+V` 预览。下载 ZIP 后先完整解压，保留 `manual-images` 和 `examples` 两个目录。单文件 HTML 自带截图。
- [中文模型](examples/quality-model.json) 和 [中文事实](examples/quality-facts.txt) 用于 Case 3～5。[规则 v1](examples/joint-material-v1.txt)、[取证原文](examples/joint-facts.txt) 和 [规则 v2](examples/joint-material-v2.txt) 用于 Case 7～11。两套用例的关系方向不同，请分开建本体。
- Case 1、2 是本机访问截图。Case 3～5 是隔离工作台实操。Case 6 的登录页来自本机，登录后示例由项目页面组件配合本地样例数据渲染。Case 7 的登录页来自本机，文档界面取自 WeKnora 项目使用说明。
- Case 8～11 的 New Ontology 截图来自隔离工作台，使用本地模拟的目录与文档接口，结构对照 `newdb`。AI 预览示意图取自既有验收，修订截图使用预置采纳记录。看图认按钮，验收时另存自己环境的结果。

<a id="route-a"></a>

<a id="case1"></a>

## Case 1　从第三方集成找到数据库和知识库

**起点**　[New Ontology → 测试本体 → 建模建议](http://127.0.0.1:15420/ontology?open=m70359606&discovery=1)　｜　**终点**　看到指定分块原文，不提交推理。

### 第 1 步　New Ontology → 顶部导航

记录顶部本体名称和当前版本。截图时为「测试本体 · v1 已发布」，现场可能已更新。点 ①「第三方集成」。若链接只打开本体库，请先选择你的双来源本体。

![图 01-00 · 从当前本体进入第三方集成](manual-images/01-00.png)

*图 01-00　从当前本体进入第三方集成*

**下一站**　留在 New Ontology，进入[第三方集成](http://127.0.0.1:15420/ontology/integrations?node=nodmxo50xsj9f6wcoo)。

### 第 2 步　New Ontology → 第三方集成 → 目标本体

1. 在 ① 选择刚才的本体。左卡找到显示 `数据库 newdb` 的已登记连接，点 ②「测试读取」。不要选已停用的“原连接”。
2. 右卡找到 WeKnora 连接，点 ③「测试读取」。图中的 `new-ontology` 是连接别名，实际知识库为 `MyWiki01`。
3. 分别看两张卡片底部。应出现「只读目录可用 · 2 个对象」和「知识库可读」。显示「图关闭」时仍可以按文档取证。

![图 01-01 · 先核实目标本体，再分别测试两条连接](manual-images/01-01.png)

*图 01-01　先核实目标本体，再分别测试两条连接*

**下一站**　点左卡 ④「打开建模建议」。若没有连接，先核对目标本体；需要新建连接时改走 [Case 6](#case6)。

### 第 3 步　New Ontology → 建模建议 → 选择建模依据

确认 ①「建模建议」已高亮。核对绿色区域里的目录和文档来源，点 ②「选用目录并浏览 WeKnora」。

![图 01-02 · 双来源快捷入口在建模建议页右侧](manual-images/01-02.png)

*图 01-02　双来源快捷入口在建模建议页右侧*

没有快捷入口时，勾选「AI 自动建模」，在「扫描或导入」选 `newdb` 对应的目录，在「建模文档」选 WeKnora 连接。此处选择来源不发起模型推理。

**下一站**　向下滚到同一页的「知识库文档」。

### 第 4 步　New Ontology → 建模文档 → 知识库文档

① 核实文档来源。② 输入已有文档标题或文件名的一部分，点「搜索」，不知道标题就留空。③ 找到已启用、已解析的文档，点「选择分块」。

![图 01-03 · 选择文档来源，搜索后打开分块列表](manual-images/01-03.png)

*图 01-03　选择文档来源，搜索后打开分块列表*

**下一站**　在列表里选片段，无需切到 WeKnora 手抄文档 ID。

### 第 5 步　New Ontology → 分块列表 → 核对所选原文

本机上次读取到 1 份文档、12 个分块。勾选 ①「分块 10」，在 ②「起始位置」输入 `1029`，点 ③「核对所选原文」。分块编号从 1 开始，文字位置从 0 开始。长于 1,600 个 UTF-16 单元的分块才有起始位置输入框。

![图 01-04 · 选择第十块并从位置 1029 回读](manual-images/01-04.png)

*图 01-04　选择第十块并从位置 1029 回读*

**预期**　上次该块长 1,711，回读区间 `[1029,1711)`，共 682 个 UTF-16 单元。正文讨论软件回归，不能用它证明物料质量问题。若内容已更新，按当前文档、修订和长度记录。核对后下拉框可能显示“继续添加”，已选内容在下方片段卡片。

**下一站**　不要勾选推理确认或同步整库。需要对照原文时，在 [WeKnora → 知识库 → MyWiki01 → 文档 → 查看分块](http://127.0.0.1:18081/login) 核对同一文档。要看已发布事实，请另开 Case 2 的演示页。

<a id="case2"></a>

## Case 2　从问题追到原句，再查一个反例

**起点**　[New Ontology → 只读质检演示 → 指标与问答](http://127.0.0.1:15443/ontology?open=m9212427a&questions=1)。这是独立质检样例，和 Case 1 日常数据分开。演示数据会重建。如链接只打开本体库，从 README 的“当前只读质检问答”重新进入。演示未启动或授权失效时记为受阻，改做 Case 3～5。最新四场景的结果见[M13 验收](M13_ACCEPTANCE.md)。

### 第 1 步　New Ontology → 指标与问答 → 查询 v1

在 ①「指标与问答」下，②「业务问题」输入 `M01 的文档证据`。保留默认条件，不启用本机 AI 理解问题。点 ③「生成计划」。

![图 02-01 · 输入 M01 的文档证据并生成计划](manual-images/02-01.png)

*图 02-01　输入 M01 的文档证据并生成计划*

**下一站**　留在当前页，向下看只读计划。生成计划时尚未执行查询。

### 第 2 步　New Ontology → 只读计划

展开 ①「查看结构化查询计划」，核对查询起点是 M01，包含文档依据。若起点不对，先改问题重新生成。无误后点 ②「执行计划」。

![图 02-02 · 先核对范围，再执行](manual-images/02-02.png)

*图 02-02　先核对范围，再执行*

**下一站**　查看同一页的回答和执行回执。

### 第 3 步　New Ontology → 回答 → 回查原文

看 ①「已核验的文档引用 1 条」，点 ②「回查原文」。③ 应读到 `M01 涉及 Q01。`。展开「执行回执」查看版本和引擎。

![图 02-03 · 直接关联为零，文档引用为一，原句在按钮下方](manual-images/02-03.png)

*图 02-03　直接关联为零，文档引用为一，原句在按钮下方*

**下一站**　回到本页「业务问题」。表内直接关联 0 条和文档引用 1 条可以同时成立。若引用存在但无法回查，记录来源、修订和错误，不要判为通过。

### 第 4 步　New Ontology → 业务问题 → 重新查询

清空原问题，输入 `M02 的文档证据`，重新点「生成计划 → 执行计划」。检查 ① 回答状态和 ② 引用数。

![图 02-04 · 否定样本没有肯定引用](manual-images/02-04.png)

*图 02-04　否定样本没有肯定引用*

**通过条件**　M01 有 1 条可回查引用，M02 有 0 条肯定引用。本例显示「无法回答」符合预期。想知道引用怎么产生，按下文启动隔离工作台，再做 Case 3。

## 先看懂数据从哪里来

| 系统 | 在本测试中负责什么 | 能证明它工作的证据 |
|---|---|---|
| Auto-Ontology | 提供数据库目录、字段、主键、外键 | 按名称选出 `newdb`，实际读到两个对象、五个属性和一条关系 |
| WeKnora | 将文档解析为可回读的分块 | 文档已启用、解析成功，分块编号、位置和原文能对上 |
| New Ontology | 管理来源、草稿、表、版本、实例、候选和审批 | 有独立的发布记录、已批准事实、计划和执行回执 |
| Ollama | 在本机根据已选输入生成建议 | 预览中可查看建议、目录映射和原文定位。推理成功本身不能证明建议有业务依据 |

从目录导入只带回结构。工作台里的实例来自绑定的 Base。文档产生的候选须复核后才能作为肯定事实引用，批准事实也不会替你回填业务表中的关联字段。

<a id="environment"></a>

## 环境检查　系统、登录和启动

### 准备 1 常用入口

| 地址 | 用法 | 正常现象 |
|---|---|---|
| [本体库](http://127.0.0.1:15420/ontology) | 日常工作台 | 可见本体列表和「第三方集成」入口 |
| [第三方集成](http://127.0.0.1:15420/ontology/integrations) | 在「目标本体」下拉框切换 | 同一目标下分别有 Auto-Ontology、WeKnora 两张卡片 |
| [Auto-Ontology](http://localhost:3000) | 使用该系统账号登录 | 未登录时跳到 `/login` 正常 |
| [WeKnora 登录](http://127.0.0.1:18081/login) | 使用 WeKnora 账号登录，切换到正确的租户或空间 | 能从知识库列表进入有权限的库 |
| [WeKnora API 健康检查](http://127.0.0.1:18082/health) | 浏览器或 PowerShell 打开 | HTTP 200。连接表单填根地址，不附加 `/health` 或 `/api/v1` |
| [Ollama 模型列表](http://127.0.0.1:11434/api/tags) | 只检查本机模型 | 列表中有 `qwen2.5:3b`，此操作不发起推理 |

本机版 New Ontology 使用本机工作区身份。团队版按组织入口登录。WeKnora 网页账号、WeKnora API Key、Auto-Ontology API Token 分开使用。已有可用连接时可以直接做 A，无需查看或重建密钥。

### 准备 2 服务已在运行时先检查

在 PowerShell 中执行。下列检查不会重启服务。

```powershell
Set-Location -LiteralPath 'D:\code\MyBase'
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
.\auto-ontology\restart.bat --check
curl.exe --noproxy "*" -fsS http://127.0.0.1:18082/health
(Invoke-RestMethod 'http://127.0.0.1:11434/api/tags').models | Select-Object name
```

- Auto-Ontology 预检应显示 `source newdb` 和 `PASS live application configuration`。当前 D 盘脚本通过 `.env.deployment.local` 关联 E 盘实际部署目录，其他电脑以自己的 Docker 项目为准。
- 预检检查运行容器配置、`newdb` 连通性、目录库迁移版本、必要表和后端健康状态。`auto_ontology` 是系统目录库，`newdb` 是业务数据源。不要把二者改成同一个名称。
- 只做 Case 3～5 的本地文档流程时，无需启动 Auto-Ontology、WeKnora 或 Ollama。

### 网页可打开，但本体列表加载失败

如果页面显示“请检查 PostgreSQL、RustFS 和服务日志”，在 PowerShell 里先看容器状态。HTTP 200 只能证明网页可以打开。下列命令需要在本机 New Ontology 目录执行。

```powershell
Set-Location -LiteralPath 'D:\code\MyBase\new-ontology'
docker compose --env-file .env.ontology.local -f compose.ontology.yml ps -a
```

若 Web 仍在运行，且确认是本项目的两个已有容器异常退出，可用下列命令恢复。它不会新建数据库或重建容器。若是维护人员主动停机，请先核对维护计划。

```powershell
docker compose --env-file .env.ontology.local -f compose.ontology.yml start pg rustfs
docker compose --env-file .env.ontology.local -f compose.ontology.yml ps
```

等待 PostgreSQL 显示 healthy、RustFS 显示运行，再刷新「本体库」。预期能看到列表和目标本体。若容器根本不存在，按下表首次启动。

### 准备 3 仅在相应服务停机时启动

下表每行都是独立操作。请先确认端口归属，避免中断其他人的联调。

| 服务 | 在 `D:\code\MyBase` 执行 | 注意事项 |
|---|---|---|
| New Ontology | `.\new-ontology\start-ontology.bat` | 等待 Web 就绪，保留窗口。它启动日常 `15420`、PostgreSQL、RustFS 和本地 Worker，不会自动启动 `15443` 或 `15446` |
| Auto-Ontology | `.\auto-ontology\restart.bat` | 可能重建应用容器。启动后再执行 `--check` |
| WeKnora | `.\WeKnora-main\restart.bat --no-pause` | 脚本会释放 18081、18082 两个端口并重启本机试验栈，先确认没有应保留的占用进程 |
| Ollama | 打开已安装的 Ollama 应用 | 确认本机模型列表和工作台所示模型一致。只做非 AI 路线时可跳过 |

<a id="sandbox"></a>

## 写入前准备　为 Case 3～11 启动隔离工作台

已有专用测试部署时，用自己的测试地址替换下文的 `15446`，并先确认库、桶、账号都属于测试环境。以下是这台电脑的操作，使用已有的 `ontology_test_mvp` 测试库和 `ontology-mvp-test` 桶。它们是共享测试资源，每次都**新建带日期和姓名缩写的本体**，不要复用他人的模型。

### 在新窗口启动

1. 确认 Docker Desktop、New Ontology 的 PostgreSQL 和 RustFS 已就绪。当前机器已有 `.env.test-mvp.local`、依赖以及 `apps\busabase\.next-desktop\BUILD_ID`。缺少测试库或测试桶时，先找维护人准备隔离环境。不要复制日常库的连接串来跳过校验。
2. 打开一个**新的 PowerShell 窗口**。整段运行下面命令。命令只在本窗口配置测试进程，生成临时连接加密密钥，启动独立 Web 服务。看到报错就停止，勿接着单独运行启动行。
3. 先看输出中是否同时出现 `/ontology_test_mvp` 和 `/ontology-mvp-test`。随后等待 Next.js 显示 Ready，保留窗口。

```powershell
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath 'D:\code\MyBase\new-ontology'
$node = Join-Path (Get-Location).Path '.tmp\runtime\node_modules\node-win-x64\bin\node.exe'
if (!(Test-Path -LiteralPath $node)) { $node = (Get-Command node.exe).Source }
& $node --version
if ($env:PG_DATABASE_URL -or $env:STORAGE_URL) { throw 'Use a fresh shell without DB overrides' }
if (!(Test-Path -LiteralPath 'apps\busabase\.next-desktop\BUILD_ID')) { throw 'QA build missing' }
if (Get-NetTCPConnection -LocalPort 15446 -State Listen -ErrorAction SilentlyContinue) { throw '15446 in use' }
$file = (Resolve-Path -LiteralPath '.env.test-mvp.local').Path
& $node --env-file=$file -e "const p=new URL(process.env.PG_DATABASE_URL),s=new URL(process.env.STORAGE_URL); if(p.host!=='127.0.0.1:15432'||p.pathname!=='/ontology_test_mvp'||s.host!=='127.0.0.1:19000'||s.pathname!=='/ontology-mvp-test')process.exit(2); console.log(p.pathname,s.pathname)"
if ($LASTEXITCODE -ne 0) { throw 'QA environment mismatch' }
$env:BUSABASE_DESKTOP_DEV_SIDECAR = '1'
$env:ONTOLOGY_LOCAL = '1'
$env:ONTOLOGY_TEAM = '0'
$env:ONTOLOGY_READ_ONLY = '0'
$env:ONTOLOGY_CONNECTIONS = '[]'
$env:ONTOLOGY_AI_MODEL = 'qwen2.5:3b'
$env:ONTOLOGY_CONNECTION_KEY = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
Push-Location -LiteralPath '.\apps\busabase'
try {
    & $node --env-file=$file ../../node_modules/next/dist/bin/next start --hostname 127.0.0.1 -p 15446
} finally {
    Pop-Location
}
```

4. 打开[隔离本体库](http://127.0.0.1:15446/ontology)和[隔离第三方集成](http://127.0.0.1:15446/ontology/integrations)。后文所有新建、采纳、发布、上传私有文档、录入实例及停用测试连接的操作都在这个隔离环境中进行。
5. 此启动方式没有单独拉起 Worker。同步或抽取时请让任务页面保持打开。不要给测试 Worker 传日常库的环境文件。关闭窗口后临时密钥丢失，下次使用新密钥将无法解密本轮直接登记的凭据。需要多日复测时，应由维护人配置持久的测试专用密钥。

<details>
<summary>只有缺少测试构建或需要验证最新代码时，展开按此构建</summary>

在新窗口执行下列命令。先确认无人正在使用 `.next-desktop`，同一时间只构建一次。依赖版本参见[启动手册](MVP.md)。只读演示和日常工作台不使用这个构建目录。

```powershell
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath 'D:\code\MyBase\new-ontology'
$node = Join-Path (Get-Location).Path '.tmp\runtime\node_modules\node-win-x64\bin\node.exe'
if (!(Test-Path -LiteralPath $node)) { $node = (Get-Command node.exe).Source }
& $node --version
$env:BUSABASE_DESKTOP_DEV_SIDECAR = '1'
$env:ONTOLOGY_LOCAL = '1'
$env:NEXT_TELEMETRY_DISABLED = '1'
Push-Location -LiteralPath '.\apps\busabase'
try {
    & $node ../../node_modules/next/dist/bin/next build
    if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
} finally {
    Pop-Location
}
```

构建成功后，另开窗口按本节开头的步骤启动。若仓库没有预置测试配置或专用存储，先做 Case 1～2，不要在日常本体上练习写入。

</details>

**下一站**　[从空白模型练习，进入 Case 3](#case3)　或　[从 Auto-Ontology 开始，进入 Case 6](#case6)

<a id="route-b"></a>

<a id="case3"></a>

## Case 3　从空白本体到发布 v1

**系统**　[New Ontology 隔离本体库](http://127.0.0.1:15446/ontology)　｜　**材料**　[quality-model.json](examples/quality-model.json)　｜　**预期**　发布有「物料 → 涉及 → 质量问题」关系的 v1。约 10 分钟。

### 第 1 步　New Ontology → 本体库 → 新建本体

① 本体名称填 `QA-B-质检-1216-LX`，将日期和姓名缩写换成自己的。② 选择「空白」，③ 点「创建本体」。检查顶部名称正确、状态为「草稿」。

![图 03-01 · 从空白开始，避免带入采购模板](manual-images/03-01.png)

*图 03-01　从空白开始，避免带入采购模板*

**下一站**　点顶部「建模建议」。若看不到新建区域，确认当前端口是 15446。

### 第 2 步　New Ontology → 建模建议 → 选择建模依据

关闭「AI 自动建模」。①「扫描或导入」选「本地 JSON / YAML 文件」。② 选中解压后的 `examples/quality-model.json`。来源标识留空，点 ③「预览文件」。

![图 03-02 · 文件上传位置及预览按钮](manual-images/03-02.png)

*图 03-02　文件上传位置及预览按钮*

**下一站**　同页「三方比较」。此时应是预览，尚未写入草稿。

### 第 3 步　New Ontology → 三方比较

点 ①「仅选全部新增」。对照下表核实 6 项，点 ②「应用至草稿（6）」。若数量不对，先确认是否导入了正确文件及空白本体。

| 类型 | 名称 | 核对点 |
|---|---|---|
| 两个对象 | 物料、质量问题 | 每个对象独立存在 |
| 三个属性 | 编号、名称、问题编号 | 编号和问题编号分别是业务键，名称可重复 |
| 一条关系 | 物料 → 涉及 → 质量问题 | 反向为「影响」，允许多个质量问题 |

![图 03-03 · 勾选新增项，核对数量后写入草稿](manual-images/03-03.png)

*图 03-03　勾选新增项，核对数量后写入草稿*

**下一站**　「模型设计」复查业务键和关系方向，再打开「数据映射」。

<a id="publish"></a>

### 第 4 步　New Ontology → 数据映射

点 ①「数据映射」，检查两个对象均未绑定。点 ②「生成表与关系」，核对弹窗后确认。等待表和字段回填，再点 ③「检查数据」。不要选其他测试人的已有表。

![图 03-04 · 先生成独立表，再检查数据](manual-images/03-04.png)

*图 03-04　先生成独立表，再检查数据*

**预期与下一站**　模型与数据校验通过。空表允许没有实例。若手工修改过字段，点「保存草稿」，再去「审阅与版本」。

### 第 5 步　New Ontology → 审阅与版本 → 提交审阅

检查差异中没有非预期删除。①「变更说明」输入 `QA-B 首次发布质检模型`，点 ②「提交审阅」。

![图 03-05 · 输入变更说明并送审](manual-images/03-05.png)

*图 03-05　输入变更说明并送审*

**下一站**　仍在「审阅与版本」，等待状态变为「待审阅」。此时不要去实例页录数据。

### 第 6 步　New Ontology → 审阅与版本 → 确认并发布

本机模式可以本人复核。团队模式需要另一名有复核权限的成员登录同一空间。复核通过后点 ①「确认并发布」，再确认弹窗。

![图 03-06 · 提交后还需明确发布](manual-images/03-06.png)

*图 03-06　提交后还需明确发布*

核对 ①「v1 已发布」，右侧 ②「发布记录」有 v1 和摘要。只有提交成功、没有发布记录时不能判为通过。

![图 03-07 · 发布版本和后续录入入口](manual-images/03-07.png)

*图 03-07　发布版本和后续录入入口*

**下一站**　点 ③「实例探索」，继续 Case 4。

<a id="case4"></a>

## Case 4　录入实例，用四句原文生成候选

**起点**　New Ontology → `QA-B` → 实例探索。全部在 `15446` 完成，不需要访问 WeKnora 或调用模型。

### 第 1 步　New Ontology → 实例探索 → 新增实例

点对象名称切换当前表。先建质量问题，再建两条物料。每行分别点 ①「新增实例」，填 ② 编号及 ③ 名称，点 ④「保存实例」。

| 对象 | 编号或问题编号 | 名称 | 涉及 |
|---|---|---|---|
| 质量问题 | Q01 | 无此字段 | 无需填写 |
| 物料 | M01 | 包装 | 留空 |
| 物料 | M02 | 包装 | 留空 |

![图 04-01 · 录入第一条物料，关系列表里的 Q01 是可选项，不要选中](manual-images/04-01.png)

*图 04-01　录入第一条物料，关系列表里的 Q01 是可选项，不要选中*

**预期与下一站**　物料 2 条、质量问题 1 条。两条物料故意同名以测试歧义。可再填一条 M01 检查重复业务键被拒绝。取消重复录入后去「文档与证据」。

### 第 2 步　New Ontology → 文档与证据 → 来源管理

「来源类型」保持「工作区文档」。①「文档」选「新建私有 Doc」。② 来源名称填 `QA-B-质检记录`。③ 粘贴下面四行，点 ④「添加来源」，再点「测试读取」。

```text
M01 涉及 Q01。
M02 不涉及 Q01。
M01 可能涉及 Q01。
包装涉及 Q01。
```

![图 04-02 · 建立工作区私有文档并登记来源](manual-images/04-02.png)

*图 04-02　建立工作区私有文档并登记来源*

**下一站**　同页右侧「抽取模板」选择刚添加的来源。这里使用 [quality-facts.txt](examples/quality-facts.txt)，不要上传为 Case 10 的取证文件。

### 第 3 步　New Ontology → 文档与证据 → 抽取模板

选 ① `QA-B-质检记录`，勾选 ②「涉及 / 影响」。点 ③「试抽取」，把预览和下表逐行对照。试抽取不应增加已确认事实。

![图 04-03 · 试抽取后核实原文和极性，确认无误再生成候选](manual-images/04-03.png)

*图 04-03　试抽取后核实原文和极性，确认无误再生成候选*

| 原句 | 预期 | 本轮处理 |
|---|---|---|
| M01 涉及 Q01。 | 肯定，唯一匹配 | 只送审这一条 |
| M02 不涉及 Q01。 | 否定 | 不作为肯定事实批准 |
| M01 可能涉及 Q01。 | 不确定 | 待核实 |
| 包装涉及 Q01。 | 包装匹配两个物料 | 起点有歧义，不能随意指派 |

**下一站**　点 ④「生成候选」，保持页面打开，等抽取任务完成。向下滚动到「候选箱与事实」。

<a id="case5"></a>

## Case 5　确认候选审批前后有何不同

### 第 1 步　New Ontology → 文档与证据 → 候选箱与事实

点「回查原文」。按 ① 原句 `M01 涉及 Q01。` 和“肯定”找到目标卡片。不要按列表顺序选择。确认起点 M01、终点 Q01，点 ②「提交复核」。

![图 05-01 · 只提交匹配唯一的肯定句](manual-images/05-01.png)

*图 05-01　只提交匹配唯一的肯定句*

**下一站**　「指标与问答」输入 `M01 的文档证据`，不勾选 AI 理解，生成并执行计划。此时应没有已核验的肯定引用。返回「文档与证据」，必要时重新选择来源并点「回查原文」。

### 第 2 步　New Ontology → 文档与证据 → 待审候选

核对 ① 原句，点 ②「批准并合并事实」。若出现多个待审项，先核对业务编号。团队模式由另一位复核人操作。

![图 05-02 · 审批决定影响事实，不会替你填写 Base 关系字段](manual-images/05-02.png)

*图 05-02　审批决定影响事实，不会替你填写 Base 关系字段*

点 ①「回查原文」刷新，② 应显示「已确认 1 条事实」。

![图 05-03 · 在候选箱上方核对已确认数量](manual-images/05-03.png)

*图 05-03　在候选箱上方核对已确认数量*

**下一站**　在同一 `QA-B` 本体点「指标与问答」，不要切到 15443。

### 第 3 步　New Ontology → 指标与问答 → 执行回执

再次输入 `M01 的文档证据`，重新生成计划并执行。点 ①「回查原文」，检查引文、位置和实际句子。

![图 05-04 · 本地 Doc 练习的回查结果](manual-images/05-04.png)

*图 05-04　本地 Doc 练习的回查结果*

**通过条件**　审批前 0 条肯定引用，审批后 M01 有 1 条，表内直接关联仍是 0 条。把问题改成 `M02 的文档证据`，重新生成计划并执行，预期 0 条肯定引用。若页面刷新后回到模型设计，先重新点「指标与问答」。

**下一站**　要把本地 Doc 换成 WeKnora、用真实 `newdb` 验证目录，请新建另一套测试本体，按 Case 6～10 走。

<a id="route-c"></a>

<a id="case6"></a>

## Case 6　Auto-Ontology 确认 newdb 可见，准备只读连接

**起点**　[Auto-Ontology → Settings → Import / Export](http://localhost:3000/settings/import-export)　｜　**交给下一系统的内容**　数据库名 `newdb`、服务根地址、测试账号的令牌。已持有有效令牌可跳过第 3 步。

### 第 1 步　Auto-Ontology → Sign in

未登录会跳转登录页。在 ① Email 和 ② Password 输入测试账号邮箱和密码，点 ③ Sign in。登录后若落在 Chat，再打开上面的 Import / Export 链接。

![图 06-01 · 本机 Auto-Ontology 登录页](manual-images/06-01.png)

*图 06-01　本机 Auto-Ontology 登录页*

**下一站**　Auto-Ontology → Settings → Import / Export。这里的密码只用于网页登录，不填入 New Ontology。

### 第 2 步　Auto-Ontology → Import / Export → Export Model

检查 ① Native Auto Ontology 和 ② `newdb`。页面可能默认勾选所有库，若要核对选择范围，先取消全选再只勾选 `newdb`。本次只确认目录可见，无需下载、导入或重置模型。

![图 06-02 · 目录页组件示例，检查 newdb 名称](manual-images/06-02.png)

*图 06-02　目录页组件示例，检查 newdb 名称*

**预期与下一站**　可以在 Export Model 找到 `newdb`。若显示 No Databases Found，先检查 Settings → Connections 的数据源采集状态及账号授权。继续前往 [Account → API Tokens](http://localhost:3000/account/api-tokens)。

### 第 3 步　Auto-Ontology → Account → API Tokens

先确认测试账号能访问该目录，具备读取编译状态和导出模型所需的 `chat:use`、`modelInterchange:export` 权限。若需新令牌，点 ① New Token。

![图 06-03 · 打开新建令牌窗口](manual-images/06-03.png)

*图 06-03　打开新建令牌窗口*

① Name 填 `QA-ontology-read`，② Expires 选择合适期限，例如 30 days，③ 点 Create token。把令牌暂存在安全位置，不截图、不贴入测试记录。名字带 read 不会自动缩小权限，令牌沿用创建者的权限。

![图 06-04 · 令牌名称和有效期示例，图中未创建真实令牌](manual-images/06-04.png)

*图 06-04　令牌名称和有效期示例，图中未创建真实令牌*

**下一站**　切换到 WeKnora 准备文档。稍后在 Case 8 左卡使用这个令牌。

<a id="case7"></a>

## Case 7　WeKnora 上传规则和事实，核对解析结果

**起点**　[WeKnora 登录](http://127.0.0.1:18081/login)　｜　**交给下一系统的内容**　专用测试知识库 ID、检索 Key、必要时的租户 ID。

### 第 1 步　WeKnora → 登录 → 知识库

在 ① 邮箱和 ② 密码输入 WeKnora 测试账号，点 ③「登录」。登录后确认租户和空间。进入「知识库」，新建或选择可写的 `QA-物料质检-1216-LX` 文档知识库，使用环境中已经可用的嵌入模型。不要往 `MyWiki01` 上传。

![图 07-01 · WeKnora 网页登录使用 18081 端口](manual-images/07-01.png)

*图 07-01　WeKnora 网页登录使用 18081 端口*

**下一站**　WeKnora → 测试知识库 → 文档。图中使用 WeKnora 项目示例库，文件名以本手册为准。

### 第 2 步　WeKnora → 测试知识库 → 文档 → 上传

在 ①「知识库」切换到刚才的库，② 进入「文档」页。使用页面的上传入口，从解压目录 `examples` 只选下面两份文件。上传后在 ③ 文档卡片区找它们。

![图 07-02 · 知识库、文档标签及文件卡片位置](manual-images/07-02.png)

*图 07-02　知识库、文档标签及文件卡片位置*

| 文件 | 送到哪个页面 | 用来判断什么 |
|---|---|---|
| [joint-material-v1.txt](examples/joint-material-v1.txt) | New Ontology → 建模建议 | 对象与业务键、质量问题描述初始选填 |
| [joint-facts.txt](examples/joint-facts.txt) | New Ontology → 文档与证据 | 肯定、否定、不确定、同名四种证据 |
| [joint-material-v2.txt](examples/joint-material-v2.txt) | 暂不上传，留到 Case 11 对照 | 在原分块中把「选填」改为「必填」 |

在上传确认窗口看 ① 左侧文件列表，确认只选了前两份，点 ②「确认上传并解析」。示意图是 WeKnora 自带的四文件示例，本次实际应为 **2 份**。

![图 07-03 · 上传前核对文件列表和目标目录](manual-images/07-03.png)

*图 07-03　上传前核对文件列表和目标目录*

**下一站**　返回同一知识库的文档列表，等到两份文件均解析完成、已启用。

### 第 3 步　WeKnora → 文档详情 → 查看分块

打开 `joint-material-v1.txt`，点 ①「查看分块」。核对末行 `Quality Issue的Issue Description 选填。`。记录分块序号和修订，② 铅笔按钮留到 Case 11。再打开 `joint-facts.txt`，确认可看到四句完整原文。

![图 07-04 · WeKnora 原分块查看、编辑与历史入口示意](manual-images/07-04.png)

*图 07-04　WeKnora 原分块查看、编辑与历史入口示意*

**预期与下一站**　两个文件均可读。仅有文件名或 Wiki 页面不能证明分块可用。接下来到 WeKnora 的 API 集成设置准备 Key。

### 第 4 步　WeKnora → API 集成 → 核对授权范围

1. 选只允许该测试知识库、含 `retrieve` 能力的 API Key。网页密码、Auto-Ontology 令牌和 Slack App Token 都不能代替它。
2. 若页面只显示库名，用 F12 → 网络 / Network，刷新知识库页面，查看 `GET /api/v1/knowledge-bases/{id}` 的响应。只记 `data.id` 和必要的 `data.tenant_id`。不要复制完整请求头、Cookie 或网络日志。
3. 平台 Key 必须配租户 ID。本次建议用租户限定的检索 Key。需编辑原文时，由测试库的可写网页账号操作，不提升检索 Key 权限。

**下一站**　切到 New Ontology 的 **15446**。网页登录地址使用 18081，连接表单的 API 地址使用 18082。

<a id="case8"></a>

## Case 8　在同一本体保存两条连接

### 第 1 步　New Ontology → 隔离本体库 → 新建本体

先按[隔离启动说明](#sandbox)启动 `15446`，打开[隔离本体库](http://127.0.0.1:15446/ontology)。① 填 `QA-C-目录-1216-LX`，将后缀换成自己的。② 选「空白」，③ 点「创建本体」。

![图 08-01 · 为真实目录新建独立的 QA-C 本体](manual-images/08-01.png)

*图 08-01　为真实目录新建独立的 QA-C 本体*

进入后点顶部 ①「第三方集成」。

![图 08-02 · 从已打开的本体进入连接管理](manual-images/08-02.png)

*图 08-02　从已打开的本体进入连接管理*

**下一站**　[New Ontology → 第三方集成](http://127.0.0.1:15446/ontology/integrations)。务必先核对 ①「目标本体」，然后依次操作 ② 左卡和 ③ 右卡。灰色遮罩代表已隐藏的信息，不能当作留空示例。

![图 08-03 · 两条连接必须落在同一个 QA-C 目标下](manual-images/08-03.png)

*图 08-03　两条连接必须落在同一个 QA-C 目标下*

### 第 2 步　New Ontology → Auto-Ontology 卡片 → 添加连接

| 字段 | 输入或操作 |
|---|---|
| 配置方式 | 若显示，选「填写服务地址与凭据」 |
| 连接名称 | `QA-结构-newdb` |
| ① 服务根地址 | `http://127.0.0.1:3000` |
| 凭据类型、访问凭据 | 选「API Token（X-API-Key）」，粘贴 Case 6 的令牌 |
| ② 读取数据库 | 第一次显示「读取数据库」，读取成功后按钮改为「刷新列表」 |
| ③ 数据库名称 | 下拉选择 `newdb`，无需填写数据库 UUID |

![图 08-04 · 先读数据库列表，再按名称选 newdb](manual-images/08-04.png)

*图 08-04　先读数据库列表，再按名称选 newdb*

点 ④「保存连接」。**预期**　卡片显示数据库 `newdb`。若修改令牌后选择被清空，重新读取列表再选。**下一站**　同一页面右侧 WeKnora 卡片。

### 第 3 步　New Ontology → WeKnora 卡片 → 添加连接

| 字段 | 输入或操作 |
|---|---|
| 连接名称 | `QA-质检文档` |
| 服务根地址 | `http://127.0.0.1:18082`，不附加 `/api/v1` |
| ① 知识库 ID | Case 7 的实测 ID。截图中的 `qa-material` 是样例，不要照抄 |
| 租户 ID | 平台 Key 必填，按真实授权填写 |
| ② 凭据类型、访问凭据 | 选「知识库 API Key」，粘贴 Case 7 的 Key。用用户令牌时改选 Bearer JWT |

![图 08-05 · 区分知识库 ID、租户 ID 和访问凭据](manual-images/08-05.png)

*图 08-05　区分知识库 ID、租户 ID 和访问凭据*

点 ③「保存连接」。**预期**　提示已验证知识库、文档及分块。若只能验证列表，先去 Case 7 检查解析状态。**下一站**　回到目标本体的两张卡，刷新后重测。

### 第 4 步　New Ontology → 第三方集成 → 两张卡片的测试读取

先点 ①、② 两处「测试读取」，核对左侧 2 个对象、右侧知识库可读。若连接出现在不同目标本体下，本用例未通过。

![图 08-06 · 同时核对两个读取结果，进入建模页](manual-images/08-06.png)

*图 08-06　同时核对两个读取结果，进入建模页*

**下一站**　点左卡 ③「打开建模建议」，进入 Case 9。

<a id="case9"></a>

## Case 9　让目录定义结构，让文档提供规则

**起点**　New Ontology → `QA-C` → 建模建议。先看一次纯目录结果，再选是否进行联合推理。

### 第 1 步　New Ontology → 选择建模依据 → 扫描并比较

「AI 自动建模」先不勾选。①「扫描或导入」选 `Auto-Ontology · QA-结构-newdb`，② 点「扫描并比较」。绿色快捷入口留到第 3 步。

![图 09-01 · 只查看目录时，从下拉框选择数据源并扫描](manual-images/09-01.png)

*图 09-01　只查看目录时，从下拉框选择数据源并扫描*

**下一站**　同页向下看「三方比较」。

### 第 2 步　New Ontology → 三方比较 → 核对外键方向

检查 ① 变更总数。空白本体的基准为 **2 个对象、5 个属性、1 条关系**。比较表内可以滚动，第一屏可能看不全。

| 对象 | 业务键 | 其他属性 |
|---|---|---|
| Material | Material Code | Material Name，必填 |
| Quality Issue | Issue Number | material_code、Issue Description，初始可选 |

`Quality Issue → 关联 Material · material_code → Material`。起点是质量问题，与 Case 3 的中文样例方向相反。请区分 `material_code` 属性和链接到物料实例的关系字段。

![图 09-02 · 根据下面的分支决定取消预览还是应用至草稿](manual-images/09-02.png)

*图 09-02　根据下面的分支决定取消预览还是应用至草稿*

- **只测目录与取证**　点 ②「仅选全部新增」，核对后点 ③「应用至草稿」。跳到第 5 步发布，再做 Case 10。联合推理和依赖 AI 采纳记录的 Case 11 填“未测”。
- **测联合推理和修订**　点预览右上角「取消预览」，保持草稿为空。继续第 3 步。取消后的预览不能再采纳，需要时重新扫描。

### 第 3 步　New Ontology → 协同建模 → 选择建模文档

点「选用目录并浏览 WeKnora」。若没有快捷按钮，勾选「AI 自动建模」，手选 `QA-结构-newdb` 和 `QA-质检文档`。在专用测试库展开「增量同步与变更建议」，点「同步知识库」并等完成，作为 Case 11 的比较基线。此操作会扫描全库，只有单片段查看权限时跳过。

在 ① 输入 `joint-material-v1`，点「搜索 → 选择分块」。② 勾选含“选填”的分块，③ 点「核对所选原文」。不要选 `joint-facts.txt`，它留给 Case 10。

![图 09-03 · 选择规则文档，在回读前核对分块](manual-images/09-03.png)

*图 09-03　选择规则文档，在回读前核对分块*

**下一站**　同页看原文卡片。预期可见 `Quality Issue的Issue Description 选填。`。单次最多 4 个片段，每段最多 1,600 个 UTF-16 单元，含目录和需求的序列化输入上限为 6,000 字符。若句子跨越边界，重新选起点。

### 第 4 步　New Ontology → 业务建模需求 → 生成 AI 建模建议

确认推理引擎为本机 `qwen2.5:3b`。① 输入下面内容。

```text
保留 Material 和 Quality Issue 两个对象、业务键和已有外键。
根据原文核对 Material Name 和 Issue Description 的必填要求，不新增对象、关系或指标。
为两个对象写简短的中文业务说明。没有直接文档依据时说明证据不足。
```

![图 09-04 · 输入需求后检查原文与模型，确认前按钮应为灰色](manual-images/09-04.png)

*图 09-04　输入需求后检查原文与模型，确认前按钮应为灰色*

仅在本次输入获准交给本机模型时执行。保持「深度复核」「后台生成」关闭，先看 ③ 是否禁用。勾选 ②「确认将需求……交给本机 Ollama」后，只点一次 ③「生成 AI 建模建议」。深度复核会再调用一次模型，修改输入会清除确认。

**下一站**　同页的「三方比较」。① 展开「目录映射 / 原文定位」，② 看规则和原句。下图是历史中文样例，用来识别按钮位置。本轮按英文对象和实际数量核对。

![图 09-05 · 历史验收图，先看映射和原句，再选择采纳项](manual-images/09-05.png)

*图 09-05　历史验收图，先看映射和原句，再选择采纳项*

**通过条件**　对象、字段、业务键及外键方向正确，`Issue Description` 可以定位到原文“选填”。显示「无直接文字匹配」时，不能据此宣称文档支持那条规则。冲突项须逐项核实。只测试预览时到此结束。

要继续发布，确认无误后点 ③「仅选全部新增」，确保关键字段完整，再点 ④「应用至草稿」。记录本次采纳的字段和理由。

### 第 5 步　New Ontology → 数据映射 → 审阅与版本

沿用 [Case 3 第 4～6 步](#publish)，全程留在 `QA-C`。生成专用表，不绑定 Case 3 的中文表。点「检查数据」，填变更说明 `QA-C 物料质量首次发布`，依次「提交审阅 → 确认并发布」。

**预期与下一站**　顶部为 v1。走过 AI 分支时，展开「AI 建模依据与采纳记录 → 检查来源变化」，应显示目录和文档与采纳时一致。检查「v1 发布时的建模依据」，再进「实例探索」。目录只带回结构，尚无实例是正常结果。

<a id="case10"></a>

## Case 10　从 WeKnora 事实原文查到可核验的 Q01

**起点**　New Ontology → `QA-C` → 实例探索。**终点**　在「指标与问答」看到 1 条引用，并切回 WeKnora 找到同一句话。整个用例不需要再次推理。

### 第 1 步　New Ontology → 实例探索 → 录入四条数据

先点 Material，再点 Quality Issue。每条分别点 ①「新增实例」并保存。图示以 Q01 为例，② 填业务编号，③ 填描述，④「保存实例」。

| 对象 | 业务键字段和值 | 名称或描述 | 其他字段 |
|---|---|---|---|
| Material | Material Code = M01 | Material Name = 包装 | 无 |
| Material | Material Code = M02 | Material Name = 包装 | 无 |
| Quality Issue | Issue Number = Q01 | Issue Description = 表面划痕 | material_code 和关联留空 |
| Quality Issue | Issue Number = Q02 | Issue Description = 包装破损 | material_code 和关联留空 |

![图 10-01 · 新增 Quality Issue 的填写示例](manual-images/10-01.png)

*图 10-01　新增 Quality Issue 的填写示例*

**预期与下一站**　两个对象各 2 条。此例按可选外键准备数据。若现场要求必填，按真实要求录入并单独记下原有直接关联数，不要放松正式约束。点「文档与证据」。

### 第 2 步　New Ontology → 文档与证据 → 抽取模板

「证据来源」选 `QA-质检文档`。点「浏览知识库文档」，① 只勾选 `joint-facts.txt`。「图谱检索词」留空。勾选从 Quality Issue 指向 Material 的关系，② 在对应的同义词框输入 `涉及`。点 ③「试抽取」。

![图 10-02 · 选事实文件，在关系同义词框填入“涉及”](manual-images/10-02.png)

*图 10-02　选事实文件，在关系同义词框填入“涉及”*

**下一站**　核对下方试抽结果。指定文档优先于检索，不要求先开启图谱。

### 第 3 步　New Ontology → 抽取预览 → 生成候选

| WeKnora 原句 | 预期结果 |
|---|---|
| Q01 涉及 M01。 | 肯定，唯一匹配 Q01 和 M01 |
| Q01 不涉及 M02。 | 否定，不产生肯定引用 |
| Q02 可能涉及 M01。 | 不确定，保持待核实 |
| Q02 涉及 包装。 | 对应两个物料，终点有歧义 |

确认四句和极性正确，再点 ①「生成候选」。等任务完成，不要在任务运行中关闭页面。

![图 10-03 · 试抽预览和四种候选情况](manual-images/10-03.png)

*图 10-03　试抽预览和四种候选情况*

**下一站**　同页「候选箱与事实」。若没有候选，先查是否选错文件、漏填同义词，或没有录入两端实例。

### 第 4 步　New Ontology → 候选箱与事实 → 提交复核

查找 ① `Q01 涉及 M01。`。起点必须是 Quality Issue Q01，终点必须是 Material M01。点 ②「提交复核」。

![图 10-04 · 只送审这一条肯定事实](manual-images/10-04.png)

*图 10-04　只送审这一条肯定事实*

**下一站**　「指标与问答」输入 `Q01 的文档证据`，关闭 AI 理解，生成并执行计划。批准前应为 0 条肯定引用。回到「文档与证据」，选择相同来源和「回查原文」。

### 第 5 步　New Ontology → 待审记录 → 批准并合并事实

核对 ① 原句和状态，点 ②「批准并合并事实」。若是团队环境，请由独立复核人操作。

![图 10-05 · 原文与两端实例核对无误后批准](manual-images/10-05.png)

*图 10-05　原文与两端实例核对无误后批准*

**下一站**　回到本体的「指标与问答」，重新生成计划。不要复用审批前的执行结果。

### 第 6 步　New Ontology → 指标与问答 → WeKnora 原文

输入 `Q01 的文档证据`，按 [Case 2](#case2) 的方法生成并执行计划。① 应有 1 条已核验引用。点 ②「回查原文」，核对引用末尾的 `Q01 涉及 M01。`。

![图 10-06 · 审批后 Q01 的文档引用数为一](manual-images/10-06.png)

*图 10-06　审批后 Q01 的文档引用数为一*

**切换系统核验**　打开 WeKnora → 本次专用库 → `joint-facts.txt` →「查看分块」。核对引用来自同一个文档、同一分块，首句完全一致。再切回 New Ontology，改问 `Q02 的文档证据`，重新生成并执行。

![图 10-07 · Q02 只有不确定或歧义信息，肯定引用为零](manual-images/10-07.png)

*图 10-07　Q02 只有不确定或歧义信息，肯定引用为零*

**通过条件**　Q01 审批后有 1 条可回查引用，Q02 无肯定引用。两边原文能对上。记录版本、两次查询回执与原文位置。若 Case 9 走了 AI 采纳分支，再做 Case 11。

<a id="route-d"></a>

<a id="case11"></a>

## Case 11　从 WeKnora 改一条规则，到 New Ontology 发布 v2

**前提**　Case 9 的 AI 分支已经采纳，v1 已发布，`Issue Description` 原先为选填，且依据能定位到规则文档。确认 Case 10 的两条问题描述均已填写。只做过纯目录导入的模型没有这次 AI 采纳依据，应将本用例记为“未测”。

**预期变化**　`Issue Description` 从「选填」改到「必填」。只变更这一个字段，保留已有业务键、物料关联和 v1。图中使用预置的采纳记录和模拟文档更新，演示真实工作台的同步与发布操作。

### 第 1 步　New Ontology → QA-C → 建模建议 → 增量同步与变更建议

在「建模文档」重新选 `QA-质检文档`，展开「增量同步与变更建议」。点 ①「同步知识库」。观察 ② 文档数、分块数和检查点，完成后记下基线。若 Case 9 已做过同步，可直接核对上次完成状态。

![图 11-01 · 初次同步后的基线。本例有两份文档、两个分块](manual-images/11-01.png)

*图 11-01　初次同步后的基线。本例有两份文档、两个分块*

**下一站**　保持工作台打开，切到 [WeKnora](http://127.0.0.1:18081/login) 的专用测试知识库。

### 第 2 步　WeKnora → 测试知识库 → 文档 → 原分块编辑

打开 `joint-material-v1.txt`，点「查看分块」，在原分块右上角点铅笔图标。参照[规则 v2](examples/joint-material-v2.txt) 只替换最后一句，保存并等索引完成。

| 操作 | 文本 |
|---|---|
| 找到 | `Quality Issue的Issue Description 选填。` |
| 替换为 | `Quality Issue的Issue Description 必填。` |

![原分块上的铅笔图标](manual-images/07-04.png)

*复用 Case 7 的文档详情图。① 打开分块，② 原位编辑。*

核对文档 ID 和分块 ID 仍一致。**不要把 v2 上传成第二份文档**。若账号只能检索，由专用测试库的编辑人操作。若重新解析导致旧块被移除、新块新增，则应测试失效提示和重新定位，不能算作同一分块修订通过。

**下一站**　切回 New Ontology → `QA-C` →「审阅与版本」。不要在 WeKnora 内寻找本体发布按钮。

### 第 3 步　New Ontology → 审阅与版本 → 检查来源变化

展开 ①「AI 建模依据与采纳记录」，点 ②「检查来源变化」。③ 应显示「结构目录 · 与采纳时一致」「文档 1 · 已变化」。当前发布版仍是 v1。

![图 11-02 · 核对发生变化的是规则文档，而不是结构目录](manual-images/11-02.png)

*图 11-02　核对发生变化的是规则文档，而不是结构目录*

**下一站**　回到「建模建议 → 建模文档」，选择同一知识库，再次「同步知识库」。该操作只比较文档，不会发起模型推理。

### 第 4 步　New Ontology → 受影响的模型项 → 采纳文档变更

①「变更依据」选择原规则文件对应的分块。② 核对字段为 `Quality Issue · Issue Description · 必填`，原文是新句子。③ 核对上次采纳值“否”、当前草稿“否”、建议值“是”、状态“可采纳”。只勾选这一行，点 ④「采纳文档变更（1）」。

![图 11-03 · 只勾选从否变为是的目标字段](manual-images/11-03.png)

*图 11-03　只勾选从否变为是的目标字段*

**预期与下一站**　草稿修订号增加，v1 保持不变。锁定、人工修改、冲突或证据失效时先处理提示。若原文位置失效，在变更依据中仍应能切到其他条目。去「数据映射 → 检查数据」验证现有实例都满足新要求。

### 第 5 步　New Ontology → 审阅与版本 → 重新审批

若检查提示某条实例缺少描述，在「实例探索」补全**测试记录**后重新检查。再看 ① 变更对比应只有一项，③ 右侧只列出 v1。填写 `QA-C 质量问题描述改为必填`，点 ②「提交审阅」。必填变更可能被标为破坏性变更，核实映射、已有数据及恢复方案后再确认。

![图 11-04 · 采纳完成时仍是草稿，右侧保留旧版本](manual-images/11-04.png)

*图 11-04　采纳完成时仍是草稿，右侧保留旧版本*

**下一站**　复核人点「确认并发布」，再看同一页面的「发布记录」。

### 第 6 步　New Ontology → 发布记录 → 核对新旧版本

检查 ① v2 和 ② v1 都在。对比两个版本，确认 v2 的问题描述为必填、v1 仍为选填。回「实例探索」尝试新增 `Q03`，留空问题描述，应被拦截。点「取消」退出。

![图 11-05 · 新版位于上方，历史版本仍可查看](manual-images/11-05.png)

*图 11-05　新版位于上方，历史版本仍可查看*

**通过条件**　从编辑分块到采纳，发布版一直保持 v1。审批后才出现 v2。再次同步未改动的原文，不应产生重复的相同变更。若要核验 v2 的文档引用，按 Case 10 重新复核，不能默认继承 v1 的批准结果。

<a id="regression"></a>

## 补充验证　八项修复与可选脚本

### 八项修复回归表

以下反例按需单独执行。建议另建 `QA-D` 测试本体。不要用日常连接、真实业务记录或正在工作的用户会话制造异常。

| 编号 | 操作 | 通过条件 |
|---|---|---|
| 01 句子截断 | 在规则测试中让 1,600 单元窗口末尾刚好落在“超过20”和“万元”之间，再移动起点显示完整句子 | 残句不能生成阈值 20 的可采纳建议。完整句子才可参与解析 |
| 02 金额精度 | 用下方金额样本分别执行 SQL 和本体计算 | 两者均只计入 200,000.01 元 |
| 03 采纳历史 | 同一属性先采纳「必填」，再根据另一依据采纳「单位」。改第一份文档后同步 | 仍能看到「必填」变化，后采纳的「单位」不被旧记录覆盖 |
| 04 工程单位 | 用具有数值属性“功率”的设备模型，分别核对“设备功率单位为MW。”与“设备功率单位为mW。”，再把相反规定放到同一片段 | 两个单位大小写保留。同一片段出现冲突时不能直接采纳。MPa/mPa、MB/Mb 同理 |
| 05 凭据轮换 | 只在测试连接先点「测试读取」，再点「更新凭据」，输入无效的测试值保存，刷新后重测 | 新凭据被拒，原凭据仍可用。空库可新登记，缺少可验证分块时不能用新密钥覆盖旧连接 |
| 06 原文失效 | 两条依据都发生变化，缩短第一条，使旧起点越界。选择第一条再切第二条 | 第一条不可采纳，仍能选择第二条并查看有效建议 |
| 07 切换数据库 | 仅在有第二个授权测试库时，编辑测试连接，选择另一个库并点「切换数据库并保存」 | 旧来源停用，相关排队、运行和失败待重试任务取消，独立任务保留。没有第二个库时使用下方模拟回归 |
| 08 环境预检 | 执行 `restart.bat --check` 和下方只读反例脚本 | 正常环境通过。错库、迁移版本不符、缺表、健康状态异常都能被拦截 |

**金额对照**　此例使用独立的采购模型，和 Case 9 的两个对象无关。若没有该模型，使用下方的修订脚本。原始整数按分存储，指标聚合为金额求和，原始值小数位为 2，显示单位为元。先建立金额“大于”的筛选条件，再验证文档“超过20万元”的建议把存储阈值设为 `20000000`。严格“大于”不含等号。

| 原始金额（分） | 显示金额（元） | 应计入 |
|---:|---:|---|
| 500000 | 5,000.00 | 否 |
| 20000000 | 200,000.00 | 否 |
| 20000001 | 200,000.01 | 是 |

### 可选的辅助验证

下列命令用于补充界面难以观察的数据库、并发和错误分支。脚本通过不等于真人操作通过。另开 PowerShell 窗口，确保未设置日常库的环境变量。不要在同一时间运行其他人占用相同测试端口的验收。

```powershell
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath 'D:\code\MyBase\new-ontology'
$node = Join-Path (Get-Location).Path '.tmp\runtime\node_modules\node-win-x64\bin\node.exe'
if (!(Test-Path -LiteralPath $node)) { $node = (Get-Command node.exe).Source }
& $node --version
if ($env:PG_DATABASE_URL -or $env:STORAGE_URL) { throw 'Use a fresh shell without DB overrides' }
$file = (Resolve-Path -LiteralPath '.env.test-mvp.local').Path
& $node --env-file=$file -e "const p=new URL(process.env.PG_DATABASE_URL),s=new URL(process.env.STORAGE_URL); if(p.host!=='127.0.0.1:15432'||p.pathname!=='/ontology_test_mvp'||s.host!=='127.0.0.1:19000'||s.pathname!=='/ontology-mvp-test')process.exit(2); console.log(p.pathname,s.pathname)"
if ($LASTEXITCODE -ne 0) { throw 'QA environment mismatch' }
& $node --env-file=$file --conditions=react-server --import tsx scripts/ontology-revision-qa.mts
if ($LASTEXITCODE -ne 0) { throw 'Revision QA failed' }
& $node --env-file=$file --conditions=react-server --import tsx scripts/ontology-priority-qa.mts
if ($LASTEXITCODE -ne 0) { throw 'Permission QA failed' }
```

- [修订脚本](../../scripts/ontology-revision-qa.mts) 使用模拟文档和隔离 PostgreSQL，预期 4 行 PASS，覆盖字段历史、截断、金额、失效依据、重复提交和版本保留。
- [权限与约束脚本](../../scripts/ontology-priority-qa.mts) 预期 6 行 PASS，覆盖跨空间来源、附件与导出、继承属性、强引用、并发撤权、归档队列。

以下集成页脚本需要 Edge、`.next-desktop` 构建以及空闲端口 15439。在上一个窗口接着执行。它读取本机环境的连接参数后把数据库和桶切换到测试名称，使用模拟的第三方 HTTP 服务。

```powershell
$env:BUSABASE_DESKTOP_DEV_SIDECAR = '1'
& $node --env-file=.env.ontology.local scripts/ontology-hub.mjs
if ($LASTEXITCODE -ne 0) { throw 'Hub QA failed' }
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ..\auto-ontology\dev_tools\test-restart.ps1
if ($LASTEXITCODE -ne 0) { throw 'Auto-Ontology readiness QA failed' }
```

预期[集成页脚本](../../scripts/ontology-hub.mjs)输出 `PASS hub`。Auto-Ontology 脚本先检查运行状态，再只在内存里改变期望值，输出 4 行 `PASS detected`。不要手工删表、删卷或篡改运行密钥。

<a id="last-preview"></a>

## 附录一　复核上次真实联合推理，不再次调用模型

这是历史结果的只读核查。上次使用真实 `newdb` 和 `MyWiki01` 的一个片段，本机 `qwen2.5:3b` 调用 1 次，耗时 17.78 秒。预览只存在 `ontology_test_mvp`，没有采纳或发布。工作台的采纳历史面板不会列出这条未采纳预览。

在本机项目目录另开 PowerShell 窗口运行。命令只查询固定记录和计数，不打印原文、令牌或连接串。

```powershell
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath 'D:\code\MyBase\new-ontology'
$node = Join-Path (Get-Location).Path '.tmp\runtime\node_modules\node-win-x64\bin\node.exe'
if (!(Test-Path -LiteralPath $node)) { $node = (Get-Command node.exe).Source }
& $node --version
@'
import postgres from 'postgres'
const target=new URL(process.env.PG_DATABASE_URL)
if (target.host !== '127.0.0.1:15432' || target.pathname !== '/ontology_test_mvp') throw Error('Unexpected database')
const db=postgres(target.href,{max:1,connection:{default_transaction_read_only:'on'}})
try {
  const [r]=await db`select i.status, m.active, m.revision, i.report from ont_import_runs i join ont_models m on m.id=i.model_id where i.id='47bbae32-ae17-4cfd-8530-c79b33eff550' and m.namespace='mfb8c85ab'`
  if (!r) throw Error('Preview not found')
  const {model,ai}=r.report
  console.log({status:r.status,activeVersion:r.active,draftRevision:r.revision,model:ai.model,
    objects:model.concepts.length,fields:model.concepts.flatMap(c=>c.props).length,
    relations:model.relations.length,documents:ai.documents.length,
    directMatches:ai.basis.reduce((sum,b)=>sum+b.matches.length,0),applied:!!ai.applied})
} finally {await db.end()}
'@ | & $node --env-file=.env.test-mvp.local --input-type=module -
```

| 核对项 | 上次结果 |
|---|---|
| 本体 / 预览 | `mfb8c85ab` / `47bbae32-ae17-4cfd-8530-c79b33eff550` |
| 状态 | `preview`，`activeVersion = 0`，`draftRevision = 1`，`applied = false` |
| 输入和结构 | `qwen2.5:3b`，1 个证据片段，2 个对象，5 个属性，1 条关系 |
| 直接文字匹配 | `directMatches = 0`。所选片段讲软件回归，无法直接支持物料质检规则 |

若显示 `Preview not found`，先确认库名和历史数据保留情况。不要用重新推理替代原记录核查。上次结果证明目录、片段和模型能一起工作，文档对领域规则的支持还需要用 Case 9 的正例单独验收。

<a id="trouble"></a>

## 附录二　遇到问题时怎么查

| 现象 | 先查什么 | 如何继续 |
|---|---|---|
| 打开链接只看到本体库 | 地址中的本体是否在当前库、是否已归档 | 先分清 `15420`、`15443`、`15446`，再从对应本体库选择模型 |
| 集成页两张卡都空 | 「目标本体」是否正确 | 回到目标本体，从顶部进入「第三方集成」。连接按本体登记，不会自动跨本体复制 |
| 看不到添加连接或编辑按钮 | 团队角色、来源范围、工作空间白名单 | 让来源管理员核对 `source` 角色、`sources` 和连接的 `spaces`。详见[团队权限与发布说明](RELEASE.md) |
| `newdb` 不在下拉框 | 连接端口、账号权限、数据库是否已采集 | 在 Auto-Ontology 核实目录，回工作台点「刷新列表」。不能靠填写数据库 ID 绕过目录 |
| WeKnora 登录正常，连接测试失败 | 是否误把 18081 当 API、是否填错租户或令牌类型 | 核对 18082、知识库 ID、`retrieve` 授权和令牌有效期。401 常见于过期，403 常见于范围不足 |
| Wiki 显示异常或文档不可选 | 原文档是否解析完成、启用，分块是否有正文，索引是否成功 | 先检查测试文档、嵌入模型和解析服务，再分开验证 Wiki 页生成。不要直接重解析日常库原文件 |
| 找不到「选用目录并浏览 WeKnora」 | 是否正好各有 1 条可用连接，是否启用本机 AI | 多个来源时按 Case 9 手选；若提示草稿未保存或待审阅，先处理当前状态 |
| 核对原文后下拉框恢复默认 | 查看下方已选卡片和「移除片段」按钮 | 片段仍在时无需重复添加。若要增量同步，重新选择「建模文档」 |
| 生成按钮灰掉 | 需求、目录、片段、确认框及待审状态 | 重新核对输入后勾选确认。单次验证不要打开深度复核，不要点击多次 |
| `AI_LIMIT` 或上下文过长 | 总输入长度、对象数、重复片段 | 降低片段数并缩短需求。当前目录最多 12 个对象，单次输入上限含序列化开销 |
| 预览有对象但实例为空 | 是否只导入了目录、是否发布了表绑定 | 完成 Case 3～4 或 Case 9～10。导入目录不会迁移 `newdb` 中的业务行 |
| 试抽取空白或提示同名 | 来源、文档、关系方向、同义词、两端业务编号 | 先只核对第一句。中文样例从 M01 开始，真实目录样例从 Q01 开始 |
| 生成候选后查询无答案 | 是否完成「批准并合并事实」，当前版本、来源和原文是否仍有效 | 重查原文后生成新计划。审批前、来源停用或正文修订后无肯定引用可能是正确结果 |
| `SOURCE_CHANGED`、`EVIDENCE_CHANGED` 或预览过期 | 文档修订、目录变更、授权更新或另一窗口已保存 | 放弃旧预览，重新读取和比较。不要重复提交旧审批单 |
| 测试重启后连接不可用 | 是否更换临时加密密钥 | 用原测试密钥启动，或在新测试本体重新登记。勿修改日常加密密钥 |

需要定位页面请求时，按 F12 → 网络 → Fetch/XHR，筛选 `/api/ontology`。只记录时间、动作名、响应状态和脱敏错误码。**不要导出完整 HAR、复制完整请求体或截图访问凭据。** 页面动作由同一接口分发，可以按下表定位故障环节。

| 阶段 | 动作名 |
|---|---|
| 列表和连通性 | `sources`、`auto-databases`、`source-probe` |
| 文档和核对 | `wk-documents`、`wk-chunks`、`wk-preview` |
| 比较、采纳 | `catalog-scan`、`ai-preview`、`import-apply` |
| 映射、审批 | `provision`、`check`、`submit`、`publish` |
| 候选及批准 | `extract-preview`、`extract-run`、`candidate-decide`、`candidate-approve` |
| 查询和回执 | `query-plan`、`query-execute` |
| 同步和采纳修订 | `wk-sync-start`、`wk-sync-step`、`wk-sync-impact`、`wk-sync-apply` |

<a id="record"></a>

## 附录三　测试收尾与验收记录

1. 保存脱敏截图。至少留一张双连接状态、一张目录和原文依据、一张 v1 发布记录、一组审批前后结果。若做修订，另存 v1/v2 对比和失效依据提示。
2. 确认当前窗口是 `15446`。需要保留结果时记下本体名称、版本和出处。临时测试模型可先撤回未决审阅，再在「审阅与版本」点「归档」。归档保留原表和记录，不能视作删除或数据擦除。
3. 仅撤销自己为这次测试创建的临时令牌。不要撤销日常连接使用的 Key。若还要回查证据，先保留专用测试库和授权。不要删除共享测试库、对象桶或 Docker 数据卷。
4. 用 Ctrl+C 结束本次 `15446` 的前台进程，关闭该 PowerShell 窗口。保留其他人的服务和日常 `15420`。未执行的项目如实填“未测”，环境缺失填“受阻”。

**可复制的记录表**

| 项目 | 实际结果 | 判定 | 证据位置或异常编号 |
|---|---|---|---|
| 日期、测试人、浏览器、构建号、端口、目标本体 |  |  |  |
| [Case 1](#case1) · 两张连接卡可读，指定分块能核对 |  |  |  |
| [Case 2](#case2) · M01 有一条引用，M02 无肯定引用 |  |  |  |
| [Case 3](#case3) · 中文模型发布 v1 |  |  |  |
| [Case 4](#case4) · 3 条实例，四句原文和歧义 |  |  |  |
| [Case 5](#case5) · 待审 0 条，批准后 1 条并能回查 |  |  |  |
| [Case 6](#case6) · newdb 在授权列表，记录令牌有效期 |  |  |  |
| [Case 7](#case7) · 专用测试库两份文件均可读 |  |  |  |
| [Case 8](#case8) · 同一本体的两条测试连接验证成功 |  |  |  |
| [Case 9](#case9) · 两个对象、五个属性、一个外键。单列 AI 依据是否通过 |  |  |  |
| [Case 10](#case10) · Q01 有一条引用，Q02 为零，已对照原文 |  |  |  |
| [Case 11](#case11) · 原分块修改后文档已变化，v2 必填，v1 不变 |  |  |  |
| 八项回归 · 反例编号及脚本结果 |  |  |  |
| 收尾、遗留问题、未测原因 |  |  |  |

**验收时分别给结论**　连接读取、结构导入、文档规则支持、事实审批与回查、增量修订是五个独立结果。没有直接依据时，不能只根据“模型生成成功”签收文档规则。更多部署细节见[三系统联调说明](THREE_SYSTEMS_MANUAL.md)、[增量同步](M11_SYNC.md)、[文档修订](M11_IMPACT.md)和[问答与追问](M12_LANGUAGE.md)。
