import path from "node:path";
import { promises as fs } from "node:fs";
import {validateLayerDisplay} from '../shared/cloud-layers.mjs';

export function createRecentWork(stateDir, readJSON, atomicJSON) {
  const file = path.join(stateDir, "recent-work.json");
  let queue = Promise.resolve();
  const empty = () => ({ projects: [], data: [], workspace: null });
  const key = (value) =>
    process.platform === "win32"
      ? path.resolve(value).toLowerCase()
      : path.resolve(value);
  async function read() {
    const state = await readJSON(file, empty());
    for (const group of ["projects", "data"]) {
      state[group] = await Promise.all(
        (state[group] || []).map(async (entry) => ({
          ...entry,
          missing: await fs.access(entry.path).then(
            () => false,
            () => true,
          ),
        })),
      );
    }
    return state;
  }
  function update(input) {
    const job = queue
      .catch(() => {})
      .then(async () => {
        const state = await readJSON(file, empty());
        if (input.action === "workspace") {
          const resources = input.resources || [];
          if (
            !Array.isArray(resources) ||
            resources.length > 100 ||
            resources.some(
              (r) =>
                !["pointcloud", "gaussian", "tiles"].includes(r.type) ||
                typeof r.path !== "string",
            )
          )
            throw new Error("Invalid workspace");
          resources.forEach(validateLayerDisplay);
          state.workspace = {
            resources,
            projectFile: input.projectFile || "",
            activePath: input.activePath || "",
            updatedAt: Date.now(),
          };
        } else {
          const group = input.group;
          if (!["projects", "data"].includes(group))
            throw new Error("Invalid history group");
          if (input.action === "clear") state[group] = [];
          else if (input.action === "remove")
            state[group] = state[group].filter(
              (r) => key(r.path) !== key(input.path),
            );
          else if (input.action === "remember") {
            if (typeof input.path !== "string" || !path.isAbsolute(input.path))
              throw new Error("Invalid history path");
            const entry = {
              path: path.resolve(input.path),
              type: input.type || "auto",
              openedAt: Date.now(),
            };
            state[group] = [
              entry,
              ...state[group].filter((r) => key(r.path) !== key(entry.path)),
            ].slice(0, 10);
          } else throw new Error("Invalid history action");
        }
        await atomicJSON(file, state);
        return read();
      });
    queue = job;
    return job;
  }
  return { read, update };
}
