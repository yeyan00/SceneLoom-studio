export function resolveBranding(config, override) {
  const name = String(override ?? config.name ?? "").trim();
  const edition = String(config.edition ?? "").trim();
  // These values become Windows filenames as well as visible product names.
  for (const value of [name, edition]) {
    if (/[<>:"/\\|?*\x00-\x1f]/.test(value) || /[. ]$/.test(value))
      throw new Error(
        "Application names cannot contain Windows filename characters",
      );
  }
  if (
    !name ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ||
    name.length > 80 ||
    edition.length > 40
  )
    throw new Error("Invalid application name");
  return {
    name,
    title: [name, edition].filter(Boolean).join(" "),
    packagePrefix: [name, edition].filter(Boolean).join("-"),
    executable: name + ".exe",
  };
}
