import { DatabaseSync, backup } from "node:sqlite";
import {
  mkdir,
  readFile,
  writeFile,
  rename,
  rm,
  access,
  cp,
  lstat,
} from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { editSignature } from "../shared/history.mjs";
import { validateInteraction } from '../shared/interaction-history.mjs';
import { validateLabelSession } from "../shared/label-sets.mjs";

const databases = new Map();
async function migrateDatabase(source, target) {
  const temporary = target + "." + randomUUID() + ".tmp";
  let db = databases.get(source),
    owned = false;
  if (!db) {
    db = new DatabaseSync(source, { readOnly: true });
    owned = true;
  }
  try {
    await backup(db, temporary);
    await rename(temporary, target);
  } finally {
    if (owned) db.close();
    await rm(temporary, { force: true });
  }
}
async function json(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}
async function writeIndex(file, value) {
  const temp = file + "." + randomUUID() + ".tmp";
  await writeFile(temp, JSON.stringify(value, null, 2));
  await rename(temp, file);
}
function schema(db) {
  db.exec(
    "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;",
  );
  const version = db.prepare("PRAGMA user_version").get().user_version;
  if (version > 3) throw new Error("工程版本较新，请升级软件");
  if (version === 0)
    db.exec(`BEGIN IMMEDIATE;
    CREATE TABLE projects(id TEXT PRIMARY KEY,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE datasets(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),source_uri TEXT NOT NULL,source_revision TEXT NOT NULL,format TEXT NOT NULL,metadata_json TEXT NOT NULL);
    CREATE TABLE edit_commands(dataset_id TEXT NOT NULL REFERENCES datasets(id),id TEXT NOT NULL,sequence INTEGER NOT NULL,parent_id TEXT,payload_version INTEGER NOT NULL,payload_json TEXT NOT NULL,PRIMARY KEY(dataset_id,id));
    CREATE INDEX commands_sequence ON edit_commands(dataset_id,sequence);
    CREATE TABLE snapshots(id INTEGER PRIMARY KEY AUTOINCREMENT,dataset_id TEXT NOT NULL REFERENCES datasets(id),kind TEXT NOT NULL CHECK(kind IN ('saved','recovery')),head_command_id TEXT,payload_version INTEGER NOT NULL,payload_json TEXT NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE sessions(dataset_id TEXT PRIMARY KEY REFERENCES datasets(id),saved_snapshot_id INTEGER REFERENCES snapshots(id),recovery_snapshot_id INTEGER REFERENCES snapshots(id),revision INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,applied_at TEXT NOT NULL);
    INSERT INTO schema_migrations VALUES(1,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
    PRAGMA user_version=1;COMMIT;`);
  if (version < 2)
    db.exec(
      `BEGIN IMMEDIATE;CREATE TABLE entity_id_counters(dataset_id TEXT NOT NULL REFERENCES datasets(id),entity_type TEXT NOT NULL,next_id INTEGER NOT NULL,PRIMARY KEY(dataset_id,entity_type));INSERT INTO schema_migrations VALUES(2,strftime('%Y-%m-%dT%H:%M:%fZ','now'));PRAGMA user_version=2;COMMIT;`,
    );
  if (version < 3)
    db.exec(
      "BEGIN IMMEDIATE;INSERT INTO schema_migrations VALUES(3,strftime('%Y-%m-%dT%H:%M:%fZ','now'));PRAGMA user_version=3;COMMIT;",
    );
}
export async function openProject({
  stateDir,
  id,
  folder,
  revision,
  metadata,
  indexPath,
  projectDirectory,
  originalSource,
}) {
  const directory = indexPath
    ? path.dirname(indexPath)
    : projectDirectory || folder;
  await mkdir(directory, { recursive: true });
  const entry = indexPath || path.join(directory, "project.sceneloom.json");
  let existing = await json(entry, null);
  const legacyEntry = path.join(
    stateDir,
    "projects",
    id,
    "project.sceneloom.json",
  );
  if (!existing && !indexPath) {
    const legacy = await json(legacyEntry, null);
    if (legacy) {
      const oldPath = path.join(path.dirname(legacyEntry), legacy.database);
      if (!["project.sqlite", "project.db"].includes(legacy.database))
        throw new Error("无效的工程数据库路径");
      await migrateDatabase(oldPath, path.join(directory, "project.db"));
      existing = {
        ...legacy,
        database: "project.db",
        dataset: {
          ...legacy.dataset,
          source: path.relative(directory, folder),
        },
      };
      await writeIndex(entry, existing);
    }
  }
  if (
    existing &&
    (existing.format !== "SceneLoom" ||
      existing.version !== 1 ||
      existing.dataset.id !== id ||
      existing.dataset.sourceRevision !== revision)
  )
    throw new Error("工程数据源版本不匹配，请重新关联数据");
  // Only the project-local database is accepted; JSON is an entry point, never executable configuration.
  if (existing && !["project.sqlite", "project.db"].includes(existing.database))
    throw new Error("无效的工程数据库路径");
  const databasePath = path.join(directory, "project.db");
  if (existing?.database === "project.sqlite") {
    try {
      await access(databasePath);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await migrateDatabase(
        path.join(directory, "project.sqlite"),
        databasePath,
      );
    }
    existing = { ...existing, database: "project.db" };
    await writeIndex(entry, existing);
  }
  let db = databases.get(databasePath);
  if (!db) {
    db = new DatabaseSync(databasePath);
    try {
      schema(db);
    } catch (error) {
      db.close();
      throw error;
    }
    databases.set(databasePath, db);
  }
  const projectId = existing?.id || randomUUID(),
    now = new Date().toISOString();
  db.prepare("INSERT OR IGNORE INTO projects VALUES(?,?,?)").run(
    projectId,
    now,
    now,
  );
  db.prepare("INSERT OR IGNORE INTO datasets VALUES(?,?,?,?,?,?)").run(
    id,
    projectId,
    folder,
    revision,
    "potree",
    JSON.stringify(metadata),
  );
  db.prepare("INSERT OR IGNORE INTO sessions(dataset_id) VALUES(?)").run(id);
  const index = {
    format: "SceneLoom",
    version: 1,
    id: projectId,
    ...existing,
    database: "project.db",
    dataset: {
      ...existing?.dataset,
      id,
      source: path.relative(directory, folder),
      sourceRevision: revision,
    },
    ...(originalSource
      ? { originalSource: { path: path.relative(directory, originalSource) } }
      : {}),
  };
  if (!existing || originalSource) await writeIndex(entry, index);
  // A backup may have the same project and dataset IDs as its source.
  const scope = createHash('sha256').update(JSON.stringify([databasePath, projectId, id, revision])).digest('hex');
  const token = version => `${scope}:${version}`;
  function checkRevision(expected) {
    const { revision } = db.prepare('SELECT revision FROM sessions WHERE dataset_id=?').get(id);
    if (expected !== token(revision)) {
      throw Object.assign(new Error('工程已在其他会话中更改。请保留当前窗口，核对编辑后重新打开工程。'), {code:'EDIT_CONFLICT'});
    }
    return token(revision + 1);
  }
  function load() {
    // One SQLite read snapshot, including both payloads and their revision.
    const state = db.prepare(`SELECT s.revision, a.payload_json AS saved, b.payload_json AS recovery
      FROM sessions s LEFT JOIN snapshots a ON a.id=s.saved_snapshot_id
      LEFT JOIN snapshots b ON b.id=s.recovery_snapshot_id WHERE s.dataset_id=?`).get(id);
    const saved = state.saved ? JSON.parse(state.saved) : {
      operations: [],
      cursor: 0,
      savedAt: null,
    };
    const recovery = state.recovery && JSON.parse(state.recovery);
    currentToken = token(state.revision);
    return {
      editToken: currentToken,
      saved,
      session: recovery || saved,
      recovered: !!recovery && editSignature(recovery) !== editSignature(saved),
    };
  }
  let currentToken;
  function save(value, explicit, expected = currentToken) {
    validateInteraction(value);
    validateLabelSession(value);
    const next = structuredClone(value);
    next.updatedAt = new Date().toISOString();
    if (explicit) next.savedAt = next.updatedAt;
    db.exec("BEGIN IMMEDIATE");
    try {
      const nextToken = checkRevision(expected);
      let parent = null;
      for (const [sequence, operation] of next.operations.entries()) {
        const commandId =
          operation.id || `legacy-${sequence}-${JSON.stringify(operation)}`;
        const payload = JSON.stringify(operation);
        const old = db
          .prepare(
            "SELECT payload_json FROM edit_commands WHERE dataset_id=? AND id=?",
          )
          .get(id, commandId);
        if (old && old.payload_json !== payload)
          throw new Error("编辑命令标识冲突");
        db.prepare(
          "INSERT OR IGNORE INTO edit_commands VALUES(?,?,?,?,?,?)",
        ).run(
          id,
          commandId,
          sequence,
          parent,
          operation.payloadVersion || 1,
          payload,
        );
        parent = commandId;
      }
      const head = next.cursor
        ? next.operations[next.cursor - 1].id || null
        : null;
      const snapshot = db
        .prepare(
          "INSERT INTO snapshots(dataset_id,kind,head_command_id,payload_version,payload_json,created_at) VALUES(?,?,?,?,?,?)",
        )
        .run(
          id,
          explicit ? "saved" : "recovery",
          head,
          1,
          JSON.stringify(next),
          next.updatedAt,
        );
      db.prepare(
        explicit
          ? "UPDATE sessions SET saved_snapshot_id=?,recovery_snapshot_id=NULL,revision=revision+1 WHERE dataset_id=?"
          : "UPDATE sessions SET recovery_snapshot_id=?,revision=revision+1 WHERE dataset_id=?",
      ).run(snapshot.lastInsertRowid, id);
      // Only the active saved/recovery snapshots are needed; immutable commands retain history and abandoned branches.
      db.prepare(
        "DELETE FROM snapshots WHERE dataset_id=? AND id NOT IN (SELECT saved_snapshot_id FROM sessions WHERE dataset_id=? AND saved_snapshot_id IS NOT NULL UNION SELECT recovery_snapshot_id FROM sessions WHERE dataset_id=? AND recovery_snapshot_id IS NOT NULL)",
      ).run(id, id, id);
      db.prepare("UPDATE projects SET updated_at=? WHERE id=?").run(
        next.updatedAt,
        projectId,
      );
      db.exec("COMMIT");
      currentToken = nextToken;
      return next;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  const store = {
    entry,
    load,
    save,
    get editToken() { return currentToken; },
    discardRecovery(expected = currentToken) {
      db.exec('BEGIN IMMEDIATE');
      try {
        checkRevision(expected);
        db.prepare('UPDATE sessions SET recovery_snapshot_id=NULL,revision=revision+1 WHERE dataset_id=?').run(id);
        db.prepare("DELETE FROM snapshots WHERE dataset_id=? AND kind='recovery'").run(id);
        const restored = load();
        db.exec('COMMIT');
        return restored;
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    index,
    async snapshotTo(file) {
      await backup(db, file);
    },
    async backupTo(target) {
      if (!path.isAbsolute(target)) throw new Error("请选择有效的绝对数据目录");
      await mkdir(target); // Refuse to overwrite an existing project directory.
      try {
        await backup(db, path.join(target, "project.db"));
        await cp(path.join(directory,'attributes'),path.join(target,'attributes'),{recursive:true,filter:async file=>{if((await lstat(file)).isSymbolicLink())throw new Error('Invalid point-label asset file');return true;}}).catch(error=>{if(error.code!=='ENOENT')throw error;});
        await writeIndex(path.join(target, "project.sceneloom.json"), {
          ...index,
          dataset: { ...index.dataset, source: path.relative(target, folder) },
        });
      } catch (error) {
        await rm(target, { recursive: true, force: true });
        throw error;
      }
      return path.join(target, "project.sceneloom.json");
    },
  };
  const state = load();
  if (!state.saved.savedAt && !state.session.updatedAt) {
    const legacySaved = await json(
        path.join(stateDir, "projects", `${id}.json`),
        null,
      ),
      legacyRecovery = await json(
        path.join(stateDir, "recovery", `${id}.json`),
        null,
      );
    if (legacySaved) save(legacySaved, true);
    if (legacyRecovery) save(legacyRecovery, false);
  }
  return store;
}
export function closeProjects() {
  for (const db of databases.values()) {
    try {
      db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      db.close();
    }
  }
  databases.clear();
}
