import { registerNodeDetail } from "../dashboard/node-detail-registry";

registerNodeDetail("ontology", ({ slug }) => (
  <div className="p-8">
    <a className="underline" href={"/ontology?open=" + encodeURIComponent(slug ?? "")}>
      打开业务本体工作台 →
    </a>
  </div>
));
