# New Ontology 团队版运行手册

[本机启动与操作](MVP.md) · [来源配置](M45_ACCEPTANCE.md) · [指标与问答](M6_ACCEPTANCE.md) · [验收标准](ACCEPTANCE.md)

## 启动与升级

Windows x64 使用 Node 24.18 或更高的 24.x 版本、PostgreSQL 17、RustFS S3、Edge 和 Docker Desktop。开发入口为仓库根目录的 `start-ontology.bat`，默认地址为 http://127.0.0.1:15420/ontology 。本机模式允许本人审阅，仅供受信的单用户工作站。

运行包仅包含服务与静态资源。保留仓库中的迁移、运维脚本和同版本源码。数据库、RustFS、Keycloak、运行凭据和 Node 需要单独提供。发布时先比对 ZIP 的 SHA-256，在新的空目录解包，保留上一版本以便回退。使用受控环境变量注入 `PG_DATABASE_URL` 和 `STORAGE_URL`。本地连接加密使用 `ONTOLOGY_CONNECTION_KEY` 或已有的 `ONTOLOGY_DB_SECRET`，需在独立的机密保管位置备份，失去密钥后需要重新配置外部连接。

在项目根目录的已安装依赖环境执行 `node scripts/ontology-bootstrap.mjs` 检查私有桶并应用 Drizzle 增量迁移。迁移 0056 增加成员、会话和审计表。用对应环境运行健康检查，再从解压目录启动服务。下列命令用于已配置数据库和桶的本机演练。

```powershell
$env:HOSTNAME = '127.0.0.1'
$env:PORT = '15430'
$env:ONTOLOGY_LOCAL = '1'
$env:ONTOLOGY_TEAM = '0'
node apps/busabase/server.js
```

## 团队接入

运行压缩包时在解压目录执行 `node apps/busabase/server.js`。部署组使用 `ONTOLOGY_TEAM=1` 时，保留同源回调，令牌与连接凭据由宿主机注入。开发组需要本机工作台时启用 `ONTOLOGY_LOCAL=1` 并绑定回环地址。独立测试使用的 15438 端口仅供团队服务账号验证。

选择独立的团队实例，配置 Keycloak 的 OIDC 客户端、标准授权码流程和 PKCE S256。设置精确的回调地址 `<工作台外部地址>/api/ontology/auth`。非本机使用 HTTPS。团队入口不开放原始 Busabase 通用 API、原表编辑页和公开分享页面。通过反向代理发布时保持原始 Host，限定允许的请求路径。不要将开发实例对外发布。

| 变量 | 约定 |
| --- | --- |
| `ONTOLOGY_TEAM`、`ONTOLOGY_LOCAL` | 团队实例分别设为 `1`、`0` |
| `ONTOLOGY_ORIGIN` | 工作台外部源地址，包含协议及必要端口，结尾无斜线 |
| `ONTOLOGY_ISSUER` | Keycloak 发行方地址，形如 `https://identity.example.org/realms/operations` |
| `ONTOLOGY_CLIENT`、`ONTOLOGY_CLIENT_SECRET` | 客户端 ID，机密客户端另外注入客户端密钥 |
| `ONTOLOGY_BOOTSTRAP` | 首批空间与成员的 JSON 数组。已存在的成员不会被覆盖 |
| `ONTOLOGY_CONNECTIONS` | 服务端来源登记表。团队模式下每条配置必须显式列出允许的工作空间，例如 `"spaces":["team-west"]`。未声明空间的配置只供本机模式使用。 |
| `ONTOLOGY_MCP_TOKEN`、`ONTOLOGY_MCP_MODELS` | 可选只读 MCP 的独立随机令牌与本体 ID 清单，默认关闭 |
| `ONTOLOGY_MCP_SUBJECT`、`ONTOLOGY_MCP_SPACE` | 团队 MCP 独立服务主体及空间，仅分配 agent 角色 |
| `ONTOLOGY_READ_ONLY` | 设为 `1` 暂停本体业务写操作与任务推进。登录、审计及只读查询仍可能写入运行记录 |

首次授权示例使用示意的身份标识。使用企业 IdP 中的真实 sub 替换示例，再进入对应空间。只给可信管理员开放资源通配符。

```json
[
  {"space":"team-demo","subject":"replace-with-admin-sub","roles":["admin","reader"],"models":["*"],"sources":[],"denied":[]},
  {"space":"team-demo","subject":"replace-with-modeler-sub","roles":["modeler","record"],"models":["*"],"sources":["*"],"denied":[]},
  {"space":"team-demo","subject":"replace-with-reviewer-sub","roles":["reviewer"],"models":["*"],"sources":["*"],"denied":[]}
]
```

通过「成员与审计」新增、更新或撤销角色。管理员不能通过该页面更改自己的权限。建模、记录、复核、来源、导出和只读访问分别授予。模型及事实审批要求不同身份。服务账号独立使用 agent 角色。成员权限变更会撤销旧会话，取消该成员排队或运行中的任务并使未执行计划失效。审计窗口显示最近 100 条操作。

`models` 是允许的本体 ID，`sources` 是允许读取的来源和附件 ID，`denied` 是排除的实例、对象、字段或关系 ID。涉及被排除字段的指标按保守策略停止执行。受限成员只能读取，团队建表、跨表预演和保存草稿需要空间级本体权限。来源登记需要来源管理权，记录写入需要 record，导出需要 export。

