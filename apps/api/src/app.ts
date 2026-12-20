import { Hono } from 'hono';
import { randomUUID,randomBytes,timingSafeEqual } from 'node:crypto';
import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { z } from 'zod';
import { openDb,recover,rootDir } from '@aeo/db';
import { handleMcp } from '@aeo/mcp';
import { hash,dashboard,parseMarkdown,host,groupPromptResults,summarizeTopics } from '@aeo/domain';
import { bankSchema,newRunSchema,resumeSchema,analysisSchema,settings,promptDimensionSchema,promptDimensions,topicInputSchema } from '@aeo/contracts';

const dashboardQuery = z.object({
  from: z.string().default('0000-01-01'), to: z.string().default('9999-12-31'),
  config: z.string().optional(), common: z.enum(['true','false']).default('true'),
  market: z.string().optional(), category: z.string().optional(), type: z.string().optional(),
  bank: z.string().optional(), bankDay: z.string().optional(),
  groupBy: promptDimensionSchema.optional(),
  topic: z.string().uuid().optional(),
});
const topicRevision = z.object({revision:z.number().int().positive()});
export function createApp(options:{launch?:(jobId:string,key:string)=>void}={}){
  const db=openDb();recover(db);
  const token=randomBytes(32).toString('hex');
  function start(jobId:string,key:string){
    const root=rootDir();
    const prod=process.env.NODE_ENV==='production';
    const child=fork(resolve(root,prod?'apps/worker/dist/index.js':'apps/worker/src/index.ts'),[],{
      execArgv:prod?[]:['--import','tsx'],cwd:root,stdio:['ignore','ignore','ignore','ipc'],
      env:{...process.env}});
    db.sql.prepare('UPDATE jobs SET worker_pid=? WHERE id=?').run(child.pid||null,jobId);
    child.on('error',()=>{});
    child.on('exit',()=>{recover(db)});
    child.send({jobId,key});
  }
  function operation(cKey:string|undefined,kind:string,params:unknown,create:()=>{runId:string|null;targets:{runId:string;key:string}[];blocked:number},key:string,concurrency=1){
    if(!cKey||!/^[-\w]{8,128}$/.test(cKey))throw Error('VALIDATION:需要操作编号');
    const digest=hash(concurrency===1?[kind,params]:[kind,params,concurrency]);
    const result=db.tx(()=>{
      const old=db.sql.prepare('SELECT id,run_id,digest FROM jobs WHERE operation=?').get(cKey) as {id:string;run_id:string|null;digest:string}|undefined;
      if(old){if(old.digest!==digest)throw Error('CONFLICT:操作编号已用于其他参数');return {jobId:old.id,runId:old.run_id,existing:true}}
      if(db.getJob())throw Error('CONFLICT:已有任务运行中');
      const {runId,targets,blocked}=create();
      if(!targets.length)throw Error('CONFLICT:没有可处理的样本');
      const id='job-'+randomUUID();
      db.sql.prepare("INSERT INTO jobs(id,operation,digest,kind,run_id,status,total,blocked,created,targets,concurrency) VALUES (?,?,?,?,?,'pending',?,?,?,?,?)")
        .run(id,cKey,digest,kind,runId,targets.length,blocked,new Date().toISOString(),JSON.stringify(targets),Math.min(concurrency,targets.length));
      return {jobId:id,runId,existing:false};
    });
    if(!result.existing)(options.launch||start)(result.jobId,key);
    return result;
  }
  function collectTargets(runId:string,one:boolean,retry:string[]){
    if(!db.sql.prepare('SELECT id FROM runs WHERE id=?').get(runId))throw Error('NOT_FOUND:批次不存在');
    const rows=db.sql.prepare('SELECT key,status FROM samples WHERE run_id=? ORDER BY position').all(runId) as {key:string;status:string}[];
    const allowed=new Set(retry);
    if(retry.some(k=>!rows.some(r=>r.key===k&&r.status==='uncertain')))throw Error('VALIDATION:重试样本无效');
    const pending=rows.filter(r=>r.status==='pending'||(r.status==='uncertain'&&allowed.has(r.key)));
    return {runId,targets:(one?pending.slice(0,1):pending).map(r=>({runId,key:r.key})),blocked:rows.filter(r=>r.status==='uncertain'&&!allowed.has(r.key)).length};
  }
  const app=new Hono()
    .use('*',async(c,next)=>{
      const hostHeader=c.req.header('host')||'';
      const allowed=['127.0.0.1:8742','127.0.0.1:8741'];
      const origin=c.req.header('origin');
      if(!allowed.includes(hostHeader)||(origin&&!['http://127.0.0.1:8741','http://127.0.0.1:8742'].includes(origin)))
        return c.json({code:'FORBIDDEN',error:'仅允许本机访问'},403);
      if(c.req.path!=='/mcp' && !['GET','HEAD'].includes(c.req.method)){
        const supplied=Buffer.from(c.req.header('x-aeo-token')||''),expected=Buffer.from(token);
        if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected)||!c.req.header('content-type')?.startsWith('application/json'))
          return c.json({code:'FORBIDDEN',error:'请刷新页面后重试'},403);
      }
      await next();c.header('Cache-Control','no-store');c.header('X-Content-Type-Options','nosniff');
    })
    .post('/mcp',c=>handleMcp(c.req.raw,db.dir))
    .all('/mcp',c=>c.body(null,405,{Allow:'POST'}))
    .get('/api/v1/health',c=>c.json({ok:true}))
    .get('/api/v1/session',c=>c.json({token,settings,catalog:db.catalog()}))
    .get('/api/v1/prompts',c=>c.json({rows:db.bank(),version:hash(db.bank())}))
    .post('/api/v1/prompts',async c=>{
      const b=z.object({rows:bankSchema,version:z.string()}).parse(await c.req.json());
      return c.json(db.saveBank(b.rows,b.version));
    })
    .patch('/api/v1/prompts/:id',async c=>{
      const body=await c.req.json();
      const b=z.object({row:bankSchema,version:z.string()}).parse({...body,row:[body.row]});
      const id=c.req.param('id');
      if(b.row[0].id!==id||!db.bank().some(q=>q.id===id))throw Error('NOT_FOUND:题目不存在或编号变化');
      return c.json(db.saveBank(db.bank().map(q=>q.id===id?b.row[0]:q),b.version));
    })
    .delete('/api/v1/prompts/:id',async c=>{
      const b=z.object({version:z.string()}).parse(await c.req.json());
      return c.json(db.saveBank(db.bank().filter(q=>q.id!==c.req.param('id')),b.version));
    })
    .post('/api/v1/prompts/import/preview',async c=>{
      const b=z.object({text:z.string().max(2_000_000)}).parse(await c.req.json());
      return c.json({rows:bankSchema.parse(parseMarkdown(b.text))});
    })
    .post('/api/v1/prompts/import',async c=>{
      const b=z.object({rows:bankSchema,version:z.string(),mode:z.enum(['append','replace'])}).parse(await c.req.json());
      return c.json(db.saveBank(b.mode==='append'?[...db.bank(),...b.rows]:b.rows,b.version));
    })
    .post('/api/v1/prompts/categories/rename',async c=>{
      const b=z.object({from:z.string(),to:z.string().min(1),version:z.string()}).parse(await c.req.json());
      return c.json(db.saveBank(db.bank().map(q=>q.category===b.from?{...q,category:b.to}:q),b.version));
    })
    .get('/api/v1/topics',c=>c.json({topics:db.topics()}))
    .post('/api/v1/topics',async c=>c.json(db.saveTopic(topicInputSchema.parse(await c.req.json())),201))
    .patch('/api/v1/topics/:id',async c=>{
      const body = await c.req.json();
      const {revision} = topicRevision.parse(body);
      return c.json(db.saveTopic(topicInputSchema.parse(body),{id:c.req.param('id'),revision}));
    })
    .delete('/api/v1/topics/:id',async c=>{
      const {revision} = topicRevision.parse(await c.req.json());
      db.removeTopic(c.req.param('id'),revision);
      return c.json({ok:true});
    })
    .get('/api/v1/runs',c=>c.json({runs:db.listRuns()}))
    .get('/api/v1/runs/:id',c=>{
      const run=db.listRuns().find(r=>r.id===c.req.param('id'));
      if(!run)throw Error('NOT_FOUND:批次不存在');
      const states=db.sql.prepare('SELECT key,prompt_id AS q,round,status FROM samples WHERE run_id=? ORDER BY position').all(run.id);
      const names = run.catalog.map(brand => brand.name);
      const promptGroups = Object.fromEntries(promptDimensions.map(dimension => [
        dimension, groupPromptResults(run.questions, run.samples, names, 3, dimension),
      ]));
      return c.json({run,states,promptGroups});
    })
    .get('/api/v1/runs/:id/samples',c=>{
      const id=c.req.param('id'),q=c.req.query('prompt');
      const rows=db.sql.prepare("SELECT key,prompt_id,round,text,model,usage,request_id FROM samples WHERE run_id=? AND status='completed' AND (? IS NULL OR prompt_id=?) ORDER BY position").all(id,q||null,q||null) as {key:string;prompt_id:string;text:string;usage:string|null}[];
      return c.json({samples:rows.map(r=>({...r,usage:r.usage?JSON.parse(r.usage):null,
        sources:db.sql.prepare('SELECT kind,url,title,domain FROM sources WHERE run_id=? AND sample_key=?').all(id,r.key),
        analysisStatus:(db.sql.prepare("SELECT status FROM attempts WHERE run_id=? AND sample_key=? AND kind='analysis' ORDER BY start DESC LIMIT 1").get(id,r.key) as {status:string}|undefined)?.status||'unprocessed',
        analysis:db.sql.prepare("SELECT result,usage FROM analyses WHERE run_id=? AND sample_key=? AND version='rec-v1' AND status='completed'").get(id,r.key)??null}))});
    })
    .get('/api/v1/dashboard/trends',c=>{
      const q=dashboardQuery.parse(c.req.query());
      const groupBy = q.groupBy ?? 'category';
      const questionIds = q.topic ? new Set(db.topics().find(topic=>topic.id===q.topic)?.promptIds) : undefined;
      const report=dashboard(db.listRuns(),{...q,common:q.common==='true',groupBy,questionIds});
      const promptPlan = report.groups.length ? [] : groupPromptResults(db.bank().filter(question =>
        (!questionIds || questionIds.has(question.id)) &&
        (!q.market || question.market === q.market) &&
        (!q.category || question.category === q.category) &&
        (q.type === undefined || (question.type?.trim() ?? '') === q.type)
      ), [], [], 3, groupBy);
      return c.json({...report,promptPlan,groups:report.groups.map(({samples,...g})=>({...g,sampleCount:samples.length}))});
    })
    .get('/api/v1/dashboard/questions',c=>{
      const q=dashboardQuery.parse(c.req.query());
      const questionIds = q.topic ? new Set(db.topics().find(topic=>topic.id===q.topic)?.promptIds) : undefined;
      const report=dashboard(db.listRuns(),{...q,common:q.common==='true',groupBy:undefined,questionIds});
      return c.json({...report,groups:report.groups.map(g=>({...g,sampleCount:g.samples.length,samples:g.samples.map(s=>({key:s.key,q:s.q,runId:s.runId,brands:s.brands,cite:s.cite}))}))});
    })
    .get('/api/v1/dashboard/topics',c=>{
      const q=dashboardQuery.parse(c.req.query());
      const topics = db.topics();
      if (!topics.length) return c.json({rows:[]});
      const report = dashboard(db.listRuns(),{...q,common:q.common==='true',groupBy:undefined});
      return c.json({rows:summarizeTopics(topics,report.groups,report.names[0])});
    })
    .get('/api/v1/answers/:id/trend',c=>{
      const id=c.req.param('id'),runs=db.listRuns().filter(r=>r.complete);
      const grouped=new Map<string,{date:string;config:string;prompt:string;runIds:string[];counts:{name:string;hits:number;total:number}[]}>();
      for(const r of runs){
        const q=r.questions.find(q=>q.id===id);if(!q)continue;
        const samples=r.samples.filter(s=>s.q===id),key=JSON.stringify([r.date,r.config,q.prompt]);
        const point=grouped.get(key)||{date:r.date,config:r.config,prompt:q.prompt,runIds:[],counts:r.catalog.map(b=>({name:b.name,hits:0,total:0}))};
        point.runIds.push(r.id);
        for(const count of point.counts){count.hits+=samples.filter(s=>s.brands.includes(count.name)).length;count.total+=samples.length}
        grouped.set(key,point);
      }
      const points=[...grouped.values()].sort((a,b)=>a.date.localeCompare(b.date));
      return c.json({points});
    })
    .get('/api/v1/jobs/active',c=>{recover(db);return c.json({job:db.getJob()})})
    .get('/api/v1/jobs/:id',c=>{const job=db.getJob(c.req.param('id'));if(!job)throw Error('NOT_FOUND:任务不存在');return c.json({job})})
    .post('/api/v1/jobs/:id/pause',c=>{
      const id=c.req.param('id');
      if(!db.pauseJob(id))throw Error('CONFLICT:任务已结束');
      return c.json({job:db.getJob(id)});
    })
    .post('/api/v1/runs',async c=>{
      const b=newRunSchema.parse(await c.req.json());
      const result=operation(c.req.header('idempotency-key'),'collect',{version:b.version,one:!!b.one},()=>collectTargets(db.createRun(b.version),!!b.one,[]),b.key,b.one?1:b.concurrency);
      return c.json(result,202);
    })
    .post('/api/v1/runs/:id/resume',async c=>{
      const b=resumeSchema.parse(await c.req.json()),id=c.req.param('id');
      const result=operation(c.req.header('idempotency-key'),'collect',{id,one:!!b.one,retry:b.retry},()=>collectTargets(id,!!b.one,b.retry),b.key,b.one?1:b.concurrency);
      return c.json(result,202);
    })
    .post('/api/v1/analyses',async c=>{
      const b=analysisSchema.extend({retry:z.boolean().default(false)}).parse(await c.req.json());
      const result=operation(c.req.header('idempotency-key'),'analysis',{samples:b.samples,retry:b.retry},()=>{
        const seen=new Set<string>();const targets=b.samples.filter(s=>{
          const k=s.runId+':'+s.key;if(seen.has(k))return false;seen.add(k);
          const row=db.sql.prepare('SELECT status FROM samples WHERE run_id=? AND key=?').get(s.runId,s.key) as {status:string}|undefined;
          if(row?.status!=='completed')throw Error('VALIDATION:样本不存在或未完成');
          const a=db.sql.prepare("SELECT status FROM analyses WHERE run_id=? AND sample_key=? AND version='rec-v1'").get(s.runId,s.key) as {status:string}|undefined;
          if(a?.status==='completed')return false;
          const attempted=db.sql.prepare("SELECT id FROM attempts WHERE run_id=? AND sample_key=? AND kind='analysis' LIMIT 1").get(s.runId,s.key);
          if(attempted&&!b.retry)throw Error('CONFLICT:分析曾发出，请核对后确认重试');
          return true;
        });
        return {runId:null,targets,blocked:0};
      },b.key);
      return c.json(result,202);
    })
    .onError((err,c)=>{
      const msg=err instanceof z.ZodError?'请求格式无效':err.message;
      const code=msg.startsWith('CONFLICT:')?'CONFLICT':msg.startsWith('NOT_FOUND:')?'NOT_FOUND':'VALIDATION';
      return c.json({code,error:msg.replace(/^(CONFLICT|NOT_FOUND|VALIDATION):/,'')},code==='CONFLICT'?409:code==='NOT_FOUND'?404:400);
    });
  return {app,db};
}
export type AppType=ReturnType<typeof createApp>['app'];
