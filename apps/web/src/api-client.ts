import { hc } from 'hono/client';
import type { AppType } from '@aeo/api';
export const rpc=hc<AppType>('/');
export async function request<T>(path:string,body?:unknown,token?:string,method='POST',operation?:string):Promise<T>{
  const res=await fetch('/api/v1'+path,body===undefined?{}:{method,headers:{'Content-Type':'application/json','X-AEO-Token':token||'',...(operation?{'Idempotency-Key':operation}:{})},body:JSON.stringify(body)});
  const data=await res.json();
  if(!res.ok)throw Error(data.error||'请求失败');
  return data as T;
}
export async function session(){
  const res=await rpc.api.v1.session.$get();
  if(!res.ok)throw Error('API 未启动，请检查 8742 端口');
  return res.json();
}
