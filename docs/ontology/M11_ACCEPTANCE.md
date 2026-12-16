# M11 启动批次交付记录

2026-12-16 · Next.js 构建 `oHZEBOUeuOM0IJer1pDI6` · [开发目标](M1113_PLAN.md) · [操作手册](THREE_SYSTEMS_MANUAL.md#M11) · [任务清单](BACKLOG.md#M11)

## 直接体验

- [双来源建模入口](http://127.0.0.1:15420/ontology?open=m70359606&discovery=1)使用日常工作台。点击「选用目录并浏览 WeKnora」后可以搜索、选分块、核对原文。只有用户确认并点击生成才提交推理。此入口的验证止于读取目录。
- [只读质检问答](http://127.0.0.1:15443/ontology?open=m7d520190&questions=1)使用本机 QA 模型 v1。输入「M01 的文档证据」，生成计划并执行，点击回查原文。直接业务关联为 0，已核验文档引用为 1，原文是「M01 涉及 Q01。」。查询「M02 的文档证据」返回 0 条肯定引用。测试数据中的否定句不能充当肯定证据。
- 15443 仅绑定回环地址。维护模式阻止本体写操作，查询仍会记录审计轨迹。该演示只连接试用 WeKnora，临时目录模拟服务在测试结束后关闭。演示依赖试用会话和本地进程，若凭据到期需按下方命令重新启动。复跑后命令输出的最新链接优先。

## 已交付和后续

| 任务 | 本轮已实现并验证 | 后续范围 |
| --- | --- | --- |
| M11-01、02 | 已登记知识库内按标题或文件名检索，目录与分块分页，跨文档勾选、编辑起始位置、批量回读、文档抽取选择器 | 管理员仍需先登记授权知识库，未枚举账号的其它库 |
| M11-03、08 | 每次最多核对 4 个片段，显示与近期采纳记录的差异。审阅页随时核对已采纳建议对应的目录和文档。停用或修改后旧证据失效 | 后台增量同步、高水位检查点、删除事件与自动生成变更建议 |
| M11-04 | 核验同级 Auto-Ontology OpenAPI 1.3.0 的 81 个路径及相应网关、模型导入和语义编译路由，使用已支持的只读目录适配 | 未发现接收原始业务文档直接建模的公共任务接口。另行适配须具备受支持的契约 |
| M11-05～07、09 | 组合原生目录契约和真实试用文档，本机 Ollama 生成对象关系建议。复用差异、审批、绑定和发布流程 | 同一企业样本的真实双来源建模、映射与规则验收。模型导入不等于导入业务行 |
| M12-03、10 | 复用中文解析和只读计划，展示结构化意图、摘要、版本、有效期、执行引擎，拦截计划重放 | 通用模型解析、外部 SQL、图查询和检索编译、多源融合及多轮追问按 G12 推进 |
| M13-01、03、04 | 双来源快捷入口、流程指引、发布版直达、查询结果区分表内关联与引用 | 一站式任务恢复、全场景和多角色业务走查按 G13 推进 |

## 证据及边界

| 范围 | 本轮结果 |
| --- | --- |
| [真实 WeKnora 试用库与合成目录](evidence/oHZEBOUeuOM0IJer1pDI6/trial.json) | 用已授权的本机 18082 试用库和测试文档，目录为模拟的 Auto-Ontology 格式，实际推理为 `qwen2.5:3b`。生成物料、质量问题和涉及关系。4 条业务实例由测试通过 API 写入。新建、录入和建表由接口驱动，选择、生成、采纳、提交审阅、发布、抽取、审批及问答由 Edge 驱动 |
| [模拟契约和异常](evidence/oHZEBOUeuOM0IJer1pDI6/fixture.json) | 12 份文档分页为 10 和 2，批量核对 2 个分块。验证跨租户、跨库、跨文档、禁用、重复、修订变化、撤权和原文变更。两个外部接口均模拟，推理与 PostgreSQL、RustFS 真实运行 |
| [日常工作台](evidence/oHZEBOUeuOM0IJer1pDI6/daily-check.txt) | 浏览器只读打开现有双来源模型，可选文档 1 份，未读取正文或生成草稿。另通过已有连接只读探测 Auto-Ontology，返回 2 个对象，见试用报告最后一项 |
| [现场演示复查](evidence/oHZEBOUeuOM0IJer1pDI6/demo-check.txt) | Edge 打开 15443 后查询并回读原文，验证本体写操作被拒绝 |
| 回归 | [38 项单元测试](evidence/oHZEBOUeuOM0IJer1pDI6/unit.txt)、[团队权限](evidence/oHZEBOUeuOM0IJer1pDI6/team.txt)、[集成与异常](evidence/oHZEBOUeuOM0IJer1pDI6/integrations.txt)、[指标与 MCP](evidence/oHZEBOUeuOM0IJer1pDI6/checks.txt)、[采购、维保及重启](evidence/oHZEBOUeuOM0IJer1pDI6/verification.txt)均通过。基础问答 50 题三轮各 50/50。Core、Web 类型检查与 Next 生产构建通过。早期流程指引文案与标题重名导致的旧测试超时已修复，最终构建全套专项复跑通过 |

[勾选原文](evidence/oHZEBOUeuOM0IJer1pDI6/01-select.png) · [390 px 移动端](evidence/oHZEBOUeuOM0IJer1pDI6/02-mobile.png) · [发送范围](evidence/oHZEBOUeuOM0IJer1pDI6/03-context.png) · [模型建议](evidence/oHZEBOUeuOM0IJer1pDI6/04-model.png) · [查询计划](evidence/oHZEBOUeuOM0IJer1pDI6/05-plan.png) · [原文回查](evidence/oHZEBOUeuOM0IJer1pDI6/06-answer.png) · [来源复核](evidence/oHZEBOUeuOM0IJer1pDI6/07-recheck.png) · [只读演示](evidence/oHZEBOUeuOM0IJer1pDI6/08-demo.png)

## 复跑方法

沿用 [M9/M10 环境](M910_ACCEPTANCE.md#复跑)中的 Node 24、依赖、Edge、Ollama、PostgreSQL 和 RustFS。首次运行需生成 `.env.ontology.local` 并启动本机基础服务。隔离测试在 15442 上临时启动生产构建，创建或复用 `ontology_m11_qa` 与 `ontology-m11-qa`，每轮追加独立测试模型。测试脚本结束时关闭临时服务。测试输出按构建和模式保存在 `.tmp/evidence/m11/<BUILD_ID>/trial` 与 `fixture`。

```powershell
Set-Location D:\code\MyBase\new-ontology
.\verify-ontology-m11.ps1 -ReuseBuild
.\verify-ontology-m11.ps1 -ReuseBuild -TrialWeKnora -ProbeAuto
.\verify-ontology-m11.ps1 -ServeTrial
```

- 第一个命令模拟外部来源，可独立验证授权、变更和撤回。省略 `-ReuseBuild` 会重新构建。重建前先结束共用此构建目录的本机演示进程。
- 第二个命令使用本地试用库，并在结束时独立探测日常工作台唯一的启用 Auto-Ontology 连接。多个连接时用 `ONTOLOGY_M11_AUTO_SOURCE` 指定已授权的来源 ID。两种运行都使用相同的合成目录，避免向模型提供企业元数据。
- `-TrialWeKnora` 优先从当前进程读取 `ONTOLOGY_M11_WK_TOKEN`、`ONTOLOGY_M11_WK_KB` 和 `ONTOLOGY_M11_WK_DOC`。本机未指定时使用先前保存在 `.tmp` 的 Windows 加密试用账号登录 18082。其它机器只使用受权试用账号，文档标题应包含 `M9 QA`，首块包含「物料按物料编号唯一标识，质量问题按问题编号唯一标识。物料可涉及多个质量问题。M01 涉及 Q01。M02 不涉及 Q02。」。不要将凭据写入版本库。
- 第三个命令要求当前构建的试用测试已完成。它在前台运行 15443，显示最新发布版链接。结束预览使用 Ctrl+C。若端口已占用，使用现有服务即可。
- 团队和历史回归入口为 `scripts/ontology-team.mjs`、`scripts/ontology-integrations.mjs`、`scripts/ontology-m6.mjs`、`scripts/ontology-verify.mjs`。本轮未重新执行整个上游仓库、十万实例性能或灾备恢复演练。

本轮没有对外部服务执行模型导入、语义重置、编译开关变更或资料写回。企业数据授权、T18 两名业务人员签收以及生产部署仍各自独立。
