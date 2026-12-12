import { Parser } from "acorn";
import jsx from "acorn-jsx";
import { fileURLToPath } from "node:url";
import { promises as fs } from "node:fs";
import path from "node:path";
import english from "../src/locales/en.mjs";
const ApplicationParser = Parser.extend(jsx());

// Chinese literals are the existing message IDs. Include server job errors,
// shared validation, UI labels and warnings; third-party sources are excluded.
export async function missingTranslations() {
  const missing = new Map();
  async function walk(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (
        entry.isDirectory() &&
        entry.name !== "locales" &&
        entry.name !== "vendor"
      )
        await walk(file);
      else if (/\.(mjs|js|jsx)$/.test(entry.name)) {
        const ast = ApplicationParser.parse(await fs.readFile(file, "utf8"), {
          ecmaVersion: "latest",
          sourceType: "module",
        });
        function visit(node) {
          if (!node || typeof node !== "object") return;
          if (
            node.type === "Literal" &&
            typeof node.value === "string" &&
            /[\u3400-\u9fff]/.test(node.value) &&
            !english[node.value]
          )
            missing.set(node.value, file);
          if (
            node.type === "JSXText" &&
            /[\u3400-\u9fff]/.test(node.value) &&
            !english[node.value.trim()]
          )
            missing.set(node.value.trim(), file);
          if (
            node.type === "TemplateLiteral" &&
            node.quasis.some((part) =>
              /[\u3400-\u9fff]/.test(part.value.cooked),
            )
          ) {
            const key = node.quasis
              .map(
                (part, i) =>
                  part.value.cooked +
                  (i < node.expressions.length
                    ? `{${node.expressions[i].name || i}}`
                    : ""),
              )
              .join("");
            if (!english[key]) missing.set(key, file);
          }
          for (const value of Object.values(node)) {
            if (Array.isArray(value)) value.forEach(visit);
            else if (value && typeof value === "object") visit(value);
          }
        }
        visit(ast);
      }
    }
  }
  for (const folder of ["server", "shared", "src"])
    await walk(fileURLToPath(new URL("../" + folder, import.meta.url)));
  return missing;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    fileURLToPath(import.meta.url)
) {
  const missing = await missingTranslations();
  for (const [key, file] of missing)
    console.error(JSON.stringify(key), path.relative(process.cwd(), file));
  console.log(`Application translation coverage: ${missing.size} missing`);
  process.exitCode = missing.size ? 1 : 0;
}
