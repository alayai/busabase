# 首版 MVP 验收记录

2026-12-15，Windows 本机，派生基线 `alayai/busabase@d5414594eab3`。应用使用 Node 24.24.0、Next.js 16.4.5、PostgreSQL 17.12、RustFS 1.0.5。构建号 `ij5n2e1XK_iya0qWgpzC7`。

[使用手册](MVP.md) · [T18 双人试用计时与记录](TRIAL.html) · [构建输出](evidence/build.txt) · [回归统计](evidence/regression.txt) · [真实验收日志](evidence/verification.txt) · [双模板录像](evidence/two-templates.webm) · [空白建模录像](evidence/editor.webm)

## 交付结论

**M0～M3 本地可运行版本已交付。** 2026-12-15 按项目方确认，本轮交付以可运行软件与工程验证为准。T18 双人业务试用及对应的 B01 业务走读、B36 人工记录另行签收，不阻塞本轮交付。自动化结果仅作为功能证据，未计入真人用时或求助次数。

## 已执行验证

正式验收程序使用独立的 `ontology_test_mvp` 数据库与 `ontology-mvp-test` 桶。浏览器访问生产构建的本机 15421 端口，15422 端口的第二个进程连接不可达的对象端点模拟故障。两进程在脚本结束时关闭。日常试用服务为 15420 端口，数据库和桶均名为 `ontology`。本机演示数据与 JSON 验收夹具分开。

| 验收编号 | 证据与结果 |
| --- | --- |
| T01、T02 | 成功构建并迁移，原生 Doc 写入和回读，Base 编辑与 CR 验证。独立脚本复算 PO1、PO2 合计 150000 分，错误的明细聚合为 250000 分，维保关闭率 2/3。业务代表走读随 T18 另行签收 |
| T03、T04 | 节点写入后模拟模型插入失败，无残留节点。归档后拒绝访问，恢复后仍能读到原版本。未携带工作台请求头返回 403 |
| T05、T06 | 继承环路径、枚举、业务键、指标依赖与模型校验单测、[空白设计器](evidence/canvas-custom.png)、拖线、键盘、撤销重做、重新加载后布局保持 |
| T07 | [两窗口冲突](evidence/conflict.png)保留服务器已保存版本，旧修订返回 409 |
| T08、T12 | 删除金额后可由差异页直接跳至相关指标，[指标依赖错误](evidence/metric-block.png)可定位，改单位后旧版摘要失效，未确认破坏性影响时禁止提交。规范化模型测试覆盖重排 |
| T09、T10 | [Inbox](evidence/inbox.png)显示本体差异，退回重提、撤回和拒绝旧审批通过。相同发布并发请求一条 200、一条 409。版本写入前与指针切换后注入异常，事务整体回滚，成功重试只生成一次事件 |
| T11 | 发布 v1、v2，恢复 v1 为 v3，v3 与 v1 定义摘要相同，原始两条业务记录保留 |
| T13、T14 | [已有表预览](evidence/mapping-existing.png)与[原表](evidence/native-base.png)均读到 S01，未额外建表。新建两表后中断关系创建，重试复用原表。检测空键、重复与孤立关系 |
| T15、T16 | 重命名、类型转换、同名字段重新创建与按原 ID 恢复均实测。[原表格内联编辑](evidence/grid-denial.png)、单条、批量、反向关系、表归档和 CR 变更受约束，[附加路径日志](evidence/native-paths.txt)可核对。拒绝的自动提交不会留下仍为 approved 的 CR。监测模式允许原表写入，复查显示异常。已用真实 PostgreSQL 验证原生工作流创建与修改步骤，未逐一操作所有第三方自动化产品 |
| T17 | 双向导航、隐藏端点、环与遍历上限单测。真实 UI 从[供应商到订单](evidence/reverse-orders.png)与[设备到工单](evidence/reverse-equipment.png)可用。使用 PostgreSQL 和注入的成员上下文完成[中间表授权与撤权复核](evidence/workflow-and-visibility.txt)。未获中间表权限时整次查询拒绝，授权后两跳可读，收回后立即拒绝。真实多身份登录属于团队版验证 |
| T18 | 模板、空白采购建模与三张已有表维保建模均已在 Edge 自动化复测。应用重启后[采购从 S01 查回 PO1](evidence/t18-blank-restart.png)，[维保从 A 厂 001 查回 W1、W2](evidence/t18-existing-restart.png)，B 厂 001 仅查回 W3。[自动化记录](evidence/t18-automated.json)保存版本与记录头用于前后对比。双人试用另行签收，待记录两名业务人员的独立用时、求助次数与重启复核结果 |
| T43 | 缺失或错误配置被拒绝。真实 RustFS 验证分片完成与中止、HEAD、Range、短期签名、匿名拒绝、SHA-256 和删除 |
| T44 | [附件随版本发布](evidence/attachment-version.png)支持解除与恢复。跨本体、摘要不符或合并时未就绪的附件均会被拒绝。测试覆盖确认后发布、解除引用、恢复原定义并下载原字节。对象存在但数据库确认失败后按摘要核对，重复上传返回同一资产。存储端点不可达时数据库读取正常，重试可恢复。另以隔离回环端点接收部分 S3 PUT 后断连，并在应用成功提交后丢弃客户端响应。两次重试均复用同一资产，原件字节一致。未实测真实集群断电或跨节点修复 |

