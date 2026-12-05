'use client';

import type { ConditionRating, ContractState, PreventiveTaskState } from '@r13/shared';
import { Badge, type Tone } from '@/components/ui/badge';
import { useI18n } from '@/providers/i18n-provider';
import { formatMoney } from '@/lib/utils';

const RATING_TONE: Record<ConditionRating, Tone> = { good: 'success', fair: 'warning', poor: 'danger', critical: 'danger' };

export function ConditionBadge({ rating }: { rating: ConditionRating }) {
  const { m } = useI18n();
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
  expired: 'danger',
  suspended: 'warning',
  terminated: 'neutral',
};

export function ContractStateBadge({ state }: { state: ContractState }) {
  const { m } = useI18n();
  return (
    <Badge tone={CONTRACT_TONE[state]} dot>
      {m.contractState[state]}
    </Badge>
  );
}

const TASK_TONE: Record<PreventiveTaskState, Tone> = { planned: 'brand', overdue: 'danger', done: 'success', skipped: 'neutral', cancelled: 'neutral' };

export function TaskStateBadge({ state }: { state: PreventiveTaskState }) {
  const { m } = useI18n();
  return (
    <Badge tone={TASK_TONE[state]} dot>
      {m.taskState[state]}
    </Badge>
  );
}

/** Currency formatter that follows the active locale (fr/en/ar). */
export const money = (v: number) => formatMoney(v);
