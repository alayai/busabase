# 技术设计与接口草案

[M14～M16 设计与范围](M1416_RUNBOOK.md)沿用签名只读计划。analysis 绑定月份、指标、筛选组合及排名，hops 绑定逐跳方向。pg-controls 和 pg-grant 缩小配置白名单，wk-sync-schedule 由 Worker 到期触发。授权变动后重验数据摘要。

## M11～M13 设计增补

M13 统一入口使用受权限约束的 step 参数恢复当前页。任务状态通过 ai-jobs 重新获取，租约过期时由 ai-step 重新竞争，模型结果仍需原用户按修订号复核。工作区记录详情通过 instance-page 和当前发布版读取，逐条比较记录版本。外部来源独有的记录仅展示来源。详见[流程验收](M13_ACCEPTANCE.md)。

工作台 `query-plan` 可传 `federation`，由 `sources` 和 `workspace` 控制授权来源组合。执行和追问从签名计划恢复该组合。后端按服务端白名单生成只读 SQL，以完整业务键对齐记录并按已发布关系解析外键。审计记录保留耗时、规模、标识和摘要，筛选字面量加密。详见[多源查询设计与配置](M12_EXTERNAL.md)。

工作台 `query-plan` 可选 `assist: true`，用本机 Ollama 从授权术语中选择候选，超时 30 秒。追问使用 `previous` 提交上次 trace 和 signature，服务端重验上轮身份、状态、权限、版本和数据，禁止附加客户端意图。两种入口各自产生待确认计划。编译结果的 graph 和 retrieval 记录方向、遍历预算与原文核验范围。详见[语言与追问联调](M12_LANGUAGE.md)。

参见[协同建模与查询设计](M1113_PLAN.md)。复用 PostgreSQL 任务、建议、版本与审计表，文档原件留在其来源，工作区原件仍存 RustFS。浏览器只提交本体 ID、来源 ID、页码、关键词和明确选定的定位符。服务端从本体作用域解析地址、租户与凭据，每次访问重新检查权限。目录禁止返回原始连接、存储路径或正文。采纳时再次校验修订和内容摘要。

M12 沿用受控查询计划，分离意图、授权、编译和执行。用户文本及 AI 输出不得直接作为 SQL 或图查询执行。M13 由工作台编排各步骤，前台展示实际执行引擎及授权范围，外部连接独立停用，任务不能自动审批模型或事实。

### 首批服务接口

以下动作均通过 `POST /api/ontology`，沿用工作台会话、请求来源检查、模型权限和不缓存响应。团队版建模操作沿用原有建模者及完整模型、来源授权要求，复查另开放给具备相同范围的审阅人。普通读者和受限建模者不能通过这些动作获取文档。

| 动作 | 输入 | 返回与限制 |
| --- | --- | --- |
| `wk-documents` | id、source、page、keyword | 目录检索，每页 10 项，关键词最多 120 字符。不返回正文、存储路径和任意远端元数据 |
| `wk-chunks` | id、source、document、page | 验证文档可用性，返回文本块 ID、序号、长度、修订、可选状态。服务端丢弃列表响应中的正文 |
| `wk-preview` | id、source、picks | 每项带 document、chunk、revision 和可选 start。最多 4 项，批量回读，校验原文、来源及分块修订。任意失败拒绝整批 |
| `ai-preview` / `ai-queue` | 既有建模请求与 documents | 审核过的定位和指纹，后端重新获取文档及目录。记录 provider、model、catalog.kind 与输入摘要 |
| `ai-recheck` | id、run | 只针对当前空间和模型的已采纳记录。逐项返回 unchanged、changed、unavailable。无原文、无自动变更 |
| `ai-history` | id、可选 version 和 page | 每页 10 项。指定发布版时从发布审批记录核实提交修订和模型摘要，只展示该修订及以前的采纳和文档修订记录，按该版模型计算差异 |
| `wk-sync-impact` / `wk-sync-apply` | id、source、job、revision，采纳另带 key、pinned、selected | 从最近完成的授权扫描读取变更依据。采纳时重算差异，复验来源和基线，只写选定的可采纳字段 |
| `query-plan` / `query-execute` | 业务问题与意图，执行时提交 trace、signature | 返回 engine 和 planHash。postgres 为数据库聚合，model 表示本体查询引擎，实际执行仍需验证权限、计划签名、有效期和数据版本 |

