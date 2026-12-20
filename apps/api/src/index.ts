import { serve } from '@hono/node-server';
import { createApp } from './app.js';
const {app,db}=createApp();
const server=serve({fetch:app.fetch,hostname:'127.0.0.1',port:8742});
server.on('error',e=>{console.error('API 启动失败，请检查 8742 端口',e.message);process.exitCode=1});
function shutdown(){
  const job=db.getJob();
  if(job)db.pauseJob(job.id);
  // Keep the container alive while the worker archives outstanding responses.
  server.close();
}
process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
