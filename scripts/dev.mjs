import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname,resolve } from 'node:path';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const children=[
  spawn(process.execPath,['--import','tsx','apps/api/src/index.ts'],{cwd:root,stdio:'inherit'}),
  spawn(process.execPath,[resolve(root,'apps/web/node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','8741','--strictPort'],{cwd:resolve(root,'apps/web'),stdio:'inherit'})
];
let stopping=false;
function stop(code=0){if(stopping)return;stopping=true;for(const p of children)p.kill('SIGTERM');process.exitCode=code}
for(const p of children){p.on('error',()=>stop(1));p.on('exit',code=>stop(code||0))}
process.on('SIGINT',()=>stop());process.on('SIGTERM',()=>stop());
