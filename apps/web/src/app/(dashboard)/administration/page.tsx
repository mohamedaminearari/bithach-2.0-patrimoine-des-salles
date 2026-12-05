'use client';

import { useState } from 'react';
import { Search } from 'lucide-react';
import { USER_ROLES, type AdminUser, type UserRole } from '@r13/shared';
import { useAdminUsers, useUpdateUserRole } from '@/hooks/use-admin';
import { useBuildings, useDepartments } from '@/features/rooms/api';
import { can } from '@/features/auth/permissions';
import { useCurrentUser } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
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
import { formatRelative } from '@/lib/utils';

function RoleDialog({ user, onClose }: { user: AdminUser; onClose: () => void }) {
  const { m, t } = useI18n();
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
      toast({
        title: t({
          fr: `Rôle de ${user.firstName} ${user.lastName} mis à jour`,
          en: `Role of ${user.firstName} ${user.lastName} updated`,
          ar: `تم تحديث دور ${user.firstName} ${user.lastName}`,
        }),
        tone: 'success',
      });
      onClose();
    } catch (err) {
      setError(errorMessage(err, m));
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`${user.firstName} ${user.lastName}`}
      description={<span dir="ltr">{user.email}</span>}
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
        <Field label={t({ fr: 'Rôle', en: 'Role', ar: 'الدور' })}>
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
        <Field
          label={t({ fr: 'Département', en: 'Department', ar: 'القسم' })}
          hint={t({
            fr: 'Périmètre des chefs de département et directeurs de laboratoire',
            en: 'Scope for department heads and laboratory directors',
            ar: 'نطاق رؤساء الأقسام ومديري المخابر',
          })}
        >
          {(p) => (
            <Select {...p} value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              <option value="">{m.common.none}</option>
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
            <p className="text-[13px] font-medium text-ink-2">{t({ fr: 'Bâtiments gérés', en: 'Managed buildings', ar: 'المباني المُدارة' })}</p>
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
        <Checkbox checked={active} onChange={setActive} label={t({ fr: 'Compte actif', en: 'Active account', ar: 'حساب نشط' })} />
      </div>
    </Dialog>
  );
}

export default function AdministrationPage() {
  const { m, t } = useI18n();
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
      <PageHeader
        title={t({ fr: 'Administration', en: 'Administration', ar: 'الإدارة' })}
        description={t({
          fr: 'Comptes, rôles et périmètres de gestion. Chaque modification est tracée dans le journal d’audit.',
          en: 'Accounts, roles and management scopes. Every change is recorded in the audit log.',
          ar: 'الحسابات والأدوار ونطاقات التسيير. تُسجَّل كل التعديلات في سجل التدقيق.',
        })}
      />
      <AdminTabs />
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative w-64">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input
            value={q}
            onChange={(e) => { setQ(e.target.value); setPage(1); }}
            placeholder={t({ fr: 'Nom ou e-mail…', en: 'Name or email…', ar: 'الاسم أو البريد الإلكتروني…' })}
            className="ps-8"
            aria-label={m.common.search}
          />
        </div>
        <div className="w-56">
          <Select
            value={role}
            onChange={(e) => { setRole(e.target.value as UserRole | ''); setPage(1); }}
            aria-label={t({ fr: 'Rôle', en: 'Role', ar: 'الدور' })}
          >
            <option value="">{t({ fr: 'Tous les rôles', en: 'All roles', ar: 'كل الأدوار' })}</option>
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
          <EmptyState title={t({ fr: 'Aucun utilisateur', en: 'No users', ar: 'لا يوجد مستخدمون' })} />
        ) : (
          <>
            <Table>
              <THead>
                <tr>
                  <TH>{t({ fr: 'Utilisateur', en: 'User', ar: 'المستخدم' })}</TH>
                  <TH>{t({ fr: 'Rôle', en: 'Role', ar: 'الدور' })}</TH>
                  <TH>{t({ fr: 'Périmètre', en: 'Scope', ar: 'النطاق' })}</TH>
                  <TH>{t({ fr: 'Dernière connexion', en: 'Last sign-in', ar: 'آخر تسجيل دخول' })}</TH>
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
                            {u.firstName} {u.lastName} {!u.isActive && <Badge tone="danger">{t({ fr: 'Inactif', en: 'Inactive', ar: 'غير نشط' })}</Badge>}
                          </p>
                          <p className="truncate text-xs text-muted" dir="ltr">{u.email}</p>
                        </div>
                      </div>
                    </TD>
                    <TD>
                      <Badge tone={u.role === 'student' || u.role === 'teacher' ? 'neutral' : 'brand'}>{m.roles[u.role]}</Badge>
                    </TD>
                    <TD className="text-[13px] text-ink-2">
                      {u.role === 'ats'
                        ? `${t({ fr: 'Bâtiments', en: 'Buildings', ar: 'المباني' })} ${u.buildingIds.map(buildingName).join(t({ fr: ', ', en: ', ', ar: '، ' })) || '—'}`
                        : u.role === 'rectorate'
                          ? t({ fr: 'Université', en: 'University', ar: 'الجامعة' })
                          : u.role === 'faculty_head'
                            ? t({ fr: 'Faculté', en: 'Faculty', ar: 'الكلية' })
                            : (u.departmentName ?? '—')}
                    </TD>
                    <TD className="text-[13px] text-muted">{u.lastLoginAt ? formatRelative(u.lastLoginAt) : t({ fr: 'Jamais', en: 'Never', ar: 'أبدًا' })}</TD>
                    <TD className="text-end">
                      {can.changeRoles(me) && u.id !== me.id && (
                        <Button size="sm" onClick={() => setEditing(u)}>
                          {m.common.edit}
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
