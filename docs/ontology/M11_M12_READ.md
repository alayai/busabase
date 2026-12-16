# 协同建模、审阅追溯与受控查询验收

2026-12-16 · 构建 `EBmC-BgUjQCZeFFbIbvqg` · [试验库报告](evidence/EBmC-BgUjQCZeFFbIbvqg/trial.json) · [模拟来源报告](evidence/EBmC-BgUjQCZeFFbIbvqg/fixture.json) · [当前任务清单](BACKLOG.md#M11)

本批在本机验收 M11-05、06、09 及 M12-03、04。累计 11/24 项。授权试验文档与模拟目录用于质检，采购明细使用两份模拟规则文档与模拟目录。两个样本都经本机 Ollama 生成建议，实际写入隔离的 PostgreSQL 工作区。真实 Auto-Ontology 连接单独只读探测返回 2 个对象。未将企业来源送入推理，未向外部目录或知识库写入。

## 操作与证据

| 功能 | 验收结果 |
| --- | --- |
| M11-05 联合建模 | 物料与质量问题的对象、键属性共四项同时有目录标识与原文定位。关系关联两个目录对象，Edge 从建议回查原句。目录更新、撤权、文档内容变化均阻止采纳旧建议。[目录与原文](evidence/EBmC-BgUjQCZeFFbIbvqg/12-joint.png) |
| M11-06 业务规则 | 采购明细按订单号、行号组成业务键。即使按相反顺序勾选，新增字段仍按目录顺序写入。单独采纳其中一个键被拒绝。两份文档分别声明金额必填和选填，未确认冲突被拒绝。保留目录约束后可采纳。[采购记录](evidence/EBmC-BgUjQCZeFFbIbvqg/14-purchase.png) |
| M11-09 版本追溯 | 退回后旧单失效，重新提交才可发布。两个团队空间分别验证提交人与退回人不同，发布版记录独立审阅人。历史按发布修订截取，不把后续规则采纳和 v2 修改归入 v1。[退回重提](evidence/EBmC-BgUjQCZeFFbIbvqg/13-review.png) · [团队验收](evidence/EBmC-BgUjQCZeFFbIbvqg/team.txt) |
| M12-03 计划与回执 | 签名计划显示业务起点、方向、指标、参数和证据要求。执行时核对原计划、实际引擎、当前权限、版本和数据。更换引擎、执行时追加条件、过期、取消和重放均被拒绝。[计划](evidence/EBmC-BgUjQCZeFFbIbvqg/05-plan.png) · [回执](evidence/EBmC-BgUjQCZeFFbIbvqg/06-answer.png) |
| M12-04 工作区 SQL | 同一订单两条明细分别为 120 和 80。重复第二行被拒绝。采购合计 200，平均金额 100，行数 2，大于 100 的合计 120，占比 0.5。五项与同一数据的本体计算逐项一致。按行号统计采购合计返回两组。带单引号的筛选值按字面量执行，无匹配值。 |

在[只读质检演示](http://127.0.0.1:15443/ontology?open=m78aba90a&questions=1)输入「M01 的文档证据」，点「生成计划」，核对起点和证据范围后执行。结果有 0 条表内直接关联和 1 条已核验引用。展开执行回执，点击回查原文。M02 否定陈述没有肯定引用。[演示截图](evidence/EBmC-BgUjQCZeFFbIbvqg/08-demo.png)

## 范围与限制

- 生成后使用本地规则核对明确声明的复合键、必填、别名、单位、关系约束和指标公式。可识别「指标采购总额定义为采购明细金额的合计」等结构明确的表达。词语命中只用于导航。审批条款和含糊公式需人工核实。原文变化时仍须重新核对。历史面板展示截至当版的历次采纳，用户可以复核其后变更。
- 建模引擎为本机 Ollama `qwen2.5:3b`。问答使用已发布词表和规则解析，未调用语言模型。当前 `postgres` 指工作区 PostgreSQL 的只读指标聚合，`model` 指本体计算及已批准事实回查。按月、分组和别名查询只有完整匹配且口径受支持时才直接走数据库。跨对象查询仍核对实例范围。外部 PostgreSQL 行查询另列 M12-07。
- 后续继续 M12-01、02、05～10 和 M13。企业同场景双来源推理、T18 两位真人的试用及生产发布单独验收。

## 复跑

在仓库根目录使用已初始化的本机开发环境。第一条脚本执行构建及模拟来源场景，后两条需要隔离的试验库授权。只读演示在最后一条命令运行期间提供服务。使用复跑输出的最新模型链接。

```powershell
.\verify-ontology-m11.ps1
.\verify-ontology-m11.ps1 -ReuseBuild -TrialWeKnora -ProbeAuto
.\verify-ontology-m11.ps1 -ServeTrial
```

[聚焦测试](evidence/EBmC-BgUjQCZeFFbIbvqg/unit.txt) · [基础工作流、权限和重启](evidence/EBmC-BgUjQCZeFFbIbvqg/verification.txt) · [原有集成](evidence/EBmC-BgUjQCZeFFbIbvqg/integrations.txt) · [问答三轮及计划保护](evidence/EBmC-BgUjQCZeFFbIbvqg/m6.txt)

```powershell
$node = (Resolve-Path ".tmp/runtime/node_modules/node-win-x64/bin/node.exe").Path
$env:ONTOLOGY_TEAM = "0"
$env:ONTOLOGY_READ_ONLY = "0"
$env:ONTOLOGY_CONNECTIONS = "[]"
Push-Location packages/busabase-core
try {
  & $node ../../node_modules/vitest/vitest.mjs run tests/ontology.test.ts tests/ontology-ai.test.ts tests/ontology-evidence.test.ts tests/ontology-final.test.ts tests/ontology-weknora-browser.test.ts tests/ontology-sync.test.ts tests/ontology-impact.test.ts tests/ontology-grounding.test.ts tests/ontology-plan.test.ts tests/dump-schema-coverage.test.ts
} finally { Pop-Location }
foreach ($name in @("team","m6","integrations","verify")) {
  & $node --env-file=.env.ontology.local "scripts/ontology-$name.mjs"
  if ($LASTEXITCODE) { throw $name }
}
```
