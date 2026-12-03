'use client';

import { useState } from 'react';
import { useAuditLogs } from '@/hooks/use-admin';
import { can } from '@/features/auth/permissions';
import { AdminTabs } from '@/components/layout/admin-tabs';
import { RequireRole } from '@/components/layout/require-role';
import { Badge } from '@/components/ui/badge';
import { Select } from '@/components/ui/input';
import { Pagination } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { formatDateTime } from '@/lib/utils';

const ACTION_LABELS: Record<string, string> = {
  'arbitration.resolved': 'Arbitrage rendu',
  'booking.approved': 'Demande validée',
  'booking.refused': 'Demande refusée',
  'booking.cancelled_by_manager': 'Annulation par un gestionnaire',
  'booking.relocated': 'Réservation déplacée',
  'room.created': 'Salle créée',
  'room.updated': 'Salle modifiée',
  'room.equipment_updated': 'Équipements modifiés',
  'priority_rules.updated': 'Règles de priorité modifiées',
  'user.role_updated': 'Rôle modifié',
  'maintenance.updated': 'Ticket mis à jour',
  'maintenance.planned': 'Intervention planifiée',
  'maintenance.started': 'Travaux démarrés',
  'maintenance.completed': 'Travaux terminés',
  'maintenance.accepted': 'Travaux réceptionnés',
};

export default function AuditPage() {
  const [entityType, setEntityType] = useState('');
  const [page, setPage] = useState(1);
  const logs = useAuditLogs({ entityType: entityType || undefined, page, pageSize: 25 });

  return (
    <RequireRole allow={can.administrate}>
      <PageHeader title="Journal d’audit" description="Actions administratives, décisions d’arbitrage et opérations de maintenance, horodatées et attribuées." />
      <AdminTabs />
      <div className="mb-4 w-56">
        <Select value={entityType} onChange={(e) => { setEntityType(e.target.value); setPage(1); }} aria-label="Type d’objet">
          <option value="">Tous les objets</option>
          <option value="arbitration">Arbitrages</option>
          <option value="booking">Réservations</option>
          <option value="room">Salles</option>
          <option value="maintenance_ticket">Maintenance</option>
          <option value="user">Utilisateurs</option>
          <option value="priority_rules">Règles de priorité</option>
        </Select>
      </div>
      <Panel flush>
        {logs.error ? (
          <ErrorState error={logs.error} onRetry={() => logs.refetch()} />
        ) : logs.isLoading ? (
          <LoadingBlock />
        ) : !logs.data?.data.length ? (
          <EmptyState title="Aucune entrée" description="Les actions sensibles effectuées dans l’application apparaîtront ici." />
        ) : (
          <>
            <Table>
              <THead>
                <tr>
                  <TH>Date</TH>
                  <TH>Action</TH>
                  <TH>Auteur</TH>
                  <TH>Détails</TH>
                </tr>
              </THead>
              <tbody>
                {logs.data.data.map((l) => (
                  <TR key={l.id}>
                    <TD className="whitespace-nowrap text-[13px] text-ink-2">{formatDateTime(l.createdAt)}</TD>
                    <TD>
                      <Badge tone={l.action.startsWith('arbitration') ? 'violet' : l.action.startsWith('maintenance') ? 'orange' : 'brand'}>
                        {ACTION_LABELS[l.action] ?? l.action}
                      </Badge>
                    </TD>
                    <TD className="text-[13px]">
                      {l.actorName ?? l.actorLabel ?? 'Système'}
                      {l.ipAddress && <div className="text-[11px] text-faint">{l.ipAddress}</div>}
                    </TD>
                    <TD className="max-w-md">
                      <code className="line-clamp-2 break-all text-[11px] text-muted">{JSON.stringify(l.details)}</code>
                    </TD>
                  </TR>
                ))}
              </tbody>
            </Table>
            <Pagination meta={logs.data.meta} onPage={setPage} />
          </>
        )}
      </Panel>
    </RequireRole>
  );
}
