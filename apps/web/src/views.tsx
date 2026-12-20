import { useMemo,useState } from 'react';
import { Link,useSearch,useNavigate,useParams } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { useReactTable,getCoreRowModel,getSortedRowModel,getPaginationRowModel,flexRender,type ColumnDef,type SortingState } from '@tanstack/react-table';
import { promptDimensions, type DashboardReport, type PromptDimension, type PromptGroup, type Question, type Run, type AnalysisResult } from '@aeo/contracts';
import { request } from './api-client';
import { Panel,Empty,pct,useApp,useBank,type RunState } from './ui';
import { TopicManager,TopicStats } from './topics';
const colors=['#4263eb','#0b9b82','#ed8845','#9865db','#d45b8b','#607ca4','#a28845'];
const metricNames=['回答提及率','问题覆盖率','官网引用率','推荐率','平均推荐排名'];
const metrics=['mention','coverage','citation','recommendation','rank'] as const;
const cnDay=(d:Date)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
const delta=(a:number,b:number)=>((a-b)*100>0?'+':'')+((a-b)*100).toFixed(1)+' pp';
const fraction=(pair:number[]|undefined)=>pair&&pair[1]?pair[0]/pair[1]:null;
function Stat({pair,rank=false}:{pair:number[];rank?:boolean}){return <>{pair[1]?(rank?(pair[0]/pair[1]).toFixed(1):pct(pair[0],pair[1])):'—'}</>}

const promptDimensionLabels: Record<PromptDimension, string> = { category: '细分类别', market: '场景', type: '提问类型' };
const promptGroupLabel = (value: string) => value || '未填写';

function PromptDimensionSelect({value, onChange}: {value: PromptDimension; onChange: (value: PromptDimension) => void}) {
  return <label className="row">分组方式
    <select value={value} onChange={event => onChange(event.target.value as PromptDimension)}>
      {promptDimensions.map(dimension => <option key={dimension} value={dimension}>{promptDimensionLabels[dimension]}</option>)}
    </select>
  </label>;
}

function PromptGroupTable({groups, names, dimension, metric, selected, onSelect}: {
  groups: PromptGroup[]; names: string[]; dimension: PromptDimension; metric: number;
  selected?: string; onSelect: (value: string) => void;
}) {
  if (!groups.length) return <Empty>没有符合条件的题目</Empty>;
  return <div className="tablewrap"><table>
    <thead><tr><th>{promptDimensionLabels[dimension]}</th><th>题数</th><th>有效 / 计划回答</th>
      {names.map(name => <th key={name}>{name}</th>)}
    </tr></thead>
    <tbody>{groups.map(group => <tr key={group.value}>
      <th scope="row"><button type="button" aria-pressed={selected === group.value} onClick={() => onSelect(group.value)}>{promptGroupLabel(group.value)}</button></th>
      <td>{group.questionIds.length}</td><td>{group.sampleCount} / {group.plannedCount}</td>
      {names.map((name, index) => {
        const pair = group.stats[index][metric];
        return <td key={name}><Stat pair={pair} rank={metric === 4}/>{pair[1] > 0 && metric !== 4 && <span className="subline"> · {pair.join('/')}</span>}</td>;
      })}
    </tr>)}</tbody>
  </table></div>;
}

