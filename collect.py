"""Collect independent OpenAI Responses API samples. No third-party packages."""
import argparse, csv, fcntl, getpass, hashlib, json, os, random, re, sys, time
from datetime import datetime, timezone
from pathlib import Path
from urllib import request, error

HERE = Path(__file__).resolve().parent
URL = 'https://api.openai.com/v1/responses'
ENGINE = 'gpt-6-luna'
SETTINGS = dict(model=ENGINE, store=False, reasoning={'effort':'medium'},
                tools=[dict(type='web_search', external_web_access=False,
                            user_location=dict(type='approximate',country='US'))],
                tool_choice='auto', include=['web_search_call.action.sources'])
def now():
    return datetime.now(timezone.utc).isoformat()

def questions():
    rows = []
    for line in (HERE/'prompts-v2.md').read_text(encoding='utf8').splitlines():
        cols = [s.strip() for s in line.strip('|').split('|')]
        if not re.fullmatch('[pb][0-9]{2}',cols[0]): continue
        if cols[0].startswith('b'): raise ValueError('V2 不含品牌题')
        rows.append(dict(zip(('id','prompt','type','words','market','category','previous_id'), cols)))
    expected = ['p%02d'%i for i in range(1,51)]
    categories=[q.get('category') for q in rows]
    if not all(categories) or any(categories.count(c)>5 for c in set(categories)):
        raise ValueError('分类缺失或超过 5 题')
    if [q['id'] for q in rows]!=expected or len({q['prompt'] for q in rows})!=len(rows):
        raise ValueError('题库编号缺失或问题重复')
    if any('hynote' in q['prompt'].lower() for q in rows[:50]): raise ValueError('发现题含品牌')
    return rows

def plan(rows):
    jobs=[]
    for s in range(1,4):
        batch=rows.copy()
        random.Random(1870+s).shuffle(batch)
        jobs.extend((s,q) for q in batch)
    return jobs

def dump(path,data):
    tmp=path.with_suffix(path.suffix+'.tmp')
    tmp.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
    tmp.replace(path)

def parse(resp):
    texts=[]; citations=[]; searches=[]
    for o in resp.get('output',[]):
        if o['type']=='web_search_call': searches.append(o)
        if o['type']!='message' or o.get('role')!='assistant': continue
        for part in o.get('content',[]):
            if part['type']=='output_text':
                texts.append(part['text'])
                citations.extend(a for a in part.get('annotations',[]) if a['type']=='url_citation')
    return '\n\n'.join(texts).strip(),citations,searches

class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None

def query(key,body):
    req=request.Request(URL,data=json.dumps(body).encode(),headers={
        'Authorization':'Bearer '+key,'Content-Type':'application/json'})
    with request.build_opener(NoRedirect).open(req,timeout=240) as res:
        return json.load(res),res.headers.get('x-request-id')

def secret():
    if not sys.stdin.isatty(): raise SystemExit('请在交互终端执行，密钥只通过隐藏输入读取')
    k=getpass.getpass('OpenAI API Key（输入隐藏，仅本次使用）: ').strip()
    if not k or any(c.isspace() for c in k) or not k.isascii(): raise SystemExit('请在交互终端输入有效 Key')
    return k

def collect(base,rows,limit=None,retry=False,send=query,readkey=secret):
    jobs=plan(rows)
    base.mkdir(exist_ok=True,parents=True)
    with (base/'.lock').open('a') as lock:
        return run_locked(lock,base,rows,jobs,limit,retry,send,readkey)

