import { createContext,useContext,useEffect,useRef,useState,type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery,useQueryClient } from '@tanstack/react-query';
import { defaultConcurrency,maxConcurrency,type Brand,type Job,type Question } from '@aeo/contracts';
import { request,session } from './api-client';
export type Session={token:string;catalog:Brand[];settings:{model:string}};
export type Bank={rows:Question[];version:string};
export type RunState={key:string;q:string;round:number;status:string};
type Paid={title:string;description:string;path:string;body:Record<string,unknown>;retry?:RunState[]};
type Context={session:Session|undefined;paid:(p:Paid)=>void;newRun:()=>void;refresh:()=>void};
const C=createContext<Context>(null!);
export const useApp=()=>useContext(C);
export const useBank=()=>useQuery({queryKey:['bank'],queryFn:()=>request<Bank>('/prompts')});
export function Layout({children}:{children:ReactNode}){
  const qc=useQueryClient(),sessionQ=useQuery({queryKey:['session'],queryFn:async()=>await session() as Session});
  const [paid,setPaid]=useState<Paid|null>(null),[error,setError]=useState('');
  const bank=useBank();
  const task=useQuery({queryKey:['active'],queryFn:()=>request<{job:Job|null}>('/jobs/active'),refetchInterval:q=>q.state.data?.job?2000:10000});
  const last=useRef<string|null>(null);
  useEffect(()=>{
    const id=task.data?.job?.id||null;
    if(last.current&&!id){for(const k of ['runs','run','answers','trends','matrix','questionTrend','topicStats'])void qc.invalidateQueries({queryKey:[k]})}
    last.current=id;
  },[task.data?.job?.id,qc]);
  const refresh=()=>{void qc.invalidateQueries()};
  const open=(p:Paid)=>{setError('');setPaid(p)};
  const newRun=()=>{if(bank.data&&sessionQ.data)open({title:'新建采集',description:`${bank.data.rows.length} 题 × 3 轮 = ${bank.data.rows.length*3} 次采集请求 · ${sessionQ.data.settings.model} · US 搜索。每轮单独计费。`,path:'/runs',body:{version:bank.data.version}})};
  async function send(key:string,one:boolean,retry:string[],operation:string,concurrency?:number){
    if(!paid||!sessionQ.data)return;
    try{
      await request(paid.path,{...paid.body,key,one,concurrency,...(paid.retry?{retry}: {})},sessionQ.data.token,'POST',operation);
      last.current='submitted';setPaid(null);await qc.invalidateQueries({queryKey:['active']});refresh();
    }catch(e){setError(String(e instanceof Error?e.message:e))}
  }
  async function pause(){
    if(!task.data?.job||!sessionQ.data)return;
    try{await request('/jobs/'+task.data.job.id+'/pause',{},sessionQ.data.token);await task.refetch()}catch(e){setError(String(e))}
  }
  return <C.Provider value={{session:sessionQ.data,paid:open,newRun,refresh}}>
    <div className="app"><header><div className="logo">H<span>·</span></div><div className="wordmark">HyNote <small>AEO Tracking</small></div>
      <nav><Link to="/" search={{metric:'mention',common:true,sort:'id'}} activeProps={{className:'selected'}}>数据概览</Link><Link to="/runs" activeProps={{className:'selected'}}>采集记录</Link><Link to="/prompts" activeProps={{className:'selected'}}>题库管理</Link></nav>
      <McpAccess/>
      <button className="primary" onClick={newRun} disabled={!bank.data?.rows.length||!!task.data?.job}>＋ 新建采集</button>
    </header>
    {sessionQ.error&&<div className="notice">{sessionQ.error.message}</div>}
    {task.data?.job&&<div className="task">
      <span>{task.data.job.kind==='collect'?'采集 · 并发上限 '+task.data.job.concurrency:'分析'} · {task.data.job.done}/{task.data.job.total}</span>
      <progress value={task.data.job.done} max={task.data.job.total}/>
      {task.data.job.pause?<span>正在暂停，等待已发出的请求完成</span>:<button onClick={pause}>暂停</button>}
    </div>}
    <main>{children}</main></div>
    {paid&&<PaidDialog item={paid} error={error} close={()=>setPaid(null)} send={send}/>}
  </C.Provider>
}
function McpAccess(){
  const dialog=useRef<HTMLDialogElement>(null);
  const [message,setMessage]=useState('');
  const endpoint='http://127.0.0.1:8741/mcp';
  const command='codex mcp add aeo-tracking --url '+endpoint;
  async function copy(){
    try{await navigator.clipboard.writeText(command);setMessage('命令已复制')}
    catch{setMessage('请选中上方命令并手动复制')}
  }
  return <>
    <button onClick={()=>{setMessage('');dialog.current?.showModal()}}>MCP 接入</button>
    <dialog className="mcpAccess" ref={dialog} aria-labelledby="mcp-title">
      <div className="dialog">
        <h2 id="mcp-title">在 Codex 中分析提及率</h2>
        <p>保持看板服务运行。Codex 可以只读查询每日提及率、分类、主题、单题回答和来源。查询不会启动采集或修改数据。</p>
        <label>Streamable HTTP 地址<input readOnly value={endpoint} onFocus={e=>e.currentTarget.select()}/></label>
        <label>首次接入时在本机终端运行<textarea readOnly rows={2} value={command} onFocus={e=>e.currentTarget.select()}/></label>
        <p>连接后可以问 Codex「找出最近一次采集中零提及的分类，结合回答原文和引用来源给出优化建议。」</p>
        <div className="actions"><span role="status">{message}</span><button onClick={()=>dialog.current?.close()}>关闭</button><button className="primary" onClick={copy}>复制命令</button></div>
      </div>
    </dialog>
  </>;
}
function PaidDialog({item,error,close,send}:{item:Paid;error:string;close:()=>void;send:(k:string,one:boolean,retry:string[],operation:string,concurrency?:number)=>Promise<void>}){
  const [operation]=useState(()=>crypto.randomUUID());
  const collecting=item.path.startsWith('/runs');
  const [concurrency,setConcurrency]=useState(String(defaultConcurrency));
  const [key,setKey]=useState(''),[one,setOne]=useState(false),[retry,setRetry]=useState<string[]>([]),[busy,setBusy]=useState(false);
  return <div className="shade"><section className="dialog" role="dialog" aria-modal="true"><h2>{item.title}</h2><p>{item.description}</p>
    <form onSubmit={async e=>{e.preventDefault();setBusy(true);try{await send(key.trim(),one,retry,operation,collecting?(one?1:Number(concurrency)):undefined)}finally{setBusy(false);setKey('')}}}>
      {collecting&&<>
        <label className="check"><input type="checkbox" checked={one} disabled={busy} onChange={e=>setOne(e.target.checked)}/>仅试跑一条</label>
        <label>并发数（1–{maxConcurrency}）
          <input type="number" min={1} max={maxConcurrency} step={1} required disabled={one||busy}
            value={one?'1':concurrency} onChange={e=>setConcurrency(e.target.value)}/>
          <span>{one?'试跑只发送 1 个请求。':'同时发送的请求上限。遇到限流时，可在继续采集前调低。'}</span>
        </label>
      </>}
      {item.retry?.filter(s=>s.status==='uncertain').map(s=><label className="check" key={s.key}><input type="checkbox" checked={retry.includes(s.key)} onChange={e=>setRetry(e.target.checked?[...retry,s.key]:retry.filter(x=>x!==s.key))}/>{s.key} 核对后重试，可能重复计费</label>)}
      <label>OpenAI API Key<input type="password" autoComplete="off" value={key} onChange={e=>setKey(e.target.value)} required/></label>
      {error&&<p className="error">{error}</p>}
      <div className="actions"><button type="button" onClick={close}>取消</button><button className="primary" disabled={busy||!key.trim()}>确认并开始</button></div>
    </form></section></div>
}
export const Panel=({title,children,aside}:{title:string;children:ReactNode;aside?:ReactNode})=><section className="panel"><div className="panelhead"><h2>{title}</h2>{aside}</div>{children}</section>;
export const Empty=({children}:{children:ReactNode})=><div className="empty">{children}</div>;
export const pct=(n:number,d:number)=>d?(100*n/d).toFixed(1).replace(/\.0$/,'')+'%':'—';
