# M7 和 M8 候选版验收

2026-12-15 · Windows x64 · Node 24.24.0 · Next.js 16.4.5 · 构建 `J7X_DKtvWnuinO7e5CxZF`

[部署、授权与恢复手册](RELEASE.md) · [验收矩阵](ACCEPTANCE.md) · [同构建分阶段结果](evidence/J7X_DKtvWnuinO7e5CxZF/accept.json) · [证据摘要](evidence/J7X_DKtvWnuinO7e5CxZF/manifest.json)

## 已实测

| 范围 | 结果及证据 |
| --- | --- |
| M0～M3 | [PostgreSQL、RustFS 和 Edge](evidence/J7X_DKtvWnuinO7e5CxZF/verification.txt) 通过。含事务故障重试、审批、画布、字段漂移、实例约束和重启恢复 |
| M4～M5 | [工作区 Doc、只读 PostgreSQL、原生文件和 HTTP 夹具](evidence/J7X_DKtvWnuinO7e5CxZF/integrations.txt) 通过 |
| M6 | [50 问 3 轮](evidence/J7X_DKtvWnuinO7e5CxZF/questions.json) 各 50/50。11 月 S01 金额为 150000 分，关闭率 2/3，来源失效后隐藏原文 |
| T36～T38 | [Keycloak 26.4.7 与 Edge](evidence/J7X_DKtvWnuinO7e5CxZF/team.txt) 实际登录 3 个测试账号、2 个空间、5 个独立会话。拒绝匿名、自批和过期请求。相同业务编号的总价分别为 101 与 202。测试导出拒绝、行列限制、撤权和追踪记录 |
| T39 | [联合恢复](evidence/J7X_DKtvWnuinO7e5CxZF/restore.json) 对比 22 张表，165 个对象、83 个就绪附件、28 份 Doc。恢复阶段用时 4007 毫秒，未恢复登录会话。缺失引用负例在清单检查中被拒绝 |
| T40 | [应用层](evidence/J7X_DKtvWnuinO7e5CxZF/application.json) 100 个类型、1000 个属性、200 条关系。保存和读回各 100 次，p95 分别为 71.45 和 97.74 毫秒。Edge 打开 10 次，p95 为 574.19 毫秒。10 轮各 20 个请求竞争发布，每轮一个版本、一条事件 |
| T40 数据库 | [独立 PostgreSQL 投影](evidence/J7X_DKtvWnuinO7e5CxZF/scale.json) 10 万实例、30 万边、20 并发，每轮预热 2 分钟、采样 10 分钟，3 轮合计 272882 组查询。分页最慢一轮 p95 为 54.21 毫秒，两跳为 49.22 毫秒，零错误。增量追赶比对差异为 0 |
| T41～T42 | [大图展开](evidence/J7X_DKtvWnuinO7e5CxZF/canvas.png)、[窄屏](evidence/J7X_DKtvWnuinO7e5CxZF/mobile.png)、中英文模型标签、键盘、维护只读、重启恢复和 v1 恢复为 v11。保留 v10 与原始记录 |
| T46～T47 | [四节点演练](evidence/J7X_DKtvWnuinO7e5CxZF/cluster.json) 在一台 Docker 主机上运行 4 个 RustFS 1.0.5 容器。匿名拒绝和签名过期通过。停止一个节点，回读 8 个对象并新增 12 个。重启后四个端点分别核对 20 个对象，SHA-256 一致 |
| 独立包 | [包校验](evidence/J7X_DKtvWnuinO7e5CxZF/package.json) 完成。ZIP 在源码外解压启动，连接恢复库及恢复桶，附件回读匹配，[Edge 关闭率查询](evidence/J7X_DKtvWnuinO7e5CxZF/restored.png) 得到 66.67% |

## 补充测试

- [团队 MCP 服务身份](evidence/J7X_DKtvWnuinO7e5CxZF/agent.json) 读取到与 Web 相同的总价 101。无效令牌、跨空间请求、写入请求及撤权后的读取均被拒绝。

- [连接管理](evidence/J7X_DKtvWnuinO7e5CxZF/hub.json) 在 Edge 和独立的 HTTP 测试服务上验证授权失败、凭据更新、租户请求、停用、重新启用及跳转至建模建议，数据库中无明文令牌，接口不返回密钥。
- [抽取回归](evidence/J7X_DKtvWnuinO7e5CxZF/quality.json) 共 120 条合成样例，含肯定、否定、不确定、同名、多来源和无关内容。40 条肯定关系全部命中，正例误报为 0。该指标仅针对规则生成样例，独立人工标注集仍需验收。
- [告警反例](evidence/J7X_DKtvWnuinO7e5CxZF/health.json) 使用临时表模拟迁移后发布事件缺失，缺失计数由 1 恢复为 0，未改动原表。
- [对象存储回归](evidence/J7X_DKtvWnuinO7e5CxZF/storage-tests.json) 共 11 个文件 82 项通过。独立 PostgreSQL 长测和 RustFS 四节点演练是基础设施验证，单独记录测试时间，未重复计入每个应用构建。
- [旧构建默认浏览器套件](evidence/TmEPfFK7gWXgqeKLTlxsO/browser.json) 的 12 个失败项已定位至 Windows Python 环境、生产 CSP、私有桶读取、实际签名上传请求、跨时区提交等待和侧栏动画。新构建的[受影响文件复测](evidence/J7X_DKtvWnuinO7e5CxZF/browser-retest.json)中 39 项直接通过、Python 1 项重试通过、HTML 预览 1 项仍失败。补充等待侧栏动画完成后[预览 2 项通过](evidence/J7X_DKtvWnuinO7e5CxZF/preview-retest.json)。