查询编译格式为 `ontology.read.v1`。签名绑定查询身份、作用域、策略、发布版本、意图摘要、模型与编译结果摘要、执行引擎、数据水位和到期时间。执行时重新编译并核对，执行回执计入返回行、路径、引用和分组数。工作区 SQL 仅使用已发布映射和固定聚合表达式，值通过参数传递。事务使用只读可重复读，单条 SQL 限时 5 秒，锁等待限时 1 秒。查询计划有效期 120 秒。详见[验证记录](M11_M12_READ.md)。

沿用现有 PostgreSQL 表，无新增迁移。文档删除、停用或解析未完成时，分块读取和后续引用均拒绝。已批准事实不绕过实时原文回查。

[返回开发计划](../../DEVELOPMENT_PLAN.md) · [适配器与证据处理](INTEGRATION.md) · [执行清单](BACKLOG.md)

本设计约束 M0 至 M8 的实现。`现有` 指本机参考代码中的静态事实。表名 `ont_*`、路由 `/ontologies`、领域服务、错误码和操作种类均为拟新增项。

## 1. 可核对的工程基线

| 本机目录，相对 `D:\code\MyBase` | 已核对信息 | 使用方式 |
| --- | --- | --- |
| `busabase` | [alayai/busabase](https://github.com/alayai/busabase/tree/d5414594eab3d763ab5d4abf4365eed94ecef30c) 本地 main，`d5414594eab3d763ab5d4abf4365eed94ecef30c`，根包 1.6.0，MIT | 在 `new-ontology` 独立派生并锁定提交，保留原许可和变更记录 |
| `auto-ontology` | NVIDIA/auto-ontology 本地 HEAD `672513177d4b1f77e0ab6c8da2f2a34f6ff07835`，工作树有本机改动，Apache-2.0 | 参考语义层设计和 OpenAPI，复用导出物，独立验证运行差异 |
| `WeKnora-main` | `VERSION` 为 0.9.1，无 Git 历史可核定提交。根许可 MIT，另列第三方条款 | 用公开 HTTP 接口接入，在试点环境记录镜像摘要、接口差异和授权策略 |

本地提交不代表远端最新提交。开始实施时记录上游差异，避免自动追随 main。保留 `DEVELOPMENT_PLAN.md`、`docs/ontology` 的独立历史，先比对上游同名路径。可先在该目录初始化 Git，添加只读用途的 upstream，取回并核对上述对象，确认无文件冲突后以其为基线创建开发分支，再纳入计划文件。避免对已有文档的目录直接执行 clone 或强制覆盖。禁止把参考仓库的工作树、`.env`、本地数据、缓存或未跟踪改动一并导入。后续升级以单独变更和兼容报告处理。

## 2. 运行结构

```mermaid
flowchart TB
  U["业务人员 · 建模者 · 审阅人"] --> W["Busabase 工作区 / 本体详情 / Inbox"]
  W --> R["oRPC 契约 / 权限检查 / 空间上下文"]
  A["外部 Agent"] --> M["只读本体 MCP 工具"]
  M --> R
  R --> D["草稿与校验 / 版本比较"]
  D --> CR["节点 CR / 审阅 / 合并"]
  CR --> V[("PostgreSQL · 版本与事件")]
  R --> B["实例与映射"]
  B --> BC["Base 原有变更请求"]
  BC --> P[("PostgreSQL · Base 实例")]
  R --> Q["语义查询 / 指标 / 问答"]
  Q --> V
  Q --> P
  Q --> E[("PostgreSQL · 断言与引用")]
  R --> O["文件服务 / 权限与完整性"]
  O --> E
  O -->|S3 API| FS[("RustFS · 文件与附件")]
  R --> J["持久任务 / 授权复核 / 重试"]
  J --> S["Base 目录 / 只读 PostgreSQL / Auto-Ontology 导入"]
  J --> K["WeKnora / 工作区文档"]
  S --> H["候选区 / 人工裁决"]
  K --> H
  H --> D
  H --> F["事实 CR / 证据复核"]
  F --> E
```

图中三组 PostgreSQL 数据属于同一应用数据库。RustFS 独立部署，文件服务通过 S3 API 读写对象。主应用使用 Next.js 服务端，后台任务可以独立运行，任务领取和租约保存在 PostgreSQL。WeKnora、Auto-Ontology 和大模型按需启用。查询、文件访问和后台任务按调用人的有效授权执行。

**依赖基线**按 Busabase 当前锁文件和 CI 记录。Node.js 24.18.0、pnpm 10.15.1、TypeScript 7.0.2、Next.js 16.4.5、React 19.2.7、Tailwind CSS 4.3.3、TanStack Query 5.101.0、React Flow 12.10.0、oRPC 1.14.6、Zod 4.4.3、Drizzle ORM 0.45.2、Drizzle Kit 0.31.9。M0 以真实安装和构建复核。建议应用数据库选 PostgreSQL 17.x，RustFS 在 M0 根据目标集群确定版本并固定镜像摘要。

### 2.1 代码落点

下表路径以派生后的仓库根为准。C 表示 `packages/busabase-contract/src`，K 表示 `packages/busabase-core/src`，A 表示 `apps/busabase`。所有新增路径在 M0 复核包导出和运行时装配。

| 已有入口 | 改动方案 | 需要覆盖的隐性分支 |
| --- | --- | --- |
| C `domains/registry.ts`、`domains/types.ts`、`domains/workflow/definition.ts` | 新建 `domains/ontology/{definition,contract,schemas}.ts`，静态注册 `ontology`，`publicAccess: "no"`，声明操作 | 节点枚举、图标、创建器、操作元信息、穷举类型、旧客户端回退 |
| C `contract/busabase.ts`、`contract/cloud.ts` | 挂载 `ontologies` 命名空间，复用 Zod 与 oRPC 生成的输入类型 | OpenAPI、SDK 类型、通用节点创建、历史兼容 |
| K `logic/node-runtime.ts`、`logic/materialize.ts`、`logic/builtin-node-runtimes.ts` | 新建 `domains/ontology/handlers.ts` 并显式注册，创建时在事务中写空模型和原始草稿 | 缺注册时测试失败，禁止生成只有树节点的空壳 |
| K `logic/commits.ts`、`logic/commit-payload-schemas.ts`、`logic/cr-lifecycle.ts` | 新增 `ontology_publish`、`ontology_assertion_decide`，按 node 目标显式分派 | 通用 `*_document_update` 分派用于富文档，不能接收本体发布。修改、撤回、拒绝、重试、归档都要测 |
| K `db/schema.ts`、`domains/base/schema.ts` 与 A `src/db/schema.ts`、`drizzle.config.ts` | 新建 K `domains/ontology/schema.ts` 并从 K 汇总导出。A 生成 `src/db/migrations` 迁移和元数据 | PostgreSQL 空库首次创建、原库升级、重复启动、备份还原、迁移打包 |
| A `.env.example`、`scripts/verify-local-start.ts`、`drizzle.config.ts`，仓库 `packages/openlib/storage/factory.ts` 和 `s3.ts` | 应用启动、脚本与迁移校验 PostgreSQL 连接。文件写入统一经 S3Storage 接 RustFS | 移除应用的嵌入式库和本地持久化回退，检查预签名、分片上传、下载、预览及导出 |
| K `domains/base/field-types.ts`、`domains/base/logic/record-ops.ts`、`logic/merge/record.ts` 与 `logic/merge/field.ts`（后两者均在 `domains/base` 下） | 复用字段校验与记录 CR，补绑定健康检查、提交后失效、必要的写入约束 | 表格直改、批量导入、反向写入、API、自动化、归档与恢复 |
| K `domains/base/logic/reverse-relations.ts` | 按正向字段构建一条边，反向为只读计算视图或转发到原字段 | 禁止重复边、访问已归档对象、通过反向读越权 |
| K `router.ts`、`openapi/handler.ts` 与 A `src/app/api/v1/[[...rest]]/route.ts` | 新建 K `domains/ontology/router.ts`，共享同一领域服务 | 认证、空间、匿名、错误封装与请求体大小限制 |
| K `context.ts`、`logic/node-acl.ts`、`logic/anonymous-allowlist.ts` | 按调用者、本体节点和来源分别校验 | 本地身份回退、后台任务、历史 CR、搜索、导出、公共分享、嵌入 |
| K `domains/dashboard/index.tsx`、`node-detail-registry.tsx`（同目录） | 引入 `domains/ontology/components/register.ts`，调用 `registerNodeDetail`，复用 KUI 与已有 `@xyflow/react` | 侧栏新建、详情、审阅差异、面包屑、空状态、可访问性和多语言 |
| A `src/app/api/mcp/task-tools.ts`、`handler.ts`（同目录） | 在 C `tasks` 增加只读定义，写操作仍通过受控 UI 或专用 API | MCP 工具发现、凭据范围、错误响应、禁止通用写入口绕过策略 |

建议新增的 K 领域内部按职责拆分。`logic/model` 处理校验、差异与版本，`logic/bindings` 处理目录和映射，`logic/instances` 处理业务键和图查询，`logic/evidence` 处理候选与证据，`logic/query` 编译指标与查询计划，`adapters` 隔离远端协议，`jobs` 负责任务，`components` 负责 Web 视图。仅在需要真实实现时创建目录。服务端依赖不得进入契约包与浏览器包。

## 3. 领域模型

| 元素 | 核心字段 | 约束与示例 |
| --- | --- | --- |
| Ontology | nodeId、namespace、名称、说明、责任人、默认语言、当前发布版本 | 一个空间可以有多套本体。同名术语在不同命名空间可独立定义 |
| Concept | id、code、label、aliases、definition、abstract、parentId、identity、display、owner | 每个具体类型声明业务键。父类限一层且为抽象类，不能实例化。概念可先无数据绑定 |
| Property | id、conceptId、code、label、type、nullable、unique、default、unit、constraints、sensitivity | 文本、整数、十进制、布尔、日期、时刻、枚举、附件引用。时间带时区，金额用最小货币单位或定点数 |
| Relation | id、source、target、verb、inverseLabel、outMin/Max、inMin/Max、selfAllowed、mode | 每张订单恰好一个供应商，一个供应商可有零至多张订单。上限空值代表无限。关系环可合法，继承环非法 |
| Binding | id、elementId、adapter、sourceRef、physicalIds、role、transform、snapshotHash | 映射固定源 ID，名称变更可提示。映射变换首版开放枚举对照、日期解析和受控单位换算 |
| Metric | id、owner、population、grain、expression、filters、time、unit、nullPolicy、joinPolicy、tests | 明确计算对象和允许的分组，单行公式复用 Base，跨行聚合用受限表达式树 |
| Rule | id、kind、when、then、severity、dependencies、maxDepth | 校验与派生分开。只支持白名单运算，禁止执行用户脚本或拼接 SQL |
| Assertion | subject、predicate、object 或 value、validFrom/To、sourceKind、decision、evidenceRefs | 主表事实从 Base 读取，文档断言与主表事实分栏。存在矛盾时按来源显示并要求裁决 |
| Certification | elementId、semanticHash、reviewer、reviewedAt、testsHash、scope | 绑定定义和传递依赖的摘要，改了计算、口径或绑定即失效，纯布局变化不影响 |

### 3.1 明确身份与关系

- 内部使用不可变的随机 ID。`code` 为命名空间内稳定的机器标识，显示名、同义词和多语言名可变。删除后保留墓碑，旧 ID 永不复用。业务名归一化采用 NFKC、修剪空格和明确的大小写策略，别名碰撞触发澄清。
- 实例引用使用 `spaceId + ontologyId + conceptId + sourceId + recordId`。业务键用于匹配与质量检查，允许复合键，逐字段带类型编码后生成摘要。避免简单字符串拼接，保留前导零，禁止关键字段为空。主键改值保留稳定实例引用并记录旧键，旧引用需复核。
- 表关系以正向 relation 字段为准。订单行到订单采用多对一，反向“包含”由同一组边导出。多对多有数量、生效时间或角色时建立中间对象，设置联合唯一键。文档关系没有物理字段时使用 `mode=evidence`，禁止把它当作可安全聚合的 SQL 连接。
- 可选值未知与明确否定分离。文档未提及一条关系只代表缺证。强制完整性的要求仅在明确指定且可完整检查的数据集合上执行。

### 3.2 校验顺序与执行策略

1. 输入结构与上限。建议最初限制单模型 200 个类型、2,000 个属性、500 个关系、标准化模型 2 MiB。M0 对照 Busabase 请求和 CR 限制下调，超限返回可修复错误。
2. 引用检查。检测编码冲突、孤立元素、非法父类、继承环、重复继承属性、悬空枚举值、关系基数、无效默认值和依赖环。报告含 `code/path/elementId/severity/hint`。
3. 绑定检查。发布目标分为词汇版与数据版。词汇版允许未绑定，不能查询实例。数据版要求每个可查询类型有可读主源、键和全部必需字段，物理类型和映射方向匹配。可选未绑定内容显示不可用。
4. 数据检查。按业务键查空、重、孤儿、基数超限、单位不符和跨空间引用，样本通过只标预览通过。要求强约束时必须完成同一数据代次的全量校验，失败项能跳转到授权记录。
5. 影响分析。沿属性、绑定、查询、指标和证据反向依赖列出受影响项。改标签为兼容，新增非必填为扩展，改键、改单位、删属性、缩小允许范围为破坏性。后者需新的映射、迁移预演、逐项处理、复验和重新审阅。
6. 实例写入。生成的专属 Base 可开启强约束，合并记录、批量写、删除和恢复在同一事务复查最终集合，冲突回滚。已有共享 Base 默认仅监测，保留原有写入行为，违规会使相关模型查询标为异常并阻断受影响指标。不能保证所有写路径时只能显式提供监测模式。

## 4. PostgreSQL 与 RustFS 存储设计

### 4.1 配置与部署

- **唯一数据库**为 PostgreSQL。业务对象、模型快照 JSONB、索引、审核、任务、outbox、对象引用和授权关系都在该库。独立部署的外部服务各自管理数据，禁止直接读写其内部表。
- **文件内容**由 [RustFS](https://github.com/rustfs/rustfs) 持久化。用户原件、原生 Doc 的文件正文、附件、缩略图、解析结果、大型报告与导入导出包通过其 S3 接口读写。应用保存对象键，文件处理临时目录只作可清理缓存。文件操作不依赖共享磁盘挂载、目录重命名或文件锁。
- **开发和 CI**允许单节点 RustFS 实例，配专用私有桶。**生产**使用多节点分布式 RustFS，经稳定 S3 域名访问。按选定版本的纠删码布局、磁盘、故障域和容量核定可容忍的故障数量，在目标拓扑上实测。控制台仅管理网可达。单机测试不证明集群高可用。
- 开发示例使用同一宿主机和预建桶，全部凭据均为占位符。容器间访问改用实际 DNS 名。生产用受信任 TLS 和密钥管理服务，数据库迁移与应用分开授权。日志中禁止输出完整连接串、凭据或签名 URL。

```dotenv
PG_DATABASE_URL="postgresql://APP_USER:ENCODED_PASSWORD@127.0.0.1:5432/new_ontology_dev"
STORAGE_URL="s3://ACCESS_KEY_ID:ENCODED_SECRET@127.0.0.1:9000/new-ontology-dev?region=us-east-1&ssl=false&force_path_style=true&auto_create=false"
```

`STORAGE_URL` 使用 Busabase 支持的 `s3://` 协议，自定义端点指向 RustFS S3 API，示例端口 9000，管理控制台端口 9001 不用于对象请求。区名与实际服务一致，密钥中的保留字符需 URL 编码。生产配置 `ssl=true`，校验域名和证书。浏览器直传需要客户端可达的签名域名、短有效期和限定 CORS。容器内外地址不同可评估 `internal_endpoint`。按所选版本核对 [RustFS S3 支持矩阵](https://github.com/rustfs/rustfs/blob/main/docs/architecture/s3-compatibility-matrix.md)，实际兼容性由 T43 验证。

配置缺失或类型错误时，应用与任务进程拒绝启动，迁移工具缺少 PostgreSQL 连接也应停止。运行中数据库不可达，业务写入停止并返回重试提示。RustFS 暂不可用时，文件相关请求暂停或返回可重试错误，纯数据库查询可以继续。禁止写入其他持久化位置。

### 4.2 文件生命周期与一致性

1. **分配引用**。复用已有 Busabase 资产与使用关系，M0 对照实际字段，仅对缺失能力新增元数据。记录空间、对象 ID、业务修订、桶、对象键、字节数、MIME、SHA-256、状态及操作幂等键。若启用桶版本控制并能精确回读，再记录 versionId。每次修订写新键，例如 `spaces/{spaceId}/assets/{assetId}/{revisionId}`，原名仅用于展示。
2. **上传校验**。先将上传意图记为 pending，在数据库事务外上传，完成后取对象元数据并验证大小和校验和。若无法取得可靠 SHA-256，流式回读核对。分片 ETag 不作内容哈希。对重复请求按操作键回查，无法确认结果则保留待对账状态。
3. **发布引用**。校验成功后用 PostgreSQL 事务将对象记为 ready，绑定授权的记录或待审提交物并写入事件。被引用的对象未就绪时阻止发布。事务失败产生的孤立对象进入对账队列，超过保留期且复核无引用后才清理。禁止在数据库事务里等待远端对象请求。
4. **授权与删除**。桶默认私有，服务端按空间、节点、记录和来源复核访问权。需要即时撤权的证据下载走应用代理逐次鉴权。仅对允许短暂授权窗口的普通文件发放短期签名链接。写入、清理和备份账号按职责分权。删除先解除逻辑引用，仍被历史版本、审批或恢复清单引用的对象保留。
5. **备份恢复**。建立同一恢复批次的 PostgreSQL 备份、对象清单和独立故障域中的文件副本。清单记录不可变键、可用的版本 ID、大小和 SHA-256。生成清单期间冻结物理清理，使用一致数据库快照确定引用范围。恢复至隔离库与私有桶，核对引用、大小、哈希和访问权限后再切换。纠删码与桶版本控制不能替代备份。

### 4.3 领域数据表

主记录复用 Busabase。下列按阶段迁移，所有新表都含 `space_id` 和主键，业务关联还含 `ontology_id`。使用带空间的复合唯一约束和外键，引用上游表时按其实际键设计同空间检查。关键状态附创建者、时间和更新版本号，应用层一律从已验证上下文取空间。

| 新表或表组 | 阶段 | 必备列及约束 |
| --- | --- | --- |
| `ont_models` | M1 | node_id 唯一，namespace 空间内唯一，active_version_id、status、revision |
| `ont_drafts` | M1 | base_version_id、author_id、body_json、revision、state、updated_at。编辑用 compare-and-swap |
| `ont_layouts` | M1 | actor_id、view、element_positions、zoom，与模型内容分离，支持重置 |
| `ont_versions` | M2 | sequence、parent_id、restored_from_id、format_version、body_json、content_hash、cr_id、created_by。模型内序号唯一，cr_id 唯一，禁止覆盖 |
| `ont_submissions` | M2 | draft_id、draft_revision、frozen_body、hash、expected_active、check_id、cr_id、state。冻结内容只读 |
| `ont_elements`、`ont_dependencies` | M2 | 按 version_id 可重建的类型、属性、关系和引用投影，唯一键含 version_id 和 element_id，按目标建反向索引 |
| `ont_checks`、`ont_certifications` | M2 | scope、digest、source_generation、outcome、report_ref、reviewer、receipt、revoked_at。区分编译、样本、全量 |
| `ont_outbox`、`ont_jobs` | M2 | event_id、operation_key、payload_ref、state、lease_owner、lease_until、attempt、next_run、checkpoint。空间内幂等键唯一 |
| `ont_sources`、`ont_bindings` | M3 | adapter、external_scope、credential_ref、schema_hash、health，绑定按版本保存源 ID、base_id、field_id、角色、转换。只存密钥引用 |
| `ont_identity_index`、`ont_edges` | M3 | version_id、generation、record_id、typed_key_hash、edge_id、from_ref、predicate_id、to_ref，双向邻接索引。冲突键进入问题集合 |
| `ont_candidates`、`ont_decisions` | M4 | kind、fingerprint、proposed_json、model_version、origin、status、reason、reviewer、cr_id。候选与审核历史分离 |
| `ont_evidence`、`ont_assertions`、`ont_assertion_sources` | M4 | 文档与块 ID、定位、摘要、有效性、主体谓词客体、来源、多对多证据绑定。去重保留多个支持来源 |
| `ont_import_runs`、`ont_source_ids` | M5 | artifact_hash、format、scope、external_id、local_id、conflict_report、source_revision。按来源命名空间区分外部 ID |
| `ont_query_runs`、`ont_metric_tests` | M6 | version_id、plan_hash、policy_hash、source_watermarks、stats、status、evidence_ids，脱敏日志不存未授权正文 |
| `ont_grants`、`ont_audit_events` | M7 | subject、action、scope、valid_until、decision、trace_id、target_id。与已有 ACL 和审计联动，默认拒绝 |

**权威数据与索引。** 版本正文是模型的唯一发布快照，元素、依赖和物理绑定投影可以重建。业务事实取已合并记录当前头，不能用截断搜索文本计算金额。后台索引带版本、数据代次和健康状态。落后时做有界一致读或返回“正在刷新”，不可静默给出过期数值。

**数据库并发。** 每次记录合并在同一事务写脏标记和 outbox，按源记录单调代次。全量扫描开始和结束比较代次，变更时重扫增量并重新验收。发布时按固定顺序锁定模型和源状态行，复核代次并原子切换。外部只读源无事务代次时标注采样时点，不允许宣称强一致。高频更新时用稳定快照和补偿批次，超过预算提示稍后重试。

## 5. 发布、恢复和事实裁决

```mermaid
sequenceDiagram
  participant E as 编辑器
  participant S as 本体服务
  participant C as Busabase CR
  participant D as 同一数据库
  participant J as 后台任务
  E->>S: 提交草稿版本和预期发布版本
  S->>S: 校验、差异、依赖和授权
  S->>D: 冻结提交物及校验摘要
  S->>C: 创建待审节点操作
  C->>C: 查看差异、人工批准
  C->>D: 事务内领取 CR 并锁定模型
  D->>D: 复核版本、摘要、权限和数据代次
  alt 仍有效
    D->>D: 写入快照、切换指针、标记合并、写 outbox
    D-->>E: 返回版本、摘要与审核回执
    J->>D: 按事件去重，刷新缓存与索引
  else 基线已改变
    D->>D: 回滚，事务外记录冲突
    D-->>E: 返回冲突项，保留原版本
  end
```

1. 草稿保存是私有工作副本写入，发布和事实采纳走 CR。提交冻结正文并计算规范化哈希，包含语义、规则、映射和格式版本，排除布局、时间和凭据。数组按语义决定排序，保留复合键和操作数顺序。使用规范 JSON 与 SHA-256。
2. `ontology_publish` 的提交载荷仅引用不可变提交物，包含 `modelId/submissionId/expectedActiveVersionId/contentHash/checkDigest`。同库事务创建提交物与 CR，若原辅助函数无法复用事务，先重构事务参数并做失败注入。未审修改另开草稿，旧审批不能迁移到新内容。
3. 基线中的 `shouldAutoMerge` 在调用者有写权限且未显式拒绝时允许自动合并。本体服务端强制待审并在通用 review、merge、批量及自动路径再次执行策略。可信本地模式可本人明确复核，记录“本人确认”。团队模式默认提交者与审批者不同，禁止用请求的 `submittedBy` 认定真实身份。
4. `cr-lifecycle.ts` 的 node 分支用同一 `tx` 执行专用合并，禁止在事务内重新取数据库单例或访问远程服务。元数据、小型必需投影、CR 终态和事件同事务提交。大索引可预构建至隔离代次，指针切换时核对覆盖和授权。过期返回冲突，合并重试回读同一回执。
5. 拒绝保留原因，申请人复制修订。并发冲突以共同父版本、当前版本、提议版本按稳定 ID 做三方比较，独立改动可建议合并，同属性冲突必须人工选择，重新校验并提交。
6. 恢复从历史正文派生新草稿，检查现有来源和数据，生成反向差异，走新 CR。保留原有定义、审批和数据。节点归档时立即停止查询与调度，恢复后重检授权和绑定。彻底清理单独检查引用与保留策略。
7. `ontology_assertion_decide` 固定候选、依据和模型版本。批准只增加已审断言或提议一笔独立的 Base 记录 CR。若涉及主数据修改，必须等记录 CR 真正合并才算已应用。拒绝记录指纹和原因，证据变化时以新候选重新审阅。

## 6. API 设计

以下为建议契约，沿用 `/api/v1` 前缀。表中 `O` 代表 `/ontologies/{ontologyId}`，ID 为本体节点 ID。所有返回值经契约验证，公共路由拒绝匿名和嵌入访问。写入带 `Idempotency-Key`，同键不同内容返回冲突。更新草稿使用 `If-Match`，列表按游标分页，服务端限制返回数量。

| 方法及相对路径 | 输入重点 | 输出与检查 |
| --- | --- | --- |
| `GET /ontologies`、`POST /ontologies` | 过滤条件或父节点、名称、命名空间、起点 | 仅可见列表，创建复用 node_create，待审时先返回 CR |
| `GET O`、`GET O/versions/{versionId}` | 当前或指定版本 | 内容、状态、发布人与权限，不返回密钥和未授权映射细节 |
| `POST O/drafts`、`GET O/drafts/{id}`、`PATCH O/drafts/{id}` | 基线、草稿修订、受限操作列表 | revision、保存时间、可修复错误，禁止任意 JSON 路径改权属 |
| `POST O/drafts/{id}/validate`、`POST O/diff` | 校验范围或两版引用 | 检查 ID、级别、统计和受影响对象。大任务返回 jobId |
| `POST O/drafts/{id}/submit` | revision、expectedActiveVersionId、checkId、原因 | submissionId、changeRequestId、摘要。审核合并沿用原接口 |
| `GET O/versions`、`POST O/versions/{id}/restore-draft` | 目标历史版本、当前版本、恢复原因 | 历史列表或待复核草稿 |
| `POST O/bindings/preview`、`POST O/provision-plans`、`POST O/provision-plans/{id}/apply` | 选定来源、草稿、创建计划摘要 | 字段对照、所需权限、分步 CR 和真实 ID 回读 |
| `POST O/instances/query`、`POST O/instances/change-requests` | 类型、筛选、对象 ID、变更属性、预期记录头 | 已授权分页结果或记录 CR，禁止写衍生字段 |
| `POST O/graph/expand`、`POST O/graph/path` | 模型或实例、起终点、关系、层数、游标 | 授权子图、方向、来源、截断与原因 |
| `POST O/extractions`、`POST O/discoveries` | 已授权来源列表、范围、策略、版本 | jobId、去重标记、成本预算 |
| `GET O/candidates`、`POST O/candidates/decisions` | 过滤、候选 ID、逐项决定及原因 | 逐项结果、草稿变更或事实 CR |
| `GET O/evidence/{id}`、`POST O/evidence/recheck` | 引用或批次 | 实时校验，返回可见摘录或失效状态 |
| `POST O/imports/preview`、`POST O/imports/{id}/apply`、`POST O/exports` | 格式、摘要、选择项和 ID 对照 | 差异、损失报告、草稿或脱敏导出物 |
| `POST O/metrics/preview`、`POST O/query/plan`、`POST O/query/execute` | 版本、指标、参数或有时限的计划 ID | 口径、授权范围、计划摘要、结果与解释 |
| `POST O/questions`、`GET O/questions/{id}` | 问题、可选实体、语言与时间范围 | 状态、澄清选项、执行轨迹和证据，支持中断 |
| `GET O/jobs/{id}`、`POST O/jobs/{id}/cancel`、`POST O/jobs/{id}/retry` | 任务 ID、预期状态 | 进度、失败项、检查点、新尝试号和可否重试 |

示例为草稿内已有两个类型时添加一条关系。请求 `PATCH /api/v1/ontologies/nod_demo/drafts/d_01` 携带 `If-Match: "7"`。

```json
{
  "operations": [
    {
      "op": "putRelation",
      "relation": {
        "id": "rel_order_supplier",
        "source": "c_order",
        "target": "c_supplier",
        "verb": "向其采购",
        "inverseLabel": "供应订单",
        "outMin": 1,
        "outMax": 1,
        "inMin": 0,
        "inMax": null,
        "mode": "base"
      }
    }
  ]
}
```

| 状态 | 业务错误示例 | 客户端行为 |
| --- | --- | --- |
| 400 / 422 | `INVALID_SHAPE`、`INVALID_CARDINALITY`、`UNSAFE_AGGREGATION` | 定位编辑项，显示修复建议 |
| 401 / 403 / 404 | `AUTH_REQUIRED`、`ACTION_DENIED`、`NOT_FOUND` | 重新登录或拒绝。无权获知对象存在时统一 404 |
| 409 / 412 | `MODEL_STALE`、`BINDING_DRIFT`、`DRAFT_REVISION_MISMATCH` | 展示差异，禁止自动覆盖 |
| 429 / 503 | `BUDGET_EXCEEDED`、`SOURCE_UNAVAILABLE` | 显示重试时间和可用能力，保留既有版本 |

## 7. 数据扩展和兼容

- 创建物理表前生成不可变计划。先按稳定映射键创建 Base 和普通字段，回读真实 ID，下一批增加关系并回读，最后将绑定写入草稿。跨 CR 不假设原子性。失败时保留成功的资源清单，继续未完成步骤。对已有输入数据的 Base 禁止自动清理。
- 同步处理 Base 重命名、字段类型变化、归档、恢复和同名重建。物理 ID 不同必须重新绑定。并行的多套模型若共享同一来源，只允许一个强约束写入策略拥有者，其余监测。所有发布前检查均重新确认来源授权。
- 首版图查询使用有界广度优先遍历，按实体引用与边方向去重，默认一跳，最多三跳、200 节点及 500 边。每次扩展先裁剪权限再计算计数或最短路，不穿越不可见中间节点。返回 `truncated` 和可继续的游标。
- 推理首版仅做父类属性展开和反向边。M6 允许已审核的两跳规则，例如沿“供应商 → 订单 → 订单行”查出供货明细，以命名路径和原始边返回证明。不得自动推导责任、因果或可加性。支持边改变、证据撤销或权限收缩时重算或隐藏结论。
- 模型格式带 `formatVersion`。升级器仅在读取旧内容形成新草稿时改写，历史快照保留原字节与摘要。未知较新格式停止写入并允许受控导出。备份包含模型、记录、存储、审核、证据引用与恢复所需配置，秘密另行管理。
