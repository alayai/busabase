# M11 增量同步和工作区映射

2026-12-16 · 构建 `NeWNh0bm7XJLmtmkFGkpW` · [任务清单](BACKLOG.md#M11) · [试用库实测](evidence/NeWNh0bm7XJLmtmkFGkpW/trial.json) · [模拟变更](evidence/NeWNh0bm7XJLmtmkFGkpW/fixture.json)

## 操作

1. 进入[建模建议](http://127.0.0.1:15420/ontology?open=m70359606&discovery=1)，选择一个已授权的 WeKnora 来源。展开「增量同步与变更建议」，点击「同步知识库」。此操作逐页读取已授权库，计算内容摘要。扫描前应确认当前来源的整库读取范围符合授权。
2. 同步完成后检查新增、更新、移除、停用和未变数量。仅勾选新增或更新的分块，点击「核对变更片段」。最多 4 个片段，长片段需要调整起始位置时使用原有分块选择器。用户核对需求和原文后，才能发送到本机模型；同步不会自行调用推理、保存草稿或发布。
3. 采纳本体建议后进入「数据映射 → 匹配已有业务表」。核对每项映射，点击「应用建议到编辑区」。检查实际业务键唯一性和引用完整性，再保存或提交。新绑定默认仅监测；既有手工绑定和强约束设置保留。名称、别名或字段有歧义时会提示。这里只匹配工作区可见的 Base，外部 PostgreSQL 行数据查询另列 M12-07。
4. 打开[只读质检问答](http://127.0.0.1:15443/ontology?open=mcb442683&questions=1)，输入「M01 的文档证据」，查看计划、执行并回查。试用凭据过期后可按[首批运行说明](M11_ACCEPTANCE.md#复跑方法)重新启动。

## 实现与验证

- M11-03 的同步任务按空间、模型、提交者和来源隔离。使用 PostgreSQL 的 `ont_jobs` 持久化目录页、分块页、游标、更新时间、定位及摘要。一个步骤处理一页，通过 90 秒租约防止重复提交。Worker 和页面使用同一套步骤。相同请求键重放返回已有任务；完成后才成为下一轮比较基线。
- 同步采用整库分页核对、增量输出。每次会读取可用分块以捕捉修订号未变化的正文修改。检查点保留目录更新时间，但不假定上游必定更新文档时间。单次限制为 1,000 份文档、10,000 个分块。目录复查不一致时拒绝提交快照，重试从头扫描。普通临时失败保留检查点。删除表示已不在本次完整目录中，不会删除本地模型、实例或历史记录。
- 在模拟的 12 份文档上完成 16 个检查点，独立工作进程推进首个检查点。模拟服务异常后从原检查点继续。重复扫描 12 项未变。后续变更识别出更新、移除、停用各 1 项，9 项未变。原文变化、撤权、停用、错误租户和错误知识库均有拒绝用例。
- M11-07 的建议依照规范化后的表名、对象名或别名、字段名和类型匹配。检查枚举、关系方向、目标表与多值基数。多表同名、不同对象竞争同一主表、字段复用和不匹配的键均不自动猜测。Edge 验证编辑区应用和服务端校验，应用建议本身不写入草稿。
- 实际 WeKnora 试用库含 1 份测试文档和 1 个分块，完成 3 个检查点。联用模拟 Auto-Ontology 目录和真实本机 Ollama 完成建模、发布、查询与引用。真实 Auto-Ontology 已有连接仅单独只读探测，返回 2 个对象。企业双来源联调、无人值守的定时增量建模、T18 真人试用及生产交付仍待完成。
- [同步截图](evidence/NeWNh0bm7XJLmtmkFGkpW/09-sync.png) · [映射截图](evidence/NeWNh0bm7XJLmtmkFGkpW/10-mapping.png) · [查询回查](evidence/NeWNh0bm7XJLmtmkFGkpW/08-demo.png) · [单元测试](evidence/NeWNh0bm7XJLmtmkFGkpW/unit.txt) · [团队授权](evidence/NeWNh0bm7XJLmtmkFGkpW/team.txt) · [集成](evidence/NeWNh0bm7XJLmtmkFGkpW/integrations.txt) · [指标与问答](evidence/NeWNh0bm7XJLmtmkFGkpW/checks.txt)

## 复跑

[基础工作流](evidence/NeWNh0bm7XJLmtmkFGkpW/verification.txt)首次检查刷新后的画布时，关系列表已载入，连线 DOM 尚未就绪，立即计数得到 0。已调整测试，在原超时内等待第二条连线挂载后再断言总数为 2。重跑通过，包含重启后的采购与维保复核。此调整未变更产品逻辑。

在仓库根目录执行。复用构建时先确认本机已完成 Next 构建。未设置外部凭据时可运行第一条命令验证模拟服务，仍需本机 Ollama、PostgreSQL、RustFS 和 Edge。

```powershell
.\verify-ontology-m11.ps1 -ReuseBuild
.\verify-ontology-m11.ps1 -ReuseBuild -TrialWeKnora -ProbeAuto
```

更新分块与已采纳模型项的关联、锁定保护和逐项采纳见[第三批验收](M11_IMPACT.md)。
