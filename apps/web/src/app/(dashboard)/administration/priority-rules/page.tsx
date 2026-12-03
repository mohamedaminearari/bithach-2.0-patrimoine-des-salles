'use client';

import { useEffect, useState } from 'react';
import { USER_ROLES, type PriorityRule, type UserRole } from '@r13/shared';
import { useAdminPriorityRules, useUpdatePriorityRules } from '@/hooks/use-admin';
import { can } from '@/features/auth/permissions';
import { useCurrentUser } from '@/providers/auth-provider';
import { AdminTabs } from '@/components/layout/admin-tabs';
import { RequireRole } from '@/components/layout/require-role';
import { BookingTypeTag } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { Alert, errorMessage, ErrorState } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { m } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export default function PriorityRulesPage() {
  const me = useCurrentUser();
  const rules = useAdminPriorityRules();
  const save = useUpdatePriorityRules();
  const toast = useToast();
  const [draft, setDraft] = useState<PriorityRule[]>([]);
  const [error, setError] = useState<string | null>(null);
  const editable = can.editPriorityRules(me);

  useEffect(() => {
    if (rules.data) setDraft(rules.data);
  }, [rules.data]);

  const patch = (i: number, p: Partial<PriorityRule>) => setDraft((cur) => cur.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const dirty = JSON.stringify(draft) !== JSON.stringify(rules.data ?? []);

  async function submit() {
    setError(null);
    try {
      await save.mutateAsync({
        rules: draft.map((r) => ({
          bookingType: r.bookingType,
          priority: r.priority,
          label: r.label,
          description: r.description,
          requiresApproval: r.requiresApproval,
          canTriggerArbitration: r.canTriggerArbitration,
          allowedRoles: r.allowedRoles,
          maxDurationMinutes: r.maxDurationMinutes,
          minNoticeMinutes: r.minNoticeMinutes,
        })),
      });
      toast({ title: 'Règles de priorité enregistrées', description: 'Appliquées immédiatement aux nouvelles demandes.', tone: 'success' });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <RequireRole allow={can.administrate}>
      <PageHeader
        title="Règles de priorité"
        description="Priorité 1 = la plus haute. Une demande strictement plus prioritaire qu’une réservation en place ouvre un arbitrage — elle ne l’écrase jamais."
        actions={
          editable && (
            <>
              <Button disabled={!dirty} onClick={() => rules.data && setDraft(rules.data)}>
                {m.common.reset}
              </Button>
              <Button variant="primary" disabled={!dirty} loading={save.isPending} onClick={submit}>
                {m.common.save}
              </Button>
            </>
          )
        }
      />
      <AdminTabs />
      {!editable && <div className="mb-4"><Alert tone="info">Consultation seule : seules les instances du rectorat modifient ces règles.</Alert></div>}
      {error && <div className="mb-4"><Alert tone="danger">{error}</Alert></div>}
      <Panel flush>
        {rules.error ? (
          <ErrorState error={rules.error} onRetry={() => rules.refetch()} />
        ) : rules.isLoading ? (
          <LoadingBlock />
        ) : (
          <Table>
            <THead>
              <tr>
                <TH>Type</TH>
                <TH className="w-24">Priorité</TH>
                <TH>Validation</TH>
                <TH>Arbitrage</TH>
                <TH className="w-28">Durée max. (min)</TH>
                <TH className="w-28">Préavis (min)</TH>
                <TH>Profils autorisés</TH>
              </tr>
            </THead>
            <tbody>
              {[...draft]
                .map((r, i) => ({ r, i }))
                .sort((a, b) => a.r.priority - b.r.priority)
                .map(({ r, i }) => (
                  <TR key={r.bookingType}>
                    <TD>
                      <BookingTypeTag type={r.bookingType} />
                      <p className="mt-0.5 max-w-56 text-xs text-muted">{r.description}</p>
                    </TD>
                    <TD>
                      <Input type="number" min={1} max={99} value={r.priority} disabled={!editable} onChange={(e) => patch(i, { priority: Number(e.target.value) })} aria-label={`Priorité ${r.label}`} />
                    </TD>
                    <TD>
                      <input type="checkbox" className="size-4 accent-brand-600" checked={r.requiresApproval} disabled={!editable} onChange={(e) => patch(i, { requiresApproval: e.target.checked })} aria-label="Validation requise" />
                    </TD>
                    <TD>
                      <input type="checkbox" className="size-4 accent-brand-600" checked={r.canTriggerArbitration} disabled={!editable} onChange={(e) => patch(i, { canTriggerArbitration: e.target.checked })} aria-label="Peut déclencher un arbitrage" />
                    </TD>
                    <TD>
                      <Input type="number" min={15} step={15} value={r.maxDurationMinutes} disabled={!editable} onChange={(e) => patch(i, { maxDurationMinutes: Number(e.target.value) })} aria-label="Durée maximale" />
                    </TD>
                    <TD>
                      <Input type="number" min={0} step={15} value={r.minNoticeMinutes} disabled={!editable} onChange={(e) => patch(i, { minNoticeMinutes: Number(e.target.value) })} aria-label="Préavis minimal" />
                    </TD>
                    <TD>
                      <div className="flex max-w-md flex-wrap gap-1">
                        {USER_ROLES.map((role: UserRole) => {
                          const on = r.allowedRoles.includes(role);
                          return (
                            <button
                              key={role}
                              type="button"
                              disabled={!editable}
                              aria-pressed={on}
                              onClick={() => patch(i, { allowedRoles: on ? r.allowedRoles.filter((x) => x !== role) : [...r.allowedRoles, role] })}
                              className={cn(
                                'rounded-full border px-2 py-0.5 text-[11px] transition-colors disabled:cursor-default',
                                on ? 'border-brand-200 bg-brand-50 text-brand-700' : 'border-line text-faint',
                              )}
                            >
                              {m.roles[role]}
                            </button>
                          );
                        })}
                      </div>
                    </TD>
                  </TR>
                ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </RequireRole>
  );
}