## T18 证据边界

[试用准备脚本](../../scripts/ontology-trial-data.mjs)在隔离库连续执行两次，核对到 2 台设备、2 名技术员和 3 张工单。[业务路径回归脚本](../../scripts/ontology-trial-rehearsal.mjs)建立两个独立 Edge 上下文，执行从空白建模与从已有表建模两条真实操作路径。重启生产构建的应用进程后再次打开页面，断言业务键、订单和工单关联，核对[版本与记录头](evidence/t18-automated.json)。[计时工具测试](../../scripts/ontology-trial-form.mjs)使用临时浏览器数据检查独立导出、合并保护、重复参与者、超时和漏项，未把合成计时记录加入人工验收材料。

业务试用流程见[使用手册](MVP.md)。参与者和复核人提交的实际记录才可用于 B01、B36 和 T18 的业务签收。

## 复测

在启动脚本成功后，从仓库根目录运行以下命令。Edge 自动化需要系统安装 Microsoft Edge 和 Playwright 的 FFmpeg 组件。本机已有组件。脚本只在隔离验收库创建故障触发器，用完即删除。重复运行保留验收数据和录像，运行时请勿让其他任务操作该测试库。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\verify-ontology.ps1
```

[验收入口](../../scripts/ontology-verify.mjs) 依次检查配置、RustFS、Edge、冲突、原生记录写入、发布故障、映射漂移和重启。输出在 `.tmp/evidence`。仅使用当前构建重跑时使用 `node --env-file=.env.ontology.local scripts/ontology-verify.mjs`。故障注入预期产生数据库异常，断言会额外验证事务后状态。

独立执行了 Web 与核心包类型检查及 12 个选定 Vitest 文件的 153 项测试。另有 [真实 PostgreSQL 测试](evidence/workflow-and-visibility.txt) 2 项，覆盖工作流重复创建、更新回滚和中间表撤权。上游隔离测试使用自身测试夹具，实际应用和真实验收均使用 PostgreSQL。以下为对应命令，需要 Node 24 和已安装依赖。

```powershell
node node_modules/typescript/bin/tsc --noEmit -p apps/busabase
node node_modules/typescript/bin/tsc --noEmit -p packages/busabase-core
Set-Location packages/busabase-core
node ../../node_modules/vitest/vitest.mjs run tests/ontology.test.ts tests/node-runtime-registry.test.ts tests/commit-payload-validation.test.ts tests/field-type-registry.test.ts tests/record-update-auto-merge.test.ts tests/batch-review-merge-orpc.test.ts tests/relation-save-readback.test.ts tests/reverse-relation.test.ts tests/node-acl.test.ts tests/review-loop.test.ts tests/destructive-auto-merge.test.ts src/domains/dashboard/components/change-request-review.test.tsx --maxWorkers=3
```

## 限制与风险

生产构建有四条来自上游 agent-catalog 和 text-cache 的动态文件访问跟踪警告。本机 Web 运行与测试未受阻，打包体积和其他宿主环境需另行评估。未执行上游所有测试、外部知识库、外部语义编译、多租户或多节点容灾验收。工作台保留本人明确复核模式。示例中的变更请求与测试表均为本次本地演示数据。
