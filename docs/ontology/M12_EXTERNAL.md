# 外部 PostgreSQL 与多源查询

构建 `mesfrF27usIJYtd-0E1TJ` · [联测日志](evidence/mesfrF27usIJYtd-0E1TJ/integrations.txt) · [Edge 合并结果](evidence/mesfrF27usIJYtd-0E1TJ/external.png) · [任务清单](BACKLOG.md#M12)

## 使用范围

管理员先在工作区发布业务对象、字段、业务键、关系和指标，再在服务端注册查询连接。用户从「指标与问答 → 查询数据来源」勾选一至三个已授权的来源，可选合并工作区记录。输入已发布指标，例如「实付合计」，核对只读计划中的来源、对象及重复数再执行。参与记录展示各自的来源，执行回执显示规划与执行耗时、模型调用次数及快照记录数。追问继承原来源选择。

旧的目录扫描连接不自动启用实时查询。实时查询连接只能读取管理员指定的表、列及行范围，不能用于整库画像。凭据保存在服务端环境变量，配置中只写变量名。团队模式还要配置 `spaces` 并向成员授予相应模型和来源，带额外行列拒绝项的成员暂不开放跨源查询。

## 注册示例

以下为 `ONTOLOGY_CONNECTIONS` 中的一个配置对象。将 `model` 换成本体 ID，`concept`、`fields` 左侧、`links` 左侧换成已发布定义的 ID。示例使用按站点隔离的只读角色，表内订单号唯一。为每个来源分配独立的连接标识并登记到对应本体。

```json
{
  "id": "pga",
  "kind": "postgres",
  "credentialRef": "ONTOLOGY_SOURCE_SITE_A",
  "scopes": ["purchasing"],
  "timeout": 7000,
  "queryTables": [
    {
      "model": "MODEL_ID",
      "schema": "purchasing",
      "table": "suppliers",
      "concept": "supplier",
      "fields": {"site": "site", "code": "code"},
      "where": [{"column": "site", "equals": "A"}]
    },
    {
      "model": "MODEL_ID",
      "schema": "purchasing",
      "table": "orders",
      "concept": "order",
      "fields": {"number": "id", "fee": "amount"},
      "links": {"vendor": ["site", "code"]},
      "where": [{"column": "site", "equals": "A"}]
    }
  ]
}
```

- 每个对象须完整映射属性，关联列按目标复合业务键顺序填写。目前外部表支持单目标外键。需要多对多关系时应使用关联明细对象。敏感列、空业务键、同源重复键、缺失关联目标和不安全的数值转换会停止查询。
- 每个连接单独开启只读、可重复读事务。SQL 只投影允许的列，等值条件参数化。每张表最多 5000 行，每个来源合计最多 25000 行。锁等待 1 秒，单条 SQL 5 秒，来源时限按配置并封顶 15 秒。请求按 60 秒预算检查，已签名计划有效 120 秒。来源间没有分布式事务，计划和执行前后重读水位，发现变化要求重新规划。
- 外部行在请求内转换为已发布本体实例，跨表连接、去重与汇总由本体引擎执行。工作区单独查询仍可使用 PostgreSQL 聚合。相同业务键和相同内容只计一次，保留所有来源。出现同键异值时返回冲突对象和字段，最多列出 20 项，不返回合计。只读查询不向外部表写入，也不会把外部记录导入工作区。
- 计划绑定来源组合与数据摘要，取消、过期和重放在读取前拒绝。筛选值以 AES-256-GCM 加密后保存，密钥仅保存在当前进程。重启后需要重新规划。回执统计快照规模和时间，未计算实际计费金额。

## 验证

使用本机隔离 PostgreSQL 库的独立只读账号，在同一测试 schema 注册两个站点范围。站点甲和乙各有一笔 10 元订单，工作区已有甲的订单及另一笔 25 元订单。两站点合计 20 元，加入工作区后供方与订单各去重一次，最终为 3 笔 45 元。将甲的金额改为 19 后，旧计划失效，合并查询报告金额冲突，单独读取甲得到 19。另验证来源停用、锁等待超时、只读角色被授予写权限、错误模型、重复来源、取消、追问和审计筛选值加密。

[单元测试](evidence/mesfrF27usIJYtd-0E1TJ/unit.txt) · [三轮问答](evidence/mesfrF27usIJYtd-0E1TJ/m6.txt) · [团队权限](evidence/mesfrF27usIJYtd-0E1TJ/team.txt) · [模拟数据](evidence/mesfrF27usIJYtd-0E1TJ/fixture.json) · [真实 WeKnora 试验文档](evidence/mesfrF27usIJYtd-0E1TJ/trial.json)

测试使用了真实 PostgreSQL 的两个逻辑来源，复用了同一隔离测试库的表。独立企业数据库、企业文档联合推理、生产部署及 T18 真人体验另行验收。试验文档联用模拟 Auto-Ontology 目录，真实 Auto-Ontology 只读探测单独执行。

在仓库根目录，按[基础环境约定](M11_M12_READ.md#复跑)构建后运行下列命令。聚焦单测列表在上一批基础上增加 `tests/ontology-fusion.test.ts`。

```powershell
$node = (Resolve-Path ".tmp/runtime/node_modules/node-win-x64/bin/node.exe").Path
$env:ONTOLOGY_TEAM = "0"
$env:ONTOLOGY_READ_ONLY = "0"
$env:ONTOLOGY_CONNECTIONS = "[]"
& $node --env-file=.env.ontology.local scripts/ontology-integrations.mjs
& $node --env-file=.env.ontology.local scripts/ontology-m6.mjs
& $node --env-file=.env.ontology.local scripts/ontology-team.mjs
.\verify-ontology-m11.ps1 -ReuseBuild
.\verify-ontology-m11.ps1 -ReuseBuild -TrialWeKnora -ProbeAuto
```
