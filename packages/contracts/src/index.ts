import { z } from 'zod';
export const questionSchema = z.object({
  id: z.string().regex(/^p\d{1,9}$/), prompt: z.string().trim().min(1).max(2000),
  market: z.string().trim().min(1).max(200), category: z.string().trim().min(1).max(200),
  type: z.string().max(200).default('discovery'), words: z.string().default(''), previous_id: z.string().default(''),
});
export type Question = z.infer<typeof questionSchema>;
export const bankSchema = z.array(questionSchema).max(2000).superRefine((rows, ctx) => {
  const ids = new Set<string>(), texts = new Set<string>();
  for (const q of rows) {
    const text = q.prompt.toLowerCase();
    if (ids.has(q.id) || texts.has(text) || text.includes('hynote'))
      ctx.addIssue({ code: 'custom', message: q.id + ' 编号或原文重复，或发现题包含 HyNote' });
    ids.add(q.id); texts.add(text);
  }
});
export const brandSchema = z.object({name:z.string(), domain:z.string(), aliases:z.array(z.string()).default([])});
export type Brand = z.infer<typeof brandSchema>;
export const settings = {model:'gpt-6-luna', store:false as const, reasoning:{effort:'medium' as const},
  tools:[{type:'web_search' as const, external_web_access:false, user_location:{type:'approximate' as const,country:'US'}}],
  tool_choice:'auto' as const, include:['web_search_call.action.sources' as const]};
export const keySchema = z.string().min(1).max(512).regex(/^[\x21-\x7e]+$/);
export const defaultConcurrency = 3;
export const maxConcurrency = 10;
const collectionSchema = z.object({
  key:keySchema, one:z.boolean().optional(),
  concurrency:z.number().int().min(1).max(maxConcurrency).default(defaultConcurrency),
});
export const newRunSchema = collectionSchema.extend({version:z.string()});
export const resumeSchema = collectionSchema.extend({retry:z.array(z.string()).default([])});
export const analysisSchema = z.object({key:keySchema, samples:z.array(z.object({runId:z.string(),key:z.string()})).min(1).max(2000)});
export type Source = {url:string; title:string};
export type Evidence = {text:string; citations:Source[]; sources:Source[]; model:string|null; usage:Record<string,number>|null; requestId:string|null};
export type AnalysisResult = Record<string,{recommendation:'yes'|'no'|'unclear';rank:number|null;evidence:string}>;
export type Sample = {key:string;q:string;round:number;status:string;brands:string[];cite:string[];usage:Record<string,number>|null;model:string|null;searches:number;ai?:AnalysisResult};
export type Run = {id:string;started:string;date:string;config:string;bank:string;questions:Question[];catalog:Brand[];samples:Sample[];total:number;complete:boolean;models:string[]};
export const promptDimensions = ['category', 'market', 'type'] as const;
export const promptDimensionSchema = z.enum(promptDimensions);
export type PromptDimension = z.infer<typeof promptDimensionSchema>;
export type PromptGroup = {
  value: string;
  questionIds: string[];
  sampleCount: number;
  plannedCount: number;
  stats: number[][][];
};
export type Topic = { id: string; name: string; promptIds: string[]; revision: number };
export const topicInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  promptIds: z.array(questionSchema.shape.id).max(2000).transform(ids => [...new Set(ids)]),
});
export type TopicMention = { mentions: number; answers: number };
export type TopicReport = {
  topic: Topic;
  days: (TopicMention & { date: string })[];
  total: TopicMention;
};
export type Job = {id:string;kind:string;runId:string|null;status:string;done:number;total:number;blocked:number;concurrency:number;message:string;pause:boolean};
export const errorCodes = ['VALIDATION','CONFLICT','NOT_FOUND','FORBIDDEN','INTERNAL'] as const;
export type DashboardGroup={date:string;bank:string;banks:string[];runIds:string[];questions:Question[];stats:number[][][];coverage:{hit:number;total:number}[];sampleCount:number;analyzedCount:number;samples?:{key:string;q:string;runId:string;brands:string[];cite:string[]}[];comparableAI?:boolean;promptGroups?:PromptGroup[]};
export type DashboardReport={configs:string[];config:string|undefined;names:string[];groups:DashboardGroup[];summary:number[][][];facets:{markets:string[];categories:string[];types:string[]};comparableAI:boolean;promptPlan?:PromptGroup[]};
