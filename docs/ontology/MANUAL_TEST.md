# New Ontology 三方联调手工测试手册

适用环境为 Windows、PowerShell、Docker Desktop 和 Edge。测试对象包括 New Ontology、Auto-Ontology、WeKnora 及本机 Ollama。页面与示例数据核对日期为 2026-12-16。

**第一次测试，先做 A。** 它只需要浏览器，能分别检查目录、文档和已发布的证据。要亲手从空白本体走到可查询的事实，做 B。要验证真实目录与文档如何一起影响模型，做 C。

| 路线 | 目标 | 入口与预计时间 | 会发生的写入 |
|---|---|---|---|
| [A 现有环境快查](#route-a) | 确认两条连接可读，复核原文，查看已有答案 | `15420` 和 `15443`，约 10 分钟 | 不改来源、模型或事实。查询可能留下计划和审计记录 |
| [B 固定答案练习](#route-b) | 用可重复的四句话走完发布、录入、候选、审批和回查 | `15446`，约 20～30 分钟 | 仅隔离工作区。可用工作区私有文档，无需 AI 和第三方令牌 |
| [C 真实三方联调](#route-c) | 读取 `newdb`，对照 WeKnora 规则建模，再从文档提取事实 | `15446`，约 30～50 分钟，另加解析等待 | 隔离工作区和专用测试知识库。可选择是否调用模型 |
| [D 文档修订与回归](#route-d) | 检查增量同步、v1 与 v2、金额精度、错误凭据和权限 | 已完成 C 的测试本体，按需执行 | 只改测试数据。部分反例需要专用账号、库或已有测试脚本 |

[环境检查](#environment) · [启动隔离工作台](#sandbox) · [复核上次真实推理](#last-preview) · [排错](#trouble) · [收尾和记录表](#record)

> **数据边界**　日常环境的 `newdb` 只读，`MyWiki01` 只浏览。不要在日常本体上点「生成表与关系」「应用至草稿」「提交审阅」「确认并发布」「同步知识库」或「停用」。不要用错误令牌试探已有连接。上次批准的一次真实推理已经完成。本文中的推理操作由测试人员在确认本轮数据范围后手动发起。

## 先看懂数据从哪里来

| 系统 | 在本测试中负责什么 | 能证明它工作的证据 |
|---|---|---|
| Auto-Ontology | 提供数据库目录、字段、主键、外键 | 按名称选出 `newdb`，实际读到两个对象、五个属性和一条关系 |
| WeKnora | 将文档解析为可回读的分块 | 文档已启用、解析成功，分块编号、位置和原文能对上 |
| New Ontology | 管理来源、草稿、表、版本、实例、候选和审批 | 有独立的发布记录、已批准事实、计划和执行回执 |
| Ollama | 在本机根据已选输入生成建议 | 预览中可查看建议、目录映射和原文定位。推理成功本身不能证明建议有业务依据 |

从目录导入只带回结构。工作台里的实例来自绑定的 Base。文档产生的候选须复核后才能作为肯定事实引用，批准事实也不会替你回填业务表中的关联字段。

<a id="environment"></a>
## 1. 环境、登录和启动

### 1.1 常用入口

| 地址 | 用法 | 正常现象 |
|---|---|---|
| [本体库](http://127.0.0.1:15420/ontology) | 日常工作台 | 可见本体列表和「第三方集成」入口 |
| [第三方集成](http://127.0.0.1:15420/ontology/integrations) | 在「目标本体」下拉框切换 | 同一目标下分别有 Auto-Ontology、WeKnora 两张卡片 |
| [Auto-Ontology](http://localhost:3000) | 使用该系统账号登录 | 未登录时跳到 `/login` 正常 |
| [WeKnora 登录](http://127.0.0.1:18081/login) | 使用 WeKnora 账号登录，切换到正确的租户或空间 | 能从知识库列表进入有权限的库 |
| [WeKnora API 健康检查](http://127.0.0.1:18082/health) | 浏览器或 PowerShell 打开 | HTTP 200。连接表单填根地址，不附加 `/health` 或 `/api/v1` |
| [Ollama 模型列表](http://127.0.0.1:11434/api/tags) | 只检查本机模型 | 列表中有 `qwen2.5:3b`，此操作不发起推理 |

本机版 New Ontology 使用本机工作区身份。团队版按组织入口登录。WeKnora 网页账号、WeKnora API Key、Auto-Ontology API Token 分开使用。已有可用连接时可以直接做 A，无需查看或重建密钥。

### 1.2 服务已在运行时先检查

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
- 只做 B 的本地文档流程时，无需启动 Auto-Ontology、WeKnora 或 Ollama。

### 1.3 仅在相应服务停机时启动

下表每行都是独立操作。请先确认端口归属，避免中断其他人的联调。

| 服务 | 在 `D:\code\MyBase` 执行 | 注意事项 |
|---|---|---|
| New Ontology | `.\new-ontology\start-ontology.bat` | 等待 Web 就绪，保留窗口。它启动日常 `15420`、PostgreSQL、RustFS 和本地 Worker，不会自动启动 `15443` 或 `15446` |
| Auto-Ontology | `.\auto-ontology\restart.bat` | 可能重建应用容器。启动后再执行 `--check` |
| WeKnora | `.\WeKnora-main\restart.bat --no-pause` | 脚本会释放 18081、18082 两个端口并重启本机试验栈，先确认没有应保留的占用进程 |
| Ollama | 打开已安装的 Ollama 应用 | 确认本机模型列表和工作台所示模型一致。只做非 AI 路线时可跳过 |

<a id="route-a"></a>
## 2. A 路线 · 不改现有模型的快速检查

### A1　找到已登记的两个来源

1. 打开[已有双来源本体](http://127.0.0.1:15420/ontology?open=m70359606&discovery=1)。记录顶部本体名称和当前版本。核对时该本体尚未发布。
2. 从本体顶部点「第三方集成」。查看「目标本体」是否为刚才的名称。直接打开集成首页时可能默认选中列表第一项。
3. 在 Auto-Ontology 卡片找到数据库为 `newdb` 的已启用连接，点「测试读取」。预期为「只读目录可用 · 2 个对象」。若只显示「正在编译」，暂记为连接可达，稍后再测目录。
4. 在 WeKnora 卡片找到对应 `MyWiki01` 的连接，点「测试读取」。预期为「知识库可读」。连接名称可以是自定义别名，可用知识库 ID 核对。图关闭时仍能按文档读取分块。
5. 若链接失效，从[本体库](http://127.0.0.1:15420/ontology)选择原本体后重做第 2 步。不要为了找连接而在日常环境重复新建。

**通过条件**　两张卡片在同一个目标本体下分别读取成功。「已登记」只说明保存过配置。建议截一张同时包含目标本体和两条连接状态的图，遮住敏感标识。

### A2　找出上次推理所用的真实片段

1. 从 Auto-Ontology 卡片点「打开建模建议」。在「选择建模依据」点「选用目录并浏览 WeKnora」。
2. 若没有快捷按钮，勾选「AI 自动建模」，在「扫描或导入」选 `newdb` 对应的目录连接，在「建模文档」选 `MyWiki01` 对应的 WeKnora 连接。不要点「同步知识库」。
3. 展开「知识库文档」，可按标题或文件名搜索。找到已启用、解析完成的文档，点「选择分块」。列表每页 10 条，可以翻页。
4. 本机上次读取到 1 份文档、12 个分块。页面编号从 1 开始。勾选**分块 10**，在「起始位置」输入 `1029`，点「核对所选原文」。起始位置仅在分块长度超过 1,600 时出现。
5. 上次这块的长度为 1,711，位置区间为 `[1029, 1711)`，共 682 个 UTF-16 单元。该段讨论软件缺陷和回归验证。若修订号、内容或长度已改变，请按当前原文记录，不能仅凭相同序号认定是旧证据。
6. 确认片段卡片下方显示推理确认框。**停在这里**，不要勾选确认或生成。可点「移除片段」结束。核对后「建模文档」下拉框回到“继续添加”是正常现象，已选内容在下方卡片。

**通过条件**　能定位并核对原文，未新增建模预览、草稿和发布版本。此步骤验证读取能力，不能据此声称 `MyWiki01` 已证明任何物料质量事实。

### A3　查看已批准证据的正反例

打开[独立只读质检演示](http://127.0.0.1:15443/ontology?open=mf7b0eedd&questions=1)。这个端口的演示数据来自单独的质检样例，与 A1 的日常本体及 `MyWiki01` 分开。若端口没有启动、链接失效或试验授权过期，记录“演示受阻”，改走 B。

1. 在「指标与问答」输入 `M01 的文档证据`。保持「使用本机 AI 理解本次问题」未勾选，点「生成计划」。
2. 展开「查看结构化查询计划」，确认起点为 M01、需要核验文档证据，再点「执行计划」。
3. 打开「执行回执 · v1」，检查表内直接关联数和文档引用数。该演示预期为 **0 条直接关联、1 条已核验文档引用**。点「回查原文」，核对 M01、涉及、Q01 均在同一句中。
4. 把问题改成 `M02 的文档证据`，重新生成并执行计划。预期没有肯定引用。显示「无法回答」或无可用依据时，重点检查是否错误地把否定句当成肯定事实。

[既有演示回查截图](evidence/7k7egrvnbvbbHNYH09XgK/06-answer.png) · [当次演示数据说明](M12_LANGUAGE.md)

<a id="sandbox"></a>
## 3. 为 B、C、D 启动隔离工作台

已有专用测试部署时，用自己的测试地址替换下文的 `15446`，并先确认库、桶、账号都属于测试环境。以下是这台电脑的操作，使用已有的 `ontology_test_mvp` 测试库和 `ontology-mvp-test` 桶。它们是共享测试资源，每次都**新建带日期和姓名缩写的本体**，不要复用他人的模型。

### 3.1 启动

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

构建成功后，另开窗口回到 3.1。若仓库没有预置测试配置或专用存储，先使用 A，不要在日常本体上练习写入。

</details>

### 3.2 每条写入路线的共同起点

在 `15446` 的「本体库 → 新建本体」输入唯一名称，例如 `QA-B-质检-1216-LX` 或 `QA-C-目录-1216-LX`。**明确选择「空白」**，点「创建本体」。确认顶部名称正确、状态为「草稿」，记下地址栏中的本体标识。若本体已有模型或处于待审阅状态，返回另建空白本体。

<a id="route-b"></a>
## 4. B 路线 · 不用 AI 跑通质检取证

此路线使用仓库的中文样例，练习“物料涉及质量问题”。真实 `newdb` 中的外键方向相反，两套用例请分开建本体。

### B1　导入固定模型

1. 打开 `QA-B` 本体的「建模建议」。保持「AI 自动建模」未勾选。
2. 「扫描或导入」选「本地 JSON / YAML 文件」，在「模型文件」选择 [quality-model.json](examples/quality-model.json)。本机路径为 `D:\code\MyBase\new-ontology\docs\ontology\examples\quality-model.json`。
3. 点「预览文件」。检查两个对象「物料」「质量问题」，三个属性「编号」「名称」「问题编号」，以及「物料 → 涉及 → 质量问题」。反向名称为「影响」，允许一个物料涉及多个问题。
4. 点「仅选全部新增」。空白本体应选中 6 个新增项。检查无误后点「应用至草稿」。若显示“没有新增或修改”，先核实本体是否已做过此用例。
5. 打开「模型设计」。确认「编号」和「问题编号」分别是对应对象的业务键。「名称」可以重复。草稿尚未发布。

### B2　生成表并发布 v1

1. 进入「数据映射」。确认两个对象均未绑定。点「生成表与关系」，核对弹窗后确认。不要点「匹配已有业务表」来绑定其他人的测试数据。
2. 检查物料表、质量问题表、两端业务键及关系字段均已回填。点「检查数据」。两个表此时允许为空，不应出现业务键、关系目标或映射错误。若有手工修改，先点「保存草稿」。
3. 打开「审阅与版本」，比较当前草稿和当前发布版。在「变更说明」填 `QA-B 首次发布质检模型`，点「提交审阅」。
4. 状态变为「待审阅」。可选反例为先填写理由并「退回」，确认回到可编辑状态且没有新版本，再重新提交。最后点「确认并发布」并确认弹窗。本机模式允许本人复核，团队模式请换另一位有复核权限的成员。
5. **通过条件**　顶部显示「v1 已发布」，「发布记录」有 v1 和发布摘要。「实例探索」可以新增记录。仅提交审阅时还不能把草稿当作发布版。

### B3　录入实例

进入「实例探索」，点对象名称切换当前表。每行都单独点「新增实例」，填好后「保存实例」。

| 对象 | 编号或问题编号 | 名称 | 关系 |
|---|---|---|---|
| 质量问题 | Q01 | 无此字段 | 留空 |
| 物料 | M01 | 包装 | 留空 |
| 物料 | M02 | 包装 | 留空 |

确认物料共 2 条、质量问题共 1 条。故意让物料同名来测试消歧。两条物料的「涉及」关联都保持为空，便于区分表内关联和文档证据。可尝试再次录入编号 M01，预期被业务键校验拦截，物料总数仍是 2 条。

### B4　准备四句原文并试抽取

1. 进入「文档与证据 → 来源管理」。「来源类型」选「工作区文档」，「文档」选「新建私有 Doc」。来源名称填 `QA-B-质检记录`。
2. 把下面四行完整复制到「文档正文」，点「添加来源」，再点「测试读取」。也可以直接复制 [quality-facts.txt](examples/quality-facts.txt) 的内容。

```text
M01 涉及 Q01。
M02 不涉及 Q01。
M01 可能涉及 Q01。
包装涉及 Q01。
```

3. 在「抽取模板 → 证据来源」选择刚刚创建的来源。勾选「涉及 / 影响」，点「试抽取」。
4. 对照下表核对原文和候选含义。试抽取阶段不应新增已确认事实。再点「生成候选」，保持页面打开，等抽取任务完成。

| 原句 | 应识别的结果 | 本轮操作 |
|---|---|---|
| M01 涉及 Q01。 | 肯定，唯一匹配 M01 和 Q01 | 唯一需要批准的一条 |
| M02 不涉及 Q01。 | 否定 | 不作为肯定事实审批 |
| M01 可能涉及 Q01。 | 不确定 | 保留待核实 |
| 包装涉及 Q01。 | 两个物料同名，起点不唯一 | 保持歧义，不能随意指定 M01 |

### B5　审批前后各查一次

1. 在「候选箱与事实」点「回查原文」。找到第一句，只对这一条点「提交复核」。此时已确认事实仍应为 **0**。不要批量送审全部四条。
2. 打开「指标与问答」，输入 `M01 的文档证据`。关闭 AI 理解问题，点「生成计划」，核对起点及证据范围后「执行计划」。审批前应没有已核验的肯定引用。
3. 回到「文档与证据」，必要时重新选择来源并点「回查原文」。对刚才的待审项点「批准并合并事实」。预期已有 **1 条**已确认事实。
4. 回到「指标与问答」。重新生成并执行计划，展开「执行回执」，点结果中的「回查原文」。预期 **0 条表内直接关联，1 条已核验引用**，原句为 `M01 涉及 Q01。`。
5. 再问 `M02 的文档证据`。不应把否定句或同名项当成 M02 的肯定证据。若结果不符，先检查是否提前填了表内关联、选错版本或误批了其他候选。

**记录结论**　B 通过说明 New Ontology 本地发布、抽取、审批和查询链路可用。只有 C 中实际读到两个外部来源后，才能记录三方联调通过。

<a id="route-c"></a>
## 5. C 路线 · 用真实目录和测试文档联合建模

**预期结果**　从 Auto-Ontology 读取 `newdb` 的结构；在 WeKnora 的独立测试库里提供相关规则和实例证据；由 New Ontology 生成并审阅模型，最后从问答结果回查原文。

本路线需要两套可用凭据和一个可写的**专用测试知识库**。如果没有这些权限，先完成 A 和 B，将 C 记为受阻。不要往 `MyWiki01` 上传以下测试材料。测试文件是虚构数据。

### C1　准备 WeKnora 测试知识库

1. 打开 [WeKnora 登录页](http://127.0.0.1:18081/login)。使用测试账号登录，确认右上角租户或空间。新建文档知识库，例如 `QA-物料质检-1216-LX`。选择本环境已验证可用的嵌入模型。文档目录和分块读取不要求开启图谱。
2. 在本机 `D:\code\MyBase\new-ontology\docs\ontology\examples` 找到以下两个 UTF-8 文件。只上传这两个，先别上传 v2。

| 文件 | 用途 | 核对重点 |
|---|---|---|
| [joint-material-v1.txt](examples/joint-material-v1.txt) | 建模依据 | 含目录原名、两个业务键，末行说明 Issue Description 选填 |
| [joint-facts.txt](examples/joint-facts.txt) | 发布后抽取实例事实 | 只含 Q01、Q02、M01、M02 和“包装”的四句 |

3. 等两份文档都显示解析完成、已启用。在文档详情打开分块，核对正文完整。记录规则文档的标题、分块、修订号，以便 D 中对比。若只看到文件名，先解决解析和索引问题。
4. 在 WeKnora 的 API 集成设置创建**只允许该测试知识库**的 `retrieve` 凭据。若用平台 Key，另记所属租户 ID。若用 Bearer，填写用户访问令牌，过期后需要更新。网页密码和 Slack App Token 都不能用作这里的 API Key。
5. 找不到知识库 ID 时，可在详情页按 F12，打开「网络 / Network」，刷新页面，找到 `GET /api/v1/knowledge-bases/{id}`，核对响应中的 `data.id` 和 `data.tenant_id`。不要复制请求头、Cookie 或完整网络日志。

<details>
<summary>只有单个 Markdown 文件时，复制下列两段，分别保存成 UTF-8 文本文件</summary>

**joint-material-v1.txt**

```text
Material 表示物料。
Material 的业务键是 Material Code。
Material的Material Name 必填。
Quality Issue 表示物料质量问题。
Quality Issue 的业务键是 Issue Number。
Quality Issue的material_code 对应 Material的Material Code。
Quality Issue的Issue Description 选填。
```

**joint-facts.txt**

```text
Q01 涉及 M01。
Q01 不涉及 M02。
Q02 可能涉及 M01。
Q02 涉及 包装。
```

</details>

### C2　确认 Auto-Ontology 数据源

1. 登录 [Auto-Ontology](http://localhost:3000)，在 Settings → Connections 核实 `newdb` 已连接、采集完成。在 [Import / Export](http://localhost:3000/settings/import-export) 的 Export Model 中检查是否能选择 `newdb`。本次无需导入或重置模型。
2. 在 [Account → API Tokens](http://localhost:3000/account/api-tokens) 准备测试令牌。使用者需要 `chat:use` 和 `modelInterchange:export` 对应权限，以及此目录的读取权限。
3. 若数据库已创建但下拉框中没有它，先检查目录采集、表可见性和账号授权。不要切回其他示例库，也不需要手填数据库 UUID。

### C3　把两条连接登记到同一个本体

在隔离工作台按 3.2 新建 `QA-C` 空白本体，从顶部点「第三方集成」。确认「目标本体」正是 `QA-C`，再按下表分别点两张卡片上的「添加连接」。

| 表单项 | Auto-Ontology | WeKnora |
|---|---|---|
| 连接名称 | `QA-结构-newdb` | `QA-质检文档` |
| 配置方式 | 若显示此项，选「填写服务地址与凭据」 | 同左 |
| 服务根地址 | `http://127.0.0.1:3000` | `http://127.0.0.1:18082`，此处用 API 端口 |
| 凭据类型 | `API Token（X-API-Key）` | `知识库 API Key`，或按真实令牌类型选 Bearer JWT |
| 访问凭据 | C2 的令牌 | C1 的检索凭据 |
| 目标范围 | 点「读取数据库」，从「数据库名称」中选 `newdb` | 填 C1 的知识库 ID。平台 Key 必填租户 ID |
| 保存后 | 点「保存连接 → 测试读取」 | 点「保存连接 → 测试读取」 |

**通过条件**　刷新页面后，重新选择 `QA-C`，两张卡片都在且可读。Auto-Ontology 返回 2 个对象。WeKnora 新凭据验证通过，能读到文档和分块。若显示“暂未找到可验证的分块”，需回 C1 确认内容已解析，不能把这一步记为完整通过。

### C4　先单独检查目录结构

点 Auto-Ontology 卡片中的「打开建模建议」。保持「AI 自动建模」关闭，在「扫描或导入」选择 `QA-结构-newdb`，点「扫描并比较」。首次与空白本体比较时按下表逐项核对。

| 对象 | 业务键 | 其他属性 | 关系 |
|---|---|---|---|
| `Material` | `Material Code` | `Material Name`，必填 | 被质量问题引用 |
| `Quality Issue` | `Issue Number` | `material_code`、`Issue Description` | `关联 Material · material_code` 指向 `Material` |

- 本机快照为 **2 个对象、5 个属性、1 条关系**。这 8 项是模型定义，数据库中的行不会自动显示为 8 个实例。
- 起点是 `Quality Issue`，终点是 `Material`。`material_code` 是普通属性，关系字段可链接到一条 Material 实例。不要把属性值当作已经建立的关系。
- 检查「损失与待确认项」。列样本、外部凭据和 SQL 正文不随目录导入。核对键、关系方向和物理绑定后再决定是否采纳。

**两条分支选一条。**

- **只验证目录和文档取证**：点「仅选全部新增 → 应用至草稿」，跳到 C6。无需模型推理，可完成 C7，但没有 AI 采纳依据的字段不能用来验证 D1。
- **要测联合建模和修订**：点「取消预览」，不应用本次目录扫描，保持草稿空白，进入 C5。这样可以直接观察联合建议中的全部新增项。

### C5　一次前台联合推理

1. 在「建模建议」点「选用目录并浏览 WeKnora」。若有多个来源，手动勾选「AI 自动建模」，「扫描或导入」选 `QA-结构-newdb`，「建模文档」选 `QA-质检文档`。
2. 展开「增量同步与变更建议」，在**本次专用库**点「同步知识库」，保持页面打开直至“同步完成”。记下文档数、分块数和检查点。同步会逐页扫描该库，**不会调用语言模型**。仅有单片段读取许可时跳过整库同步和 D1。
3. 在下方目录搜索 `joint-material-v1`，点「选择分块」，仅勾选含末行“选填”的一块，点「核对所选原文」。核对原文卡片、起始位置和可见的完整句子。不要勾选事实文件。每轮最多 4 个片段，单片段最多 1,600 个 UTF-16 单元，序列化输入总计不超过 6,000 字符。
4. 在「业务建模需求」粘贴以下内容，确认上方显示「本机 Ollama / qwen2.5:3b」。

```text
请根据目录和物料质检规范，为 Material、Quality Issue 分别写中文业务说明。
保持目录中的对象名、原字段名与业务键不变。
Material 的键是 Material Code，Quality Issue 的键是 Issue Number。
保留已有外键方向，核对 Material Name 与 Issue Description 的必填要求。
不新增对象、关系或指标，不输出实例。缺乏直接文档依据时请说明。
```

5. 先检查未确认时「生成 AI 建模建议」不可点。确认本次输入范围后，**关闭「深度复核」与「后台生成」**，再勾选「确认将需求……交给本机 Ollama」，只点一次「生成 AI 建模建议」。深度复核会增加一次模型调用。修改来源、片段或需求后要重新确认。超时先查当前请求状态，不要连续点击。
6. 在「三方比较」展开目录映射和原文定位。检查两个对象、业务键、五个属性和原外键。展开 `Issue Description` 的依据，应能定位到“选填”原句，检查建议仍为可选。至少有一个字段的定位准确，才能将“文档参与规则判断”记为通过。
7. 对照「建议 / 上次采纳 / 当前草稿 / 来源」。只有目录映射的条目，记录为目录提供。显示「无直接文字匹配」时不要把模型描述当作原文。关系的自动名称可能没有逐字命中，需对照外键核实。有冲突时展开原句复查，未解决就停止，别为启用按钮而勾选同意。
8. 截图保存比较结果。只做预览测试到此结束。要继续测试发布，确认无误后点「仅选全部新增」，检查关键字段完整，再点「应用至草稿」。这一步只改测试草稿。

[目录映射与原文定位示意图](evidence/EBmC-BgUjQCZeFFbIbvqg/12-joint.png) 使用模拟目录，供识别界面。不要把示意图作为本次真实测试证据。

### C6　发布并录入最少数据

1. 参照 B2 在 `QA-C` 生成独立表、检查数据、提交审阅、确认并发布 v1。不要复用 B 已生成的中文表。
2. 若走 C5，展开「审阅与版本 → AI 建模依据与采纳记录 → 检查来源变化」。预期结构目录和文档均为“与采纳时一致”。再展开「v1 发布时的建模依据」核对记录。
3. 在「实例探索」先创建两条 Material，再创建两条 Quality Issue。每行单独保存。

| 对象 | 业务键字段和值 | 名称或描述 | 其余字段 |
|---|---|---|---|
| Material | Material Code = M01 | Material Name = 包装 | 无 |
| Material | Material Code = M02 | Material Name = 包装 | 无 |
| Quality Issue | Issue Number = Q01 | Issue Description = 表面划痕 | `material_code` 和关联均留空 |
| Quality Issue | Issue Number = Q02 | Issue Description = 包装破损 | `material_code` 和关联均留空 |

这里按本机可选外键的快照构造未关联实例，便于单独验证文档证据。若现场已把外键或关系改成必填，先按真实约束填写，记录原有直接关联数量，后面分别比较表内关联数和文档引用数。不要为测试放松正式约束。

### C7　从 WeKnora 生成事实，再回查原句

1. 「文档与证据 → 抽取模板 → 证据来源」选 `QA-质检文档`。点「浏览知识库文档」，只勾选 `joint-facts.txt`。保持「图谱检索词」为空。指定文档优先于检索，最多可选 8 份。
2. 在「允许抽取的关系」勾选从 `Quality Issue` 指向 `Material` 的关系。**在这一行的同义词输入框填写 `涉及`**，把文档中的动词与目录关系对应起来。不要只填到“业务示例”。
3. 点「试抽取」，逐句核对下表。再点「生成候选」，等任务完成，打开「候选箱与事实 → 回查原文」。

| 测试原句 | 应看到的结果 | 处理 |
|---|---|---|
| Q01 涉及 M01。 | 肯定，起点 Q01，终点 M01 | 提交复核 |
| Q01 不涉及 M02。 | 否定 | 不作为肯定依据 |
| Q02 可能涉及 M01。 | 不确定 | 不批准 |
| Q02 涉及 包装。 | 包装同时对应 M01、M02，终点不唯一 | 保留歧义 |

4. 提交第一条后先查 `Q01 的文档证据`，应没有已批准肯定引用。只对第一条点「批准并合并事实」。重新生成并执行查询计划，预期出现 **1 条已核验引用**。点「回查原文」，应能定位到测试文档中的 `Q01 涉及 M01。`。
5. 再查 `Q02 的文档证据`。不能得到肯定引用。确认来源是 WeKnora 而非本地 Doc，记录版本号、执行回执、引用数和原文位置。

**通过条件**　同一测试本体能用真实目录发布、按真实 WeKnora 分块提取候选，且只有经批准的肯定事实可回查。C4 的非 AI 分支应把“联合推理”标为未执行。

<a id="route-d"></a>
## 6. D 路线 · 从文档修订到 v2

### D1　把选填改为必填，验证不会自动发布

前提是 C5 已采纳包括 `Issue Description` 在内的建议，C6 已发布 v1，并且在同一账号、同一本体、同一来源完成过一次知识库同步。若 v1 已是必填，或原文没有定位到该属性，请先查清差异，不能把“无变更”直接记为成功。

1. 在 `QA-C` 的「审阅与版本」展开 v1，记录当前版本、草稿修订号及规则文档的位置。确认 Q01、Q02 均填有问题描述。
2. 打开 WeKnora 的**测试库**，找到 `joint-material-v1.txt`。进入分块详情，编辑原分块中的最后一句。按 [joint-material-v2.txt](examples/joint-material-v2.txt) 将 `Quality Issue的Issue Description 选填。` 改为 `Quality Issue的Issue Description 必填。`，其他内容保持不变。等待索引完成。
3. 核对文档 ID 和分块 ID 是否仍相同。若当前账号只有检索权限，请由有测试库编辑权限的人员操作。不要把 v2 当作另一份新文档上传来代替原位编辑。
4. 返回「审阅与版本 → AI 建模依据与采纳记录」，点「检查来源变化」。预期目录仍一致，规则片段显示“已变化”。若原文暂时无法核验，先核对授权、启用状态和索引。
5. 打开「建模建议 → AI 自动建模」，在「建模文档」重新选测试库。展开「增量同步与变更建议 → 同步知识库」。完成后查看「受影响的模型项」，在「变更依据」选择原规则文档对应的条目。同步和差异分析本身不发起模型推理。
6. 核对 `Issue Description` 的「必填」从“否”变“是”，原文为新句子。仅勾选这一项，点「采纳文档变更（1）」。预期草稿修订号增加，**对外版本仍是 v1**。若提示人工修改、锁定、冲突或证据失效，先核查原因。
7. 在「数据映射」点「检查数据」。若发现历史实例描述为空，先在测试数据中补全，再检查。确认影响后提交审阅并发布 v2。对比 v1、v2，预期仅目标约束改变，业务键、物理映射和实例保留。检查「v2 发布时的建模依据」及修订记录。
8. 重新同步且不修改任何文档，预期不新增相同修订。旧预览重复提交应被拒绝。事实与版本关联，发布 v2 后要验证 v2 引用时，按 C7 在 v2 上复核，不要默认沿用 v1 的批准结果。

**如果分块 ID 改变**　记录“旧块移除、新块新增”。先检查失效提示，尝试从「变更依据」切换到其他有效项，再重新选择新块核对。此时不能判定“同块修订已通过”。需要重新生成建模建议时先确认新的输入范围和推理次数。

[增量同步操作图](evidence/NeWNh0bm7XJLmtmkFGkpW/09-sync.png) · [修订比较示意图](evidence/FQkZlfzG9yYzmOf8v6qPq/11-impact.png)

### D2　八项修复回归表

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

**金额对照**　此例使用独立的采购模型，和 C 路线的两个对象无关。若没有该模型，使用 D3 的修订脚本。原始整数按分存储，指标聚合为金额求和，原始值小数位为 2，显示单位为元。先建立金额“大于”的筛选条件，再验证文档“超过20万元”的建议把存储阈值设为 `20000000`。严格“大于”不含等号。

| 原始金额（分） | 显示金额（元） | 应计入 |
|---:|---:|---|
| 500000 | 5,000.00 | 否 |
| 20000000 | 200,000.00 | 否 |
| 20000001 | 200,000.01 | 是 |

### D3　可选的辅助验证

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
## 7. 复核上次真实联合推理，不再次调用模型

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

若显示 `Preview not found`，先确认库名和历史数据保留情况。不要用重新推理替代原记录核查。上次结果证明目录、片段和模型能一起工作，文档对领域规则的支持还需要用 C5 的正例单独验收。

<a id="trouble"></a>
## 8. 遇到问题时怎么查

| 现象 | 先查什么 | 如何继续 |
|---|---|---|
| 打开链接只看到本体库 | 地址中的本体是否在当前库、是否已归档 | 先分清 `15420`、`15443`、`15446`，再从对应本体库选择模型 |
| 集成页两张卡都空 | 「目标本体」是否正确 | 回到目标本体，从顶部进入「第三方集成」。连接按本体登记，不会自动跨本体复制 |
| 看不到添加连接或编辑按钮 | 团队角色、来源范围、工作空间白名单 | 让来源管理员核对 `source` 角色、`sources` 和连接的 `spaces`。详见[团队权限与发布说明](RELEASE.md) |
| `newdb` 不在下拉框 | 连接端口、账号权限、数据库是否已采集 | 在 Auto-Ontology 核实目录，回工作台点「刷新列表」。不能靠填写数据库 ID 绕过目录 |
| WeKnora 登录正常，连接测试失败 | 是否误把 18081 当 API、是否填错租户或令牌类型 | 核对 18082、知识库 ID、`retrieve` 授权和令牌有效期。401 常见于过期，403 常见于范围不足 |
| Wiki 显示异常或文档不可选 | 原文档是否解析完成、启用，分块是否有正文，索引是否成功 | 先检查测试文档、嵌入模型和解析服务，再分开验证 Wiki 页生成。不要直接重解析日常库原文件 |
| 找不到「选用目录并浏览 WeKnora」 | 是否正好各有 1 条可用连接，是否启用本机 AI | 多个来源时按 C5 手选；若提示草稿未保存或待审阅，先处理当前状态 |
| 核对原文后下拉框恢复默认 | 查看下方已选卡片和「移除片段」按钮 | 片段仍在时无需重复添加。若要增量同步，重新选择「建模文档」 |
| 生成按钮灰掉 | 需求、目录、片段、确认框及待审状态 | 重新核对输入后勾选确认。单次验证不要打开深度复核，不要点击多次 |
| `AI_LIMIT` 或上下文过长 | 总输入长度、对象数、重复片段 | 降低片段数并缩短需求。当前目录最多 12 个对象，单次输入上限含序列化开销 |
| 预览有对象但实例为空 | 是否只导入了目录、是否发布了表绑定 | 完成 B2/B3 或 C6。导入目录不会迁移 `newdb` 中的业务行 |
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
## 9. 测试收尾与验收记录

1. 保存脱敏截图。至少留一张双连接状态、一张目录和原文依据、一张 v1 发布记录、一组审批前后结果。若做修订，另存 v1/v2 对比和失效依据提示。
2. 确认当前窗口是 `15446`。需要保留结果时记下本体名称、版本和出处。临时测试模型可先撤回未决审阅，再在「审阅与版本」点「归档」。归档保留原表和记录，不能视作删除或数据擦除。
3. 仅撤销自己为这次测试创建的临时令牌。不要撤销日常连接使用的 Key。若还要回查证据，先保留专用测试库和授权。不要删除共享测试库、对象桶或 Docker 数据卷。
4. 用 Ctrl+C 结束本次 `15446` 的前台进程，关闭该 PowerShell 窗口。保留其他人的服务和日常 `15420`。未执行的项目如实填“未测”，环境缺失填“受阻”。

**可复制的记录表**

| 项目 | 实际结果 | 判定 | 证据位置或异常编号 |
|---|---|---|---|
| 日期、测试人、浏览器、构建号、端口、目标本体 |  |  |  |
| A1 两个来源分别测试读取 |  |  |  |
| A2 文档、分块、修订及位置 |  |  |  |
| A3 已发布样例的肯定与否定查询 |  |  |  |
| B1～B3 固定模型、v1、3 条实例、重复键拒绝 |  |  |  |
| B4～B5 四句极性、歧义、审批前后引用数 |  |  |  |
| C1～C4 专用库及 newdb 目录、业务键、外键方向 |  |  |  |
| C5 模型名、推理次数、字段直接依据、冲突 |  |  |  |
| C6～C7 发布版本、实例、已批准事实及回查 |  |  |  |
| D1 旧版本、目标字段、修订位置和新版本 |  |  |  |
| D2～D3 反例编号及脚本结果 |  |  |  |
| 收尾、遗留问题、未测原因 |  |  |  |

**验收时分别给结论**　连接读取、结构导入、文档规则支持、事实审批与回查、增量修订是五个独立结果。没有直接依据时，不能只根据“模型生成成功”签收文档规则。更多部署细节见[三系统联调说明](THREE_SYSTEMS_MANUAL.md)、[增量同步](M11_SYNC.md)、[文档修订](M11_IMPACT.md)和[问答与追问](M12_LANGUAGE.md)。
