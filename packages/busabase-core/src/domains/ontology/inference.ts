import "server-only";
import { z } from "zod";
import { unavailable } from "./connectors";
import { getContextSpaceId } from "../../context";

const config = z.strictObject({
  id: z.string().regex(/^[a-z0-9_-]{1,50}$/i),
  model: z.string().regex(/^[a-z0-9_./:-]{1,120}$/i),
  provider: z.enum(["Ollama", "OpenAI-compatible"]),
  url: z.string().default("http://127.0.0.1:11434/api/chat"),
  credentialRef: z
    .string()
    .regex(/^ONTOLOGY_INFERENCE_[A-Z0-9_]+$/)
    .optional(),
  spaces: z.array(z.string()).optional(),
});
export type Inference = z.infer<typeof config>;
export function profilesAI() {
  let parsed: Inference[];
  try {
    parsed = z
      .array(config)
      .max(12)
      .parse(JSON.parse(process.env.ONTOLOGY_INFERENCE_PROFILES ?? "[]"));
  } catch {
    return unavailable("BAD_CONFIGURATION");
  }
  if (new Set(parsed.map((p) => p.id)).size !== parsed.length)
    return unavailable("BAD_CONFIGURATION");
  return parsed.filter((p) => {
    if (process.env.ONTOLOGY_TEAM === "1" ? !p.spaces?.includes(getContextSpaceId()) : !!p.spaces)
      return false;
    if (p.provider === "Ollama") return !/cloud/i.test(p.model) && !p.credentialRef;
    if (!URL.canParse(p.url)) return false;
    const url = new URL(p.url);
    return (
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname.endsWith("/chat/completions") &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) &&
      (!p.credentialRef || !!process.env[p.credentialRef])
    );
  });
}
export function modelProfile(id?: string) {
  if (!id) return;
  const profile = profilesAI().find((p) => p.id === id);
  if (!profile) return unavailable("AI_DISABLED");
  return profile;
}
