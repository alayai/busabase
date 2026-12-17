# M14～M16 模拟企业数据验收

2026-12-17 · 构建 `gHnW6BEFN-LdvIHOLDDO-` · [任务清单](M1416_PLAN.md) · [运行与复跑](M1416_RUNBOOK.md) · [质检演示](http://127.0.0.1:15443/ontology?open=m9212427a&questions=1)

本机功能与 Edge 验收共 19 项。数据范围为隔离测试库、模拟企业文档与模拟目录。另行使用真实 WeKnora 试验库和本机 Ollama，已登记的真实 Auto-Ontology 连接仅做单独的只读探测。

## M14 企业接入和业务对账

| 项目 | 实测与复核 |
| --- | --- |
| 01 同场景联调 | 模拟 WeKnora 采购规范和 Auto-Ontology 采购明细目录，经本机推理形成复合键、金额和指标。采纳后在隔离 PostgreSQL 工作区写入 120、80，查询为 200，重复明细被拒绝。[场景结果](evidence/gHnW6BEFN-LdvIHOLDDO-/fixture.json) |
| 02 表列授权 | 工作台登记服务端配置的连接，在图形界面撤销 orders.amount。旧计划及原追问失效，重新计划不返回被撤销金额。伪造列、读者和仅审阅角色被拒。[授权界面](evidence/gHnW6BEFN-LdvIHOLDDO-/m14-grants.png) · [团队校验](evidence/gHnW6BEFN-LdvIHOLDDO-/team.txt) |
| 03 多目录和知识库 | 两个模拟数据库目录、两个模拟知识库共同生成采购和供方建议。更改附加目录后拒绝原预览。复查每份文档摘要，恢复后可采纳。[联合建模](evidence/gHnW6BEFN-LdvIHOLDDO-/fixture.json) |
| 04 定时同步 | 在 QA 库将 15 分钟计划的到期时间提前，独立 Worker 触发一次，紧接着检查不会重复创建。通知保留变化计数，验证停用、检查点重试及目录漂移。[同步](evidence/gHnW6BEFN-LdvIHOLDDO-/09-sync.png) |
| 05 分页与聚合 | 外部只读连接游标每批 500 行，6001 条订单，最后一页 1 条，合计 12010。工作区分组与总计通过 PostgreSQL GROUPING SETS 合并计算。验证锁超时、数据变化及只读权限失效。[集成日志](evidence/gHnW6BEFN-LdvIHOLDDO-/integrations.txt) |
| 06 对账 | 两个逻辑站点与工作区合并，重复供方及订单各 1 条，3 笔合计 45 元。工作区订单已有 2、缺少 1、共有 1。变更金额后提示冲突并停止合计。[对账截图](evidence/gHnW6BEFN-LdvIHOLDDO-/external.png) |

## M15 建模质量

| 项目 | 实测与复核 |
| --- | --- |
| 01 依据评分 | 逐项显示来源、规则和评分因素。采购金额必填与选填冲突项得 25 分，采纳前需确认。评分是启发式依据强度，不代表统计概率。 |
| 02 同义和重名 | 按名称、别名、规范化编号及名称词比较，提示近似对象与同一对象下的近似属性。重名目录对象独立保留。 |
| 03 规则和公式 | 验证复合键、必填、单位、计数、合计、平均值和条件占比，保留原句位置及冲突。 |
| 04 方向与消歧 | 反向声明和多值冲突需核对，已验证同名候选人工裁决、三跳路径方向及去重。[关系与权限测试](evidence/gHnW6BEFN-LdvIHOLDDO-/m6.txt) |
| 05 反馈复用 | 同一本体和来源组合中，选择复用后保留已采纳对象的人工修订说明，未改变物理绑定、键及数据类型。 |
| 06 标准样本 | [采购标准](examples/m15-purchase.json)的 5 项定义，预测 5 项、命中 5 项，精确率和召回率均为 100%。自动化勾选采纳率 100%。仅说明该固定样本通过，真实业务人员的采纳率和泛化准确率待另测。 |
| 07 提供商 | 本机 Ollama 使用 qwen2.5:3b。另用回环 OpenAI 兼容模拟端点验证结构化输出、凭据、接收方确认和两次调用。未使用商业模型服务。 |

[采购审阅](evidence/gHnW6BEFN-LdvIHOLDDO-/14-purchase.png) · [评分与多来源测试明细](evidence/gHnW6BEFN-LdvIHOLDDO-/fixture.json) · [82 项测试](evidence/gHnW6BEFN-LdvIHOLDDO-/unit.txt)

## M16 分析与问答

| 项目 | 实测与复核 |
| --- | --- |
| 01 时间区间 | 2025 年一季度订单总额 600 元，1 月 250 元，同比 150%，环比 25%。2 月无数据，3 月 350 元，末月 A 供方 300 元、B 供方 50 元。 |
| 02 组合条件 | 同时计算总额及均值，均值 150 元。任一条件为供方 A 或单号 O6，区间得到 500 元。点击 B 组，保留原筛选后得到 50 元。混币要求澄清。 |
| 03 多跳 | 供方、订单、明细、物料三跳查询去重，反向错误和六跳请求被拒。 |
| 04 长对话 | 从 3 月结果追问供方 A 得 300 元，回到历史分支追问 1 月得 250 元。换用户、空间、权限、数据或版本时旧结果不能复用。 |
| 05 报告 | Edge 检查趋势图和末月排名，实际下载并读取报告验证同比值。[图表](evidence/gHnW6BEFN-LdvIHOLDDO-/21-trends.png) · [下载文本](evidence/gHnW6BEFN-LdvIHOLDDO-/analysis.txt) |
| 06 下钻 | 3 月合计 350 元对应 2 笔记录、2 条供方关系和 1 条已批准的工作区凭证。展开 O5 核对金额 300、供应商 VA 和原句「O5 采购自 VA」。[下钻截图](evidence/gHnW6BEFN-LdvIHOLDDO-/22-drill.png) |

[真实 WeKnora 试验库](evidence/gHnW6BEFN-LdvIHOLDDO-/trial.json)使用 1 个试验分块，M01 肯定引用 1 条，M02 肯定引用 0 条。[回查](evidence/gHnW6BEFN-LdvIHOLDDO-/06-answer.png) · [存储和重启回归](evidence/gHnW6BEFN-LdvIHOLDDO-/verification.txt)。采购和维保的自动化演练不能替代 T18 真人签收。三轮各 50 道规则问答通过。构建保留 4 条动态文件追踪警告。

## 问题与处理

定时任务首次测试发现 PostgreSQL 时间精度与 JavaScript 毫秒比较造成重复触发，已改成事务内锁定到期记录并用数据库时钟判断。表列授权修改后旧追问被拒属于预期行为，已增加拒绝断言并重新规划。证据测试改用抽取任务返回的 id 后完整通过。
