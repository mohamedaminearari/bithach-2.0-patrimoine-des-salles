import type { ConditionRating, ContractState, PreventiveTaskState } from '@r13/shared';
import { Badge, type Tone } from '@/components/ui/badge';
import { m } from '@/lib/i18n';

const RATING_TONE: Record<ConditionRating, Tone> = { good: 'success', fair: 'warning', poor: 'orange', critical: 'danger' };

export function ConditionBadge({ rating }: { rating: ConditionRating }) {
  return (
    <Badge tone={RATING_TONE[rating]} dot>
      {m.conditionRating[rating]}
    </Badge>
  );
}

const CONTRACT_TONE: Record<ContractState, Tone> = {
  draft: 'neutral',
  upcoming: 'brand',
  active: 'success',
  expiring: 'warning',
  expired: 'neutral',
  suspended: 'orange',
  terminated: 'neutral',
};

export function ContractStateBadge({ state }: { state: ContractState }) {
  return (
    <Badge tone={CONTRACT_TONE[state]} dot>
      {m.contractState[state]}
    </Badge>
  );
}

const TASK_TONE: Record<PreventiveTaskState, Tone> = { planned: 'brand', overdue: 'danger', done: 'success', skipped: 'neutral', cancelled: 'neutral' };

export function TaskStateBadge({ state }: { state: PreventiveTaskState }) {
  return (
    <Badge tone={TASK_TONE[state]} dot>
      {m.taskState[state]}
    </Badge>
  );
}

export const money = (v: number) => new Intl.NumberFormat('fr-DZ', { style: 'currency', currency: 'DZD', maximumFractionDigits: 0 }).format(v);
