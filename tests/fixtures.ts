import type { Question,Brand,Run,Sample } from '../packages/contracts/src/index';
export const catalog:Brand[]=[{name:'HyNote',domain:'hynote.ai',aliases:[]},{name:'NotebookLM',domain:'notebooklm.google.com',aliases:['Notebook LM']}];
export const question=(i:number):Question=>({id:'p'+String(i).padStart(2,'0'),prompt:'Which tool helps with task '+i+'?',market:'study',category:'notes',type:'discovery',words:'',previous_id:''});
export function fixtureRun(date:string,hits:number,n=50,id=date):Run{
  const questions=Array.from({length:n},(_,i)=>question(i+1));
  const samples:Sample[]=questions.flatMap(q=>[1,2,3].map(round=>({key:q.id+'-s'+round,q:q.id,round,status:'completed',brands:[],cite:[],usage:null,model:'mock',searches:0})));
  samples.slice(0,hits).forEach(s=>s.brands=['HyNote']);
  return {id,date,started:date+'T00:00:00Z',config:'same',bank:'bank',questions,catalog,samples,total:n*3,complete:true,models:['mock']};
}
