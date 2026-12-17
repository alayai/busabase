"use client";
import { propsOf, validate, type Model } from "busabase-core/ontology/model";

export function WorkflowGuide({
  draft,
  published,
  pending,
  dirty,
  tab,
  select,
  editor,
  reviewer,
  team,
  issues,
  changed,
}: {
  draft: Model;
  published: number;
  pending: boolean;
  dirty: boolean;
  tab: number;
  select: (tab: number) => void;
  editor: boolean;
  reviewer: boolean;
  team: boolean;
  issues: number;
  changed: boolean;
}) {
  const objects = draft.concepts.filter((c) => !c.abstract);
  const missing = objects.filter((c) => !c.base).length;
  const fields = objects
    .filter((c) => c.base)
    .flatMap((c) =>
      [...propsOf(draft, c), ...draft.relations.filter((r) => r.from === c.id)]
        .filter((p) => !c.mapping[p.id])
        .map((p) => c.label + " · " + p.label),
    );
  const problems = draft.concepts.length ? validate(draft) : [];
  const label = pending
    ? "模型等待审阅"
    : dirty
      ? "请先保存当前修改"
      : !draft.concepts.length
        ? "选择数据来源和建模文档"
        : missing
          ? `还有 ${missing} 类对象未绑定表`
          : fields.length
            ? `还有 ${fields.length} 个字段未映射`
            : problems.length || issues
              ? "模型或数据需要修订"
              : published && !changed
                ? `可查询发布版 v${published}`
                : "请校验字段映射并提交审阅";
  const steps = [
    { key: 6, name: "选择目录与文档", disabled: !editor || dirty || pending },
    { key: 1, name: "核实数据映射", disabled: !draft.concepts.length || pending },
    { key: 2, name: "审阅模型", disabled: !draft.concepts.length },
    { key: 5, name: "复核文档事实", disabled: !published },
    { key: 7, name: "查询发布版", disabled: !published },
  ];
  return (
    <details className="on-workflow">
      <summary>
        流程指引 · {label} ·{" "}
        {team
          ? [editor ? "建模人" : "", reviewer ? "审阅人" : ""].filter(Boolean).join(" / ")
          : "本机管理员"}
      </summary>
      <div>
        {steps
          .filter((s) => s.key !== 6 || editor)
          .map((s, i) => (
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
      {!!fields.length && (
        <p>
          待映射字段 · {fields.slice(0, 5).join("、")}
          {fields.length > 5 ? " 等" : ""}
        </p>
      )}
      {!!problems.length && <p>{problems[0].message}</p>}
      {pending && <p>{team ? "提交后由另一位审阅人确认。" : "请核对本次变更后确认发布或退回。"}</p>}
      {published > 0 && changed && (
        <p>
          草稿与 v{published} 存在差异，问答继续使用 v{published}。
        </p>
      )}
      <p>
        模型建议需采纳到草稿并审阅发布。问答读取发布版及可见实例，文档事实须另行批准。导入外部目录后仍需绑定业务数据。
      </p>
    </details>
  );
}
