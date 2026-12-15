import type { NodeTypeDefinition } from "../types";
export const ontologyNodeType = {
  type: "ontology",
  label: "业务本体",
  icon: "network",
  capabilities: { hasDetail: true, creatable: false, publicAccess: "no" },
  operations: [
    {kind:"ontology_assertion_decide",label:"复核业务事实",tone:"border-teal-200 bg-teal-50 text-teal-800"},
    {
      kind: "ontology_publish",
      label: "发布本体",
      tone: "border-blue-200 bg-blue-50 text-blue-800",
    },
  ],
} as const satisfies NodeTypeDefinition;
