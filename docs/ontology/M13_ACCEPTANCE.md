# M13 一站式业务流程验收

2026-12-17 · 构建 `inxPVLoAgw-C5YE2k2B-z` · [本体工作台](http://127.0.0.1:15420/ontology) · [只读质检问答](http://127.0.0.1:15443/ontology?open=m52bc4c01&questions=1)

M11～M13 共 24 项已通过本机功能验收，包含 M11 的 9 项、M12 的 10 项和 M13 的 5 项。企业数据联合推理、T18 两位业务用户的体验签收及生产上线另行安排。下表区分测试数据和实际运行的服务。

## 操作与证据

| 工作项 | 操作与验收 |
| --- | --- |
| M13-01 入口 | 在本体库按状态选择「开始建模」「查看审阅」或「进入问答」。打开「流程指引」可以切换可用步骤，查看角色、待绑定字段和模型问题。建模页显示当前可用来源和本机模型。[来源与任务](evidence/inxPVLoAgw-C5YE2k2B-z/17-task.png) |
| M13-02 建模 | 选择结构目录、勾选 WeKnora 分块并核对原文，勾选后台生成并确认发送范围。一次提交后，测试模拟了目录修订变化，确认原草稿仍为空。恢复目录后刷新，重试同一任务并查看建议，共 2 次尝试、8568 毫秒。另一个已取消的任务不能继续执行。[模拟来源报告](evidence/inxPVLoAgw-C5YE2k2B-z/fixture.json) |
| M13-03 审阅与回退 | 采纳后切换到数据映射，刷新后仍停留在当前步骤。建表、校验、退回重提、旧单失效和独立审批均有测试。库存和维保都发布到 v2 再从 v1 恢复草稿，验证 v2 仍为当前版。[发布记录](evidence/inxPVLoAgw-C5YE2k2B-z/13-review.png) |
| M13-04 问答 | 计划核对后执行，检查结果、参与记录、关系和文档引用。在「核对记录」展开时按当前用户、发布版和记录版本重新读取。仅外部来源的行显示来源标记，不提供工作区原记录入口。[采购明细](evidence/inxPVLoAgw-C5YE2k2B-z/18-record.png) · [原文回查](evidence/inxPVLoAgw-C5YE2k2B-z/06-answer.png) |
| M13-05 四场景 | 覆盖桌面端、390 像素宽移动视口、目录漂移、来源停用、角色隔离、权限撤回、失败重试、版本和重启。移动验证使用 Edge 模拟视口。团队验收使用 Keycloak 的自动化测试账号。[团队日志](evidence/inxPVLoAgw-C5YE2k2B-z/team.txt) · [重启记录](evidence/inxPVLoAgw-C5YE2k2B-z/verification.txt) |

## 场景结果

- **采购** 使用模拟目录和两份规则文档，核验复合键与金额冲突。真实 Ollama 解析「采购明细一共花了多少钱」，工作区 PostgreSQL 合计 200，按行号分两组，筛选第二行得 80，展开记录复核金额。另在同一隔离 PostgreSQL 库按站点配置两个外部只读逻辑来源，合并工作区得到 45 元，重复记录仅计一次。[多源截图](evidence/inxPVLoAgw-C5YE2k2B-z/external.png) · [集成日志](evidence/inxPVLoAgw-C5YE2k2B-z/integrations.txt)
- **质检** 真实 WeKnora 试验库 1 份文档、1 个分块，联用模拟 Auto-Ontology 目录和本机 Ollama。M01 有 1 条已核验引用，M02 否定样本无肯定引用。原文范围为 UTF-16 的 [38,49)。另用 12 份模拟文档验证增量与异常。[试验库报告](evidence/inxPVLoAgw-C5YE2k2B-z/trial.json) · [目录与原文](evidence/inxPVLoAgw-C5YE2k2B-z/12-joint.png) · [只读演示](evidence/inxPVLoAgw-C5YE2k2B-z/08-demo.png)
- **库存** 从测试定义建表，经校验与发布，35 件与 15 件合计 50 件。移动视口检查页面无横向溢出。建表至发布 1118 毫秒，写入、查询和恢复 1980 毫秒。[移动截图](evidence/inxPVLoAgw-C5YE2k2B-z/19-inventory.png)
- **维保** 从测试定义建表，工时 2 和 4 的平均值为 3 小时。建表至发布 1072 毫秒，写入、查询和恢复 1731 毫秒。[维保截图](evidence/inxPVLoAgw-C5YE2k2B-z/20-maintenance.png)
- **独立审批** 另设团队库存样本，由建模账号从空白模型选择工作区测试文档交给本机 Ollama 生成建议，采纳、绑定后提交。自审请求被拒，审阅人用独立 Edge 会话回查原文并发布。读者查询库存总量 12 并展开记录，访问建模历史被拒。整段耗时 10157 毫秒。[读者界面](evidence/inxPVLoAgw-C5YE2k2B-z/m13-reader.png)

时间来自本机单次执行，包含自动化等待。规则解析回归共 3 轮，每轮 50/50，不作为大模型准确率证明。[问答日志](evidence/inxPVLoAgw-C5YE2k2B-z/m6.txt) · [75 项聚焦测试](evidence/inxPVLoAgw-C5YE2k2B-z/unit.txt)

## 运行边界

本机建模使用 Ollama `qwen2.5:3b`，问答默认用规则解析，显式勾选才启用本机模型选词。工作区 PostgreSQL 执行受支持的聚合，本体引擎执行关系、证据和外部行合并。RustFS 保存工作区文件。已复查 Auto-Ontology OpenAPI 1.3.0 共 81 条路径，未发现公开的原文到本体任务接口。真实目录连接另行只读探测得到 2 个对象。未用企业真实双来源做联合推理，未触发远端模型导入、重置或写入。

页面地址只保存步骤，刷新后重新核对权限。未提交的文档勾选和原文不会写入地址。已提交的后台任务按用户、空间、本体隔离，进程中断后可在租约到期后重新领取。服务端仍会复核草稿修订与输入来源。回退创建草稿，须再次审阅才会生效。

## 复跑

在项目根目录按[操作手册](MANUAL_TEST.md)启动本地服务，确认隔离测试库、RustFS、Docker、Edge、Ollama 和试验账号可用。配置真实 WeKnora 试验库并有日常目录只读授权时才执行带 `-TrialWeKnora -ProbeAuto` 的命令。复跑会产生新样本，按新的模型链接查看。

```powershell
$node = (Resolve-Path ".tmp/runtime/node_modules/node-win-x64/bin/node.exe").Path
$env:ONTOLOGY_TEAM = "0"
$env:ONTOLOGY_READ_ONLY = "0"
$env:ONTOLOGY_QA_VIDEO = "0"
$env:ONTOLOGY_M13_QA = "1"
$env:ONTOLOGY_CONNECTIONS = "[]"
.\verify-ontology-m11.ps1
.\verify-ontology-m11.ps1 -ReuseBuild -TrialWeKnora -ProbeAuto
foreach ($name in @("verify","team","m6","integrations")) {
  & $node --env-file=.env.ontology.local "scripts/ontology-$name.mjs"
  if ($LASTEXITCODE) { throw $name }
}
Push-Location packages/busabase-core
try {
  & $node ../../node_modules/vitest/vitest.mjs run tests/ontology.test.ts tests/ontology-ai.test.ts tests/ontology-evidence.test.ts tests/ontology-final.test.ts tests/ontology-weknora-browser.test.ts tests/ontology-sync.test.ts tests/ontology-impact.test.ts tests/ontology-grounding.test.ts tests/ontology-plan.test.ts tests/ontology-language.test.ts tests/ontology-fusion.test.ts tests/dump-schema-coverage.test.ts
} finally { Pop-Location }
```

本轮复跑关闭了基础回归录像，保留截图与结果日志。首次编辑器回归定位到了折叠区里的同名错误信息，改为核对可见提示后全程通过。Next.js 构建仍有 4 条动态文件追踪警告。
