import { mkdtempSync,rmSync,mkdirSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { openDb,commitEnvelope,rawFile,type Envelope } from '../packages/db/src/index';
import { hash } from '../packages/domain/src/index';
import { question } from './fixtures';
const dir=mkdtempSync(join(tmpdir(),'aeo-browser-'));process.env.AEO_DATA_DIR=dir;
const db=openDb();
db.saveBank([
  {...question(1), market:'学习', category:'YouTube 时间戳笔记', type:'best'},
  {...question(2), market:'工作', category:'Mac 录音与隐私', type:'persona'},
],hash([]));
for(const day of ['2026-12-08','2026-12-15']){
  const id=db.tx(()=>db.createRun(hash(db.bank())));
  db.sql.prepare('UPDATE runs SET date=?,started=? WHERE id=?').run(day,day+'T01:00:00Z',id);
  for(const row of db.sql.prepare('SELECT key,prompt_id FROM samples WHERE run_id=?').all(id) as {key:string;prompt_id:string}[]){
    const attemptId=randomUUID();
    db.sql.prepare("INSERT INTO attempts(id,job_id,run_id,sample_key,kind,start,status) VALUES (?,'fixture',?,?,'collect',?,'sending')").run(attemptId,id,row.key,new Date().toISOString());
    const prompt=db.bank().find(q=>q.id===row.prompt_id)!.prompt;
    const text=day==='2026-12-15'&&row.prompt_id==='p01'?'HyNote is recommended.':'NotebookLM is recommended.';
    const e:Envelope={attemptId,runId:id,key:row.key,kind:'collect',input:prompt,requestId:'offline',response:{status:'completed',model:'offline',usage:{input_tokens:10,output_tokens:5},output:[{type:'message',role:'assistant',content:[{type:'output_text',text,annotations:[{type:'url_citation',url:'https://hynote.ai',title:'HyNote'}]}]}]}};
    const file=rawFile(db,id,attemptId);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,JSON.stringify(e));commitEnvelope(db,e);
  }
}
db.sql.close();
const child=spawn(process.execPath,['scripts/start.mjs'],{stdio:'inherit',env:process.env});
function stop(){child.kill('SIGTERM')}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
child.on('exit',code=>{rmSync(dir,{recursive:true,force:true});process.exitCode=code||0});
