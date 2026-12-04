'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { Download, Lock, Plus, Printer, Ticket, Trash2 } from 'lucide-react';
import {
  CONDITION_RATINGS,
  MAINTENANCE_CATEGORIES,
  MAINTENANCE_URGENCIES,
  LEGACY_URGENCY_MAP,
  RISK_LEVELS,
  type RiskLevel,
  type AssessmentFinding,
  type ConditionRating,
  type MaintenanceCategory,
  type MaintenanceUrgency,
} from '@r13/shared';
import { useAssessment, useAssessmentActions, usePropertyBuilding } from '@/features/property/api';
import { ConditionBadge, money } from '@/components/property/property-ui';
import { MaintenanceStatusBadge, RiskBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { DescriptionList, Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { Alert, EmptyState, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { ApiError } from '@/lib/api-client';
import { downloadCsv } from '@/lib/export';
import { m } from '@/lib/i18n';
import { floorLabel, formatDate, formatDateTime } from '@/lib/utils';

const emptyFinding = { roomId: '', category: 'other', rating: 'fair', risk: 'medium', description: '', recommendedAction: '', estimatedCost: '' };

export default function AssessmentPage() {
  const { id } = useParams<{ id: string }>();
  const assessment = useAssessment(id);
  const a = assessment.data;
  const building = usePropertyBuilding(a?.building.id);
  const actions = useAssessmentActions(id);
  const toast = useToast();
  const [findingForm, setFindingForm] = useState<typeof emptyFinding | null>(null);
  const [ticketFor, setTicketFor] = useState<AssessmentFinding | null>(null);
  const [ticketRoom, setTicketRoom] = useState('');
  const [ticketUrgency, setTicketUrgency] = useState<MaintenanceUrgency>('normal');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const rooms = building.data?.floors.flatMap((f) => f.rooms.map((r) => ({ ...r, level: f.level }))) ?? [];

  const onError = (err: unknown) => {
    if (err instanceof ApiError) setErrors(err.fieldErrors);
    toast({ title: 'Action impossible', description: err instanceof Error ? err.message : undefined, tone: 'error' });
  };

  if (assessment.isLoading) return <LoadingBlock />;
  if (assessment.error || !a) return <ErrorState error={assessment.error} onRetry={() => assessment.refetch()} />;
  const editable = a.canEdit && a.status === 'draft';

  function exportFindings() {
    downloadCsv(
      `etat-des-lieux-${a!.building.code}-${a!.year}.csv`,
      ['Salle', 'Niveau', 'Catégorie', 'État', 'Risque', 'Constat', 'Action recommandée', 'Coût estimé (DZD)', 'Ticket'],
      a!.findings.map((f) => [
        f.room?.code ?? '',
        f.floorLevel === null ? '' : floorLabel(f.floorLevel),
        m.category[f.category],
        m.conditionRating[f.rating],
        m.risk[f.risk],
        f.description,
        f.recommendedAction ?? '',
        f.estimatedCost,
        f.ticket?.ticketNumber ?? '',
      ]),
    );
  }

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Patrimoine', href: '/property' },
          { label: a.building.name, href: `/property/buildings/${a.building.id}` },
          { label: `État des lieux ${a.year}` },
        ]}
        title={`État des lieux ${a.year} — ${a.building.name}`}
        meta={
          <>
            <ConditionBadge rating={a.overallRating} />
            <span className="text-xs text-muted">{a.status === 'completed' ? `Clôturé le ${formatDateTime(a.completedAt!)}` : 'Brouillon'}</span>
          </>
        }
        actions={
          <>
            <Button icon={<Download className="size-4" />} onClick={exportFindings}>
              CSV
            </Button>
            <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>
              Imprimer le rapport
            </Button>
            {editable && (
              <Button
                variant="primary"
                icon={<Lock className="size-4" />}
                loading={actions.complete.isPending}
                onClick={() => {
                  if (window.confirm('Clôturer cet état des lieux ? Il ne pourra plus être modifié (les tickets restent possibles).')) {
                    actions.complete.mutate(undefined, { onSuccess: () => toast({ title: 'État des lieux clôturé', tone: 'success' }), onError });
                  }
                }}
              >
                Clôturer
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Panel
          title={`Constats (${a.findings.length})`}
          description="Triés par niveau de risque"
          actions={editable && <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => { setErrors({}); setFindingForm({ ...emptyFinding }); }}>Ajouter un constat</Button>}
          flush
        >
          {a.findings.length ? (
            <ul className="divide-y divide-line">
              {a.findings.map((f) => (
                <li key={f.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <RiskBadge risk={f.risk} />
                    <ConditionBadge rating={f.rating} />
                    <span className="text-xs text-muted">
                      {m.category[f.category]}
                      {f.room ? ` · ${f.room.code}` : ''}
                      {f.floorLevel !== null ? ` · ${floorLabel(f.floorLevel)}` : ''}
                    </span>
                    {f.estimatedCost !== null && <span className="ms-auto text-xs text-ink-2 tabular">{money(f.estimatedCost)}</span>}
                  </div>
                  <p className="mt-1.5 text-sm text-ink">{f.description}</p>
                  {f.recommendedAction && <p className="mt-1 text-[13px] text-ink-2">→ {f.recommendedAction}</p>}
                  <div className="mt-2 flex flex-wrap items-center gap-2 print:hidden">
                    {f.ticket ? (
                      <Link href={`/maintenance/${f.ticket.id}`} className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-700 hover:underline">
                        <Ticket className="size-3.5" /> {f.ticket.ticketNumber}
                        <MaintenanceStatusBadge status={f.ticket.status} />
                      </Link>
                    ) : (
                      a.canEdit && (
                        <Button
                          size="sm"
                          variant="subtle"
                          icon={<Ticket className="size-3.5" />}
                          onClick={() => {
                            setTicketFor(f);
                            setTicketRoom(f.room?.id ?? '');
                            setTicketUrgency(LEGACY_URGENCY_MAP[f.risk]);
                          }}
                        >
                          Créer un ticket
                        </Button>
                      )
                    )}
                    {editable && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label="Supprimer le constat"
                        onClick={() => window.confirm('Supprimer ce constat ?') && actions.removeFinding.mutate(f.id, { onError })}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Aucun constat" description={editable ? 'Ajoutez les constats relevés pendant l’inspection.' : undefined} />
          )}
        </Panel>

        <div className="space-y-6">
          <Panel title="Inspection">
            <DescriptionList
              className="grid-cols-1 sm:grid-cols-1"
              items={[
                { label: 'Date', value: formatDate(`${a.inspectionDate}T12:00`, 'd MMMM yyyy') },
                { label: 'Inspecteur responsable', value: a.inspectorName },
                { label: 'Saisi par', value: a.createdBy ? `${a.createdBy.firstName} ${a.createdBy.lastName}` : '—' },
                { label: 'Coût estimé des actions', value: a.estimatedCost ? money(a.estimatedCost) : '—' },
                { label: 'Tickets ouverts depuis les constats', value: `${a.linkedTicketCount} / ${a.findingCount}` },
              ]}
            />
            {a.summary && <p className="mt-3 border-t border-line pt-3 text-[13px] text-ink-2">{a.summary}</p>}
          </Panel>
          {a.previous && (
            <Panel title="Comparaison">
              <p className="flex items-center gap-2 text-sm text-ink-2">
                {a.previous.year} : <ConditionBadge rating={a.previous.overallRating} /> → {a.year} : <ConditionBadge rating={a.overallRating} />
              </p>
              <Link href={`/property/assessments/${a.previous.id}`} className="mt-2 inline-block text-xs font-medium text-brand-600 hover:underline">
                Voir l’état des lieux {a.previous.year}
              </Link>
            </Panel>
          )}
          {!a.canEdit && <Alert tone="info">Consultation seule : ce bâtiment est hors de votre périmètre de gestion.</Alert>}
        </div>
      </div>

      <Dialog open={!!findingForm} onClose={() => setFindingForm(null)} title="Nouveau constat" size="md">
        {findingForm && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              actions.addFinding.mutate(
                {
                  roomId: findingForm.roomId || null,
                  category: findingForm.category as MaintenanceCategory,
                  rating: findingForm.rating as ConditionRating,
                  risk: findingForm.risk as RiskLevel,
                  description: findingForm.description,
                  recommendedAction: findingForm.recommendedAction || null,
                  estimatedCost: findingForm.estimatedCost ? Number(findingForm.estimatedCost) : null,
                },
                { onSuccess: () => setFindingForm(null), onError },
              );
            }}
          >
            <Field label="Salle concernée">
              {(p) => (
                <Select {...p} value={findingForm.roomId} onChange={(e) => setFindingForm({ ...findingForm, roomId: e.target.value })}>
                  <option value="">Parties communes / bâtiment</option>
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code} — {r.name} ({floorLabel(r.level)})
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Catégorie">
                {(p) => (
                  <Select {...p} value={findingForm.category} onChange={(e) => setFindingForm({ ...findingForm, category: e.target.value })}>
                    {MAINTENANCE_CATEGORIES.map((c) => <option key={c} value={c}>{m.category[c]}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="État">
                {(p) => (
                  <Select {...p} value={findingForm.rating} onChange={(e) => setFindingForm({ ...findingForm, rating: e.target.value })}>
                    {CONDITION_RATINGS.map((c) => <option key={c} value={c}>{m.conditionRating[c]}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="Risque">
                {(p) => (
                  <Select {...p} value={findingForm.risk} onChange={(e) => setFindingForm({ ...findingForm, risk: e.target.value })}>
                    {RISK_LEVELS.map((c) => <option key={c} value={c}>{m.risk[c]}</option>)}
                  </Select>
                )}
              </Field>
            </div>
            <Field label="Constat" required error={errors.description}>
              {(p) => <Textarea {...p} rows={3} value={findingForm.description} onChange={(e) => setFindingForm({ ...findingForm, description: e.target.value })} />}
            </Field>
            <Field label="Action recommandée">
              {(p) => <Textarea {...p} rows={2} value={findingForm.recommendedAction} onChange={(e) => setFindingForm({ ...findingForm, recommendedAction: e.target.value })} />}
            </Field>
            <Field label="Coût estimé (DZD)" error={errors.estimatedCost}>
              {(p) => <Input {...p} type="number" min={0} value={findingForm.estimatedCost} onChange={(e) => setFindingForm({ ...findingForm, estimatedCost: e.target.value })} />}
            </Field>
            <div className="flex justify-end">
              <Button type="submit" variant="primary" loading={actions.addFinding.isPending} disabled={findingForm.description.trim().length < 3}>
                Ajouter
              </Button>
            </div>
          </form>
        )}
      </Dialog>

      <Dialog open={!!ticketFor} onClose={() => setTicketFor(null)} title="Créer un ticket de maintenance" size="sm">
        {ticketFor && (
          <div className="space-y-3">
            <p className="text-sm text-ink-2">Le ticket suit le circuit de maintenance habituel (qualification, planification, intervention, réception).</p>
            <Field label="Salle">
              {(p) => (
                <Select {...p} value={ticketRoom} onChange={(e) => setTicketRoom(e.target.value)}>
                  <option value="">Choisir…</option>
                  {rooms.map((r) => <option key={r.id} value={r.id}>{r.code} — {r.name}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Urgence">
              {(p) => (
                <Select {...p} value={ticketUrgency} onChange={(e) => setTicketUrgency(e.target.value as MaintenanceUrgency)}>
                  {MAINTENANCE_URGENCIES.map((u) => <option key={u} value={u}>{m.urgency[u]}</option>)}
                </Select>
              )}
            </Field>
            <div className="flex justify-end">
              <Button
                variant="primary"
                disabled={!ticketRoom}
                loading={actions.createTicket.isPending}
                onClick={() =>
                  actions.createTicket.mutate(
                    { findingId: ticketFor.id, roomId: ticketRoom, urgency: ticketUrgency },
                    { onSuccess: () => { toast({ title: 'Ticket créé', tone: 'success' }); setTicketFor(null); }, onError },
                  )
                }
              >
                Créer le ticket
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </>
  );
}
