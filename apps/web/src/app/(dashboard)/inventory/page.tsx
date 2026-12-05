'use client';

import { useEffect, useState } from 'react';
import { ArrowRightLeft, History } from 'lucide-react';
import { ASSET_CONDITIONS, type InventoryAsset } from '@r13/shared';
import { can } from '@/features/auth/permissions';
import { useBuildings, useRooms } from '@/features/rooms/api';
import { useInventory, useInventoryActions, useInventoryAsset } from '@/features/v2/api';
import { ExportButton } from '@/components/v2/workflow';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { Pagination } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState, errorMessage } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { useCurrentUser } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { formatDate } from '@/lib/utils';

const conditionTone = { new: 'success', good: 'success', fair: 'warning', poor: 'danger', out_of_service: 'danger' } as const;

/** RG-15 / SA-03: an asset moved to another room appears there with its full history. */
function MoveDialog({ asset, onClose }: { asset: InventoryAsset; onClose: () => void }) {
  const { m, t } = useI18n();
  const toast = useToast();
  const { move } = useInventoryActions();
  const detail = useInventoryAsset(asset.id);
  const rooms = useRooms({ pageSize: 100, sort: 'code' });
  const [toRoomId, setToRoomId] = useState('');
  const [reason, setReason] = useState('');
  const canMove = detail.data?.canManage;
  return (
    <Dialog open onClose={onClose} title={`${asset.inventoryNumber} — ${asset.designation}`}>
      <div className="flex flex-col gap-4">
        <section>
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
            <History className="size-4" aria-hidden /> {t({ fr: 'Historique des déplacements', en: 'Movement history', ar: 'سجل النقل' })}
          </h3>
          {detail.isLoading ? (
            <LoadingBlock />
          ) : (
            <ol className="flex flex-col gap-1.5 text-sm">
              {detail.data?.history?.map((h) => (
                <li key={h.id} className="rounded-md border border-line px-3 py-2">
                  <span className="font-medium">
                    {h.fromRoom ? <span dir="ltr">{h.fromRoom.code} → {h.toRoom.code}</span> : t({ fr: 'Entrée en {room}', en: 'Entered {room}', ar: 'دخل {room}' }, { room: h.toRoom.code })}
                  </span>
                  <span className="text-muted"> · {formatDate(h.movedAt, 'd MMM yyyy, HH:mm')}{h.movedBy ? ` · ${h.movedBy}` : ''}</span>
                  <div className="text-xs text-ink-2">{h.reason}</div>
                </li>
              ))}
            </ol>
          )}
        </section>
        {canMove ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await move.mutateAsync({ id: asset.id, toRoomId, reason });
                toast({ title: t({ fr: 'Bien déplacé', en: 'Asset moved', ar: 'تم نقل الأصل' }), description: t({ fr: 'Le mouvement est tracé dans l’historique et le journal (RG-15 / RG-16).', en: 'The movement is logged in the history and the journal (RG-15 / RG-16).', ar: 'النقل مسجّل في السجل وفي دفتر التتبع (RG-15 / RG-16).' }), tone: 'success' });
                onClose();
              } catch (err) {
                toast({ title: t({ fr: 'Déplacement refusé', en: 'Move refused', ar: 'تم رفض النقل' }), description: errorMessage(err, m), tone: 'error' });
              }
            }}
          >
            <Field label={t({ fr: 'Nouveau local', en: 'New room', ar: 'المكان الجديد' })} required>
              {(p) => (
                <Select {...p} required value={toRoomId} onChange={(e) => setToRoomId(e.target.value)}>
                  <option value="">{t({ fr: '— Choisir —', en: '— Choose —', ar: '— اختر —' })}</option>
                  {rooms.data?.data
                    .filter((r) => r.id !== asset.room.id)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.code} — {r.name}
                      </option>
                    ))}
                </Select>
              )}
            </Field>
            <Field label={t({ fr: 'Motif', en: 'Reason', ar: 'السبب' })} required>
              {(p) => <Textarea {...p} required minLength={3} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
            </Field>
            <div className="flex justify-end">
              <Button type="submit" variant="primary" icon={<ArrowRightLeft className="size-4" />} loading={move.isPending}>
                {t({ fr: 'Déplacer', en: 'Move', ar: 'نقل' })}
              </Button>
            </div>
          </form>
        ) : (
          <p className="text-xs text-muted">{t({ fr: 'Consultation seule : les déplacements sont saisis par le gestionnaire de salles, le doyen / SG ou le rectorat.', en: 'Read-only: moves are entered by the room manager, the dean / secretary-general or the rectorate.', ar: 'للعرض فقط: تُسجَّل عمليات النقل من قبل مسؤول القاعات أو العميد / الأمين العام أو رئاسة الجامعة.' })}</p>
        )}
      </div>
    </Dialog>
  );
}

