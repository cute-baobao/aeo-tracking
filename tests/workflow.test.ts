import { describe,it,expect,afterEach,vi } from 'vitest';
import { mkdtempSync,rmSync,mkdirSync,writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { recover,rawFile } from '../packages/db/src/index';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { createServer } from 'node:http';
import { fork,type ChildProcess } from 'node:child_process';
import { createApp } from '../apps/api/src/app';
import { hash } from '../packages/domain/src/index';
import { question } from './fixtures';
const dirs:string[]=[];
afterEach(()=>{vi.unstubAllEnvs();for(const d of dirs.splice(0))rmSync(d,{recursive:true,force:true})});
function setup(launch?:(id:string,key:string)=>void){
  const dir=mkdtempSync(join(tmpdir(),'aeo-test-'));dirs.push(dir);vi.stubEnv('AEO_DATA_DIR',dir);
  const {app,db}=createApp({launch});
  const headers={host:'127.0.0.1:8742'};
  const call=async(path:string,body?:unknown,token='',op='')=>{
    const r=await app.request('http://127.0.0.1:8742/api/v1'+path,{method:body===undefined?'GET':'POST',headers:{...headers,'Content-Type':'application/json','X-AEO-Token':token,'Idempotency-Key':op},...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:r.status,data:await r.json() as any};
  };
  return {db,call,dir};
}
describe('本机接口与任务',()=>{
  it('校验来源、题库版本与操作编号，重复提交只创建一次',async()=>{
    const launches:string[]=[];const {db,call}=setup(id=>launches.push(id));
    const {data:{token}}=await call('/session');
    const rows=[question(1)];db.saveBank(rows,hash([]));
    const version=hash(db.bank());
    expect((await call('/runs',{version,key:'fake'},'bad','operation-1')).status).toBe(403);
    expect((await call('/runs',{version:'stale',key:'fake'},token,'operation-1')).status).toBe(409);
    const first=await call('/runs',{version,key:'fake'},token,'operation-1');
    expect(first.status).toBe(202);
    const duplicate=await call('/runs',{version,key:'other'},token,'operation-1');
    expect(duplicate.data.jobId).toBe(first.data.jobId);expect(launches).toHaveLength(1);
    expect((await call('/runs',{version,key:'fake',one:true},token,'operation-1')).status).toBe(409);
    expect((await call('/runs',{version,key:'fake'},token,'operation-2')).status).toBe(409);
    expect(JSON.stringify(db.sql.prepare('SELECT * FROM jobs').all())).not.toContain('fake');
    db.sql.close();
  });
  it('重启从已归档响应恢复，未知请求保留需核对',async()=>{
    const {db,call}=setup(()=>{});const {data:{token}}=await call('/session');
    db.saveBank([question(1)],hash([]));
    const created=await call('/runs',{version:hash(db.bank()),key:'fake'},token,'recover-operation');
    const runId=created.data.runId,jobId=created.data.jobId,ids=[randomUUID(),randomUUID()];
    for(let i=0;i<2;i++){
      const key='p01-s'+(i+1);
      db.sql.prepare("INSERT INTO attempts(id,job_id,run_id,sample_key,kind,start,status) VALUES (?,?,?,?,'collect',?,'sending')").run(ids[i],jobId,runId,key,new Date().toISOString());
      db.sql.prepare("UPDATE samples SET status='sending' WHERE run_id=? AND key=?").run(runId,key);
    }
    const file=rawFile(db,runId,ids[0]);mkdirSync(dirname(file),{recursive:true});
    writeFileSync(file,JSON.stringify({attemptId:ids[0],runId,key:'p01-s1',kind:'collect',input:question(1).prompt,requestId:'offline',response:{status:'completed',model:'mock',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'HyNote',annotations:[]}]}]}}));
    recover(db);
    expect(db.getJob(jobId)?.status).toBe('paused');
    expect(db.listRuns()[0].samples).toHaveLength(1);
    expect((db.sql.prepare('SELECT status FROM samples WHERE run_id=? AND key=?').get(runId,'p01-s2') as {status:string}).status).toBe('uncertain');
    db.sql.close();
  });
  it('暂停等待当前请求结束，续跑只补未开始样本',async()=>{
    let count=0,arrived!:()=>void,release!:()=>void;
    const waiting=new Promise<void>(r=>arrived=r),gate=new Promise<void>(r=>release=r);
    const server=createServer(async(_req,res)=>{
      count++;if(count===1){arrived();await gate}
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({object:'response',status:'completed',model:'mock',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'HyNote',annotations:[]}]}]}));
    });
    await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
    const port=(server.address() as {port:number}).port,children:Promise<void>[]=[];
    const {db,call}=setup((jobId,key)=>{
      const compiled=process.env.AEO_TEST_COMPILED==='1';
      const child=fork(resolve(compiled?'apps/worker/dist/index.js':'apps/worker/src/index.ts'),[],{execArgv:compiled?[]:['--import','tsx'],env:{...process.env,NODE_ENV:'test',AEO_TEST_BASE_URL:'http://127.0.0.1:'+port+'/v1'},stdio:['ignore','ignore','ignore','ipc']});
      children.push(new Promise((r,j)=>{child.on('exit',()=>r());child.on('error',j)}));child.send({jobId,key});
    });
    try{
      const {data:{token}}=await call('/session');db.saveBank([question(1)],hash([]));
      const first=await call('/runs',{version:hash(db.bank()),key:'mock',concurrency:1},token,'pause-start');
      await waiting;
      expect((await call('/jobs/'+first.data.jobId+'/pause',{},token)).status).toBe(200);
      release();await children[0];expect(count).toBe(1);
      expect(db.getJob(first.data.jobId)?.status).toBe('paused');
      await call('/runs/'+first.data.runId+'/resume',{key:'mock'},token,'pause-resume');
      await children[1];expect(count).toBe(3);expect(db.listRuns()[0].complete).toBe(true);
    }finally{release();db.sql.close();await new Promise<void>(r=>server.close(()=>r()))}
  });
  it('模拟 Responses：50 题试跑一条、续跑 149 条并按需分析',async()=>{
    let requests=0,failNext=false,badAnalysis=false;
    const server=createServer(async(req,res)=>{
      let body='';for await(const chunk of req)body+=chunk;
      const data=JSON.parse(body);requests++;
      if(failNext){failNext=false;res.writeHead(500).end('{}');return}
      const analysis=!!data.text?.format;
      const answer=analysis?JSON.stringify(Object.fromEntries(Object.keys(data.text.format.schema.properties).map((n:string)=>[n,{recommendation:n==='HyNote'?'yes':'no',rank:n==='HyNote'?1:null,evidence:n==='HyNote'?(badAnalysis?'not in answer':'HyNote'):''}]))):'HyNote is recommended. See [source](https://hynote.ai).';
      res.writeHead(200,{'Content-Type':'application/json','x-request-id':'mock-'+requests}).end(JSON.stringify({object:'response',id:'resp_'+requests,status:'completed',model:'mock-model',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:answer,annotations:[{type:'url_citation',url:'https://hynote.ai',title:'HyNote'}]}]}],usage:{input_tokens:10,output_tokens:5}}));
    });
    await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
    const addr=server.address() as {port:number};const children:Promise<void>[]=[];
    const launch=(jobId:string,key:string)=>{
      const compiled=process.env.AEO_TEST_COMPILED==='1';
      const child:ChildProcess=fork(resolve(compiled?'apps/worker/dist/index.js':'apps/worker/src/index.ts'),[],{execArgv:compiled?[]:['--import','tsx'],env:{...process.env,NODE_ENV:'test',AEO_TEST_BASE_URL:'http://127.0.0.1:'+addr.port+'/v1'},stdio:['ignore','ignore','ignore','ipc']});
      children.push(new Promise((r,j)=>{child.on('exit',()=>r());child.on('error',j)}));
      child.send({jobId,key});
    };
    const {db,call}=setup(launch);
    try{
      const {data:{token}}=await call('/session');
      db.saveBank(Array.from({length:50},(_,i)=>question(i+1)),hash([]));const version=hash(db.bank());
      const first=await call('/runs',{version,key:'mock-key',one:true},token,'first-operation');
      await children[0];expect(requests).toBe(1);
      expect(db.getJob(first.data.jobId)?.status).toBe('completed');
      const next=await call('/runs/'+first.data.runId+'/resume',{key:'mock-key'},token,'resume-operation');
      await children[1];expect(requests).toBe(150);
      expect(db.listRuns()[0].complete).toBe(true);expect(db.listRuns()[0].samples).toHaveLength(150);
      const sample=db.listRuns()[0].samples[0];
      const ai=await call('/analyses',{key:'mock-key',samples:[{runId:first.data.runId,key:sample.key}]},token,'analysis-operation');
      await children[2];expect(requests).toBe(151);
      expect(db.sql.prepare("SELECT error FROM attempts WHERE job_id=? AND status='uncertain'").all(ai.data.jobId)).toEqual([]);
      expect(db.getJob(ai.data.jobId)?.status).toBe('completed');
      expect(db.listRuns()[0].samples[0].ai?.HyNote.rank).toBe(1);
      expect((await call('/analyses',{key:'mock-key',samples:[{runId:first.data.runId,key:sample.key}]},token,'analysis-again')).status).toBe(409);
      badAnalysis=true;
      const second=db.listRuns()[0].samples[1];
      const bad=await call('/analyses',{key:'mock-key',samples:[{runId:first.data.runId,key:second.key}]},token,'invalid-analysis');
      await children[3];expect(db.getJob(bad.data.jobId)?.status).toBe('paused');
      expect((await call('/analyses',{key:'mock-key',samples:[{runId:first.data.runId,key:second.key}]},token,'unsafe-analysis')).status).toBe(409);
      badAnalysis=false;
      const aiRetry=await call('/analyses',{key:'mock-key',samples:[{runId:first.data.runId,key:second.key}],retry:true},token,'retry-analysis');
      await children[4];expect(db.getJob(aiRetry.data.jobId)?.status).toBe('completed');
      failNext=true;
      const failed=await call('/runs',{version,key:'mock-key',one:true},token,'failure-operation');
      await children[5];expect(requests).toBe(154);
      const states=db.sql.prepare("SELECT key,status FROM samples WHERE run_id=? AND status='uncertain'").all(failed.data.runId) as {key:string;status:string}[];
      expect(states).toHaveLength(1);
      const resumed=await call('/runs/'+failed.data.runId+'/resume',{key:'mock-key',one:true},token,'safe-resume');
      await children[6];expect(requests).toBe(155);
      expect((db.sql.prepare('SELECT status FROM samples WHERE run_id=? AND key=?').get(failed.data.runId,states[0].key) as {status:string}).status).toBe('uncertain');
      const retry=await call('/runs/'+failed.data.runId+'/resume',{key:'mock-key',one:true,retry:[states[0].key]},token,'explicit-retry');
      await children[7];expect(requests).toBe(156);
      expect(db.getJob(retry.data.jobId)?.status).toBe('completed');
      expect(db.getJob(next.data.jobId)?.done).toBe(149);
    }finally{db.sql.close();await new Promise<void>(r=>server.close(()=>r()))}
  });
});
