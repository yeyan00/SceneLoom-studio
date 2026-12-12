import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { startTestServer } from '../helpers/server.mjs';
import { enginePaths } from '../../server/engine/client.mjs';

test('Engine discovers independent protocol packages without recompilation and cleans descendants on cancellation and parent disconnect', async () => {
  const service = await startTestServer();
  try {
    const packages = path.join(service.home, '独立算法 packages');
    const algorithm = 'example.external';
    const pkg = path.join(packages, algorithm);
    await fs.mkdir(path.join(pkg, 'bin'), { recursive: true });
    await fs.copyFile(process.execPath, path.join(pkg, 'bin', path.basename(process.execPath)));
    const script = path.join(pkg, 'run.mjs');
    await fs.writeFile(script, `import {readFile,writeFile} from 'node:fs/promises';
      const req=JSON.parse(await readFile(process.argv[2],'utf8'));
      if(req.mode==='complete') { await writeFile(req.resultFile,JSON.stringify({protocolVersion:1,algorithm:req.algorithm,answer:42})); console.log(JSON.stringify({type:'progress',phase:'compute',done:1,total:1})); }
      else { await writeFile(req.pidFile,String(process.pid));setInterval(()=>{},1000); }
    `);
    await fs.writeFile(path.join(pkg, 'algorithm.json'), JSON.stringify({
      id: algorithm, version: '1.0.0', protocolVersion: 1, adapter: 'protocol',
      entrypoints: { [`${process.platform}-${process.arch}`]: {
        executable: 'bin/' + path.basename(process.execPath), arguments: ['{package}/run.mjs', '{request}'],
      } },
    }));
    for (const mode of ['complete', 'cancel', 'disconnect']) {
      const request = path.join(service.home, mode + '.json');
      const cancelFile = path.join(service.home, mode + '.cancel');
      const resultFile = path.join(service.home, mode + '.result.json');
      const pidFile = path.join(service.home, mode + '.pid');
      await fs.writeFile(request, JSON.stringify({ protocolVersion: 1, algorithm, cancelFile, resultFile, pidFile, mode }));
      const child = spawn(enginePaths().executable, ['--packages', packages, '--platform', `${process.platform}-${process.arch}`, '--request', request], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      let output = '';
      child.stdout.on('data', data => { output += data; });
      const done = new Promise((resolve, reject) => { child.once('close', resolve); child.once('error', reject); });
      try {
        if (mode !== 'complete') {
          for (let i = 0; i < 100; i++) {
            try { await fs.access(pidFile); break; } catch { await new Promise(r => setTimeout(r, 20)); }
          }
          const pid = Number(await fs.readFile(pidFile, 'utf8'));
          if (mode === 'cancel') await fs.writeFile(cancelFile, '');
          else child.stdin.end();
          assert.notEqual(await done, 0);
          assert.throws(() => process.kill(pid, 0), /ESRCH/);
        } else {
          assert.equal(await done, 0, output);
          assert.equal(JSON.parse(await fs.readFile(resultFile, 'utf8')).answer, 42);
          assert.match(output, /"type":"result"/);
        }
      } finally { child.stdin.destroy(); if (child.exitCode === null) child.kill(); }
    }
  } finally { await service.close(); }
});
