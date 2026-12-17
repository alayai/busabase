# New Ontology、Auto-Ontology、WeKnora 三系统手工联调

多库联合建模、定时同步和采购对账的配置步骤见[M14～M16 运行手册](M1416_RUNBOOK.md)。

第一次操作请打开[图文手工测试手册](MANUAL_TEST.md)。已有连接从 [Case 1](MANUAL_TEST.md#case1) 开始。从头接入按 [Case 6～8](MANUAL_TEST.md#case6) 操作，然后看 [Case 9～11](MANUAL_TEST.md#case9) 的建模、取证和修订。手册附有[隔离工作台启动步骤](MANUAL_TEST.md#sandbox)、可上传文档和[验收记录表](MANUAL_TEST.md#record)。

## M11

在本体库按当前状态点击「开始建模」「查看审阅」或「进入问答」。建模时选择后台生成可以在刷新后查看原任务。来源发生变化时先核对差异，再决定重试或重新建模。发布后的工作区记录可从结果展开复核。完整操作见[M13 手册](M13_ACCEPTANCE.md)。

新版问答见[中文问答和追问操作](M12_LANGUAGE.md)。在工作台开启本机 AI 后，仅在勾选「使用本机 AI 理解本次问题」并生成计划时发送输入和授权候选词。更改问题后需要重新勾选。工作台先展示计划，再由用户选择执行。结果区域可继续追问月份、分组、等值筛选或原文依据。只读质检演示保留规则解析。

先在[第三方集成](http://127.0.0.1:15420/ontology/integrations)把两个来源登记到同一个本体。管理员配置 WeKnora 时仍需指定授权知识库和租户范围。建模者使用该连接即可浏览文档。当前本机可直接进入[已登记双来源的建模页](http://127.0.0.1:15420/ontology?open=m70359606&discovery=1)，其它环境请从本体库选择相应模型。

1. 在「建模建议」点击「选用目录并浏览 WeKnora」。该快捷入口只在恰好一个可用 Auto-Ontology 目录和一个可用 WeKnora 来源且配置本机 AI 时出现。有多个来源时勾选「AI 自动建模」，分别从「扫描或导入」和「建模文档」手动选择。
2. 输入标题或文件名，点「搜索」。目录按更新时间倒序，每页 10 条。只选已启用且解析完成的文档。点「选择分块」，勾选一个或多个文本分块。可以跨文档选择，遇到长分块可指定起始位置。原有 ID 输入可在「手动输入文档和分块 ID」下使用。
3. 点「核对所选原文」。每次建模最多 4 个片段，每段最多 1,600 个 UTF-16 单元，需求、目录和正文合计受 6,000 字符的序列化输入限制。核对是否含敏感内容，删除不合适的片段，再确认并发起推理。提示的「近期未采纳」「与上次一致」「原文有更新」按最近 10 次已采纳 AI 建议中同一分块及起始位置比较。
4. Auto-Ontology 只读提供结构目录。New Ontology 将选中的目录元数据、需求和核对过的片段交给本机 Ollama。生成预览后复核字段、键、关系及冲突。只有明确采纳才会写入草稿。数据映射时请确认已有 Base 或为试验单独建表，目录导入不包含业务行。
5. 打开「审阅与版本 → AI 建模依据与采纳记录 → 检查来源变化」。目录及各片段分别显示与采纳时一致、已变化或当前无法核验。出现变化时应重新生成建议并比较。检查本身不会提交、修改或发布模型。
6. 发布后，在「文档与证据」选择 WeKnora 来源，点「浏览知识库文档」，勾选最多 8 份文档。核对已发布关系和两端业务实例后试抽取，生成候选并提交复核，审批通过后才可作为肯定事实引用。
7. 在「流程指引」进入「查询发布版」。输入「M01 的文档证据」，点「生成计划 → 查看结构化查询计划 → 执行计划」。仅当所选案例包含已发布的 M01 和已批准事实时才会返回证据。表内直接关联和文档引用分别计数。点击「回查原文」核对来源、范围与句子。

8. 在三方比较中展开「目录映射」或「原文定位」，检查关联列、原文规则和逐句回查。复合键需完整采纳。出现冲突时请逐项复核，建议保留采纳说明。退回后请重新提交，旧审批单不能用于发布。
9. 在发布记录展开「vN 发布时的建模依据」，查看截至该版的采纳记录和该版本相对原提案的修改。输入「按行号统计采购合计」前，应先在采购明细模型发布对应别名和行号字段。核对执行步骤、分组参数和执行回执。当前质检演示库只提供质检样本。

图谱关闭时仍可按文档及分块读取。固定用例与复跑方式见[第四批验收](M11_M12_READ.md)。以下保留分步接入说明。

本机版可以在[第三方集成](http://127.0.0.1:15420/ontology/integrations)直接配置。选好目标本体，在 Auto-Ontology 下点“添加连接”，填根地址和凭据，点“读取数据库”，从“数据库名称”下拉框选中 `newdb` 并保存。已有连接点“编辑连接”会自动读取目录，留空访问凭据可沿用原凭据。切换数据库会停用旧来源，已发布模型和原库数据保留。WeKnora 仍按知识库 ID 配置。通过页面添加后可跳过第 3 节以及第 4、5 节重复登记来源的步骤。

用一个新建的“外部联调”本体走完两次读取。第一次从 Auto-Ontology 取模型定义，在 New Ontology 查看差异、采纳并发布。第二次从 WeKnora 读取实际文档分块，用已发布的关系和本地业务实例生成候选，复核后再回查原文。两项服务分别连接 New Ontology。

## 1. 准备 Auto-Ontology 的测试库与令牌

运行中的环境可用 `restart.bat --check` 核对四个容器的健康状态和数据库配置。脚本会实际连接 `newdb`，检查目录库的 Alembic 版本、必要表和后端健康接口。服务停止时预检会失败，需要启动时直接运行 `restart.bat`。旧来源一旦切换，关联的排队、执行中和失败待重试任务会被取消，尚未完成的加密任务输入会被清除。请在新来源下重新发起需要的任务。

本机在 `D:\code\MyBase\auto-ontology` 执行 `.\restart.bat --check` 可以预检，不会停服务。当前 Docker 项目位于 `E:\code\MyDSH2\auto-ontology`，D 盘入口通过本机专用的 `.env.deployment.local` 指向该目录。确认输出为正确目录和 `newdb` 后，如需启动或重启可执行 `.\restart.bat`。其他机器按实际部署目录配置，不要复制本机的目录指向。

1. 登录 [Auto-Ontology](http://localhost:3000)，打开 [Settings → Import / Export](http://localhost:3000/settings/import-export)。在 Export Model 里仅勾选一套获准用于试验的数据库，选择 Auto Ontology 原生格式并导出。若显示 No Databases Found，先在 Settings → Connections 配置测试数据源并完成采集，等目录中能看到表再导出。
2. 记下数据库名称、一张有业务键的表、一列和一条关联关系（若有），后面用它们核对模型预览。仅第 3 节的服务端环境变量配置需要从 YAML 取 `data_layer.databases[0].id`。
3. 打开 [Account → API Tokens](http://localhost:3000/account/api-tokens)，创建测试令牌。令牌所属用户需要读取编译状态的 `chat:use` 和导出模型的 `modelInterchange:export` 权限。New Ontology 连接公开网关 `http://127.0.0.1:3000`。

## 2. 准备 WeKnora 的测试知识库与分块

更新凭据时，工作台先测试知识库、文档目录和可用分块的列表及正文读取。验证失败会保留原凭据。新建空知识库可先登记。已有连接在有限的分页探测中找不到可验证的分块时，请先确认至少一份近期文档已启用并解析成功，再更新凭据。

核对规则建议时，请确保金额、单位和限定条件位于完整句子中。单次窗口为 1,600 个 UTF-16 单元，边界处的残句会跳过。原文缩短导致起点失效时，可切换到其他变更依据继续核对。工程单位保留原大小写。金额指标按原始值小数位换算，例如原始值以分存储，显示单位为元，精度为 2 时，超过 20 万元的筛选值应为 20,000,000 分。无法唯一确定单位或精度时需人工核实。

已有可访问的 0.9.1 测试实例时，直接使用它的 Web 和 API 根地址。从零在这台 Windows 电脑上测试时，可用下面的独立 Compose 项目，保留原 WSL 部署及其数据。该配置面向同级目录 `WeKnora-main`，需要支持 `!override` 的 Docker Compose 2.24.4 或更高版本。

本机需要 Docker Desktop 和 Node.js。先确认 18081 和 18082 上没有需要保留的其他服务，重启脚本会释放这两个端口。已有实例健康时可直接进行下方第 1 步。

```powershell
Set-Location D:\code\MyBase\WeKnora-main
.\restart.bat --no-pause
if ($LASTEXITCODE -ne 0) { throw '请先修正启动检查报告的问题' }
$wkCompose = @('-p','wk-ontology-trial','--env-file','.env.weknora-trial',
    '-f','docker-compose.yml','-f','docker-compose.windows.yml','--profile','neo4j')
docker compose @wkCompose ps -a
curl.exe --noproxy "*" -fsS http://127.0.0.1:18082/health
```

首次部署由脚本生成 `.env.weknora-trial` 和独立随机密钥。官方 v0.9.1 镜像的 `SYSTEM_AES_KEY` 需要 32 个 ASCII 字符。保留原文件和密钥，恢复数据卷前先恢复它们。发现未加密的历史凭据时应先加密迁移、轮换并撤销旧凭据。不要将密钥或完整 Compose 配置附在问题报告中。

脚本通过 `docker-compose.windows.yml` 加载日志过滤器并启动本机检索转发。Web 和 API 分别监听回环端口 18081、18082。首次拉镜像、加载模型和建立索引需要分别等待。如 API 超时，可用 `docker compose @wkCompose logs --tail 60 app` 检查状态。测试结束可执行 `docker compose @wkCompose stop`，下次仍通过 `restart.bat` 启动。

1. 打开 [独立 WeKnora 测试实例](http://127.0.0.1:18081)，按引导使用测试账号，配置可访问的嵌入模型，测试图检索时还需配置图抽取所需的聊天模型。在该空间新建文档知识库“质检联调”。
2. 新建一个 UTF-8 文件 `质检联调.txt`，粘贴下面四句，上传到该知识库。等解析和索引完成，打开分块，确认四句原文可读。需要验证图召回时，在知识库开启知识图谱，再处理该文档并等待图谱建成。

   ```text
   M01 涉及 Q01。M02 不涉及 Q01。M01 可能涉及 Q01。包装涉及 Q01。
   ```

3. 在 WeKnora 的 API 集成设置创建只允许该知识库的检索凭据（retrieve）。记录 **知识库 ID、所属租户 ID、上传文档 ID**。如页面只显示名称，用浏览器 F12 → 网络，重新打开知识库和文档，在 `/api/v1/knowledge-bases/{id}` 的响应取 `data.id`、`data.tenant_id`，在文档详情或分块列表请求 `/api/v1/chunks/{knowledge_id}` 取文档 ID。不要把单个分块 ID 填进文档 ID 输入框。

## 3. 把外部连接传给 New Ontology 的 Web 进程

以下命令在 **Windows PowerShell** 运行。如果只准备好了 Auto-Ontology，回答 WeKnora 问题时按回车即可先测第 4 节，稍后在新窗口重新运行本节加入第二个连接。涉及真实凭据的操作均在自己的终端完成。

```powershell
Set-Location D:\code\MyBase\new-ontology
$ErrorActionPreference = 'Stop'
$aoRoot = 'http://127.0.0.1:3000'
$aoDb = (Read-Host 'Auto-Ontology 测试数据库 ID').Trim()
if (!$aoDb) { throw '需要已授权的数据库 ID' }
$env:ONTOLOGY_SOURCE_AUTO = [Net.NetworkCredential]::new('', (Read-Host 'Auto-Ontology API Token' -AsSecureString)).Password
$profiles = @(@{id='ao-test'; kind='auto'; endpoint=$aoRoot; credentialRef='ONTOLOGY_SOURCE_AUTO'; scopes=@($aoDb)})
$aoHeaders = @{'X-API-Key'=$env:ONTOLOGY_SOURCE_AUTO}
Invoke-RestMethod "$aoRoot/api/semantic-compilation/status" -Headers $aoHeaders | Select-Object running,calculated

$wkRoot = (Read-Host 'WeKnora API 根地址，本机独立实例填 http://127.0.0.1:18082，暂不测则回车').Trim().TrimEnd('/')
if ($wkRoot) {
    $wkKb = (Read-Host 'WeKnora 知识库 ID').Trim()
    $wkTenant = (Read-Host 'WeKnora 知识库所属 tenant_id').Trim()
    if (!$wkKb -or !$wkTenant) { throw '需要实际知识库和租户 ID' }
    $env:ONTOLOGY_SOURCE_WK = [Net.NetworkCredential]::new('', (Read-Host 'WeKnora 检索 API Key' -AsSecureString)).Password
    $wkHeaders = @{'X-API-Key'=$env:ONTOLOGY_SOURCE_WK}
    $kb = Invoke-RestMethod "$wkRoot/api/v1/knowledge-bases/$wkKb" -Headers $wkHeaders
    if (!$kb.success -or $kb.data.id -ne $wkKb -or [string]$kb.data.tenant_id -ne $wkTenant) { throw '知识库或租户不匹配' }
    $profiles += @{id='wk-test'; kind='weknora'; endpoint=$wkRoot; credentialRef='ONTOLOGY_SOURCE_WK'; tenant=$wkTenant; scopes=@($wkKb)}
}
$env:ONTOLOGY_CONNECTIONS = ConvertTo-Json -InputObject $profiles -Depth 5 -Compress
```

Auto-Ontology 状态应返回布尔字段 `running`、`calculated`。等 `running` 为 false，并确认前面能导出测试库。远程服务的根地址使用 HTTPS，WeKnora 的地址末尾不要加 `/api/v1`。遇到 401、403 时先解决本步骤对应的账号或权限。

在原启动窗口用 Ctrl+C 停掉旧的 **New Ontology Web**，接着在**刚录入环境变量的窗口**运行 `.\start-ontology.bat`。打开 [New Ontology 工作台](http://127.0.0.1:15420/ontology)，新建名为“外部联调”的空白本体。工作台的两个入口都在打开本体以后。

## 4. 走通 Auto-Ontology → 本地发布版本

1. 在“外部联调”进入 **建模建议 → 来源管理**，来源类型选 **Auto-Ontology · ao-test**，按名称选择数据库，来源名称填“外部目录”，点 **添加来源 → 测试读取**。预期显示“只读目录可用 · N 个对象”。若提示模型正在编译，目录连接已通，待编译结束再验证模型。
2. 在 **选择建模依据 → 扫描或导入** 选刚登记的“外部目录”，点 **扫描并比较**。核对第 1 节记下的表、字段、关系端点和方向。如果远端库没有语义关系，记录该现象，选一对对象在本地补上用于后续试验的关系。
3. 在预览勾选相关新增项及其依赖，点 **应用至草稿**。去 **模型设计** 核对对象、编号业务键和关系。记下至少一个确实来自远端的对象名、来源数据库 ID 和预览截图。
4. 打开 **数据映射**，对需要录入实例的对象点 **生成表与关系**，或绑定本次试验专用的 Base。检查数据，在 **审阅与版本** 提交、复核并发布。记下本体和版本号，再扫描同一个未变化的来源，检查已采纳的相同项没有变成第二套对象。

## 5. 用同一个已发布本体走通 WeKnora → 候选 → 事实

**使用真实导入关系**可以验证两个外部服务的结果在同一业务关系上相遇。选第 4 节来自 Auto-Ontology 的两个对象与一条已发布关系，在 **实例探索** 给起点和终点分别录入可区分的业务编号。如起点为订单、终点为供应商、关系为“向其采购”，可用订单 `PO-T01`、供应商 `S-T01`。在同一 WeKnora 测试库上传一句与实际标签一致的文档，例如“PO-T01 向其采购 S-T01。”记录它的文档 ID。不要提前在 Base 手工填写待验证的关联，若该关系必填可为本次试验使用可选关系再发布。

**要用固定答案检查抽取**，可以在同一本体的“建模建议”追加 [质检模型](examples/quality-model.json)，选择 **本地 JSON / YAML 文件 → 预览文件 → 仅选全部新增 → 应用至草稿**。先核对是否已有同名对象或关系，再对新增对象生成表、审阅并发布。录入物料 `M01`、`M02`，两条名称均填“包装”，以及质量问题 `Q01`，将关联留空。用第 2 节的四句文档。质检模型的对象来自本地样例，应与第 4 节真正从远端采纳的对象分别记录。

1. **文档与证据 → 来源管理**。选 **WeKnora · wk-test**，选测试知识库，来源名称填“质检库”，点 **添加来源 → 测试读取**。预期显示“知识库可读”。图关闭时仍可按文档 ID 读取。
2. 在 **抽取模板** 选“质检库”，点击 **浏览知识库文档** 勾选测试文档，也可手填 ID。勾选对应的已发布关系，点 **试抽取**。预期命中实际分块，预览可对照原文，候选箱没有新增。勾选或手填的文档 ID 优先于检索词。
3. 点 **生成候选**，保持页面打开直到任务完成。核对起点、终点、原句和极性。固定用例中第一句应匹配 `M01 → 涉及 → Q01`，第二句是否定，第三句是不确定，第四句的“包装”有两个匹配物料。保留歧义或选择实例并填写依据。
4. 仅对肯定句点 **提交复核**。此时已确认事实数应与之前相同。再点 **批准并合并事实**，预期该肯定事实增加一条。点 **回查原文**，检查返回的是 WeKnora 那份文档里的原句。事实按发布版本保存，Base 业务字段另行维护。
5. 单独验证搜索。清空 **指定文档 ID**，在 **图谱检索词** 填“质检 M01 Q01”或实际订单号并试抽。记录页面显示的召回方式。图开启且命中来源块才记为图召回成功。图关闭、服务暂不可用或无图命中时，检查同库混合检索结果；只有文档命中时记作文档检索通过。

## 6. 验证两项服务可独立停用

| 操作 | 通过条件 |
| --- | --- |
| 记录同一本体的版本号、一个远端导入的对象和一个能回查原文的事实 | 有数据库 ID、对象、关系及版本截图，也有知识库 ID、文档 ID 和原句截图 |
| 在 New Ontology 停用“质检库”，刷新本版本的事实和原文 | 仅由该来源支撑的事实与原文被隐藏，已发布的对象、版本和本地记录仍可查看 |
| 重新启用“质检库”，确认原文未变，然后停用“外部目录” | 文档证据可以回查，已发布对象保留，远端目录无法作为新的扫描来源 |
| 恢复两来源，重新测试读取 | 两边分别可读，相同输入不会自动生成第二个发布版本 |

## 修订与连接回归

在本机 PostgreSQL 和 RustFS 已启动、测试库 `ontology_test_mvp` 与桶 `ontology-mvp-test` 已初始化后，从 New Ontology 根目录运行。第一项用固定文档模拟修订，并实际发布两个测试版本。第二项使用已构建的 `.next-desktop`，在 Edge 中验证凭据替换、空库登记和切库后的任务状态。两项都不需要生产 API Key。

```powershell
node --env-file=.env.test-mvp.local --conditions=react-server --import tsx scripts/ontology-revision-qa.mts
$env:BUSABASE_DESKTOP_DEV_SIDECAR = '1'
node --env-file=.env.ontology.local scripts/ontology-hub.mjs
Remove-Item Env:BUSABASE_DESKTOP_DEV_SIDECAR
```

Auto-Ontology 正常运行时，在其项目根目录执行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\dev_tools\test-restart.ps1`。它先做真实只读预检，再仅在内存中更改预期结果，验证错库、迁移不匹配、缺表和健康检查失败都能被拦截。

## 卡住时按现象定位

| 现象 | 下一步 |
| --- | --- |
| 建模建议仅列出 Base 和文件，文档页仅有工作区文档 | 核对第 3 节环境变量是否传给实际占用 15420 的进程，然后在各页面的“来源管理”登记连接。登记后才能在扫描与抽取下拉框选用 |
| 连接灰掉，显示“未配置凭据” | 配置条目的 credentialRef 必须与启动进程里的 ONTOLOGY_SOURCE_* 变量名完全一致 |
| “授权范围不足或来源已撤权” | 核对令牌、数据库 ID、知识库 ID、租户 ID。连接器会把上游 401、403、404 都归到此类，先在第 3 节查原始 HTTP 状态。换端点或租户后重新登记来源 |
| 目录测试通过，但扫描后看不到实例 | 目录提供结构定义。检查草稿是否发布、对象是否绑定，并在实例探索录入测试记录 |
| 文档指定 ID 能试抽，清空 ID 后检索失败 | 指定文档、图检索和混合检索是独立路径。核对服务版本、图开关、知识库索引和原始检索状态。只缺图路由导致的 404 不会触发图关闭时的回退 |
| 命中分块，但没有匹配候选 | 核对当前发布版本、允许抽取的关系方向和标签、业务编号，以及句子里使用的同义词。先用肯定句单测 |
| WeKnora 知识库是否接通仍不确定 | 在 WeKnora 自己的文档页与 New Ontology 的“回查原文”对照同一文档和句子。离线 YAML、本地 Doc 和脚本模拟分别记录为本地测试 |

相关实现和验收范围见 [连接器](../../packages/busabase-core/src/domains/ontology/connectors.ts)、[M4/M5 手册](M45_ACCEPTANCE.md) 和 [验收矩阵 T20–T24、T28、T45](ACCEPTANCE.md)。
