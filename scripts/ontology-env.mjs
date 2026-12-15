import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";

const secret = () => randomBytes(24).toString("hex");
if (!existsSync(".env.ontology.local")) {
  const password = secret(),
    key = "ont" + secret().slice(0, 15),
    token = secret();
  writeFileSync(
    ".env.ontology.local",
    [
      "ONTOLOGY_DB_SECRET=" + password,
      "ONTOLOGY_STORAGE_USER=" + key,
      "ONTOLOGY_STORAGE_SECRET=" + token,
      "PG_DATABASE_URL=postgresql://ontology:" + password + "@127.0.0.1:15432/ontology",
      "STORAGE_URL=s3://" +
        key +
        ":" +
        token +
        "@127.0.0.1:19000/ontology?force_path_style=true&ssl=false&region=us-east-1&auto_create=false",
      "NEXT_TELEMETRY_DISABLED=1",
      "ONTOLOGY_LOCAL=1",
      "",
    ].join("\n"),
    { mode: 0o600, flag: "wx" },
  );
}
