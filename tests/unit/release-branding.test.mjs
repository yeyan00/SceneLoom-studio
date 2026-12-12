import test from "node:test";
import assert from "node:assert/strict";
import { resolveBranding } from "../../shared/branding.mjs";
import { missingTranslations } from "../../scripts/check-i18n.mjs";
import { translate } from "../../src/locales/translate.mjs";

test("custom product name controls window title, executable and archive prefix", () => {
  assert.deepEqual(
    resolveBranding({ name: "SceneLoom", edition: "Studio" }, "测试工具"),
    {
      name: "测试工具",
      title: "测试工具 Studio",
      packagePrefix: "测试工具-Studio",
      executable: "测试工具.exe",
    },
  );
  assert.equal(
    resolveBranding({ name: "ForestLab", edition: "" }).title,
    "ForestLab",
  );
  for (const name of ["", "../outside", "CON", "a:b", "bad.", "x".repeat(81)])
    assert.throws(() => resolveBranding({ name }));
});

test("application messages and parameterized errors have English translations", async () => {
  assert.deepEqual([...(await missingTranslations())], []);
  assert.equal(
    translate("en", "工程依赖必须是普通文件"),
    "Project dependencies must be regular files",
  );
  assert.equal(
    translate("en", "转换器退出码 123"),
    "Converter exited with code 123",
  );
  assert.equal(
    translate("en", "范围读取失败 404"),
    "Range request failed: 404",
  );
  assert.equal(
    translate("en", "点块字节数不匹配：12 / 24"),
    "Point chunk byte count mismatch: 12 / 24",
  );
  assert.equal(translate("zh-CN", "转换器退出码 123"), "转换器退出码 123");
  assert.equal(
    translate("en", "G:\\中文目录\\data.las"),
    "G:\\中文目录\\data.las",
  );
});