## 当前构建的完整回归

最终 [Playwright 三组结果](evidence/J7X_DKtvWnuinO7e5CxZF/browser-batches.json) 覆盖默认 70 个文件、227 项。226 项首次通过，1 项重试通过，最终零失败、零跳过。三组进程退出码均为 0。[重试记录](evidence/J7X_DKtvWnuinO7e5CxZF/browser-retries.json)显示 360 操作提案从 Inbox 返回 Base 时超过 15 秒。仍需关注并发环境中的导航延迟。

Web 和核心包的 [Vitest 日志](evidence/J7X_DKtvWnuinO7e5CxZF/unit.json) 记录了三个分组，退出码均为 0。Web 200 项通过，核心包主分组 8052 项通过，另有 23 项单独串行通过。核心包 48 项跳过，未计入通过数。加上 [共享存储 82 项](evidence/J7X_DKtvWnuinO7e5CxZF/storage-tests.json)，合计 **8357 项通过**。上游单测使用了各自的 PGLite 和本地文件夹具，本体专项与浏览器集成运行在 PostgreSQL 和 RustFS 上。

| Playwright 执行范围 | 结果 |
| --- | --- |
| [普通浏览器用例](evidence/J7X_DKtvWnuinO7e5CxZF/browser.json) | 66 个文件，219 项直接通过，1 项重试通过 |
| [共享状态单进程执行](evidence/J7X_DKtvWnuinO7e5CxZF/scoped-retry.json) | 待审数量与收件箱快照、实时同步、空间设置共 4 项直接通过 |
| [一万条历史专项](evidence/J7X_DKtvWnuinO7e5CxZF/history-browser.json) | 3 项通过，含中英文界面、窄屏、首屏失败和下一页重试。[路由遍历](evidence/J7X_DKtvWnuinO7e5CxZF/history.json)覆盖 101 页、10000 条操作，重复和遗漏均为 0 |

[分组前的运行](evidence/J7X_DKtvWnuinO7e5CxZF/browser-before-isolation.json)有 221 项通过、1 项待审数量失败、5 项跳过。共享队列可能受并发写入影响，现按独立库运行，220、4、3 三组互不重叠。历史测试改用记录打开按钮并核对来源视图，保留记录数量和故障恢复断言。

## 包与复现

Windows x64 候选包位于项目目录下的 `.tmp/releases/J7X_DKtvWnuinO7e5CxZF/new-ontology-J7X_DKtvWnuinO7e5CxZF-win-x64.zip`，大小 93324761 字节，SHA-256 为 `a592ff78b8650386f13cc05b0124a2b52cf8fa976bb0a969442876849be12c95`。构建保留 4 条 Turbopack 动态文件追踪警告。打包排除了 AirApp 临时目录并在独立目录验证 ZIP。服务运行所需数据库、私有对象桶、认证平台、密钥和 Node 需单独提供。

## 旧构建全量与复测

[全量记录](evidence/TmEPfFK7gWXgqeKLTlxsO/unit.json)中 Web 的 39 个文件共 200 项通过。核心包有 8073 项通过、2 项失败、48 项跳过，退出码为 1。失败涉及 Windows 临时 PGLite 启动及文件与文档联合搜索。首轮的 13 个失败文件修复后已[复测 91 项](evidence/TmEPfFK7gWXgqeKLTlxsO/retry-core.json)。最后两份失败文件在[单进程独立复测](evidence/TmEPfFK7gWXgqeKLTlxsO/serial.json)的三轮中每轮 23/23 通过。尚未确认两次间歇性失败的根因，保留原始全量结果。后续测试入口会将这两个文件独立串行运行。

团队追加用例在新构建重新登录，复核撤权前后附件、来源、排队任务和集成页面。旧会话被拒绝，任务取消时未推进检查点，原来源不再可读。日常库中 6 个早于 0053 迁移时间的版本已有审批记录，健康检查将它们单列，未改写任何历史审批或事件。

## 限制与签收

- 团队验证使用临时 Keycloak 测试域。正式身份平台、生产网络、独立备份账号及运维授权需在目标环境复核。管理员应定期检查后台任务及权限变更。[成员与审计](evidence/J7X_DKtvWnuinO7e5CxZF/team.png)
- [第三方集成](evidence/J7X_DKtvWnuinO7e5CxZF/integrations.png) 的在线协议由本机 HTTP 测试服务验证。真实 WeKnora、Auto-Ontology 授权网关及双服务组合未签收。独立业务题集、文档标注和 T18 双人计时另行签收。
- 10 万实例长测覆盖独立 PostgreSQL 索引投影。工作台映射全量校验保留每表 5000 行限制，实例页面按 50 行分段显示。长测耗时不能代表同规模完整 HTTP 请求或真实用户并发。
- 四节点在同一主机，未演练跨主机或机房故障。正式灰度、生产级修复完成时间与目标恢复点仍需目标部署记录。未向生产环境发布。
