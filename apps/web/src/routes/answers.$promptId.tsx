import { createFileRoute } from '@tanstack/react-router';
import { Answers } from '../views';
import { z } from 'zod';
export const Route=createFileRoute('/answers/$promptId')({
  validateSearch:z.object({day:z.string().optional(),run:z.string().optional(),config:z.string().optional(),bank:z.string().optional()}).parse,component:Answers
});
