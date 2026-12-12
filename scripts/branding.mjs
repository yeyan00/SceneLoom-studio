import { readFile } from "node:fs/promises";
import { resolveBranding } from "../shared/branding.mjs";
export async function readBranding() {
  const config = JSON.parse(
    await readFile(new URL("../branding.json", import.meta.url), "utf8"),
  );
  return resolveBranding(config, process.env.SCENELOOM_APP_NAME);
}
