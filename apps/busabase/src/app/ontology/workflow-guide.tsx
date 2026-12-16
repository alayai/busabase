"use client";
import type { Model } from "busabase-core/ontology/model";

export function WorkflowGuide({
  draft,
  published,
  pending,
  dirty,
  tab,
  select,
  editor,
}: {
  draft: Model;
  published: number;
  pending: boolean;
  dirty: boolean;
  tab: number;
  select: (tab: number) => void;
  editor: boolean;
}) {
  const objects = draft.concepts.filter((c) => !c.abstract);
  const missing = objects.filter((c) => !c.base).length;
  const label = pending
    ? "模型等待审阅"
    : dirty
      ? "请先保存当前修改"
      : !draft.concepts.length
        ? "选择数据来源和建模文档"
        : missing
          ? `还有 ${missing} 类对象未绑定表`
          : published
            ? `可查询发布版 v${published}`
            : "请校验字段映射并提交审阅";
  const steps = [
    { key: 6, name: "选择目录与文档", disabled: !editor || dirty || pending },
    { key: 1, name: "核实数据映射", disabled: !draft.concepts.length },
    { key: 2, name: "审阅模型", disabled: !draft.concepts.length },
    { key: 5, name: "复核文档事实", disabled: !published },
    { key: 7, name: "查询发布版", disabled: !published },
  ];
  return (
    <details className="on-workflow">
      <summary>流程指引 · {label}</summary>
      <div>
        {steps.map((s, i) => (
          <button
            type="button"
            key={s.key}
            aria-current={s.key === tab ? "step" : undefined}
            disabled={s.disabled || s.key === tab}
            onClick={() => select(s.key)}
          >
            <small>0{i + 1}</small>
            {s.name}
          </button>
        ))}
      </div>
      <p>
        模型建议需采纳到草稿并审阅发布。问答读取发布版及可见实例，文档事实须另行批准。导入外部目录后仍需绑定业务数据。
      </p>
    </details>
  );
}
