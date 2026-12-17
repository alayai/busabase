import { normalize, propsOf, type Model } from "./model";
import { nonQuery, refuse, type Intent, type Answer } from "./query";

// Follow-ups only edit explicit dimensions of a server-verified prior intent.
export function followUp(m: Model, previous: Intent, question: string): Intent | Answer {
  const text = normalize(question)
    .replace(/[。?！!]+$/u, "")
    .replace(/^(?:那么|那|请|再|换成|改看|看看)\s*/, "")
    .replace(/(?:呢|怎么样)$/, "")
    .trim();
  const next = { ...previous, offset: 0 };
  if(previous.analysis?.pinGroup&&!/^(?:查看|核验|补充|显示)?(?:文档)?(?:证据|依据|原文)$/.test(text))
    return refuse("请从上一轮完整趋势报告继续调整分析条件","clarify");
  const metric = m.measures?.find((v) => v.id === previous.metric);
  if (nonQuery(text) || previous.candidate || previous.term)
    return refuse("该操作或上次查询不支持追问");
  if (
    /^(?:查看|核验|补充|给我|显示|带上|有哪些|有什么)?(?:文档|原文)?(?:证据|依据|原文)$/.test(text)
  )
    return { ...next, evidence: true };
  if (/^(?:不看证据|只看数据|只看金额)$/.test(text) && (metric || next.root))
    return { ...next, evidence: false };
  if (!metric) return refuse("请基于指标结果追问月份、筛选或分组", "clarify");
  const month = text.match(/^(?:(\d{4})\s*(?:年|[-/])\s*)?(\d{1,2})\s*月?$/);
  if (month && (month[1] || text.endsWith("月"))) {
    const year = month[1] ?? previous.month?.slice(0, 4) ?? previous.analysis?.to.slice(0, 4);
    if (!year || !metric.timeField || Number(month[2]) < 1 || Number(month[2]) > 12)
      return refuse("请核实统计年份、月份和指标日期字段", "clarify");
    const label = year + "-" + month[2].padStart(2, "0");
    if (previous.analysis)
      return { ...next, analysis: { ...previous.analysis, from: label, to: label } };
    return { ...next, month: label };
  }
  if (/^(?:取消分组|不分组|看总计)$/.test(text)) return { ...next, group: undefined };
  const c = m.concepts.find((c) => c.id === metric.concept);
  const group = text.match(/^按(.{1,100}?)(?:汇总|分组统计|分组|统计|看)$/);
  const filter = text.match(/^(?:只看|限定)?(.{1,100}?)(?:等于|为)(.{1,120})$/);
  if (c && (group || filter)) {
    const label = normalize((group ?? filter)![1]);
    const matches = propsOf(m, c).filter((f) => normalize(f.label) === label);
    if (matches.length !== 1) return refuse("需要选择指标粒度上唯一的属性", "clarify");
    const field = matches[0].id;
    if (group) return { ...next, group: field };
    const value = filter![2].trim();
    const filters = previous.filters.filter((f) => f.field !== field);
    if (!value || filters.length >= 8 || /且|或者|以及|[，,]/.test(value))
      return refuse("一次只能调整一个筛选条件", "clarify");
    return { ...next, filters: [...filters, { field, value }] };
  }
  return refuse("可追问具体月份、按某字段分组、字段等于某值，或要求补充证据", "clarify");
}
