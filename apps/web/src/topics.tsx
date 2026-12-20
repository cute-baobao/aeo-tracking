import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import type { Question, Topic, TopicMention, TopicReport } from '@aeo/contracts';
import { request } from './api-client';
import { Empty, Panel, pct, useApp } from './ui';

function MentionRate({count}: {count?: TopicMention}) {
  if (!count?.answers) return <>—</>;
  return <>{pct(count.mentions, count.answers)} <span className="subline">({count.mentions}/{count.answers})</span></>;
}

export function TopicStats({scope, day, selected, onSelect}: {
  scope: string; day?: string; selected?: string; onSelect: (topic?: string) => void;
}) {
  const query = useQuery({
    queryKey: ['topicStats', scope],
    queryFn: () => request<{rows: TopicReport[]}>('/dashboard/topics?' + scope),
  });
  const rows = query.data?.rows ?? [];
  return <Panel title="自定义主题提及率" aside={<Link to="/prompts" hash="topics">管理主题</Link>}>
    <p className="subline">HyNote 被提及的回答数 ÷ 主题内的有效回答数</p>
    {selected && <p className="row">当前主题：{rows.find(row => row.topic.id === selected)?.topic.name ?? '已选主题'}
      <button type="button" onClick={() => onSelect()}>查看全部题目</button>
    </p>}
    {query.error && <p className="error">{query.error.message}</p>}
    {query.data && !rows.length && <Empty>创建主题并勾选题目，即可按主题统计。</Empty>}
    {!!rows.length && <div className="tablewrap"><table>
      <thead><tr><th>主题</th><th>题数</th><th>{day ?? '选中日'}提及率</th><th>所选区间提及率</th></tr></thead>
      <tbody>{rows.map(({topic, days, total}) => <tr key={topic.id}>
        <th scope="row"><button type="button" aria-pressed={selected === topic.id} onClick={() => onSelect(selected === topic.id ? undefined : topic.id)}>{topic.name}</button></th>
        <td>{topic.promptIds.length}</td><td><MentionRate count={days.find(point => point.date === day)}/></td>
        <td><MentionRate count={total}/></td>
      </tr>)}</tbody>
    </table></div>}
  </Panel>;
}

type Draft = {name:string; promptIds:string[]; id?:string; revision?:number};

export function TopicManager({questions}: {questions: Question[]}) {
  const app = useApp();
  const query = useQuery({queryKey:['topics'],queryFn:()=>request<{topics:Topic[]}>('/topics')});
  const [draft,setDraft] = useState<Draft>();
  const [filter,setFilter] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const currentIds = new Set(questions.map(question => question.id));
  const archived = draft?.promptIds.filter(id => !currentIds.has(id)) ?? [];
  const search = filter.trim().toLowerCase();
  const visible = questions.filter(question =>
    [question.id, question.prompt, question.market, question.category, question.type].some(value => value.toLowerCase().includes(search))
  );
  function open(topic?: Topic) {
    setDraft(topic ?? {name:'',promptIds:[]});
    setFilter('');
    setError('');
  }
  function toggle(id: string) {
    setDraft(current => current && {...current, promptIds:current.promptIds.includes(id)
      ? current.promptIds.filter(promptId=>promptId!==id)
      : [...current.promptIds,id]});
  }
  async function write(path: string, body: unknown, method: string) {
    if (busy || !app.session) return;
    setBusy(true);
    setError('');
    try {
      await request(path, body, app.session.token, method);
      setDraft(undefined);
      app.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '主题保存失败');
    } finally {
      setBusy(false);
    }
  }
  return <div id="topics"><Panel title="自定义主题" aside={<button type="button" onClick={()=>open()}>新建主题</button>}>
    <p className="subline">一个题目可加入多个主题。主题修改会应用于已有采集记录。</p>
    {query.error && <p className="error">{query.error.message}</p>}
    {error && !draft && <p className="error">{error}</p>}
    {!!query.data?.topics.length && <div className="tablewrap"><table>
      <thead><tr><th>主题</th><th>题数</th><th>操作</th></tr></thead>
      <tbody>{query.data.topics.map(topic=><tr key={topic.id}><td>{topic.name}</td><td>{topic.promptIds.length}</td>
        <td><div className="row">
          <button type="button" onClick={()=>open(topic)}>编辑 {topic.name}</button>
          <button type="button" disabled={busy} onClick={()=>{
            if (confirm('删除主题「'+topic.name+'」？')) void write('/topics/'+topic.id,{revision:topic.revision},'DELETE');
          }}>删除</button>
        </div></td>
      </tr>)}</tbody>
    </table></div>}
    {query.data && !query.data.topics.length && <Empty>还没有自定义主题</Empty>}
    {draft && <div className="shade">
      <section className="dialog topic-dialog" role="dialog" aria-modal="true" aria-labelledby="topic-title">
        <h2 id="topic-title">{draft.id ? '编辑主题' : '新建主题'}</h2>
        <form onSubmit={event=>{
          event.preventDefault();
          void write(draft.id?'/topics/'+draft.id:'/topics', {
            name:draft.name, promptIds:draft.promptIds, revision:draft.revision,
          }, draft.id?'PATCH':'POST');
        }}>
          <label>主题名称<input autoFocus required maxLength={80} value={draft.name} onChange={event=>setDraft({...draft,name:event.target.value})}/></label>
          <label>搜索题目<input value={filter} onChange={event=>setFilter(event.target.value)} placeholder="题号、关键词或原细分类别"/></label>
          <div className="row">
            <span>已选 {draft.promptIds.length} 题</span>
            <button type="button" disabled={!visible.length} onClick={()=>
              setDraft({...draft,promptIds:[...new Set([...draft.promptIds,...visible.map(question=>question.id)])]})
            }>选中筛选结果</button>
            <button type="button" disabled={!visible.length} onClick={()=>{
              const visibleIds = new Set(visible.map(question=>question.id));
              setDraft({...draft,promptIds:draft.promptIds.filter(id=>!visibleIds.has(id))});
            }}>取消选中筛选结果</button>
          </div>
          <div className="topic-questions">
            {visible.map(question=><label className="check" key={question.id}>
              <input type="checkbox" checked={draft.promptIds.includes(question.id)} onChange={()=>toggle(question.id)}/>
              <span>{question.id} · {question.prompt}<small>{question.market} · {question.category}</small></span>
            </label>)}
            {archived.map(id=><label className="check" key={id}>
              <input type="checkbox" checked onChange={()=>toggle(id)}/>{id}（已归档）
            </label>)}
          </div>
          {error && <p className="error">{error}</p>}
          <div className="actions"><button type="button" disabled={busy} onClick={()=>setDraft(undefined)}>取消</button>
            <button className="primary" type="submit" disabled={busy||!draft.name.trim()}>保存主题</button>
          </div>
        </form>
      </section>
    </div>}
  </Panel></div>;
}
