import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import type { Brand, Question, Sample } from '@aeo/contracts';
import { snapshotBank, stats } from '@aeo/domain';

type Range = {from?:string; to?:string; date?:string; config?:string; bank?:string; runId?:string};
type RunRow = {id:string; date:string; config:string; catalog:string; questions:string; complete:number; models:string};
type Answer = Sample & {runId:string};
type Group = {
  date:string; config:string; bank:string; complete:boolean; models:string[]; runIds:string[];
  questions:Question[]; catalog:Brand[]; answers:Answer[];
};
type Filters = {category?:string; market?:string; type?:string; topic?:string; promptId?:string};
type Topic = {id:string; name:string; ids:Set<string>};

export function readSnapshot<T>(dir:string,query:(db:DatabaseSync)=>T):T {
  const db = new DatabaseSync(resolve(dir,'tracking.sqlite'), {readOnly:true, allowExtension:false});
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=3000; BEGIN');
    return query(db);
  } finally {
    db.close();
  }
}

// Use the frozen question text and brand catalog, including for older runs.
// Partial runs get their own row and never change the completed dashboard totals.
export function groups(db:DatabaseSync, range:Range):Group[] {
  const rows = db.prepare(`
    SELECT id,date,config,catalog,questions,complete,models FROM runs
    WHERE date BETWEEN ? AND ? AND (? IS NULL OR config=?) AND (? IS NULL OR id=?)
      AND EXISTS (SELECT 1 FROM samples WHERE run_id=runs.id AND status='completed')
    ORDER BY date DESC,complete DESC,started DESC
  `).all(range.date??range.from??'0000-01-01', range.date??range.to??'9999-12-31',
    range.config??null,range.config??null,range.runId??null,range.runId??null) as RunRow[];
  const read = db.prepare(`
    SELECT s.key,s.prompt_id AS q,s.round,s.model,s.searches,a.result,
      (SELECT json_group_array(brand) FROM brand_hits WHERE run_id=s.run_id AND sample_key=s.key) hits,
      (SELECT json_group_array(DISTINCT domain) FROM sources WHERE run_id=s.run_id AND sample_key=s.key AND kind='citation') domains
    FROM samples s LEFT JOIN analyses a ON a.run_id=s.run_id AND a.sample_key=s.key
      AND a.version='rec-v1' AND a.status='completed'
    WHERE s.run_id=? AND s.status='completed' ORDER BY s.round,s.prompt_id
  `);
  const result = new Map<string,Group>();
  for(const row of rows) {
    const questions:Question[] = JSON.parse(row.questions);
    const bank = snapshotBank(questions);
    if(range.bank && range.bank!==bank) continue;
    const key = JSON.stringify([row.date,row.config,bank,row.complete?null:row.id]);
    const group:Group = result.get(key) ?? {
      date:row.date, config:row.config, bank, complete:!!row.complete, models:JSON.parse(row.models),
      runIds:[], questions, catalog:JSON.parse(row.catalog), answers:[]
    };
    group.runIds.push(row.id);
    for(const sample of read.all(row.id) as {key:string;q:string;round:number;model:string|null;searches:number;hits:string;domains:string;result:string|null}[]) {
      const domains:string[] = JSON.parse(sample.domains);
      group.answers.push({
        runId:row.id, key:sample.key, q:sample.q, round:sample.round, status:'completed',
        brands:JSON.parse(sample.hits), model:sample.model, searches:sample.searches, usage:null,
        cite:group.catalog.filter(b=>domains.some(d=>d===b.domain || d.endsWith('.'+b.domain))).map(b=>b.name),
        ai:sample.result?JSON.parse(sample.result):undefined
      });
    }
    result.set(key,group);
  }
  return [...result.values()];
}

