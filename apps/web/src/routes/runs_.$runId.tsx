import { createFileRoute } from '@tanstack/react-router';
import { RunDetail } from '../views';
export const Route=createFileRoute('/runs_/$runId')({component:RunDetail});
