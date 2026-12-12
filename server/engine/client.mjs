import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';

const root = fileURLToPath(new URL('../../', import.meta.url));
const active = new Set();
const waiting = [];
let slots = 0;
let closing = false;
const limit = 2;
const platform = `${process.platform}-${process.arch}`;
export function enginePaths() {
  const runtime = process.env.SCENELOOM_ENGINE_HOME || path.join(root, 'build/engine-runtime');
  return {
    executable: path.join(runtime, 'engine', 'SceneLoom-Engine' + (process.platform === 'win32' ? '.exe' : '')),
    packages: process.env.SCENELOOM_ALGORITHMS || path.join(runtime, 'algorithms'),
  };
}
export function engineTask(algorithm, value, { stateDir, onEvent = () => {} } = {}) {
  value = structuredClone(value);
  let cancelled = false, child, cancelFile, directory;
  const task = { cancel, promise: null };
  active.add(task);
  async function cancel() {
    cancelled = true;
    if (cancelFile) await fs.writeFile(cancelFile, '').catch(() => {});
  }
  task.promise = (async () => {
    if (slots >= limit) {
      onEvent({ type: 'progress', phase: 'queued' });
      await new Promise(resolve => waiting.push(resolve));
    } else slots++;
    try {
      if (cancelled || closing) throw new Error('Task cancelled');
      const paths = enginePaths();
      await fs.access(paths.executable).catch(() => { throw new Error('Native Engine not found. Run npm run build:engine.'); });
      const base = path.join(stateDir, 'engine-jobs');
      await fs.mkdir(base, { recursive: true });
      directory = await fs.mkdtemp(path.join(base, 'task-'));
      cancelFile = path.join(directory, 'cancel');
      const resultFile = path.join(directory, 'result.json');
      const request = path.join(directory, 'request.json');
      await fs.writeFile(request, JSON.stringify({
        ...value, protocolVersion: 1, taskId: randomUUID(), algorithm, resultFile, cancelFile,
      }));
      if (cancelled) throw new Error('Task cancelled');
      let error = '', tail = '', completed = false;
      child = spawn(paths.executable, ['--packages', paths.packages, '--platform', platform, '--request', request], {
        windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'],
      });
      // Keep stdin open: its EOF is the Engine's parent-disconnect signal.
      child.stdin.on('error', () => {});
      const lines = createInterface({ input: child.stdout });
      lines.on('line', line => {
        let event;
        try { event = JSON.parse(line); } catch { event = { type: 'log', message: line }; }
        if (event.type === 'error') error ||= event.message;
        if (event.type === 'result') completed = true;
        onEvent(event);
      });
      child.stderr.on('data', data => { tail = (tail + data).slice(-8000); });
      const code = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', resolve);
      });
      if (cancelled) throw new Error('Task cancelled');
      if (code !== 0 || !completed) throw new Error(error || tail || `Engine exited ${code} without a result`);
      const result = JSON.parse(await fs.readFile(resultFile, 'utf8'));
      if (result.protocolVersion !== 1 || result.algorithm !== algorithm) throw new Error('Invalid Engine result');
      return result;
    } finally {
      child?.stdin.destroy();
      active.delete(task);
      if (directory) await fs.rm(directory, { recursive: true, force: true });
      const next = waiting.shift();
      if (next) next(); else slots--;
    }
  })();
  return task;
}

export async function verifySource(ds) {
  if (await fs.readFile(path.join(ds.folder, 'metadata.json'), 'utf8') !== ds.metadataText)
    throw new Error('源点云发生变化，请重新打开');
  for (const [file, expected] of Object.entries(ds.fileStats)) {
    const info = await fs.stat(path.join(ds.folder, file));
    if (info.size !== expected.size || info.mtimeMs !== expected.mtimeMs)
      throw new Error('源点云发生变化，请重新打开');
  }
}
export function closeEngineTasks() {
  closing = true;
  const tasks = [...active];
  for (const task of tasks) task.cancel().catch(() => {});
  // On application exit the OS closes stdin; Engine tears down its child job/group.
  return Promise.allSettled(tasks.map(task => task.promise));
}
