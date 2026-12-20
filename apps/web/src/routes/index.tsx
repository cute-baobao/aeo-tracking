import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { promptDimensionSchema } from '@aeo/contracts';
import { Overview } from '../views';
export const Route=createFileRoute('/')({
  validateSearch:z.object({from:z.string().optional(),to:z.string().optional(),day:z.string().optional(),baseline:z.string().optional(),metric:z.enum(['mention','coverage','citation','recommendation','rank']).default('mention'),market:z.string().optional(),category:z.string().optional(),type:z.string().optional(),groupBy:promptDimensionSchema.optional(),topic:z.string().uuid().optional(),config:z.string().optional(),common:z.boolean().default(true),brand:z.string().optional(),bank:z.string().optional(),bankDay:z.string().optional(),lines:z.string().optional(),sort:z.enum(['id','rise','fall','gap']).default('id')}).parse,
  component:Overview,
});
