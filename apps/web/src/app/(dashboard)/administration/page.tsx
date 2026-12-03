'use client';

import { useState } from 'react';
import { Search } from 'lucide-react';
import { USER_ROLES, type AdminUser, type UserRole } from '@r13/shared';
import { useAdminUsers, useUpdateUserRole } from '@/hooks/use-admin';
import { useBuildings, useDepartments } from '@/features/rooms/api';
import { can } from '@/features/auth/permissions';
import { useCurrentUser } from '@/providers/auth-provider';
import { AdminTabs } from '@/components/layout/admin-tabs';
import { RequireRole } from '@/components/layout/require-role';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select } from '@/components/ui/input';
import { Avatar, Pagination } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { Alert, EmptyState, errorMessage, ErrorState } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { m } from '@/lib/i18n';
import { formatRelative } from '@/lib/utils';

function RoleDialog({ user, onClose }: { user: AdminUser; onClose: () => void }) {
  const update = useUpdateUserRole();
  const departments = useDepartments();
  const buildings = useBuildings();
  const toast = useToast();
  const [role, setRole] = useState<UserRole>(user.role);
  const [departmentId, setDepartmentId] = useState(user.departmentId ?? '');
  const [buildingIds, setBuildingIds] = useState<string[]>(user.buildingIds);
  const [active, setActive] = useState(user.isActive);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setError(null);
    try {
      const facultyId = role === 'faculty_head' ? (departments.data?.[0]?.facultyId ?? null) : undefined;
      await update.mutateAsync({ id: user.id, role, departmentId: departmentId || null, facultyId, buildingIds: role === 'ats' ? buildingIds : [], isActive: active });
      toast({ title: `Rôle de ${user.firstName} ${user.lastName} mis à jour`, tone: 'success' });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`${user.firstName} ${user.lastName}`}
      description={user.email}
      footer={
        <>
          <Button onClick={onClose}>{m.common.cancel}</Button>
          <Button variant="primary" loading={update.isPending} onClick={save}>
            {m.common.save}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Rôle">
          {(p) => (
            <Select {...p} value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
              {USER_ROLES.map((r) => (
                <option key={r} value={r}>
                  {m.roles[r]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Département" hint="Périmètre des chefs de département et directeurs de laboratoire">
          {(p) => (
            <Select {...p} value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              <option value="">Aucun</option>
              {departments.data?.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {role === 'ats' && (
          <div className="space-y-2">
            <p className="text-[13px] font-medium text-ink-2">Bâtiments gérés</p>
            {buildings.data?.map((b) => (
              <Checkbox
                key={b.id}
                checked={buildingIds.includes(b.id)}
                onChange={(on) => setBuildingIds((cur) => (on ? [...cur, b.id] : cur.filter((x) => x !== b.id)))}
                label={b.name}
              />
            ))}
          </div>
        )}
        <Checkbox checked={active} onChange={setActive} label="Compte actif" />
      </div>
    </Dialog>
  );
}

export default function AdministrationPage() {
  const me = useCurrentUser();
  const [q, setQ] = useState('');
  const [role, setRole] = useState<UserRole | ''>('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const users = useAdminUsers({ q: q || undefined, role: role ? [role] : undefined, page, pageSize: 20 });
  const buildings = useBuildings();
  const buildingName = (id: string) => buildings.data?.find((b) => b.id === id)?.code ?? '';

  return (
    <RequireRole allow={can.administrate}>
      <PageHeader title="Administration" description="Comptes, rôles et périmètres de gestion. Chaque modification est tracée dans le journal d’audit." />
      <AdminTabs />
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative w-64">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Nom ou e-mail…" className="ps-8" aria-label="Rechercher" />
        </div>
        <div className="w-56">
          <Select value={role} onChange={(e) => { setRole(e.target.value as UserRole | ''); setPage(1); }} aria-label="Rôle">
            <option value="">Tous les rôles</option>
            {USER_ROLES.map((r) => (
              <option key={r} value={r}>
                {m.roles[r]}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <Panel flush>
        {users.error ? (
          <ErrorState error={users.error} onRetry={() => users.refetch()} />
        ) : users.isLoading ? (
          <LoadingBlock />
        ) : !users.data?.data.length ? (
          <EmptyState title="Aucun utilisateur" />
        ) : (
          <>
            <Table>
              <THead>
                <tr>
                  <TH>Utilisateur</TH>
                  <TH>Rôle</TH>
                  <TH>Périmètre</TH>
                  <TH>Dernière connexion</TH>
                  <TH />
                </tr>
              </THead>
              <tbody>
                {users.data.data.map((u) => (
                  <TR key={u.id}>
                    <TD>
                      <div className="flex items-center gap-2.5">
                        <Avatar firstName={u.firstName} lastName={u.lastName} />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-ink">
                            {u.firstName} {u.lastName} {!u.isActive && <Badge tone="danger">Inactif</Badge>}
                          </p>
                          <p className="truncate text-xs text-muted">{u.email}</p>
                        </div>
                      </div>
                    </TD>
                    <TD>
                      <Badge tone={u.role === 'student' || u.role === 'teacher' ? 'neutral' : 'brand'}>{m.roles[u.role]}</Badge>
                    </TD>
                    <TD className="text-[13px] text-ink-2">
                      {u.role === 'ats' ? `Bâtiments ${u.buildingIds.map(buildingName).join(', ') || '—'}` : u.role === 'rectorate' ? 'Université' : u.role === 'faculty_head' ? 'Faculté' : (u.departmentName ?? '—')}
                    </TD>
                    <TD className="text-[13px] text-muted">{u.lastLoginAt ? formatRelative(u.lastLoginAt) : 'Jamais'}</TD>
                    <TD className="text-end">
                      {can.changeRoles(me) && u.id !== me.id && (
                        <Button size="sm" onClick={() => setEditing(u)}>
                          Modifier
                        </Button>
                      )}
                    </TD>
                  </TR>
                ))}
              </tbody>
            </Table>
            <Pagination meta={users.data.meta} onPage={setPage} />
          </>
        )}
      </Panel>
      {editing && <RoleDialog user={editing} onClose={() => setEditing(null)} />}
    </RequireRole>
  );
}
