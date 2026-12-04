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
import { m } from '@/lib/i18n';
import { formatDate } from '@/lib/utils';

const conditionTone = { new: 'success', good: 'success', fair: 'warning', poor: 'orange', out_of_service: 'danger' } as const;

/** RG-15 / SA-03: an asset moved to another room appears there with its full history. */
function MoveDialog({ asset, onClose }: { asset: InventoryAsset; onClose: () => void }) {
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
            <History className="size-4" aria-hidden /> Historique des déplacements
          </h3>
          {detail.isLoading ? (
            <LoadingBlock />
          ) : (
            <ol className="flex flex-col gap-1.5 text-sm">
              {detail.data?.history?.map((h) => (
                <li key={h.id} className="rounded-md border border-line px-3 py-2">
                  <span className="font-medium">{h.fromRoom ? `${h.fromRoom.code} → ${h.toRoom.code}` : `Entrée en ${h.toRoom.code}`}</span>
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
                toast({ title: 'Bien déplacé', description: 'Le mouvement est tracé dans l’historique et le journal (RG-15 / RG-16).', tone: 'success' });
                onClose();
              } catch (err) {
                toast({ title: 'Déplacement refusé', description: errorMessage(err), tone: 'error' });
              }
            }}
          >
            <Field label="Nouveau local" required>
              {(p) => (
                <Select {...p} required value={toRoomId} onChange={(e) => setToRoomId(e.target.value)}>
                  <option value="">— Choisir —</option>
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
            <Field label="Motif" required>
              {(p) => <Textarea {...p} required minLength={3} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
            </Field>
            <div className="flex justify-end">
              <Button type="submit" variant="primary" icon={<ArrowRightLeft className="size-4" />} loading={move.isPending}>
                Déplacer
              </Button>
            </div>
          </form>
        ) : (
          <p className="text-xs text-muted">Consultation seule : les déplacements sont saisis par le gestionnaire de salles, le doyen / SG ou le rectorat.</p>
        )}
      </div>
    </Dialog>
  );
}

function Inventory() {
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
        title="Inventaire du mobilier"
        description="Chaque bien porte son numéro d'inventaire commun avec R7 MGx et son local ; tout déplacement est tracé (RG-15)."
        actions={
          <>
            {roomId ? (
              <>
                <ExportButton path="/exports/inventory" query={{ format: 'pdf', roomId }} label="Inventaire du local (PDF)" />
                <ExportButton path="/exports/inventory" query={{ format: 'csv', roomId }} label="CSV" />
              </>
            ) : buildingId ? (
              <>
                <ExportButton path="/exports/inventory" query={{ format: 'pdf', buildingId }} label="Inventaire du bâtiment (PDF)" />
                <ExportButton path="/exports/inventory" query={{ format: 'csv', buildingId }} label="CSV" />
              </>
            ) : null}
          </>
        }
        meta={can.editInventory(user) ? <Badge tone="brand">Vous pouvez déplacer les biens de votre périmètre</Badge> : <Badge>Consultation</Badge>}
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Bâtiment" className="w-56">
          {(p) => (
            <Select {...p} value={buildingId} onChange={(e) => { setBuildingId(e.target.value); setRoomId(''); }}>
              <option value="">Tous</option>
              {buildings.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Local" className="w-48">
          {(p) => (
            <Select {...p} value={roomId} onChange={(e) => setRoomId(e.target.value)}>
              <option value="">Tous</option>
              {rooms.data?.data.map((r) => <option key={r.id} value={r.id}>{r.code}</option>)}
            </Select>
          )}
        </Field>
        <Field label="État" className="w-40">
          {(p) => (
            <Select {...p} value={condition} onChange={(e) => setCondition(e.target.value)}>
              <option value="">Tous</option>
              {ASSET_CONDITIONS.map((c) => <option key={c} value={c}>{m.assetCondition[c]}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Recherche" className="w-64">
          {(p) => <Input {...p} type="search" placeholder="N° d'inventaire, désignation…" value={q} onChange={(e) => setQ(e.target.value)} />}
        </Field>
      </div>
      <Panel flush>
        {assets.error ? (
          <ErrorState error={assets.error} onRetry={() => assets.refetch()} />
        ) : assets.isLoading ? (
          <LoadingBlock />
        ) : !assets.data?.data.length ? (
          <EmptyState title="Aucun bien" />
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <THead>
                  <TR>
                    <TH>N° inventaire</TH>
                    <TH>Désignation</TH>
                    <TH>Local</TH>
                    <TH>État</TH>
                    <TH>Entrée</TH>
                    <TH className="text-end">Déplacements</TH>
                  </TR>
                </THead>
                <tbody>
                  {assets.data.data.map((a) => (
                    <TR key={a.id} interactive onClick={() => setSelected(a)}>
                      <TD>
                        <button type="button" className="font-mono text-xs text-brand-700 hover:underline" onClick={() => setSelected(a)}>
                          {a.inventoryNumber}
                        </button>
                      </TD>
                      <TD>{a.designation}</TD>
                      <TD>{a.room.code}</TD>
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