def run_locked(lock,base,rows,jobs,limit,retry,send,readkey):
    try: fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except BlockingIOError: raise SystemExit('同批次正在执行')
    spec=dict(endpoint=URL,settings=SETTINGS,questions=rows,samples=3)
    manifest=base/'manifest.json'
    if manifest.exists():
        if json.loads(manifest.read_text())!=spec: raise SystemExit('批次配置已变化，请改用新 --run 名称')
    else:
        dump(manifest,spec)
        (base/'prompts.md').write_bytes((HERE/'prompts-v2.md').read_bytes())
        (base/'brand.json').write_bytes((HERE/'brand.json').read_bytes())
    for name in ('raw','citations','attempts'): (base/name).mkdir(exist_ok=True)
    key=None; count=0; done=0; blocked=0; stop=False; ledger=[]
    for s,q in jobs:
        name=q['id']+'-s'+str(s)
        raw=base/'raw'/(name+'.json')
        note=base/'attempts'/(name+'.json')
        fresh=False
        if not raw.exists() and note.exists() and not retry:
            blocked+=1
        elif not raw.exists() and not stop and (limit is None or count<limit):
            if key is None: key=readkey()
            body=dict(SETTINGS,input=q['prompt'])
            attempt=dict(start=now(),id=q['id'],sample=s,status='pending')
            if note.exists():
                note.rename(note.with_name(name+'-'+str(time.time_ns())+'.json'))
            dump(note,attempt)
            count+=1
            print(f'请求 {name}  本次第 {count} 次',flush=True)
            try:
                resp,rid=send(key,body)
                text,_,_=parse(resp)
                if resp.get('status')!='completed' or not text:
                    dump(note,dict(attempt,status='incomplete',response=resp))
                    stop=True
                else:
                    dump(raw,dict(**attempt_meta(attempt),end=now(),request_id=rid,request=body,response=resp))
                    fresh=True
                    dump(note,dict(attempt,status='completed',end=now()))
            except error.HTTPError as e:
                try: code=json.load(e).get('error',{}).get('code')
                except Exception: code=None
                code=code if code in ('invalid_api_key','model_not_found','insufficient_quota','rate_limit_exceeded','unsupported_parameter','invalid_value') else 'api_error'
                dump(note,dict(attempt,status=e.code,code=code,end=now()))
                print('请求停止',e.code,code);stop=True
            except Exception as e:
                dump(note,dict(attempt,status='uncertain',error_type=type(e).__name__,end=now()))
                print('未确认请求结果，已停止',type(e).__name__);stop=True
            if stop: blocked+=1
        if raw.exists():
            record=json.loads(raw.read_text())
            resp=record['response']
            text,cites,searches=parse(resp)
            if not text or record['request']!=dict(SETTINGS,input=q['prompt']): raise ValueError(name)
            folder=base/('answers' if s==1 else 'answers-s'+str(s))/ENGINE
            folder.mkdir(exist_ok=True,parents=True)
            (folder/(q['id']+'.md')).write_text(text+'\n',encoding='utf8')
            dump(base/'citations'/(name+'.json'),dict(citations=cites,search_calls=searches))
            usage=resp.get('usage') or {}
            ledger.append([name,q['market'],record['end'],resp.get('model'),resp.get('id'),len(searches),
                           len(cites),usage.get('input_tokens'),usage.get('output_tokens'),hashlib.sha256(text.encode()).hexdigest()])
            done+=1
            if fresh:
                print(f'已保存 {done}/{len(jobs)}',flush=True)
    with (base/'index.csv').open('w',encoding='utf-8-sig') as f:
        w=csv.writer(f);w.writerow('sample market utc model response_id searches citations input_tokens output_tokens sha256'.split());w.writerows(ledger)
    print(f'{base}\n已完成 {done}/{len(jobs)}，需核对 {blocked}，本次调用 {count}')
    if blocked: print('查看 attempts 中的未完成请求，核对账单后可加 --retry 重试，可能重复计费。')
    return 1 if blocked else 0

def attempt_meta(attempt):
    return {k:v for k,v in attempt.items() if k!='status'}

if __name__=='__main__':
    os.umask(0o077)
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--run',default='luna-us-v2-01')
    p.add_argument('--limit',type=int,help='本次最多新增请求数')
    p.add_argument('--retry',action='store_true',help='重试上次未确认的请求，可能重复计费')
    p.add_argument('--dry-run',action='store_true')
    a=p.parse_args()
    if not re.fullmatch('[A-Za-z0-9][A-Za-z0-9_-]*',a.run) or (a.limit is not None and a.limit<0): p.error('参数无效')
    rows=questions()
    print(f'{ENGINE} | {len(rows)} 题 × 3 = {len(rows)*3} 次 | 美国搜索位置提示 | 仅索引缓存 | 模型自主搜索',flush=True)
    if not a.dry_run: sys.exit(collect(HERE/'runs'/a.run,rows,a.limit,a.retry))