export function Overview(){
  const s=useSearch({from:'/'}),nav=useNavigate({from:'/'});
  const now=new Date(),from=s.from||cnDay(new Date(now.getTime()-29*86400000)),to=s.to||cnDay(now);
  const dimension = s.groupBy ?? 'category';
  const filters=new URLSearchParams({from,to,common:String(s.common),...(s.config?{config:s.config}:{}),...(s.market?{market:s.market}:{}),...(s.category?{category:s.category}:{}),...(s.type!==undefined?{type:s.type}:{}),...(s.bank?{bank:s.bank}:{}),...(s.bankDay?{bankDay:s.bankDay}:{})});
  const topicScope = filters.toString();
  if (s.topic) filters.set('topic',s.topic);
  const query = filters.toString();
  const trendQuery = new URLSearchParams(query);
  trendQuery.set('groupBy', dimension);
  const trendScope = trendQuery.toString();
  const trends=useQuery({queryKey:['trends',trendScope],queryFn:()=>request<DashboardReport>('/dashboard/trends?'+trendScope)});
  const matrix=useQuery({queryKey:['matrix',query],queryFn:()=>request<DashboardReport>('/dashboard/questions?'+query)});
  const bank=useBank();
  const [gap,setGap]=useState(false);
  const change=(patch:Partial<typeof s>)=>void nav({search:old=>({...old,...patch}),resetScroll:false});
  const report=trends.data,groups=report?.groups||[],active=groups.find(g=>g.date===s.day)||groups.at(-1);
  const base=s.baseline==='none'?undefined:groups.find(g=>g.date===s.baseline)||groups[groups.findIndex(g=>g===active)-1];
  const m=metrics.indexOf(s.metric),bi=Math.max(0,report?.names.indexOf(s.brand||'')??0);
  const questions=active?.questions||[],samples=matrix.data?.groups.find(g=>g.date===active?.date)?.samples||[];
  const rows=questions.map(q=>({q,samples:samples.filter(a=>a.q===q.id)})).filter(r=>!gap||(!r.samples.some(a=>a.brands.includes(report?.names[0]||''))&&report?.names.slice(1).some(n=>r.samples.filter(a=>a.brands.includes(n)).length*3>=r.samples.length*2&&r.samples.length>0)));
  const cats=[...new Set([...(report?.facets.categories||[]),...(bank.data?.rows.map(q=>q.category)||[])])],markets=[...new Set([...(report?.facets.markets||[]),...(bank.data?.rows.map(q=>q.market)||[])])];
  const types = [...new Set([...(report?.facets.types ?? []), ...(bank.data?.rows.map(q => q.type?.trim() ?? '') ?? [])])].sort();
  const qRate=(q:Question,g:typeof active)=>{if(!g?.questions.some(p=>p.id===q.id&&p.prompt===q.prompt))return null;const a=g?.samples?.filter(x=>x.q===q.id)||[];return a.length?a.filter(x=>x.brands.includes(report!.names[bi])).length/a.length:null};
  const changeRate=(q:Question)=>{const a=qRate(q,matrix.data?.groups.find(g=>g.date===active?.date)),b=qRate(q,matrix.data?.groups.find(g=>g.date===base?.date));return a===null||b===null?0:a-b};
  if(s.sort==='rise'||s.sort==='fall')rows.sort((a,b)=>(s.sort==='rise'?-1:1)*(changeRate(a.q)-changeRate(b.q)));
  if(s.sort==='gap')rows.sort((a,b)=>Number(a.samples.some(x=>x.brands.includes(report?.names[0]||'')))-Number(b.samples.some(x=>x.brands.includes(report?.names[0]||''))));
  const pair=report?.summary[bi]?.[m]||[0,0],rate=fraction(pair);
  const lines=s.lines===undefined?report?.names||[]:s.lines.split(',').filter(Boolean);
  return <>
    <div className="pagehead"><div><div className="eyebrow">AEO ANALYTICS</div><h1>数据概览</h1><p>固定问题集的品牌提及与竞品变化 · OpenAI API 样本</p></div></div>
    <div className="filters">
      <label>开始日期<input type="date" value={from} onChange={e=>change({from:e.target.value})}/></label>
      <label>结束日期<input type="date" value={to} onChange={e=>change({to:e.target.value})}/></label>
      <label>场景<select value={s.market||''} onChange={e=>change({market:e.target.value||undefined})}><option value="">全部</option>{markets.map(x=><option key={x}>{x}</option>)}</select></label>
      <label>细分类别<select value={s.category||''} onChange={e=>change({category:e.target.value||undefined})}><option value="">全部</option>{cats.map(x=><option key={x}>{x}</option>)}</select></label>
      <label>提问类型<select value={s.type===undefined?'':'type:'+s.type} onChange={e=>change({type:e.target.value?e.target.value.slice(5):undefined})}><option value="">全部</option>{types.map(type=><option key={type} value={'type:'+type}>{promptGroupLabel(type)}</option>)}</select></label>
      <label>口径<select value={String(s.common)} onChange={e=>change({common:e.target.value==='true'})}><option value="true">共同题</option><option value="false">各日全量</option></select></label>
      {report&&report.configs.length>1&&<label>配置组<select value={report.config} onChange={e=>change({config:e.target.value})}>{report.configs.map(x=><option key={x}>{x}</option>)}</select></label>}
    </div>
    {trends.error&&<p className="error">{trends.error.message}</p>}
    <TopicStats scope={topicScope} day={active?.date} selected={s.topic} onSelect={topic=>change({topic})}/>
    {!active?<Panel title="题库分组预览" aside={<PromptDimensionSelect value={dimension} onChange={groupBy=>change({groupBy})}/>}>
      <p className="subline">所选日期暂无完整批次。以下是当前题库的采集计划。</p>
      {report?.promptPlan?.length
        ? <PromptGroupTable groups={report.promptPlan} names={[]} dimension={dimension} metric={m}
          selected={s[dimension]} onSelect={value=>change({[dimension]:s[dimension]===value?undefined:value})}/>
        : <Empty>{bank.data?.rows.length ? '没有符合条件的题目' : <Link to="/prompts">导入题库</Link>}</Empty>}
    </Panel>:<>
      <div className="cards">
        <div className="card"><small>最近选中日</small><strong>{active.date}</strong><span>{active.runIds.length} 个批次</span></div>
        {[0,1,2].map(i=>{const p=active.stats[0][i],previous=groups[groups.findIndex(g=>g===active)-1]?.stats[0]?.[i],a=fraction(p),b=fraction(previous);
          return <button className="card" key={i} onClick={()=>{change({metric:metrics[i]});document.getElementById('matrix')?.scrollIntoView({behavior:'smooth'})}}><small>{metricNames[i]}</small><strong><Stat pair={p}/></strong><span>{p[0]} / {p[1]} {a!==null&&b!==null?' · '+delta(a,b):''}</span></button>})}
      </div>
      <Panel title="日期趋势" aside={<select value={s.metric} onChange={e=>change({metric:e.target.value as typeof s.metric})}>{metrics.map((x,i)=><option key={x} value={x} disabled={i>=3&&groups.length>1&&!report?.comparableAI}>{metricNames[i]}</option>)}</select>}>
        <div className="subline">{s.common?'共同题':'各日全量'} · {active.questions.length} 题 · 仅显示完整批次</div>
        {m>=3&&groups.length>1&&!report?.comparableAI?<Empty>各日分析范围不一致，无法比较</Empty>:<Chart groups={groups.map(g=>({...g,stats:g.stats.filter((_,i)=>lines.includes(report!.names[i]))}))} names={report!.names.filter(n=>lines.includes(n))} metric={m} selected={active.date} choose={day=>change({day})}/>}
        <div className="legend">{report!.names.map((n,i)=><label className="check" key={n}><input type="checkbox" checked={lines.includes(n)} onChange={e=>change({lines:(e.target.checked?[...lines,n]:lines.filter(x=>x!==n)).join(',')})}/><i style={{background:colors[i%colors.length]}}/>{n}</label>)}</div>
        {groups.filter(g=>g.banks.length>1).map(g=><label className="check" key={g.date}>{g.date} 存在不同题库，单独查看 <select value={g.bank} onChange={e=>change({bankDay:g.date,bank:e.target.value})}>{g.banks.map(b=><option key={b}>{b}</option>)}</select></label>)}
      </Panel>
      <Panel title="按 Prompt 分组" aside={<PromptDimensionSelect value={dimension} onChange={groupBy=>change({groupBy})}/>}>
        <p className="subline">{active.date} · {metricNames[m]} · 点击分组查看该组题目和趋势</p>
        <PromptGroupTable groups={active.promptGroups??[]} names={report!.names} dimension={dimension} metric={m}
          selected={s[dimension]} onSelect={value=>change({[dimension]:s[dimension]===value?undefined:value})}/>
      </Panel>
      <Panel title="选中日品牌表现" aside={<select value={active.date} onChange={e=>change({day:e.target.value})}>{groups.map(g=><option key={g.date}>{g.date}</option>)}</select>}>
        <div className="filters"><label>比较日期<select value={base?.date||''} onChange={e=>change({baseline:e.target.value||'none'})}><option value="">无比较</option>{groups.filter(g=>g.date!==active.date).map(g=><option key={g.date}>{g.date}</option>)}</select></label>
        <label>品牌<select value={report!.names[bi]} onChange={e=>change({brand:e.target.value})}>{report!.names.map(n=><option key={n}>{n}</option>)}</select></label></div>
        <table><thead><tr><th>品牌</th><th>{metricNames[m]}</th><th>分子 / 分母</th><th>变化</th></tr></thead><tbody>
        {report!.names.map((n,i)=>{const p=active.stats[i][m],a=fraction(p),b=fraction(base?.stats[i]?.[m]);return <tr key={n}><td>{n}</td><td><Stat pair={p} rank={m===4}/></td><td>{p.join(' / ')}</td><td>{a!==null&&b!==null&&m<3?delta(a,b):'—'}</td></tr>})}</tbody></table>
        <div className="subline">区间：{metricNames[m]} · {rate===null?'—':m===4?rate.toFixed(1):pct(pair[0],pair[1])} · · {pair.join(' / ')}</div>
      </Panel>
      <div id="matrix"><Panel title="问题矩阵" aside={<div className="row"><select value={s.sort} onChange={e=>change({sort:e.target.value as typeof s.sort})}><option value="id">题号排序</option><option value="rise">增幅优先</option><option value="fall">降幅优先</option><option value="gap">竞品差距优先</option></select><label className="check"><input type="checkbox" checked={gap} onChange={e=>setGap(e.target.checked)}/>仅竞品差距</label></div>}>
        <div className="tablewrap"><table><thead><tr><th>问题</th>{report!.names.map(n=><th key={n}>{n}</th>)}<th>变化</th></tr></thead><tbody>
        {rows.map(({q,samples:as})=>{const bg=matrix.data?.groups.find(g=>g.date===base?.date);const prev=bg?.questions.some(p=>p.id===q.id&&p.prompt===q.prompt)?bg.samples?.filter(a=>a.q===q.id)||[]:[];
          const a=as.length?as.filter(x=>x.brands.includes(report!.names[bi])).length/as.length:null,b=prev.length?prev.filter(x=>x.brands.includes(report!.names[bi])).length/prev.length:null;
          return <tr key={q.id}><td><Link to="/answers/$promptId" params={{promptId:q.id}} search={{day:active.date,config:report?.config,bank:active.bank}}>{q.prompt}</Link><div className="subline">{q.id} · {q.market} · {q.category} · {promptGroupLabel(q.type?.trim()??'')}</div></td>
          {report!.names.map((n,i)=>{const h=as.filter(x=>x.brands.includes(n)).length;return <td key={n}><Link className="heat" style={{background:'color-mix(in srgb, '+colors[i%colors.length]+' '+(as.length?8+65*h/as.length:0)+'%, transparent)'}} to="/answers/$promptId" params={{promptId:q.id}} search={{day:active.date,config:report?.config,bank:active.bank}}>{h}/{as.length}</Link></td>})}
          <td>{a!==null&&b!==null?(b===0&&a>0?'新增曝光':a===0&&b>0?'丢失曝光':delta(a,b)):'—'}</td></tr>})}
        </tbody></table></div>{!rows.length&&<Empty>没有符合条件的问题</Empty>}
      </Panel></div>
    </>}
  </>;
}
function Chart({groups,names,metric,selected,choose}:{groups:DashboardReport['groups'];names:string[];metric:number;selected:string;choose:(d:string)=>void}){
  const dates=groups.map(g=>Date.parse(g.date)),lo=dates[0],span=dates.at(-1)!-lo;
  const x=(i:number)=>span?54+690*(dates[i]-lo)/span:399;
  const values=groups.flatMap(g=>g.stats.map(p=>fraction(p[metric])??0));
  const max=metric===4?Math.max(4,...values):Math.max(.2,Math.ceil(Math.max(...values)*5)/5);
  const y=(v:number)=>190-160*v/max;
  return <svg className="chart" viewBox="0 0 800 230" role="img" aria-label="品牌日期趋势">
    {[0,1,2,3,4].map(i=><g key={i}><line x1="54" x2="744" y1={y(max*i/4)} y2={y(max*i/4)} stroke="#e1e6ef"/><text x="45" y={y(max*i/4)+4} textAnchor="end">{metric===4?(max*i/4).toFixed(1):pct(max*i/4,1)}</text></g>)}
    {names.map((n,j)=>{const pts=groups.map((g,i)=>({i,v:fraction(g.stats[j][metric])})).filter(p=>p.v!==null);
      return <g key={n}><polyline points={pts.map(p=>x(p.i)+','+y(p.v!)).join(' ')} fill="none" stroke={colors[j%colors.length]} strokeWidth="2.4"/>
      {pts.map(p=><circle key={p.i} cx={x(p.i)} cy={y(p.v!)} r={groups[p.i].date===selected?5:3.5} fill={colors[j%colors.length]} tabIndex={0} role="button" onKeyDown={e=>{if(e.key==='Enter')choose(groups[p.i].date)}} onClick={()=>choose(groups[p.i].date)}><title>{groups[p.i].date} · {n} · {metric===4?p.v!.toFixed(1):pct(p.v!,1)}</title></circle>)}</g>})}
    {groups.map((g,i)=>(groups.length<=12||i%Math.ceil(groups.length/12)===0)&&<text key={g.date} x={x(i)} y="216" textAnchor="middle">{g.date.slice(5)}</text>)}
  </svg>
}
function DataTable<T extends object>({data,columns}:{data:T[];columns:ColumnDef<T>[]}) {
  const [sorting,setSorting]=useState<SortingState>([]);
  const table=useReactTable({data,columns,state:{sorting},onSortingChange:setSorting,getCoreRowModel:getCoreRowModel(),getSortedRowModel:getSortedRowModel(),getPaginationRowModel:getPaginationRowModel(),initialState:{pagination:{pageSize:20}}});
  return <><div className="tablewrap"><table><thead>{table.getHeaderGroups().map(g=><tr key={g.id}>{g.headers.map(h=><th key={h.id}><button onClick={h.column.getToggleSortingHandler()}>{flexRender(h.column.columnDef.header,h.getContext())}{h.column.getIsSorted()==='asc'?' ↑':h.column.getIsSorted()==='desc'?' ↓':''}</button></th>)}</tr>)}</thead>
  <tbody>{table.getRowModel().rows.map(r=><tr key={r.id}>{r.getVisibleCells().map(c=><td key={c.id}>{flexRender(c.column.columnDef.cell,c.getContext())}</td>)}</tr>)}</tbody></table></div>
  <div className="actions"><button disabled={!table.getCanPreviousPage()} onClick={()=>table.previousPage()}>上一页</button><span>{table.getState().pagination.pageIndex+1} / {Math.max(1,table.getPageCount())}</span><button disabled={!table.getCanNextPage()} onClick={()=>table.nextPage()}>下一页</button></div></>;
}
const field=<T extends object>(id:keyof T & string,header:string):ColumnDef<T>=>({id,accessorFn:r=>r[id],header,cell:info=>String(info.getValue()??'')});
export function Prompts(){
  const bank=useBank(),app=useApp(),[editing,setEditing]=useState<Question|null>(null),[text,setText]=useState(''),[preview,setPreview]=useState<Question[]|null>(null),[mode,setMode]=useState<'append'|'replace'>('append'),[error,setError]=useState(''),[filter,setFilter]=useState(''),[rename,setRename]=useState(false),[from,setFrom]=useState(''),[to,setTo]=useState('');
  const rows=bank.data?.rows||[],version=bank.data?.version||'';
  const write=async(path:string,body:unknown,method='POST')=>{
    try{await request(path,body,app.session?.token,method);setError('');app.refresh();return true}catch(e){setError(String(e instanceof Error?e.message:e));return false}
  };
  function add(){let n=1;while(rows.some(q=>q.id==='p'+String(n).padStart(2,'0')))n++;
    setEditing({id:'p'+String(n).padStart(2,'0'),prompt:'',market:'',category:'',type:'discovery',words:'',previous_id:''});setError('')}
  async function save(){if(!editing)return;
    const next=rows.some(q=>q.id===editing.id)?rows.map(q=>q.id===editing.id?editing:q):[...rows,editing];
    if(await write('/prompts',{rows:next,version}))setEditing(null);
  }
  const columns:ColumnDef<Question>[]=[field<Question>('id','编号'),field<Question>('prompt','问题'),field<Question>('market','场景'),field<Question>('category','细分类别'),field<Question>('type','提问类型'),
    {id:'actions',header:'操作',cell:({row})=><div className="row"><button onClick={()=>{setEditing(row.original);setError('')}}>编辑</button><button onClick={()=>{if(confirm('删除此题？仅影响后续批次。'))void write('/prompts/'+row.original.id,{version},'DELETE')}}>删除</button></div>}];
  return <><div className="pagehead"><div><div className="eyebrow">QUESTION BANK</div><h1>题库管理</h1><p>当前 {rows.length} 题 · 版本 {version.slice(0,8)}</p></div><button className="primary" onClick={add}>＋ 新增题目</button></div>
    {error&&<p className="error">{error}</p>}
    <TopicManager questions={rows}/>
    <Panel title="导入 Markdown"><p className="subline">粘贴原表格：编号、原题、类型、词数、场景、分类、旧题号。也可选择文件。</p>
      <textarea value={text} onChange={e=>{setText(e.target.value);setPreview(null)}} placeholder="粘贴 Markdown 表格"/>
      <div className="row"><input type="file" accept=".md,text/markdown,text/plain" onChange={async e=>{const f=e.target.files?.[0];if(f){setText(await f.text());setPreview(null)}}}/>
      <button onClick={async()=>{try{const r=await request<{rows:Question[]}>('/prompts/import/preview',{text},app.session?.token);setPreview(r.rows);setError('')}catch(e){setError(String(e))}}}>预览校验</button></div>
      {preview&&<><p>识别 {preview.length} 题</p><div className="tablewrap"><table><thead><tr><th>题号</th><th>问题</th><th>场景</th><th>细分类别</th><th>提问类型</th></tr></thead><tbody>{preview.map(q=><tr key={q.id}><td>{q.id}</td><td>{q.prompt}</td><td>{q.market}</td><td>{q.category}</td><td>{promptGroupLabel(q.type)}</td></tr>)}</tbody></table></div>
        <div className="row"><select value={mode} onChange={e=>setMode(e.target.value as typeof mode)}><option value="append">追加</option><option value="replace">替换</option></select>
        <button className="primary" onClick={async()=>{if(mode==='replace'&&!confirm('替换当前题库？历史快照会保留。'))return;if(await write('/prompts/import',{rows:preview,version,mode})){setPreview(null);setText('')}}}>确认保存</button></div></>}
    </Panel>
    <Panel title="问题列表" aside={<button onClick={()=>setRename(!rename)}>批量改分类</button>}>
      {rename&&<div className="row"><input placeholder="原分类" value={from} onChange={e=>setFrom(e.target.value)}/><input placeholder="新分类" value={to} onChange={e=>setTo(e.target.value)}/><button onClick={async()=>{if(await write('/prompts/categories/rename',{from,to,version}))setRename(false)}}>保存</button></div>}
      <input placeholder="搜索题目或分类" value={filter} onChange={e=>setFilter(e.target.value)}/>
      <DataTable data={rows.filter(q=>[q.prompt,q.market,q.category,q.type].some(value=>value.toLowerCase().includes(filter.toLowerCase())))} columns={columns}/>
    </Panel>
    {editing&&<div className="shade"><section className="dialog"><h2>编辑题目 · {editing.id}</h2>
      {(['prompt','market','category','type'] as const).map(k=><label key={k}>{({prompt:'原题',market:'场景',category:'分类',type:'类型'})[k]}<input value={editing[k]} onChange={e=>setEditing({...editing,[k]:e.target.value})}/></label>)}
      <div className="actions"><button onClick={()=>setEditing(null)}>取消</button><button className="primary" onClick={()=>void save()}>保存</button></div>{error&&<p className="error">{error}</p>}</section></div>}
  </>;
}
export function Runs(){
  const app=useApp(),q=useQuery({queryKey:['runs'],queryFn:()=>request<{runs:Run[]}>('/runs')});
  const columns:ColumnDef<Run>[]=[
    {accessorKey:'started',header:'启动时间',cell:({row})=><Link to="/runs/$runId" params={{runId:row.original.id}}>{new Date(row.original.started).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</Link>},
    field<Run>('date','日期'),{id:'model',header:'模型',cell:({row})=>row.original.models.join(', ')||'尚未返回'},
    {id:'progress',header:'已保存',cell:({row})=>row.original.samples.length+'/'+row.original.total},
    {id:'status',header:'状态',cell:({row})=>row.original.complete?'完整':'未完成'},
    {id:'rate',header:'HyNote 提及率',cell:({row})=>{const r=row.original;return pct(r.samples.filter(s=>s.brands.includes(r.catalog[0].name)).length,r.samples.length)}},
  ];
  return <><div className="pagehead"><div><div className="eyebrow">RUN HISTORY</div><h1>采集记录</h1><p>每次新建保留独立题库和配置快照</p></div><button className="primary" onClick={app.newRun}>＋ 新建采集</button></div>
    <Panel title="批次列表">{q.error&&<p className="error">{q.error.message}</p>}<DataTable data={[...(q.data?.runs||[])].reverse()} columns={columns}/>{!q.data?.runs.length&&<Empty>暂无批次</Empty>}</Panel></>;
}
type Detail={run:Run;states:RunState[];promptGroups:Record<PromptDimension,PromptGroup[]>};
export function RunDetail(){
  const {runId}=useParams({from:'/runs_/$runId'}),app=useApp();
  const [dimension, setDimension] = useState<PromptDimension>('category');
  const [selectedGroup, setSelectedGroup] = useState<string>();
  const q=useQuery({queryKey:['run',runId],queryFn:()=>request<Detail>('/runs/'+runId)});
  const r=q.data?.run,states=q.data?.states||[];
  const groups = q.data?.promptGroups?.[dimension] ?? [];
  const group = groups.find(item => item.value === selectedGroup);
  const questionIds = group && new Set(group.questionIds);
  const questions = r?.questions.filter(question => !questionIds || questionIds.has(question.id)) ?? [];
  const usage=r?.samples.reduce((a,s)=>({input:a.input+(s.usage?.input_tokens||0),output:a.output+(s.usage?.output_tokens||0),search:a.search+s.searches}),{input:0,output:0,search:0});
  const resume=()=>app.paid({title:'继续采集',description:'仅补齐未开始的样本。需核对的请求须单独勾选重试，可能重复计费。',path:'/runs/'+runId+'/resume',body:{},retry:states});
  return <><div className="pagehead"><div><div className="eyebrow">RUN DETAIL</div><h1>批次详情</h1><p>{runId}</p></div>{r&&!r.complete&&<button className="primary" onClick={resume}>继续采集</button>}</div>
    {q.error&&<p className="error">{q.error.message}</p>}{r&&<><div className="cards"><div className="card"><small>成功样本</small><strong>{r.samples.length}/{r.total}</strong></div>
      <div className="card"><small>需核对</small><strong>{states.filter(s=>s.status==='uncertain'||s.status==='sending').length}</strong></div>
      <div className="card"><small>未开始</small><strong>{states.filter(s=>s.status==='pending').length}</strong></div>
      <div className="card"><small>搜索次数</small><strong>{usage?.search}</strong></div></div>
      <Panel title="用量"><p>输入 {usage?.input.toLocaleString()} · 输出 {usage?.output.toLocaleString()} tokens</p></Panel>
      <Panel title="按 Prompt 分组" aside={<PromptDimensionSelect value={dimension} onChange={value=>{setDimension(value);setSelectedGroup(undefined)}}/>}>
        <p className="subline">各品牌回答提及率 · 点击分组筛选题目快照</p>
        <PromptGroupTable groups={groups} names={r.catalog.map(brand=>brand.name)} dimension={dimension} metric={0}
          selected={group?.value} onSelect={value=>setSelectedGroup(current=>current===value?undefined:value)}/>
      </Panel>
      <Panel title={group?'题目快照 · '+promptGroupLabel(group.value):'题目快照'}><table><thead><tr><th>问题</th><th>轮次状态</th></tr></thead><tbody>{questions.map(p=><tr key={p.id}><td><Link to="/answers/$promptId" params={{promptId:p.id}} search={{run:runId}}>{p.prompt}</Link><div className="subline">{p.market} · {p.category} · {promptGroupLabel(p.type?.trim()??'')}</div></td><td>{states.filter(s=>s.q===p.id).sort((a,b)=>a.round-b.round).map(s=><span className="tag" key={s.key}>{s.round}: {({completed:'完成',pending:'未开始',uncertain:'需核对',sending:'请求中'} as Record<string,string>)[s.status]||s.status}</span>)}</td></tr>)}</tbody></table></Panel></>}
  </>;
}
type Answer={key:string;prompt_id:string;round:number;text:string;model:string;usage:Record<string,number>|null;sources:{kind:string;url:string;title:string}[];analysisStatus:string;analysis:{result:string;usage:string|null}|null};
function Highlight({text,names}:{text:string;names:string[]}){
  const re=useMemo(()=>new RegExp('('+names.filter(Boolean).sort((a,b)=>b.length-a.length).map(n=>n.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')+')','gi'),[names]);
  if(!names.length)return <>{text}</>;
  return <>{text.split(re).map((t,i)=>i%2?<mark key={i}>{t}</mark>:t)}</>;
}
export function Answers(){
  const {promptId}=useParams({from:'/answers/$promptId'}),search=useSearch({from:'/answers/$promptId'}),app=useApp();
  const runs=useQuery({queryKey:['runs'],queryFn:()=>request<{runs:Run[]}>('/runs')});
  const matching=(runs.data?.runs||[]).filter(r=>r.questions.some(q=>q.id===promptId)&&(!search.day||r.date===search.day)&&(!search.run||r.id===search.run)&&(!search.config||r.config===search.config)&&(!search.bank||(r.complete&&r.bank===search.bank)));
  type Point={date:string;config:string;prompt:string;runIds:string[];counts:{name:string;hits:number;total:number}[]};
  const trend=useQuery({queryKey:['questionTrend',promptId],queryFn:()=>request<{points:Point[]}>('/answers/'+promptId+'/trend')});
  const nav=useNavigate({from:'/answers/$promptId'});
  const [selected,setSelected]=useState<string[]>([]),[retry,setRetry]=useState(false);
  const queries=useQuery({queryKey:['answers',promptId,matching.map(r=>r.id).join(',')],enabled:!!runs.data,queryFn:async()=>Promise.all(matching.map(async r=>({run:r,...await request<{samples:Answer[]}>('/runs/'+r.id+'/samples?prompt='+encodeURIComponent(promptId))})))});
  const parts=queries.data||[],targets=parts.flatMap(p=>p.samples.filter(a=>selected.includes(p.run.id+':'+a.key)).map(a=>({runId:p.run.id,key:a.key})));
  const analyze=(items:typeof targets)=>app.paid({title:'分析回答',description:`${items.length} 条已保存回答将发送至 ${app.session?.settings.model}，单独计费。 ${retry?'确认重试曾发出的分析请求，可能重复计费。':''}`,path:'/analyses',body:{samples:items,retry}});
  return <><div className="pagehead"><div><div className="eyebrow">ANSWER EVIDENCE</div><h1>回答与引用</h1><p>{matching.at(-1)?.questions.find(q=>q.id===promptId)?.prompt||promptId}</p></div>
    <button className="primary" disabled={!targets.length} onClick={()=>analyze(targets)}>分析选中 {targets.length} 条</button></div>
    <div className="filters"><label>采集日<select value={search.day||''} onChange={e=>void nav({search:{...search,day:e.target.value||undefined,run:undefined,bank:undefined}})}><option value="">全部日期</option>{[...new Set((trend.data?.points||[]).map(p=>p.date))].map(d=><option key={d}>{d}</option>)}</select></label>
    <label>批次<select value={search.run||''} onChange={e=>void nav({search:{...search,run:e.target.value||undefined,bank:undefined,config:e.target.value?undefined:search.config}})}><option value="">全部批次</option>{(runs.data?.runs||[]).filter(r=>r.questions.some(q=>q.id===promptId)&&(!search.day||r.date===search.day)).map(r=><option key={r.id} value={r.id}>{r.date} · {r.id.slice(0,12)}</option>)}</select></label></div>
    <Panel title="单题日期趋势"><div className="tablewrap"><table><thead><tr><th>日期 / 配置</th><th>题目版本</th><th>品牌提及 / 有效回答</th></tr></thead><tbody>
      {(trend.data?.points||[]).map((p,i)=><tr key={i}><td><button onClick={()=>void nav({search:{day:p.date,config:p.config}})}>{p.date} · {p.config.slice(0,6)}</button></td><td>{p.prompt}</td><td>{p.counts.map(c=><span className="tag" key={c.name}>{c.name} {c.hits}/{c.total}</span>)}</td></tr>)}
    </tbody></table></div></Panel>
    <label className="check"><input type="checkbox" checked={retry} onChange={e=>setRetry(e.target.checked)}/>已核对，允许重试以前发出的分析</label>
    {queries.error&&<p className="error">{queries.error.message}</p>}
    {!parts.length&&<Empty>暂无回答</Empty>}
    {parts.map(p=><Panel key={p.run.id} title={p.run.date+' · '+p.run.id.slice(0,12)}>
      {p.samples.map(a=>{const k=p.run.id+':'+a.key;const result=a.analysis?JSON.parse(a.analysis.result) as AnalysisResult:null;
        return <article className="answer" key={a.key}><div className="row"><label className="check"><input type="checkbox" checked={selected.includes(k)} onChange={e=>setSelected(e.target.checked?[...selected,k]:selected.filter(x=>x!==k))}/>第 {a.round} 轮</label><span className="subline">{a.model} · {a.usage?.input_tokens??'—'} 输入 / {a.usage?.output_tokens??'—'} 输出</span>
          {!result&&<span className="subline">{a.analysisStatus==='unprocessed'?'未分析':'分析需核对'}</span>}
          {!result&&<button onClick={()=>analyze([{runId:p.run.id,key:a.key}])}>分析此条</button>}</div>
          <div className="answertext"><Highlight text={a.text} names={p.run.catalog.flatMap(b=>[b.name,...b.aliases])}/></div>
          {(['citation','search'] as const).map(kind=><div key={kind}><h3>{kind==='citation'?'正式引用':'搜索来源'}</h3>
            {a.sources.filter(s=>s.kind===kind).map(s=><div key={s.url}><a href={s.url} target="_blank" rel="noreferrer">{s.title}</a> <span className="subline">{s.url}</span></div>)}
            {!a.sources.some(s=>s.kind===kind)&&<span className="subline">无</span>}</div>)}
          {result&&<div><h3>推荐分析</h3><div className="subline">分析用量：{a.analysis?.usage?Object.entries(JSON.parse(a.analysis.usage) as Record<string,number>).map(([k,v])=>k+" "+v).join(" · "):"未返回"}</div>{Object.entries(result).map(([n,v])=><div key={n}>{n} · {v.recommendation} · {v.rank??'无明确排名'} · {v.evidence}</div>)}</div>}
        </article>})}
    </Panel>)}
  </>;
}