export function topics(db:DatabaseSync):Topic[] {
  const members = db.prepare('SELECT prompt_id FROM topic_prompts WHERE topic_id=?');
  return db.prepare('SELECT id,name FROM topics ORDER BY name').all().map(row=>({
    id:String(row.id), name:String(row.name),
    ids:new Set(members.all(row.id).map(r=>String(r.prompt_id)))
  }));
}

export function selectQuestions(group:Group, filter:Filters, allTopics:Topic[]) {
  const topic = filter.topic===undefined ? undefined : allTopics.find(t=>t.id===filter.topic || t.name===filter.topic);
  if(filter.topic!==undefined && !topic) throw new RangeError('没有找到该主题，请先用 aeo_breakdown 的 topic 维度查询。');
  return group.questions.filter(q=>
    (!filter.promptId || q.id===filter.promptId) && (!topic || topic.ids.has(q.id)) &&
    (filter.category===undefined || q.category===filter.category) &&
    (filter.market===undefined || q.market===filter.market) &&
    (filter.type===undefined || q.type.trim()===filter.type));
}

export function about(g:Group) {
  return {date:g.date, config:g.config, bank:g.bank, complete:g.complete, models:g.models, runIds:g.runIds, brand:g.catalog[0].name};
}

function pct(n:number,d:number) {
  return d ? Math.round(10000*n/d)/100 : null;
}
export function metrics(g:Group, answers:Answer[], questionCount:number, detailed=false) {
  const names=g.catalog.map(b=>b.name);
  const rounds=3*g.runIds.length;
  const values=stats(answers,names,rounds);
  const details=values.map(([mentions,coverage,cited,recommended,rank],i)=>({
    brand:names[i], mentions:mentions[0], mentionPct:pct(mentions[0],mentions[1]),
    officialCitations:cited[0], officialCitationPct:pct(cited[0],cited[1]),
    coveredQuestions:coverage[0], fullySampledQuestions:coverage[1], coveragePct:pct(coverage[0],coverage[1]),
    recommendations:recommended[0], judgedAnswers:recommended[1], recommendationPct:pct(recommended[0],recommended[1]),
    averageRank:rank[1]?Math.round(rank[0]*100/rank[1])/100:null, rankedAnswers:rank[1]
  }));
  const [target,...others]=details;
  others.sort((a,b)=>b.mentions-a.mentions);
  return {
    questions:questionCount, plannedAnswers:questionCount*rounds, answers:answers.length,
    ...(detailed ? target : {mentions:target.mentions,mentionPct:target.mentionPct,officialCitations:target.officialCitations}),
    competitors:detailed ? others : others.filter(b=>b.mentions || b.officialCitations)
      .map(({brand,mentions,mentionPct,officialCitations})=>({brand,mentions,mentionPct,officialCitations}))
  };
}

export function breakdown(g:Group, dimension:'topic'|'category'|'type'|'market', allTopics:Topic[]) {
  const sets = dimension==='topic' ? allTopics :
    [...new Set(g.questions.map(q=>q[dimension].trim()))].map(name=>({
      id:undefined,name,ids:new Set(g.questions.filter(q=>q[dimension].trim()===name).map(q=>q.id))
    }));
  return sets.map(set=>{
    const questions=g.questions.filter(q=>set.ids.has(q.id));
    const answers=g.answers.filter(s=>set.ids.has(s.q));
    return {...about(g),dimension,name:set.name,topicId:set.id,...metrics(g,answers,questions.length)};
  });
}

export function questionRows(g:Group, selected:Question[], filter:'all'|'never'|'sometimes'|'always') {
  const byId = new Map<string,Answer[]>();
  for(const s of g.answers) {
    const list=byId.get(s.q)??[];
    list.push(s);
    byId.set(s.q,list);
  }
  return selected.flatMap(q=>{
    const answers=byId.get(q.id)??[];
    if(!answers.length) return [];
    const data=metrics(g,answers,1);
    const state=data.mentions===0?'never':data.mentions===answers.length?'always':'sometimes';
    if(filter!=='all' && filter!==state) return [];
    return [{...about(g),promptId:q.id,prompt:q.prompt,market:q.market,category:q.category,type:q.type,
      ...data,mentionState:state,mentionKeys:answers.filter(a=>a.brands.includes(g.catalog[0].name)).map(a=>({runId:a.runId,key:a.key}))}];
  });
}