function Inventory() {
  const { m, t } = useI18n();
  const user = useCurrentUser();
  const buildings = useBuildings();
  const [buildingId, setBuildingId] = useState('');
  const [roomId, setRoomId] = useState('');
  const [condition, setCondition] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<InventoryAsset | null>(null);
  useEffect(() => setPage(1), [buildingId, roomId, condition, q]);
  const rooms = useRooms({ buildingId: buildingId || undefined, pageSize: 100, sort: 'code' });
  const assets = useInventory({ buildingId: buildingId || undefined, roomId: roomId || undefined, condition: condition || undefined, q: q || undefined, page, pageSize: 50 });

  return (
    <>
      <PageHeader
        title={m.nav.inventory}
        description={t({ fr: 'Chaque bien porte son numéro d’inventaire commun avec R7 MGx et son local ; tout déplacement est tracé (RG-15).', en: 'Each asset carries its inventory number shared with R7 MGx and its room; every movement is logged (RG-15).', ar: 'يحمل كل أصل رقم جرده المشترك مع R7 MGx ومكانه؛ وكل عملية نقل مسجلة (RG-15).' })}
        actions={
          <>
            {roomId ? (
              <>
                <ExportButton path="/exports/inventory" query={{ format: 'pdf', roomId }} label={t({ fr: 'Inventaire du local (PDF)', en: 'Room inventory (PDF)', ar: 'جرد القاعة (PDF)' })} />
                <ExportButton path="/exports/inventory" query={{ format: 'csv', roomId }} label="CSV" />
              </>
            ) : buildingId ? (
              <>
                <ExportButton path="/exports/inventory" query={{ format: 'pdf', buildingId }} label={t({ fr: 'Inventaire du bâtiment (PDF)', en: 'Building inventory (PDF)', ar: 'جرد المبنى (PDF)' })} />
                <ExportButton path="/exports/inventory" query={{ format: 'csv', buildingId }} label="CSV" />
              </>
            ) : null}
          </>
        }
        meta={can.editInventory(user) ? <Badge tone="brand">{t({ fr: 'Vous pouvez déplacer les biens de votre périmètre', en: 'You can move assets within your scope', ar: 'يمكنك نقل الأصول ضمن نطاقك' })}</Badge> : <Badge>{t({ fr: 'Consultation', en: 'Read-only', ar: 'للعرض فقط' })}</Badge>}
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label={t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' })} className="w-56">
          {(p) => (
            <Select {...p} value={buildingId} onChange={(e) => { setBuildingId(e.target.value); setRoomId(''); }}>
              <option value="">{m.common.all}</option>
              {buildings.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label={t({ fr: 'Local', en: 'Room', ar: 'المكان' })} className="w-48">
          {(p) => (
            <Select {...p} value={roomId} onChange={(e) => setRoomId(e.target.value)}>
              <option value="">{m.common.all}</option>
              {rooms.data?.data.map((r) => <option key={r.id} value={r.id}>{r.code}</option>)}
            </Select>
          )}
        </Field>
        <Field label={t({ fr: 'État', en: 'Condition', ar: 'الحالة' })} className="w-40">
          {(p) => (
            <Select {...p} value={condition} onChange={(e) => setCondition(e.target.value)}>
              <option value="">{m.common.all}</option>
              {ASSET_CONDITIONS.map((c) => <option key={c} value={c}>{m.assetCondition[c]}</option>)}
            </Select>
          )}
        </Field>
        <Field label={t({ fr: 'Recherche', en: 'Search', ar: 'البحث' })} className="w-64">
          {(p) => <Input {...p} type="search" placeholder={t({ fr: 'N° d’inventaire, désignation…', en: 'Inventory no., designation…', ar: 'رقم الجرد، التسمية…' })} value={q} onChange={(e) => setQ(e.target.value)} />}
        </Field>
      </div>
      <Panel flush>
        {assets.error ? (
          <ErrorState error={assets.error} onRetry={() => assets.refetch()} />
        ) : assets.isLoading ? (
          <LoadingBlock />
        ) : !assets.data?.data.length ? (
          <EmptyState title={t({ fr: 'Aucun bien', en: 'No asset', ar: 'لا يوجد أصل' })} />
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <THead>
                  <TR>
                    <TH>{t({ fr: 'N° inventaire', en: 'Inventory no.', ar: 'رقم الجرد' })}</TH>
                    <TH>{t({ fr: 'Désignation', en: 'Designation', ar: 'التسمية' })}</TH>
                    <TH>{t({ fr: 'Local', en: 'Room', ar: 'المكان' })}</TH>
                    <TH>{t({ fr: 'État', en: 'Condition', ar: 'الحالة' })}</TH>
                    <TH>{t({ fr: 'Entrée', en: 'Entry', ar: 'تاريخ الإدخال' })}</TH>
                    <TH className="text-end">{t({ fr: 'Déplacements', en: 'Movements', ar: 'عمليات النقل' })}</TH>
                  </TR>
                </THead>
                <tbody>
                  {assets.data.data.map((a) => (
                    <TR key={a.id} interactive onClick={() => setSelected(a)}>
                      <TD>
                        <button type="button" dir="ltr" className="font-mono text-xs text-brand-700 hover:underline" onClick={() => setSelected(a)}>
                          {a.inventoryNumber}
                        </button>
                      </TD>
                      <TD>{a.designation}</TD>
                      <TD dir="ltr">{a.room.code}</TD>
                      <TD>
                        <Badge tone={conditionTone[a.condition]}>{m.assetCondition[a.condition]}</Badge>
                      </TD>
                      <TD className="tabular">{formatDate(a.entryDate, 'd MMM yyyy')}</TD>
                      <TD className="text-end tabular">{a.movementCount}</TD>
                    </TR>
                  ))}
                </tbody>
              </Table>
            </div>
            <div className="border-t border-line p-3">
              <Pagination meta={assets.data.meta} onPage={setPage} />
            </div>
          </>
        )}
      </Panel>
      {selected && <MoveDialog asset={selected} onClose={() => setSelected(null)} />}
    </>
  );
}

export default function InventoryPage() {
  return <Inventory />;
}
