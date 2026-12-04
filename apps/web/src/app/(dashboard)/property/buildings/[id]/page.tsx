'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ClipboardPlus, ExternalLink, FileText, MapPinned, PenLine, Trash2, TriangleAlert, Upload, Wrench } from 'lucide-react';
import { CONDITION_RATINGS, PROPERTY_DOCUMENT_KINDS, type ConditionRating, type PropertyDocumentKind, type PropertyFloor } from '@r13/shared';
import { documentUrl, useBuildingActions, useCampuses, usePropertyBuilding } from '@/features/property/api';
import { useCurrentUser } from '@/providers/auth-provider';
import { can } from '@/features/auth/permissions';
import { OpeningHoursPanel } from '@/components/v2/opening-hours';
import { ConditionBadge, ContractStateBadge } from '@/components/property/property-ui';
import { EquipmentIcons } from '@/components/rooms/equipment';
import { Badge, RoomStatusBadge } from '@/components/ui/badge';
import { Button, ButtonLink } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { DescriptionList, Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { ApiError } from '@/lib/api-client';
import { m } from '@/lib/i18n';
import { floorLabel, formatBytes, formatDate } from '@/lib/utils';

type DialogKind = 'edit' | 'upload' | 'assessment' | { floor: PropertyFloor } | null;

export default function PropertyBuildingPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const user = useCurrentUser();
  const detail = usePropertyBuilding(id);
  const campuses = useCampuses();
  const actions = useBuildingActions(id);
  const toast = useToast();
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [illustrative, setIllustrative] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const fileRef = useRef<HTMLInputElement>(null);

  const d = detail.data;
  const open = (kind: DialogKind, initial: Record<string, string> = {}) => {
    setErrors({});
    setForm(initial);
    setIllustrative(true);
    setDialog(kind);
  };
  const set = (k: string) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const onError = (err: unknown) => {
    if (err instanceof ApiError) setErrors(err.fieldErrors);
    toast({ title: 'Enregistrement impossible', description: err instanceof Error ? err.message : undefined, tone: 'error' });
  };

  if (detail.isLoading) return <LoadingBlock />;
  if (detail.error || !d) return <ErrorState error={detail.error} onRetry={() => detail.refetch()} />;
  const b = d.building;

  async function openDocument(docId: string) {
    try {
      window.open(await documentUrl(docId), '_blank', 'noopener');
    } catch (err) {
      onError(err);
    }
  }

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Patrimoine', href: '/property' },
          ...(b.campus ? [{ label: b.campus.name, href: '/property' }] : []),
          { label: b.code },
        ]}
        title={b.name}
        meta={
          <>
            <Badge>{b.code}</Badge>
            {b.campus ? <span className="text-xs text-muted">{b.campus.universityName} · {b.campus.name}</span> : <Badge tone="warning">Non rattaché à un campus</Badge>}
          </>
        }
        actions={
          <>
            <ButtonLink href={`/campus?building=${b.id}`} icon={<MapPinned className="size-4" />}>
              Sur le plan
            </ButtonLink>
            {d.canManage && (
              <>
                <Button
                  icon={<PenLine className="size-4" />}
                  onClick={() =>
                    open('edit', {
                      name: b.name,
                      campusId: b.campus?.id ?? '',
                      address: b.address ?? '',
                      description: b.description ?? '',
                      floors: String(b.floors),
                      constructionYear: b.constructionYear ? String(b.constructionYear) : '',
                      grossAreaM2: b.grossAreaM2 ? String(b.grossAreaM2) : '',
                    })
                  }
                >
                  Modifier
                </Button>
                <Button
                  variant="primary"
                  icon={<ClipboardPlus className="size-4" />}
                  onClick={() => {
                    const year = new Date().getFullYear();
                    open('assessment', { year: String(year), inspectionDate: new Date().toISOString().slice(0, 10), inspectorName: `${user.firstName} ${user.lastName}`, overallRating: 'good' });
                  }}
                >
                  État des lieux
                </Button>
              </>
            )}
          </>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          <h2 className="text-sm font-semibold text-ink">Niveaux et inventaire des salles</h2>
          {d.floors.map((f) => (
            <Panel
              key={f.level}
              title={
                <span className="flex flex-wrap items-center gap-2">
                  {f.label ?? floorLabel(f.level)}
                  {f.label && <span className="text-xs font-normal text-muted">({floorLabel(f.level)})</span>}
                </span>
              }
              description={[`${f.rooms.length} salle(s)`, `${f.totalCapacity} places`, f.areaM2 ? `${f.areaM2} m²` : null, f.documentCount ? `${f.documentCount} plan(s)` : null].filter(Boolean).join(' · ')}
              actions={
                d.canManage && (
                  <Button size="sm" variant="ghost" icon={<PenLine className="size-3.5" />} onClick={() => open({ floor: f }, { label: f.label ?? '', areaM2: f.areaM2 ? String(f.areaM2) : '', notes: f.notes ?? '' })}>
                    Niveau
                  </Button>
                )
              }
              flush
            >
              {f.notes && <p className="border-b border-line px-4 py-2 text-xs text-ink-2">{f.notes}</p>}
              {f.rooms.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <tbody className="divide-y divide-line">
                      {f.rooms.map((r) => (
                        <tr key={r.id} className="hover:bg-subtle/50">
                          <td className="px-4 py-2">
                            <Link href={`/rooms/${r.id}`} className="font-medium text-ink hover:text-brand-700">
                              {r.code}
                            </Link>
                            <div className="text-xs text-muted">{r.name}</div>
                          </td>
                          <td className="px-4 py-2 text-xs text-ink-2">{m.roomType[r.type]}</td>
                          <td className="px-4 py-2 text-end text-xs text-ink-2 tabular">
                            {r.capacity} pl.{r.areaM2 ? ` · ${r.areaM2} m²` : ''}
                          </td>
                          <td className="hidden px-4 py-2 md:table-cell">
                            <EquipmentIcons codes={r.equipment} />
                          </td>
                          <td className="px-4 py-2 text-end">
                            <div className="inline-flex items-center gap-1.5">
                              {r.openTickets > 0 && (
                                <Badge tone="orange">
                                  <Wrench className="size-3" /> {r.openTickets}
                                </Badge>
                              )}
                              <RoomStatusBadge status={r.status} />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="px-4 py-3 text-xs text-muted">Aucune salle répertoriée à ce niveau.</p>
              )}
            </Panel>
          ))}
        </div>

        <div className="space-y-6">
          <Panel title="Fiche du bâtiment">
            <DescriptionList
              className="grid-cols-2 sm:grid-cols-2"
              items={[
                { label: 'Propriétaire (RG-01)', value: b.facultyName ?? 'Rectorat — bâtiment central' },
                { label: 'Niveaux déclarés', value: b.floors },
                { label: 'Année de construction', value: b.constructionYear ?? '—' },
                { label: 'Surface brute', value: b.grossAreaM2 ? `${b.grossAreaM2.toLocaleString('fr-FR')} m²` : '—' },
                { label: 'Salles', value: `${b.roomCount} (${b.totalCapacity} places)` },
                { label: 'Tickets ouverts', value: d.openTickets ? <Link className="text-brand-700 hover:underline" href="/maintenance">{d.openTickets}</Link> : '0' },
              ]}
            />
            {b.address && <p className="mt-3 text-xs text-muted">{b.address}</p>}
            {b.description && <p className="mt-2 text-[13px] text-ink-2">{b.description}</p>}
          </Panel>

          <OpeningHoursPanel buildingId={b.id} editable={can.manageRooms(user) && (user.role === 'rectorate' || user.facultyId === b.facultyId)} />

          {d.canViewDocuments && (
            <Panel
              title="Plans et documents"
              actions={d.canManage && <Button size="sm" icon={<Upload className="size-3.5" />} onClick={() => open('upload', { kind: 'floor_plan', floorLevel: '' })}>Ajouter</Button>}
              flush
            >
              {d.documents.length ? (
                <ul className="divide-y divide-line">
                  {d.documents.map((doc) => (
                    <li key={doc.id} className="flex items-start gap-3 px-4 py-2.5">
                      <FileText className="mt-0.5 size-4 shrink-0 text-muted" />
                      <div className="min-w-0 flex-1">
                        <button type="button" onClick={() => openDocument(doc.id)} className="flex items-center gap-1 text-start text-[13px] font-medium text-ink hover:text-brand-700">
                          {doc.title} <ExternalLink className="size-3" />
                        </button>
                        <p className="text-[11px] text-muted">
                          {m.documentKind[doc.kind]}
                          {doc.floorLevel !== null && ` · ${floorLabel(doc.floorLevel)}`} · {formatBytes(doc.sizeBytes)} · {formatDate(doc.createdAt, 'd MMM yyyy')}
                        </p>
                        {doc.isIllustrative && (
                          <Badge tone="warning" className="mt-1">
                            <TriangleAlert className="size-3" /> Illustratif — non officiel
                          </Badge>
                        )}
                      </div>
                      {d.canManage && (
                        <button
                          type="button"
                          aria-label={`Supprimer ${doc.title}`}
                          className="rounded p-1 text-faint hover:bg-subtle hover:text-danger-600"
                          onClick={() => {
                            if (window.confirm(`Supprimer « ${doc.title} » ?`)) actions.removeDocument.mutate(doc.id, { onSuccess: () => toast({ title: 'Document supprimé', tone: 'success' }), onError });
                          }}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title="Aucun plan" description="Plans de bâtiment, plans d’étage et documents techniques." className="py-8" />
              )}
            </Panel>
          )}

          {d.assessments.length > 0 || d.canManage ? (
            <Panel title="États des lieux annuels" flush>
              {d.assessments.length ? (
                <ul className="divide-y divide-line">
                  {d.assessments.map((a) => (
                    <li key={a.id}>
                      <Link href={`/property/assessments/${a.id}`} className="flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-subtle/60">
                        <div>
                          <p className="text-[13px] font-medium text-ink">
                            {a.year} {a.status === 'draft' && <span className="text-xs font-normal text-warning-700">· brouillon</span>}
                          </p>
                          <p className="text-[11px] text-muted">
                            {a.findingCount} constat(s){a.highRiskFindingCount ? `, dont ${a.highRiskFindingCount} à risque élevé` : ''} · {a.linkedTicketCount} ticket(s)
                          </p>
                        </div>
                        <ConditionBadge rating={a.overallRating} />
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title="Aucun état des lieux" className="py-8" />
              )}
            </Panel>
          ) : null}

          {d.contracts.length > 0 && (
            <Panel title="Contrats de maintenance" flush>
              <ul className="divide-y divide-line">
                {d.contracts.map((c) => (
                  <li key={c.id}>
                    <Link href={`/maintenance/contracts/${c.id}`} className="flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-subtle/60">
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-ink">{c.title}</p>
                        <p className="text-[11px] text-muted">
                          {c.reference} · {c.providerName}
                        </p>
                      </div>
                      <ContractStateBadge state={c.state} />
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>

      <Dialog open={dialog === 'edit'} onClose={() => setDialog(null)} title="Modifier le bâtiment" size="md">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            actions.update.mutate(
              {
                name: form.name,
                campusId: form.campusId || null,
                address: form.address || null,
                description: form.description || null,
                floors: Number(form.floors),
                constructionYear: form.constructionYear ? Number(form.constructionYear) : null,
                grossAreaM2: form.grossAreaM2 ? Number(form.grossAreaM2) : null,
              },
              { onSuccess: () => { toast({ title: 'Bâtiment mis à jour', tone: 'success' }); setDialog(null); }, onError },
            );
          }}
        >
          <Field label="Nom" error={errors.name}>{(p) => <Input {...p} value={form.name ?? ''} onChange={set('name')} />}</Field>
          <Field label="Campus" error={errors.campusId}>
            {(p) => (
              <Select {...p} value={form.campusId ?? ''} onChange={set('campusId')}>
                <option value="">— Non rattaché —</option>
                {campuses.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Niveaux" error={errors.floors}>{(p) => <Input {...p} type="number" min={1} value={form.floors ?? ''} onChange={set('floors')} />}</Field>
            <Field label="Construction" error={errors.constructionYear}>{(p) => <Input {...p} type="number" min={1800} max={2200} value={form.constructionYear ?? ''} onChange={set('constructionYear')} />}</Field>
            <Field label="Surface (m²)" error={errors.grossAreaM2}>{(p) => <Input {...p} type="number" min={1} value={form.grossAreaM2 ?? ''} onChange={set('grossAreaM2')} />}</Field>
          </div>
          <Field label="Adresse">{(p) => <Input {...p} value={form.address ?? ''} onChange={set('address')} />}</Field>
          <Field label="Description">{(p) => <Textarea {...p} rows={3} value={form.description ?? ''} onChange={set('description')} />}</Field>
          <div className="flex justify-end">
            <Button type="submit" variant="primary" loading={actions.update.isPending}>
              Enregistrer
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={!!dialog && typeof dialog === 'object'} onClose={() => setDialog(null)} title={dialog && typeof dialog === 'object' ? `Niveau — ${floorLabel(dialog.floor.level)}` : ''} size="sm">
        {dialog && typeof dialog === 'object' && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              actions.updateFloor.mutate(
                { level: dialog.floor.level, label: form.label || null, areaM2: form.areaM2 ? Number(form.areaM2) : null, notes: form.notes || null },
                { onSuccess: () => { toast({ title: 'Niveau mis à jour', tone: 'success' }); setDialog(null); }, onError },
              );
            }}
          >
            <Field label="Libellé" hint="ex. « 1er étage — aile nord »">{(p) => <Input {...p} value={form.label ?? ''} onChange={set('label')} />}</Field>
            <Field label="Surface (m²)">{(p) => <Input {...p} type="number" min={1} value={form.areaM2 ?? ''} onChange={set('areaM2')} />}</Field>
            <Field label="Notes">{(p) => <Textarea {...p} rows={2} value={form.notes ?? ''} onChange={set('notes')} />}</Field>
            <div className="flex justify-end">
              <Button type="submit" variant="primary" loading={actions.updateFloor.isPending}>
                Enregistrer
              </Button>
            </div>
          </form>
        )}
      </Dialog>

      <Dialog open={dialog === 'upload'} onClose={() => setDialog(null)} title="Ajouter un plan ou un document" size="md">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const file = fileRef.current?.files?.[0];
            if (!file) return setErrors({ file: 'Fichier requis' });
            const fd = new FormData();
            fd.set('title', form.title ?? '');
            fd.set('kind', form.kind ?? 'other');
            fd.set('floorLevel', form.floorLevel ?? '');
            fd.set('description', form.description ?? '');
            fd.set('isIllustrative', String(illustrative));
            fd.set('file', file);
            actions.upload.mutate(fd, { onSuccess: () => { toast({ title: 'Document ajouté', tone: 'success' }); setDialog(null); }, onError });
          }}
        >
          <Field label="Titre" required error={errors.title}>{(p) => <Input {...p} value={form.title ?? ''} onChange={set('title')} placeholder="Plan du rez-de-chaussée" />}</Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Type">
              {(p) => (
                <Select {...p} value={form.kind ?? 'other'} onChange={set('kind')}>
                  {PROPERTY_DOCUMENT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {m.documentKind[k as PropertyDocumentKind]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Niveau">
              {(p) => (
                <Select {...p} value={form.floorLevel ?? ''} onChange={set('floorLevel')}>
                  <option value="">Bâtiment entier</option>
                  {d.floors.map((f) => (
                    <option key={f.level} value={f.level}>
                      {f.label ?? floorLabel(f.level)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <Field label="Fichier (PDF, PNG, JPEG, WebP — 5 Mo max.)" error={errors.file}>
            {(p) => <input {...p} ref={fileRef} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="block w-full text-sm text-ink-2 file:me-3 file:rounded-md file:border file:border-line-strong file:bg-surface file:px-3 file:py-1.5 file:text-sm" />}
          </Field>
          <Field label="Description">{(p) => <Textarea {...p} rows={2} value={form.description ?? ''} onChange={set('description')} />}</Field>
          <Checkbox
            checked={illustrative}
            onChange={setIllustrative}
            label="Plan illustratif / non officiel"
            description="À décocher uniquement pour un plan officiel validé (relevé de géomètre, plan d’architecte)."
          />
          <div className="flex justify-end">
            <Button type="submit" variant="primary" loading={actions.upload.isPending} icon={<Upload className="size-4" />}>
              Téléverser
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={dialog === 'assessment'} onClose={() => setDialog(null)} title="Nouvel état des lieux annuel" size="md">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            actions.createAssessment.mutate(
              { year: Number(form.year), inspectionDate: form.inspectionDate, inspectorName: form.inspectorName, inspectorId: user.id, overallRating: form.overallRating as ConditionRating, summary: form.summary || null },
              { onSuccess: (a) => router.push(`/property/assessments/${a.id}`), onError },
            );
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <Field label="Année" error={errors.year}>{(p) => <Input {...p} type="number" value={form.year ?? ''} onChange={set('year')} />}</Field>
            <Field label="Date d’inspection" error={errors.inspectionDate}>{(p) => <Input {...p} type="date" value={form.inspectionDate ?? ''} onChange={set('inspectionDate')} />}</Field>
          </div>
          <Field label="Inspecteur responsable" error={errors.inspectorName}>{(p) => <Input {...p} value={form.inspectorName ?? ''} onChange={set('inspectorName')} />}</Field>
          <Field label="État général">
            {(p) => (
              <Select {...p} value={form.overallRating ?? 'good'} onChange={set('overallRating')}>
                {CONDITION_RATINGS.map((r) => (
                  <option key={r} value={r}>
                    {m.conditionRating[r]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Synthèse">{(p) => <Textarea {...p} rows={3} value={form.summary ?? ''} onChange={set('summary')} />}</Field>
          <div className="flex justify-end">
            <Button type="submit" variant="primary" loading={actions.createAssessment.isPending}>
              Créer et saisir les constats
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
