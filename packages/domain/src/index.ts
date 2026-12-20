import type { Brand, PromptDimension, PromptGroup, Question, Run, Sample, Topic, TopicReport } from '@aeo/contracts';
import { createHash } from 'node:crypto';
export const hash = (x:unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0,20);
export const dateCN = (d = new Date()) => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
export function parseMarkdown(text:string):Question[] {
  const rows:Question[] = [];
  for (const line of text.replace(/^\uFEFF/,'').split(/\r?\n/)) {
    const cols=line.trim().replace(/^\|/,'').replace(/\|$/,'').split(/(?<!\\)\|/).map(x=>x.trim().replace(/\\\|/g,'|'));
    if (!/^p\d+$/.test(cols[0])) continue;
    if (cols.length<6 || cols.length>7) throw Error('题库每行需要 6 或 7 列');
    const [id,prompt,type,,market,category,previous_id='']=cols;
    rows.push({id,prompt,type,market,category,previous_id,words:String(prompt.split(/\s+/).length)});
  }
  if (!rows.length) throw Error('没有读到题目，请检查 Markdown 表格');
  return rows;
}
export function host(url:string) { try {const u=new URL(url);return ['http:','https:'].includes(u.protocol)?u.hostname.toLowerCase().replace(/\.$/,''):''} catch {return ''} }
const escape = (s:string) => s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/\s+/g,'\\s+');
export function detect(text:string, citations:{url:string}[], catalog:Brand[]) {
  const labels=new Set(catalog.map(b=>b.name.toLowerCase()));
  const plain=text.replace(/\[([^\]]*)\]\([^)]*\)/g,(_,label:string)=>label.includes('.') && host('https://'+label)===label.toLowerCase()?' ':label)
    .replace(/\b(?:https?:\/\/|www\.)[^\s)\]>]+|(?<![\w.])(?:[\w-]+\.)+[a-z]{2,}(?:\/[^\s)\]>]*)?/gi,
      x=>labels.has(x.toLowerCase())?x:' ');
  const hosts=citations.map(c=>host(c.url));
  return {brands:catalog.filter(b=>new RegExp('(?<![a-z0-9_])(?:'+[b.name,...b.aliases].filter(Boolean).map(escape).join('|')+')(?![a-z0-9_])','i').test(plain)).map(b=>b.name),
    cite:catalog.filter(b=>hosts.some(h=>h===b.domain.toLowerCase()||h.endsWith('.'+b.domain.toLowerCase()))).map(b=>b.name)};
}
export const identity = (q:Question) => JSON.stringify([q.id,q.prompt]);
export const promptValue = (q: Question, dimension: PromptDimension) => q[dimension]?.trim() ?? '';

export function snapshotBank(questions: Question[]) {
  return hash(questions.map(q => [q.id, q.prompt, q.market, q.category, promptValue(q, 'type')]).sort());
}

export function stats(samples:Sample[], names:string[], rounds:number) {
  const counts=new Map<string,number>();
  for (const s of samples) counts.set(s.q,(counts.get(s.q)||0)+1);
  const complete=new Set([...counts].filter(([,n])=>n===rounds).map(([q])=>q));
  return names.map(name=>{
    const hits=samples.filter(s=>s.brands.includes(name));
    const ai=samples.flatMap(s=>s.ai?.[name]?[s.ai[name]]:[]).filter(a=>a.recommendation!=='unclear');
    const ranks=ai.flatMap(a=>a.rank===null?[]:[a.rank]);
    return [[hits.length,samples.length],[new Set(hits.filter(s=>complete.has(s.q)).map(s=>s.q)).size,complete.size],
      [samples.filter(s=>s.cite.includes(name)).length,samples.length],[ai.filter(a=>a.recommendation==='yes').length,ai.length],
      [ranks.reduce((a,b)=>a+b,0),ranks.length]];
  });
}

export function groupPromptResults(questions: Question[], samples: Sample[], names: string[], rounds: number, dimension: PromptDimension): PromptGroup[] {
  const groups = new Map<string, { questionIds: string[]; samples: Sample[] }>();
  const groupByQuestion = new Map<string, string>();
  for (const question of questions) {
    const value = promptValue(question, dimension);
    let group = groups.get(value);
    if (!group) {
      group = { questionIds: [], samples: [] };
      groups.set(value, group);
    }
    group.questionIds.push(question.id);
    groupByQuestion.set(question.id, value);
  }
  for (const sample of samples) {
    const value = groupByQuestion.get(sample.q);
    if (sample.status === 'completed' && value !== undefined) groups.get(value)?.samples.push(sample);
  }
  return Array.from(groups, ([value, group]) => ({
    value,
    questionIds: group.questionIds,
    sampleCount: group.samples.length,
    plannedCount: group.questionIds.length * rounds,
    stats: stats(group.samples, names, rounds),
  }));
}

