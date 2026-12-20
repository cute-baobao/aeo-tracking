import { describe,it,expect } from 'vitest';
import { detect,stats,dashboard,parseMarkdown,samplePlan,dateCN,groupPromptResults,snapshotBank } from '../packages/domain/src/index';
import { bankSchema } from '../packages/contracts/src/index';
import { catalog,fixtureRun,question } from './fixtures';
describe('离线统计验收',()=>{
  it('两题三轮，提及率与覆盖率分开',()=>{
    const r=fixtureRun('2026-12-01',2,2);
    r.samples.slice(3).forEach(s=>s.brands=['NotebookLM']);
    expect(stats(r.samples,['HyNote','NotebookLM'],3)[0].slice(0,2)).toEqual([[2,6],[1,2]]);
    expect(stats(r.samples,['NotebookLM'],3)[0][0]).toEqual([3,6]);
  });
  it('正文、正式引用、搜索来源分开',()=>{
    expect(detect('Read [source](https://hynote.ai/page)',[{url:'https://docs.hynote.ai/a'}],catalog)).toEqual({brands:[],cite:['HyNote']});
    expect(detect('Notebook LM and https://hynote.ai',[],catalog)).toEqual({brands:['NotebookLM'],cite:[]});
    expect(detect('https://fakehynote.ai', [{url:'https://fakehynote.ai'}],catalog)).toEqual({brands:[],cite:[]});
  });
  it('未完成题参与回答率，不参与覆盖率',()=>{
    const r=fixtureRun('2026-12-01',5,2);r.samples.pop();
    expect(stats(r.samples,['HyNote'],3)[0].slice(0,2)).toEqual([[5,5],[1,1]]);
  });
  it('改写、删除与新增按稳定编号和原文比较',()=>{
    const a=fixtureRun('2026-12-01',0,50),b=fixtureRun('2026-12-08',0,50);
    b.questions[0].prompt+=' changed';b.questions[1].prompt+=' changed';b.questions.pop();
    b.questions.push(...[51,52,53,54].map(question));b.bank='new';b.total=159;
    const common=dashboard([a,b],{from:'',to:'z',common:true});
    expect(common.groups.map(g=>g.questions.length)).toEqual([47,47]);
    expect(dashboard([a,b],{from:'',to:'z',common:false}).groups[1].questions.length).toBe(53);
  });
  it('分析覆盖量与无明确排名',()=>{
    const r=fixtureRun('2026-12-01',0,2);
    r.samples.slice(0,3).forEach((s,i)=>s.ai={HyNote:{recommendation:i<2?'yes':'no',rank:null,evidence:'quote'}});
    expect(stats(r.samples,['HyNote'],3)[0].slice(3)).toEqual([[2,3],[0,0]]);
  });
  it('同日多批按回答数加权，跨日续跑保持原日期',()=>{
    const runs=[fixtureRun('2026-12-01',12),fixtureRun('2026-12-08',18,50,'a'),fixtureRun('2026-12-08',15,50,'b'),fixtureRun('2026-12-15',27)];
    const d=dashboard(runs,{from:'',to:'z',common:true});
    expect(d.groups.map(g=>g.stats[0][0])).toEqual([[12,150],[33,300],[27,150]]);
    expect(d.groups.reduce((n,g)=>n+g.stats[0][0][0],0)).toBe(72);
    expect(d.groups.reduce((n,g)=>n+g.stats[0][0][1],0)).toBe(600);
    expect(d.groups[1].runIds).toHaveLength(2);
    expect(d.groups[1].samples.filter(s=>s.q==='p01')).toHaveLength(6);
    expect(dateCN(new Date('2026-12-08T16:30:00Z'))).toBe('2026-12-09');
    runs.push(fixtureRun('2026-12-22',36));
    const all=dashboard(runs,{from:'',to:'z',common:true});
    expect(all.groups.reduce((n,g)=>n+g.stats[0][0][0],0)).toBe(108);
    expect(all.groups.reduce((n,g)=>n+g.stats[0][0][1],0)).toBe(750);
    expect(all.groups.map(g=>g.samples.filter(s=>s.q==='p01').length)).toEqual([3,6,3,3]);
  });
  it('按原题分组，合并同日批次并保留每组自己的样本分母',()=>{
    const rows = parseMarkdown([
      '| id | prompt | type | words | 市场 | 细分类别 | V1 编号 |',
      '| p01 | Which tool for lecture videos? | best | category | 学习 | YouTube 时间戳笔记 | p01 |',
      '| p02 | Which tool for a client call? | persona | buyer | 工作 | Mac 录音与隐私 | p02 |',
    ].join('\n'));
    const first=fixtureRun('2026-12-08',3,2,'a'), second=fixtureRun('2026-12-08',1,2,'b');
    first.questions=second.questions=rows;
    const report=dashboard([first,second],{from:'',to:'z',common:true,groupBy:'category'});
    const groups=report.groups[0].promptGroups!;
    expect(groups.map(g=>[g.value,g.questionIds,g.stats[0][0]])).toEqual([
      ['YouTube 时间戳笔记',['p01'],[4,6]],
      ['Mac 录音与隐私',['p02'],[0,6]],
    ]);
    const selected=dashboard([first,second],{from:'',to:'z',common:true,groupBy:'market',type:'persona'});
    expect(selected.groups[0].promptGroups?.map(g=>[g.value,g.sampleCount])).toEqual([['工作',6]]);
    const partial=groupPromptResults(rows,first.samples.slice(0,1),['HyNote'],3,'type');
    expect(partial.map(g=>[g.value,g.sampleCount,g.plannedCount,g.stats[0][0]])).toEqual([
      ['best',1,3,[1,1]],['persona',0,3,[0,0]],
    ]);
    expect(snapshotBank(rows)).not.toBe(snapshotBank([{...rows[0],type:'alternatives'},rows[1]]));
  });
  it('不同配置和未完成批次不混合，分析范围不一致不可比较',()=>{
    const a=fixtureRun('2026-12-01',0,2),b=fixtureRun('2026-12-08',0,2);
    a.samples[0].ai={HyNote:{recommendation:'yes',rank:1,evidence:'x'}};
    expect(dashboard([a,b],{from:'',to:'z',common:true}).comparableAI).toBe(false);
    b.complete=false;expect(dashboard([a,b],{from:'',to:'z',common:true}).groups).toHaveLength(1);
    b.complete=true;b.config='other';expect(dashboard([a,b],{from:'',to:'z',common:true}).groups).toHaveLength(1);
  });
  it('题库校验与三轮计划',()=>{
    const rows=parseMarkdown('| id | prompt | type | words | market | category |\n| p01 | Which tool? | discovery | 2 | study | notes |');
    expect(bankSchema.parse(rows)[0].id).toBe('p01');
    expect(bankSchema.safeParse([question(1),question(1)]).success).toBe(false);
    expect(bankSchema.safeParse([{...question(1),prompt:'HyNote?'}]).success).toBe(false);
    const plan=samplePlan(Array.from({length:50},(_,i)=>question(i+1).id));
    expect(plan).toHaveLength(150);expect(new Set(plan.map(p=>p.q+'-s'+p.round)).size).toBe(150);
  });
});
