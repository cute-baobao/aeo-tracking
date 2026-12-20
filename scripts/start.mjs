import { createServer,request as proxy } from 'node:http';
import { createReadStream,existsSync,statSync } from 'node:fs';
import { resolve,extname,dirname,sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const container=process.env.AEO_CONTAINER==='1';
const candidates=['apps/web/dist/client','apps/web/.output/public','apps/web/dist','apps/web/.output'];
const dir=candidates.map(p=>resolve(root,p)).find(p=>existsSync(resolve(p,'_shell.html')));
if(!dir){console.error('请先执行 pnpm build');process.exit(1)}
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.json':'application/json','.ico':'image/x-icon','.woff2':'font/woff2'};
const api=spawn(process.execPath,[resolve(root,'apps/api/dist/index.js')],{cwd:root,stdio:'inherit',env:{...process.env,NODE_ENV:'production'}});
const server=createServer((req,res)=>{
  if(req.headers.host!=='127.0.0.1:8741'){res.writeHead(403).end();return}
  const url=new URL(req.url||'/','http://127.0.0.1:8741');
  if(url.pathname.startsWith('/api/') || url.pathname==='/mcp'){
    const upstream=proxy({hostname:'127.0.0.1',port:8742,path:req.url,method:req.method,headers:{...req.headers,host:'127.0.0.1:8742'}},r=>{res.writeHead(r.statusCode||502,r.headers);r.pipe(res)});
    upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502,{'Content-Type':'application/json'});res.end('{"error":"API 未启动"}')});req.pipe(upstream);return;
  }
  let file;try{file=resolve(dir,'.'+decodeURIComponent(url.pathname))}catch{res.writeHead(400).end();return}
  if(file!==dir&&!file.startsWith(dir+sep)){res.writeHead(403).end();return}
  if(!existsSync(file)||!statSync(file).isFile())file=resolve(dir,'_shell.html');
  res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff'});createReadStream(file).pipe(res);
});
let closing=false;
function stop(code=0){if(closing)return;closing=true;server.close();api.kill('SIGTERM');process.exitCode=code}
api.on('exit',code=>stop(code||0));api.on('error',()=>stop(1));
server.on('error',e=>{console.error('Web 启动失败，请检查 8741 端口',e.message);stop(1)});
server.listen(8741,container?'0.0.0.0':'127.0.0.1',async()=>{
  let ready=false;
  for(let i=0;i<50&&!closing;i++){
    try{const r=await fetch('http://127.0.0.1:8742/api/v1/health');if(r.ok&&(await r.json()).ok){ready=true;break}}catch{}
    await new Promise(r=>setTimeout(r,200));
  }
  if(!ready){console.error('API 未就绪，请检查 8742 端口');stop(1);return}
  console.log('看板：http://127.0.0.1:8741');
  if(process.argv.includes('--open')&&process.platform==='darwin')spawn('open',['http://127.0.0.1:8741'],{stdio:'ignore'}).on('error',()=>{});
});
process.on('SIGINT',()=>stop());process.on('SIGTERM',()=>stop());
