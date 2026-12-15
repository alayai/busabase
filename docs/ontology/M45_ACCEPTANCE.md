# M4 文档证据与 M5 建模建议

2026-12-15 · 生产构建 `COBWZbFFx_qhnb1DZURHH` · [本机工作台](http://127.0.0.1:15420/ontology) · [启动手册](MVP.md) · [验收矩阵](ACCEPTANCE.md)

本机版可试用。PostgreSQL 保存业务本体、任务、审阅记录、事实与导入预演，RustFS 保存工作区 Doc、交换文件和附件。两个外部服务均可关闭。当前工作台采用单用户本地身份，审阅可由同一用户显式完成。真实 WeKnora 测试库和已授权 Auto-Ontology 网关尚未联合签收。

## 从空白工作区试用

1. 打开 [工作台](http://127.0.0.1:15420/ontology)，新建空白本体，进入 **建模建议**。选择本地文件并上传 [质检模型](examples/quality-model.json)。预览后点 **仅选全部新增** 和 **应用至草稿**。这份文件含物料、质量问题和“涉及”关系，不含任何实例。
2. 在 **数据映射** 生成业务表，检查模型并在 **审阅与版本** 提交和发布。在 **实例探索** 录入两条物料，编号分别为 `M01` 与 `M02`，名称都填“包装”。再录入问题编号 `Q01`。先将物料关联留空。
3. 进入 **文档与证据**，选择新建私有 Doc，填写名称“质检记录”。正文填入下方四句。添加来源，选择“涉及”关系，先点 **试抽取**，再点 **生成候选**。试抽不入候选箱。
4. 核对第一句并点 **提交复核**。这时已确认事实仍为零。点 **批准并合并事实** 后出现一条肯定事实。第二句是否定，第三句不确定，第四句有同名歧义。消歧时需明确选择实例并填写依据。没有足够依据就保留待裁决状态。
5. 停用来源后点 **回查原文**，该来源的原文及仅由它支持的事实应隐藏。重新启用且内容未变时可再次核验。事实按发布版本独立保存，不自动改写 Base 记录。业务模型发布新版本后需按新版本重新抽取。

```text
M01 涉及 Q01。M02 不涉及 Q01。M01 可能涉及 Q01。包装涉及 Q01。
```

[文档与证据截图](evidence/m45/m4-evidence.png) · [建模建议桌面截图](evidence/m45/m5-preview.png) · [窄屏截图](evidence/m45/m5-mobile.png)

## 导入与目录扫描

- 可在空白本体导入 [Auto-Ontology 原生 YAML](examples/auto-native.yaml)，预览应出现 4 个对象、1 条关系和待重建的 Manual KPI。该文件由 [受控样例脚本](../../scripts/ontology-native-fixture.py) 在参考容器内调用原生导出器生成。两个同名库表各自有独立标识。SQL 正文和样本值不会进入模型，SQL 不执行。
- **工作区 Base 画像** 可多选表。外部 PostgreSQL 仅开放授权 schema 的只读画像。每次不超过 40 张表、2,000 个字段、25,000 行，每表最多 100 列、5,000 行。统计显示空值、重复、连接覆盖和孤儿。敏感字段按列名规则跳过，不能代替业务数据分级。
- 预览展示上次采纳、当前草稿、来源三方差异。锁定保护字段，忽略按本次来源值记录。再次导入同一文件时保持来源标识一致。缺失项不会自动删除，外部目录在应用前再次检查。草稿修订变化或预览已取消时，旧预览不能再应用。
- **导出定义** 按已发布版本及对象范围生成 JSON 或 YAML。跨范围关系、原始业务记录、访问授权、物理绑定、附件和证据正文不随文件迁移。文件限制为 1,000,000 字节，禁止 YAML 标签和别名。空白目标导入后要重新绑定。Ossie 当前仅检测并出具损失报告。

## 可选来源配置

连接由服务端环境变量 `ONTOLOGY_CONNECTIONS` 注册。下面的示例只包含配置结构。替换授权范围和服务地址，仅保留需要启用的条目。密钥由启动进程的环境变量提供，避免写入项目、前端或文档。

```json
[
  {
    "id": "quality",
    "kind": "weknora",
    "endpoint": "https://knowledge.example.com",
    "credentialRef": "ONTOLOGY_SOURCE_WK",
    "tenant": "17",
    "scopes": ["approved-kb-id"],
    "timeout": 7000
  },
  {
    "id": "catalog",
    "kind": "auto",
    "endpoint": "http://127.0.0.1:3000",
    "credentialRef": "ONTOLOGY_SOURCE_AUTO",
    "scopes": ["approved-database-id"]
  },
  {
    "id": "warehouse",
    "kind": "postgres",
    "credentialRef": "ONTOLOGY_SOURCE_PG",
    "scopes": ["reporting"]
  }
]
```

配置可以在 PowerShell 启动进程前从受控配置文件注入。假设上述数组在工作区之外的 `$HOME\ontology-connections.json`，且所引用的三个环境变量已由本地凭据管理工具提供。

```powershell
$env:ONTOLOGY_CONNECTIONS = Get-Content -LiteralPath "$HOME\ontology-connections.json" -Raw -Encoding UTF8
.\start-ontology.bat
```

- WeKnora 和 Auto-Ontology 使用各自授权的 API token，通过 `X-API-Key` 发给配置的网关。地址填写服务根路径，非本机地址需 HTTPS。WeKnora 使用限定租户和知识库的凭据。Auto-Ontology 通过公开网关读取编译状态并仅请求指定数据库导出，不执行远端导入或重置。
- PostgreSQL 变量提供只读角色的连接串。该角色需有指定 schema 的 USAGE 和范围内所有表的 SELECT，不应有建表或业务写入权限。扫描在只读可重复读事务中执行，单语句超时 5 秒。
- 修改环境变量后需重启 Web 进程。选择相应页面里的来源类型和授权范围，添加后点 **测试读取**。更换连接身份或端点后需重新登记。可停用单个来源，移除连接也不会删除已发布模型。
- 任务由打开的 **文档与证据** 页面逐块推进。关页后未完成任务留在 PostgreSQL，再次进入后继续，旧执行租约 90 秒失效。试抽最多展示两个分块，任务最多处理 40 块。每块最多检查 250 句、生成 100 条建议。候选箱单次检查最近 500 条、最多 100 个不同来源块，超限或回读失败会提示不完整。
- 抽取采用确定性规则，按键、名称、关系同义词和句子极性提供候选。示例随任务保存供人工参考。中文偏移为块内 UTF-16 区间，保留上游原始起点，未推算整篇文档坐标。

## 验证与证据

[本轮 M4–M5 日志](evidence/m45/integrations.txt) · [同构建 M0–M3 日志](evidence/m45/verification.txt) · [Vitest 回归统计](evidence/m45/regression.txt) · [验证脚本](../../scripts/ontology-integrations.mjs)

| 用例 | 实测结果 | 环境和边界 |
| --- | --- | --- |
| T19 | 重复请求、并发领取、过期租约与重启恢复、分块读取中取消及重试通过 | 真实 PostgreSQL 和 Next.js 进程，网络分块由本机测试服务提供 |
| T20、T21 | 图召回、截断后整块读取、图关闭、503、无命中、403、错误知识库和契约不符通过 | HTTP 模拟验证。真实 WeKnora 本机 80 端口未连接，E3 未联调 |
| T22–T24 | 原文匹配、指令过滤、否定、不确定、同名消歧、拒绝去重、送审撤回、批准与来源停用通过。两份证据撤销一份后剩余一份 | 真实工作区 Doc、RustFS 和 PostgreSQL。外部分块内容变化、矛盾与撤权由测试服务模拟 |
| T25–T27 | 复合主外键、字段增删、重复扫描、敏感列、写权限拒绝、撤销 SELECT、重复外键与明细数量保留通过。同名列覆盖 1/3、目标重键 1、孤儿 1，未生成错误关系 | 隔离库专用 schema 与临时只读登录角色。复用本机 PostgreSQL 实例 |
| T28、T29 | 原生导出、作用域、SQL 损失报告、摘要、深度、大小、取消、重复、冲突、锁定、忽略、依赖和 JSON/YAML 回读通过 | 真实原生导出器处理合成数据。网关未授权请求返回 HTTP 401，授权路径使用模拟服务 |
| T45 | 禁用两者、仅 WeKnora、仅 Auto-Ontology、同时配置及移除后均保留发布摘要，独立故障可隔离 | 两个外部网关均用本机 HTTP 夹具。真实组合待联调 |
| 浏览器与回归 | Edge 实际生成候选、选择同名实例、送审并批准。原生导入只增加 4 个草稿对象，已发布摘要保持不变。桌面和 390 像素窄屏完成检查 | Web 与核心包类型检查通过。12 个文件 153 项 Vitest 回归通过，另有工作流和权限 2 项 PostgreSQL 测试。T18 真人试用继续另行签收 |

原生样例 SHA-256 为 `3058b048847012a1af34c9d3809312ee6db403b3413e4a3f11b8b212b7431588`。构建有 4 条上游 Turbopack 动态文件追踪警告。此次验证使用本机单节点 RustFS，未覆盖多节点容灾、团队身份或实际业务数据上的抽取精度。

### 复现

先按启动手册准备本机环境。运行下列命令会构建生产版本并执行完整隔离验证，测试使用 `ontology_test_mvp`、`ontology-mvp-test` 及本机端口 15421、15422、15425。脚本仅清理自己创建的临时只读角色和画像 schema，保留隔离库中的业务样例。最新证据输出到 `.tmp/evidence`。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\verify-ontology.ps1
```

已构建并初始化过隔离环境时，可使用 Node 24 单独运行 `node --env-file=.env.ontology.local scripts/ontology-integrations.mjs`。真实联调仍需要授权的 WeKnora 测试库和 Auto-Ontology 数据库范围，按 [验收矩阵](ACCEPTANCE.md) 复测 T20–T24、T28 和 T45。
