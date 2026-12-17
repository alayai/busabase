# M17～M18 联测复跑

在仓库根目录 D:\code\MyBase\new-ontology 执行。先确认本机隔离 PostgreSQL、RustFS、Busabase 与 Auto-Ontology QA 测试端口。采购和维保夹具使用获准的 M6 隔离 schema ontology_test_mvp。十万记录脚本使用 ontology_m910_qa。

## 构建与单测

```powershell
& .tmp/runtime/node_modules/node-win-x64/bin/node.exe node_modules/typescript/bin/tsc -p packages/busabase-core --noEmit
& .tmp/runtime/node_modules/node-win-x64/bin/node.exe node_modules/vitest/vitest.mjs run packages/busabase-core/tests/ontology-explorer.test.ts
Set-Location apps/busabase
& ../../.tmp/runtime/node_modules/node-win-x64/bin/node.exe ../../node_modules/next/dist/bin/next build
```

保存 Next 构建 ID，使用 verify-ontology-m11.ps1 -ReuseBuild -TrialWeKnora -ProbeAuto 重跑隔离的 M11 外部试用。脚本从本机 QA credential 加载令牌，不把密码写入日志。启动 -ServeTrial 模式后，用 .tmp/m11-trial-check.mjs 验收独立端口。

## M6 和团队权限 Edge

```powershell
& .tmp/runtime/node_modules/node-win-x64/bin/node.exe --env-file=.env.ontology.local scripts/ontology-m6.mjs
& .tmp/runtime/node_modules/node-win-x64/bin/node.exe --env-file=.env.ontology.local scripts/ontology-team.mjs
```

M6 会写隔离测试 schema，生成采购和维保模拟本体及记录，并运行 M17/M18 Edge。团队脚本创建临时 Keycloak QA 容器验证角色和字段访问。测试结束后按脚本逻辑关闭临时容器。

## 十万模拟行 Edge 与聚合

```powershell
.\verify-ontology-m910.ps1 -ReuseBuild -Scale
```

大规模脚本写入独立 ontology_m910_qa。勿并行运行 M6、M9～M10、团队和集成测试，以免同库竞争。规模和吞吐结果仅说明合成模拟负载。

## 产物

M6 报告和截图位于 .tmp/evidence/m6/。M9～M10 及 M11 证据位于各自附带 build ID 的目录。每次构建和 QA 结果须现场留痕，不要沿用先前 PASS。