export function answerRows(db:DatabaseSync,g:Group,promptId:string,round:number|undefined,textOffset:number) {
  const q=g.questions.find(q=>q.id===promptId);
  if(!q) return [];
  const read=db.prepare('SELECT substr(text,?,6000) AS body,length(text) AS size FROM samples WHERE run_id=? AND key=?');
  const citations=db.prepare("SELECT title,url,domain FROM sources WHERE run_id=? AND sample_key=? AND kind='citation' ORDER BY url LIMIT 10");
  const count=db.prepare("SELECT count(*) AS n FROM sources WHERE run_id=? AND sample_key=? AND kind='citation'");
  return g.answers.filter(a=>a.q===promptId && (!round || a.round===round)).map(a=>{
    const {body,size}=read.get(textOffset+1,a.runId,a.key) as {body:string;size:number};
    return {date:g.date,config:g.config,bank:g.bank,complete:g.complete,runId:a.runId,key:a.key,round:a.round,
      promptId,prompt:q.prompt,market:q.market,category:q.category,type:q.type,model:a.model,
      brand:g.catalog[0].name,mentioned:a.brands.includes(g.catalog[0].name),mentionedBrands:a.brands,
      citedBrandSites:a.cite,analysis:a.ai,searches:a.searches,
      text:body,textOffset,nextTextOffset:size>textOffset+6000?textOffset+6000:null,
      citations:citations.all(a.runId,a.key),citationCount:count.get(a.runId,a.key)?.n};
  });
}

type SourceFilter = {
  kind:'citation'|'search'; view:'domains'|'links'; domain?:string; round?:number;
  mention:'any'|'present'|'absent';
};
export function sourceRows(db:DatabaseSync,g:Group,selected:Question[],filter:SourceFilter) {
  const ids=new Set(selected.map(q=>q.id));
  const target=g.catalog[0].name;
  const answers=g.answers.filter(a=>ids.has(a.q) && (!filter.round || filter.round===a.round) &&
    (filter.mention==='any' || a.brands.includes(target)===(filter.mention==='present')));
  const read=db.prepare('SELECT domain,url,title FROM sources WHERE run_id=? AND sample_key=? AND kind=? ORDER BY url');
  const links=[];
  const domains=new Map<string,{answers:number;mentions:number;questions:Set<string>}>();
  for(const a of answers) {
    const seen=new Set<string>();
    for(const link of read.all(a.runId,a.key,filter.kind) as {domain:string;url:string;title:string}[]) {
      if(filter.domain && link.domain!==filter.domain) continue;
      if(filter.view==='links') {
        links.push({date:g.date,runId:a.runId,key:a.key,promptId:a.q,round:a.round,kind:filter.kind,...link});
      } else if(!seen.has(link.domain)) {
        seen.add(link.domain);
        const d=domains.get(link.domain)??{answers:0,mentions:0,questions:new Set<string>()};
        d.answers++;
        if(a.brands.includes(target)) d.mentions++;
        d.questions.add(a.q);
        domains.set(link.domain,d);
      }
    }
  }
  if(filter.view==='links') return links;
  return [...domains].sort((a,b)=>b[1].answers-a[1].answers || a[0].localeCompare(b[0]))
    .map(([domain,d])=>({...about(g),kind:filter.kind,domain,answersWithDomain:d.answers,
      selectedAnswers:answers.length,withBrand:d.mentions,withoutBrand:d.answers-d.mentions,
      questionCount:d.questions.size,examplePromptIds:[...d.questions].slice(0,5)}));
}