export function dashboard(runs:Run[], options:{from:string;to:string;config?:string;common:boolean;market?:string;category?:string;type?:string;bank?:string;bankDay?:string;groupBy?:PromptDimension;questionIds?:ReadonlySet<string>}) {
  const full=runs.filter(r=>r.complete && r.date>=options.from && r.date<=options.to);
  const configs=[...new Set(full.map(r=>r.config))];
  const config=options.config && configs.includes(options.config)?options.config:configs.at(-1);
  const series=full.filter(r=>r.config===config);
  const names=series.at(-1)?.catalog.map(b=>b.name)||[];
  const days=[...new Set(series.map(r=>r.date))].sort();
  const raw=days.map(date=>{
    const all=series.filter(r=>r.date===date), banks=[...new Set(all.map(r=>r.bank))], bank=(options.bankDay===date&&options.bank&&banks.includes(options.bank)?options.bank:banks.at(-1))!;
    const members=all.filter(r=>r.bank===bank);
    const questions=members[0].questions.filter(q=>(!options.questionIds||options.questionIds.has(q.id))
      &&(!options.market||q.market===options.market)&&(!options.category||q.category===options.category)
      &&(options.type===undefined||promptValue(q,'type')===options.type));
    return {date,banks,bank,members,questions};
  });
  const presence=new Map<string,number>();
  for (const g of raw) for (const q of g.questions) presence.set(identity(q),(presence.get(identity(q))||0)+1);
  const groups=raw.map(g=>{
    const questions=g.questions.filter(q=>!options.common||presence.get(identity(q))===raw.length);
    const ids=new Set(questions.map(q=>q.id));
    const samples=g.members.flatMap(r=>r.samples.filter(s=>s.status==='completed'&&ids.has(s.q)).map(s=>({...s,runId:r.id})));
    const analyzed=samples.filter(s=>s.ai);
    const scope=[...new Set(analyzed.map(s=>s.q))].sort();
    const completeScope=scope.length>0&&analyzed.length===scope.length*g.members.length*3;
    const promptGroups = options.groupBy && groupPromptResults(questions, samples, names, g.members.length * 3, options.groupBy);
    return {date:g.date,bank:g.bank,banks:g.banks,runIds:g.members.map(r=>r.id),questions,samples,promptGroups,
      stats:stats(samples,names,g.members.length*3),analyzedCount:analyzed.length,scope:completeScope?JSON.stringify(scope):null,
      coverage: names.map(n=>({hit:new Set(samples.filter(s=>s.brands.includes(n)).map(s=>s.q)).size,total:questions.length}))};
  });
  const summary=names.map((_,i)=>Array.from({length:5},(_,m)=>groups.reduce((a,g)=>[a[0]+g.stats[i][m][0],a[1]+g.stats[i][m][1]],[0,0])));
  return {configs,config,names,groups,summary,facets:{markets:[...new Set(full.flatMap(r=>r.questions.map(q=>q.market)))],categories:[...new Set(full.flatMap(r=>r.questions.map(q=>q.category)))],types:[...new Set(full.flatMap(r=>r.questions.map(q=>promptValue(q,'type'))))]},comparableAI:!!groups.length&&groups.every(g=>g.scope!==null&&g.scope===groups[0].scope)};
}

export function summarizeTopics(
  topics: Topic[], groups: {date:string;samples:Sample[]}[], targetBrand: string | undefined,
): TopicReport[] {
  return topics.map(topic => {
    const memberIds = new Set(topic.promptIds);
    const total = { mentions: 0, answers: 0 };
    const days = groups.map(({date,samples}) => {
      const point = { date, mentions: 0, answers: 0 };
      for (const sample of samples) {
        if (sample.status !== 'completed' || !memberIds.has(sample.q)) continue;
        point.answers++;
        if (targetBrand && sample.brands.includes(targetBrand)) point.mentions++;
      }
      total.mentions += point.mentions;
      total.answers += point.answers;
      return point;
    });
    return {topic, days, total};
  });
}
export function samplePlan(ids:string[]) {
  const result:{q:string;round:number}[]=[];
  for(let round=1;round<=3;round++){
    const a=[...ids]; let seed=1870+round;
    for(let i=a.length-1;i>0;i--){seed=(seed*1664525+1013904223)>>>0;const j=seed%(i+1);[a[i],a[j]]=[a[j],a[i]]}
    result.push(...a.map(q=>({q,round})));
  }
  return result;
}
export type ParsedResponse={text:string;citations:{url:string;title:string}[];sources:{url:string;title:string}[];searches:number};
export function parseResponse(response:unknown):ParsedResponse {
  const r=response as {status?:string;output?:{type:string;role?:string;content?:{type:string;text?:string;annotations?:{type:string;url?:string;title?:string}[]}[];action?:{sources?:{url?:string;title?:string}[]}}[]};
  const texts:string[]=[],citations:ParsedResponse['citations']=[],sources:ParsedResponse['sources']=[];let searches=0;
  const add=(list:ParsedResponse['sources'],x:{url?:string;title?:string})=>{if(x.url&&host(x.url))list.push({url:x.url,title:x.title||host(x.url)})};
  for(const o of r.output||[]){
    if(o.type==='web_search_call'){searches++;for(const x of o.action?.sources||[])add(sources,x)}
    if(o.type==='message'&&o.role==='assistant')for(const c of o.content||[])if(c.type==='output_text'){
      if(c.text)texts.push(c.text);for(const x of c.annotations||[])if(x.type==='url_citation')add(citations,x);
    }
  }
  if(r.status!=='completed'||!texts.join('').trim())throw Error('响应未完成或正文为空');
  return {text:texts.join('\n\n').trim(),citations,sources,searches};
}
