import { DatabaseSync } from 'node:sqlite';
import { drizzle } from 'drizzle-orm/node-sqlite';
import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';
import { mkdirSync, existsSync, readFileSync } from 'node:fs';
import { resolve, dirname, relative, sep } from 'node:path';
import type { Question, Brand, Run, Sample, AnalysisResult, Job, Topic } from '@aeo/contracts';
import { hash, dateCN, samplePlan, detect, parseResponse, host, snapshotBank } from '@aeo/domain';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { bankSchema, settings, brandSchema } from '@aeo/contracts';
import { z } from 'zod';
export const prompts = sqliteTable('prompts',{id:text('id').primaryKey(),current:integer('current').notNull(),archived:integer('archived').notNull()});
export const versions = sqliteTable('prompt_versions',{id:integer('id').primaryKey(),promptId:text('prompt_id').notNull(),data:text('data').notNull()});
export const schema={prompts,versions};
export function rootDir() {
  let p=process.cwd();
  while(!existsSync(resolve(p,'pnpm-workspace.yaml')) && dirname(p)!==p) p=dirname(p);
  return p;
}
export function dataDir(){return resolve(process.env.AEO_DATA_DIR || resolve(rootDir(),'aeo-ts-data'))}
export function openDb() {
  const dir=dataDir(); mkdirSync(dir,{recursive:true});
  const sql=new DatabaseSync(resolve(dir,'tracking.sqlite'));
  sql.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY,value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS prompts (id TEXT PRIMARY KEY,current INTEGER NOT NULL,archived INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS prompt_versions (id INTEGER PRIMARY KEY,prompt_id TEXT NOT NULL,data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS topics (id TEXT PRIMARY KEY,name TEXT NOT NULL COLLATE NOCASE UNIQUE,revision INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS topic_prompts (topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,prompt_id TEXT NOT NULL REFERENCES prompts(id),PRIMARY KEY(topic_id,prompt_id));
  CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY,started TEXT NOT NULL,date TEXT NOT NULL,config TEXT NOT NULL,bank TEXT NOT NULL,questions TEXT NOT NULL,catalog TEXT NOT NULL,settings TEXT NOT NULL,complete INTEGER NOT NULL DEFAULT 0,models TEXT NOT NULL DEFAULT '[]');
  CREATE INDEX IF NOT EXISTS run_date_config ON runs(date,config,complete);
  CREATE TABLE IF NOT EXISTS run_prompts (run_id TEXT NOT NULL REFERENCES runs(id),prompt_id TEXT NOT NULL,version INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(run_id,prompt_id));
  CREATE TABLE IF NOT EXISTS samples (run_id TEXT NOT NULL REFERENCES runs(id),key TEXT NOT NULL,prompt_id TEXT NOT NULL,round INTEGER NOT NULL,position INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',text TEXT,model TEXT,usage TEXT,searches INTEGER NOT NULL DEFAULT 0,raw_path TEXT,request_id TEXT,PRIMARY KEY(run_id,key),UNIQUE(run_id,prompt_id,round));
  CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY,operation TEXT NOT NULL UNIQUE,digest TEXT NOT NULL,kind TEXT NOT NULL,run_id TEXT,status TEXT NOT NULL,done INTEGER NOT NULL DEFAULT 0,total INTEGER NOT NULL,blocked INTEGER NOT NULL DEFAULT 0,message TEXT NOT NULL DEFAULT '',worker_pid INTEGER,pause INTEGER NOT NULL DEFAULT 0,created TEXT NOT NULL,targets TEXT NOT NULL DEFAULT '[]');
  CREATE UNIQUE INDEX IF NOT EXISTS one_active_job ON jobs((1)) WHERE status IN ('pending','running','pausing');
  CREATE TABLE IF NOT EXISTS attempts (id TEXT PRIMARY KEY,job_id TEXT NOT NULL,run_id TEXT NOT NULL,sample_key TEXT NOT NULL,kind TEXT NOT NULL,start TEXT NOT NULL,end TEXT,status TEXT NOT NULL,error TEXT,request_id TEXT);
  CREATE TABLE IF NOT EXISTS brand_hits (run_id TEXT NOT NULL,sample_key TEXT NOT NULL,brand TEXT NOT NULL,PRIMARY KEY(run_id,sample_key,brand));
  CREATE TABLE IF NOT EXISTS sources (run_id TEXT NOT NULL,sample_key TEXT NOT NULL,kind TEXT NOT NULL,url TEXT NOT NULL,title TEXT NOT NULL,domain TEXT NOT NULL,PRIMARY KEY(run_id,sample_key,kind,url));
  CREATE TABLE IF NOT EXISTS analyses (run_id TEXT NOT NULL,sample_key TEXT NOT NULL,version TEXT NOT NULL,status TEXT NOT NULL,result TEXT,usage TEXT,PRIMARY KEY(run_id,sample_key,version));
  CREATE TABLE IF NOT EXISTS analysis_results (run_id TEXT NOT NULL,sample_key TEXT NOT NULL,version TEXT NOT NULL,brand TEXT NOT NULL,recommendation TEXT NOT NULL,rank INTEGER,evidence TEXT NOT NULL,PRIMARY KEY(run_id,sample_key,version,brand));
  INSERT OR IGNORE INTO meta VALUES ('schema','1');`);
  const orm=drizzle({client:sql});
  const tx=<T>(fn:()=>T):T=>{sql.exec('BEGIN IMMEDIATE');try{const v=fn();sql.exec('COMMIT');return v}catch(e){sql.exec('ROLLBACK');throw e}};
  tx(()=>{
    // Jobs created before parallel collection always ran one request at a time.
    if(!sql.prepare("SELECT 1 FROM pragma_table_info('jobs') WHERE name='concurrency'").get())
      sql.exec('ALTER TABLE jobs ADD COLUMN concurrency INTEGER NOT NULL DEFAULT 1');
  });
  const bank=():Question[]=>orm.select({data:versions.data}).from(prompts)
    .innerJoin(versions,eq(prompts.current,versions.id)).where(eq(prompts.archived,0)).all()
    .map(r=>JSON.parse(r.data)).sort((a,b)=>a.id.localeCompare(b.id,undefined,{numeric:true}));
  const topics = (): Topic[] => {
    const rows = sql.prepare('SELECT id,name,revision FROM topics ORDER BY name').all() as Omit<Topic, 'promptIds'>[];
    const members = sql.prepare('SELECT prompt_id FROM topic_prompts WHERE topic_id=? ORDER BY prompt_id');
    return rows.map(row => ({...row, promptIds:(members.all(row.id) as {prompt_id:string}[]).map(member=>member.prompt_id)}));
  };
  const saveTopic = (input: {name:string;promptIds:string[]}, existing?: {id:string;revision:number}): Topic => tx(() => {
    const id = existing?.id ?? randomUUID();
    const previous = existing && sql.prepare('SELECT revision FROM topics WHERE id=?').get(id);
    if (existing && previous?.revision !== existing.revision) throw Error('CONFLICT:主题已修改，请刷新后重试');
    if (sql.prepare('SELECT id FROM topics WHERE name=? AND id<>?').get(input.name,id)) {
      throw Error('CONFLICT:这个主题名称已存在');
    }
    const hasPrompt = sql.prepare('SELECT id FROM prompts WHERE id=?');
    if (input.promptIds.some(promptId=>!hasPrompt.get(promptId))) throw Error('VALIDATION:主题中有不存在的题目');
    const revision = existing ? existing.revision + 1 : 1;
    sql.prepare('INSERT INTO topics(id,name,revision) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,revision=excluded.revision')
      .run(id,input.name,revision);
    sql.prepare('DELETE FROM topic_prompts WHERE topic_id=?').run(id);
    const insert = sql.prepare('INSERT INTO topic_prompts VALUES (?,?)');
    for (const promptId of input.promptIds) insert.run(id,promptId);
    return {id,revision,...input};
  });
  const removeTopic = (id:string,revision:number) => {
    if (!sql.prepare('DELETE FROM topics WHERE id=? AND revision=?').run(id,revision).changes) {
      throw Error('CONFLICT:主题已修改，请刷新后重试');
    }
  };
  const saveBank=(input:unknown,version:string)=>{
    const rows=bankSchema.parse(input);
    return tx(()=>{
      if(hash(bank())!==version) throw Error('CONFLICT:题库已改变，请刷新');
      sql.exec('UPDATE prompts SET archived=1');
      for(const q of rows){
        const previous=sql.prepare('SELECT current FROM prompts WHERE id=?').get(q.id) as {current:number}|undefined;
        const old=previous && sql.prepare('SELECT data FROM prompt_versions WHERE id=?').get(previous.current) as {data:string}|undefined;
        const current=old && old.data===JSON.stringify(q)?previous!.current:Number(sql.prepare('INSERT INTO prompt_versions(prompt_id,data) VALUES (?,?)').run(q.id,JSON.stringify(q)).lastInsertRowid);
        sql.prepare('INSERT INTO prompts(id,current,archived) VALUES (?,?,0) ON CONFLICT(id) DO UPDATE SET current=excluded.current,archived=0').run(q.id,current);
      }
      return {rows,version:hash(bank())};
    });
  };
  const catalog=():Brand[]=>{
    const config=z.object({brand:z.string(),domain:z.string(),aliases:z.array(z.string()).default([]),competitors:z.record(z.union([z.string(),z.object({domain:z.string(),aliases:z.array(z.string()).default([])})]))}).parse(JSON.parse(readFileSync(resolve(rootDir(),'brand.json'),'utf8')));
    return [brandSchema.parse({name:config.brand,domain:config.domain,aliases:config.aliases}),...Object.entries(config.competitors).map(([name,s])=>brandSchema.parse({name,...(typeof s==='string'?{domain:s}:s)}))];
  };
  const createRun=(version:string)=>{
    const questions=bank(), brands=catalog();
    if(!questions.length || hash(questions)!==version) throw Error('CONFLICT:题库为空或已改变');
    const started=new Date().toISOString(),date=dateCN(),id='run-'+randomUUID();
    const config=hash([settings,[],brands,3,'rules-v1']),bankHash=snapshotBank(questions);
    sql.prepare('INSERT INTO runs(id,started,date,config,bank,questions,catalog,settings) VALUES (?,?,?,?,?,?,?,?)')
      .run(id,started,date,config,bankHash,JSON.stringify(questions),JSON.stringify(brands),JSON.stringify(settings));
    for(const q of questions){
      const v=sql.prepare('SELECT current FROM prompts WHERE id=?').get(q.id) as {current:number};
      sql.prepare('INSERT INTO run_prompts VALUES (?,?,?,?)').run(id,q.id,v.current,JSON.stringify(q));
    }
    samplePlan(questions.map(q=>q.id)).forEach(({q,round},position)=>sql.prepare(
      'INSERT INTO samples(run_id,key,prompt_id,round,position) VALUES (?,?,?,?,?)').run(id,q+'-s'+round,q,round,position));
    return id;
  };
  const listRuns=():Run[]=>{
    const rows=sql.prepare('SELECT * FROM runs ORDER BY started').all() as unknown as {id:string;started:string;date:string;config:string;bank:string;questions:string;catalog:string;complete:number;models:string}[];
    return rows.map(r=>{
      const brands=JSON.parse(r.catalog) as Brand[];
      const samples=(sql.prepare("SELECT * FROM samples WHERE run_id=? AND status='completed' ORDER BY position").all(r.id) as unknown as {key:string;prompt_id:string;round:number;model:string;usage:string|null;searches:number}[]).map(s=>{
        const hits=sql.prepare('SELECT brand FROM brand_hits WHERE run_id=? AND sample_key=?').all(r.id,s.key) as {brand:string}[];
        const cites=sql.prepare("SELECT domain FROM sources WHERE run_id=? AND sample_key=? AND kind='citation'").all(r.id,s.key) as {domain:string}[];
        const ai=sql.prepare("SELECT result FROM analyses WHERE run_id=? AND sample_key=? AND version='rec-v1' AND status='completed'").get(r.id,s.key) as {result:string}|undefined;
        return {key:s.key,q:s.prompt_id,round:s.round,status:'completed',brands:hits.map(h=>h.brand),cite:brands.filter(b=>cites.some(c=>c.domain===b.domain||c.domain.endsWith('.'+b.domain))).map(b=>b.name),usage:s.usage?JSON.parse(s.usage):null,model:s.model,searches:s.searches,...(ai?{ai:JSON.parse(ai.result) as AnalysisResult}:{})} as Sample;
      });
      const questions = JSON.parse(r.questions) as Question[];
      return {...r,bank:snapshotBank(questions),questions,catalog:brands,models:JSON.parse(r.models),samples,total:questions.length*3,complete:!!r.complete};
    });
  };
  const getJob=(id?:string):Job|null=>{
    const r=(id?sql.prepare('SELECT * FROM jobs WHERE id=?').get(id):sql.prepare("SELECT * FROM jobs WHERE status IN ('pending','running','pausing') ORDER BY created DESC LIMIT 1").get()) as unknown as {id:string;kind:string;run_id:string|null;status:string;done:number;total:number;blocked:number;concurrency:number;message:string;pause:number}|undefined;
    return r?{id:r.id,kind:r.kind,runId:r.run_id,status:r.status,done:r.done,total:r.total,blocked:r.blocked,concurrency:r.concurrency,message:r.message,pause:!!r.pause}:null;
  };
  const pauseJob=(id:string)=>sql.prepare("UPDATE jobs SET pause=1,status='pausing' WHERE id=? AND status IN ('pending','running','pausing')").run(id).changes>0;
  return {sql,orm,tx,dir,bank,saveBank,topics,saveTopic,removeTopic,catalog,createRun,listRuns,getJob,pauseJob};
}
export type Store=ReturnType<typeof openDb>;
export type Envelope={attemptId:string;runId:string;key:string;kind:'collect'|'analysis';response:unknown;requestId:string|null;input:string;result?:AnalysisResult};
export function rawFile(db:Store,runId:string,attemptId:string){
  if(!/^run-[0-9a-f-]{36}$/.test(runId)||!/^[0-9a-f-]{36}$/.test(attemptId))throw Error('无效归档编号');
  return resolve(db.dir,'runs',runId,'raw',attemptId+'.json');
}
export function commitEnvelope(db:Store,e:Envelope){
  const a=db.sql.prepare('SELECT * FROM attempts WHERE id=?').get(e.attemptId) as {job_id:string;run_id:string;sample_key:string;kind:string;status:string}|undefined;
  if(!a||a.run_id!==e.runId||a.sample_key!==e.key||a.kind!==e.kind)throw Error('归档与请求不符');
  if(a.status==='completed')return;
  const finishAttempt=()=>{
    db.sql.prepare("UPDATE attempts SET status='completed',end=?,request_id=? WHERE id=?").run(new Date().toISOString(),e.requestId,e.attemptId);
    db.sql.prepare('UPDATE jobs SET done=done+1 WHERE id=?').run(a.job_id);
  };
  const run=db.sql.prepare('SELECT questions,catalog,settings FROM runs WHERE id=?').get(e.runId) as {questions:string;catalog:string;settings:string};
  const q=(JSON.parse(run.questions) as Question[]).find(q=>e.key===q.id+'-s1'||e.key===q.id+'-s2'||e.key===q.id+'-s3');
  if(!q||q.prompt!==e.input)throw Error('归档题目不符');
  if(e.kind==='collect'){
    const parsed=parseResponse(e.response),resp=e.response as {model?:string;usage?:Record<string,number>};
    const hits=detect(parsed.text,parsed.citations,JSON.parse(run.catalog));
    db.tx(()=>{
      db.sql.prepare("UPDATE samples SET status='completed',text=?,model=?,usage=?,searches=?,raw_path=?,request_id=? WHERE run_id=? AND key=?")
        .run(parsed.text,resp.model||null,JSON.stringify(resp.usage||null),parsed.searches,relative(db.dir,rawFile(db,e.runId,e.attemptId)).split(sep).join('/'),e.requestId,e.runId,e.key);
      db.sql.prepare('DELETE FROM brand_hits WHERE run_id=? AND sample_key=?').run(e.runId,e.key);
      db.sql.prepare('DELETE FROM sources WHERE run_id=? AND sample_key=?').run(e.runId,e.key);
      for(const brand of hits.brands)db.sql.prepare('INSERT INTO brand_hits VALUES (?,?,?)').run(e.runId,e.key,brand);
      for(const [kind,list] of [['citation',parsed.citations],['search',parsed.sources]] as const)
        for(const s of list)db.sql.prepare('INSERT OR IGNORE INTO sources VALUES (?,?,?,?,?,?)').run(e.runId,e.key,kind,s.url,s.title,host(s.url));
      finishAttempt();
      const remaining=db.sql.prepare("SELECT count(*) n FROM samples WHERE run_id=? AND status!='completed'").get(e.runId) as {n:number};
      const models=db.sql.prepare("SELECT DISTINCT model FROM samples WHERE run_id=? AND model IS NOT NULL ORDER BY model").all(e.runId) as {model:string}[];
      const actual=models.map(m=>m.model);
      db.sql.prepare('UPDATE runs SET complete=?,models=?,config=? WHERE id=?').run(remaining.n===0?1:0,JSON.stringify(actual),hash([JSON.parse(run.settings),actual,JSON.parse(run.catalog),3,'rules-v1']),e.runId);
    });
  }else{
    if(!e.result)throw Error('缺少分析结果');
    const result=e.result;
    const response=e.response as {usage?:Record<string,number>};
    db.tx(()=>{
      db.sql.prepare("INSERT OR REPLACE INTO analyses VALUES (?,?,'rec-v1','completed',?,?)").run(e.runId,e.key,JSON.stringify(e.result),JSON.stringify(response.usage||null));
      db.sql.prepare("DELETE FROM analysis_results WHERE run_id=? AND sample_key=? AND version='rec-v1'").run(e.runId,e.key);
      for(const [name,v] of Object.entries(result))db.sql.prepare("INSERT INTO analysis_results VALUES (?,?,'rec-v1',?,?,?,?)").run(e.runId,e.key,name,v.recommendation,v.rank,v.evidence);
      finishAttempt();
    });
  }
}
export function recover(db:Store){
  const active=db.sql.prepare("SELECT id,worker_pid FROM jobs WHERE status IN ('pending','running','pausing')").get() as {id:string;worker_pid:number|null}|undefined;
  if(!active)return;
  if(active.worker_pid){try{process.kill(active.worker_pid,0);return}catch{}}
  const sending=db.sql.prepare("SELECT id,run_id,sample_key,kind FROM attempts WHERE job_id=? AND status='sending'").all(active.id) as {id:string;run_id:string;sample_key:string;kind:string}[];
  for(const a of sending){
    const file=rawFile(db,a.run_id,a.id);
    if(existsSync(file)){try{commitEnvelope(db,JSON.parse(readFileSync(file,'utf8')) as Envelope);continue}catch{}}
    db.tx(()=>{
      db.sql.prepare("UPDATE attempts SET status='uncertain',end=? WHERE id=?").run(new Date().toISOString(),a.id);
      if(a.kind==='collect')db.sql.prepare("UPDATE samples SET status='uncertain' WHERE run_id=? AND key=? AND status!='completed'").run(a.run_id,a.sample_key);
    });
  }
  db.sql.prepare("UPDATE jobs SET status='paused',message='进程中断，请核对未确认请求后继续',pause=1 WHERE id=?").run(active.id);
}