团队版升级前，按空间分别核对 `spaces`、外部数据库或知识库的 `scopes` 以及 `credentialRef`。多个空间共享一个连接时逐个列出空间，禁止通配。Web 与 Worker 需使用相同登记表。撤销外部连接的空间授权后重新加载两个进程，旧来源将无法继续读取。

团队版导出草稿和冲突备份需要建模或复核角色及独立的导出权限。导出的业务定义不含物理映射、强约束标志和附件引用。被限制读取附件的成员只能查看授权范围内的引用，不能用不完整的草稿覆盖完整版本。

### 本机回归

准备好隔离测试库和对象桶后，从项目根目录执行以下命令。脚本只接受本机 `ontology_test_mvp` 数据库和 `ontology-mvp-test` 桶，每次创建两个带有随机后缀的测试空间并保留测试记录。

```powershell
node --env-file=.env.test-mvp.local --conditions=react-server --import tsx scripts/ontology-priority-qa.mts
```

应看到六项通过，分别验证连接隔离与撤权、附件和导出、继承属性聚合、强引用约束、并发撤权回滚、归档队列。浏览器登录和按钮权限另外由 `scripts/ontology-team.mjs` 检查。

## 监控和恢复

1. 在项目根目录运行 `node scripts/ontology-health.mjs`。设置 `ONTOLOGY_HEALTH_ORIGIN` 可同时检查服务。退出码 0 表示检查通过，1 表示依赖故障，2 表示存在告警。将非零退出码交给现有监控系统。检查过期租约、失败任务、超过一小时的未决附件、缺失版本、事件或回执和近五分钟拒绝数。0053 以前已有批准记录的旧版本单列。
2. 备份前暂停各写入端、文件清理和后台作业，等待已受理操作结束。为 `ONTOLOGY_BACKUP_DIR` 指定独立受控存储。执行 `node scripts/ontology-recovery.mjs backup`。保存输出的批次目录，含数据库归档、对象副本和摘要清单。需要 PostgreSQL 17 客户端工具。备份内含业务数据，应独立加密并限制访问。
3. 保持旧服务和原始数据不变，执行 `node scripts/ontology-recovery.mjs restore <批次目录>`。该命令创建随机命名的新库和新桶。恢复校验失败时不得切换。核对核心表摘要、附件引用、Doc、登录会话清空和历史版本后，将预发布服务指向新库与新桶。
4. 用预发布实例检查两行业流程、审阅和文件回读。按实际部署通过入口流量开关逐步扩大范围。出现跨空间数据、重复发布、哈希不符、错误金额或访问拒绝异常时，停止扩大范围并恢复旧入口。跨库恢复需要核对切换后新增数据再决定是否回切，禁止直接覆盖原库。
5. 单个模型回退通过「审阅与版本」恢复为新草稿，再由另一名成员批准。原业务记录保留。应用回退使用保留的旧包，先验证与新增表、操作枚举及已发布版本的兼容性。

## 复现验收

在项目根目录使用 Node 24 执行。测试使用独立库 `ontology_test_mvp`、桶 `ontology-mvp-test`，回读使用额外恢复库和桶。保留这些数据以便复核。Keycloak 使用临时域和独立端口，集群测试只操作独立 Docker 网络上的临时容器。

```powershell
node --env-file=.env.ontology.local scripts/ontology-accept.mjs --cluster --scale
node --env-file=.env.ontology.local scripts/ontology-accept.mjs --unit
node --env-file=.env.ontology.local scripts/ontology-upstream.mjs
node --env-file=.env.ontology.local scripts/ontology-package.mjs
node scripts/ontology-evidence.mjs
```

`--unit` 跑 Web、共享存储和核心包的 Vitest。第一条命令构建并运行 M0～M8 的专项验收，`--cluster` 启动 4 个 RustFS 容器，`--scale` 增加约 36 分钟 PostgreSQL 投影长测。已有同版本独立构建时可以使用 `--reuse-build`。当测试端口 15421、15422、15425 至 15431、15438、15439、19431 至 19434 或 19998 被占用时先确认用途。完整日志位于 `.tmp`，经筛选的证据位于 `docs/ontology/evidence/<构建号>`。上游单空间归档不覆盖本体专用表，完整恢复必须使用联合备份。

上游 Playwright 套件使用 Edge、独立生成的 PostgreSQL 库和 RustFS 私有桶，在测试实例开启 `BUSABASE_PRIVATE_STORAGE=1`。普通浏览器用例、共享队列与设置用例、万条历史记录用例分成三个数据库运行。前两组加载英文演示场景，第三组使用单独的历史数据。Python AirApp 运行用例依赖 Windows 上的 Python、venv 和可用的 pip 包来源。实时第三方 Agent 等专用配置不属于默认套件。

浏览器回归使用回环端口 15431。每组使用独立的新数据库与桶，保留汇总数据、失败用例名及退出码。并发阶段避开会修改同一待审总数的用例。启动前可用 `node --env-file=.env.ontology.local scripts/ontology-health.mjs` 检查日常环境。加 `--verify-alert` 时仅在隔离环境的临时表中注入缺失事件。
