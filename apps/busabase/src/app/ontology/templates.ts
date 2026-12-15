import { type Model, modelSchema, type Prop, type Source, uid } from "busabase-core/ontology/model";
export const kinds = {
  text: "文本",
  number: "数值",
  date: "日期",
  select: "枚举",
  checkbox: "布尔",
};
export const prop = (label = "新属性", key = false, kind: Prop["kind"] = "text"): Prop => ({
  id: uid("p"),
  label,
  key,
  required: key,
  kind,
  unit: "",
  choices: [],
  initial: "",
  unique: false,
});
export const concept = (label: string) => ({
  id: uid("c"),
  label,
  description: "",
  aliases: "",
  props: [prop("编号", true), prop("名称")],
  parent: "",
  abstract: false,
  base: "",
  mapping: {} as Record<string, string>,
  strict: false,
});
export const link = (from: string, to: string, label = "关联", inverse = "被关联") => ({
  id: uid("r"),
  from,
  to,
  label,
  inverse,
  min: 0 as 0 | 1,
  many: false,
  oneToOne: false,
  self: false,
});
export function template(name: string, sources: Source[] = []): Model {
  if (name === "空白") return { concepts: [], relations: [] };
  if (name === "已有表") {
    const concepts = sources.map((s) => {
      const c = concept(s.name);
      c.base = s.id;
      c.props = s.fields
        .filter((f) => Object.hasOwn(kinds, f.type))
        .map((f, i) => {
          const p = { ...prop(f.name, !i, f.type as Prop["kind"]), choices: f.choices ?? [] };
          c.mapping[p.id] = f.id;
          return p;
        });
      return c;
    });
    const relations = concepts.flatMap((c, i) =>
      sources[i].fields.flatMap((f) => {
        const t = concepts.find((x) => x.base === f.target);
        if (f.type !== "relation" || !t) return [];
        const r = link(c.id, t.id, f.name, c.label);
        r.many = f.multiple !== false;
        c.mapping[r.id] = f.id;
        return [r];
      }),
    );
    return { concepts, relations };
  }
  const purchase = name === "采购管理";
  const concepts = (
    purchase ? ["供应商", "采购订单", "订单行", "物料"] : ["设备", "工单", "技术员"]
  ).map(concept);
  const [a, b, c, d] = concepts;
  if (purchase) {
    a.props = [prop("供应商编码", true), prop("供应商名称")];
    b.props = [
      prop("订单号", true),
      prop("金额", false, "number"),
      prop("批准日期", false, "date"),
      { ...prop("状态", false, "select"), choices: ["草稿", "已批准", "已取消"] },
    ];
    c.props = [prop("明细编号", true), prop("数量", false, "number")];
    d.props = [prop("物料编码", true), prop("物料名称")];
  } else {
    a.props = [prop("厂区", true), prop("设备编号", true), prop("名称")];
    b.props = [
      prop("工单号", true),
      { ...prop("状态", false, "select"), choices: ["处理中", "已关闭"] },
      prop("停机分钟", false, "number"),
    ];
  }
  const relations = purchase
    ? [
        link(b.id, a.id, "向其采购", "供应订单"),
        link(c.id, b.id, "所属订单", "包含明细"),
        link(c.id, d.id, "引用物料", "用于明细"),
      ]
    : [link(b.id, a.id, "报修设备", "维修工单"), link(b.id, c.id, "处理人", "经办工单")];
  return modelSchema.parse({ concepts, relations: relations.map((r) => ({ ...r, min: 1 })) });
}
