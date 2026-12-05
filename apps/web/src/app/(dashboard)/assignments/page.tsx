'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CopyPlus, FilePlus2 } from 'lucide-react';
import { can } from '@/features/auth/permissions';
import { useAssignmentActions, useAssignmentPlans, usePreviousSemester, useSemesters } from '@/features/v2/api';
import { RequireRole } from '@/components/layout/require-role';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState, errorMessage } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { useCurrentUser } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { formatDate } from '@/lib/utils';

/** M2 / W1 — semester room assignment of the faculty (list of plans per semester). */
function Assignments() {
  const { m, t } = useI18n();
  const user = useCurrentUser();
  const router = useRouter();
  const toast = useToast();
  const semesters = useSemesters();
  const [semesterId, setSemesterId] = useState('');
  useEffect(() => {
    if (!semesterId && semesters.data?.length) {
      const today = new Date().toISOString().slice(0, 10);
      const next = semesters.data.find((s) => s.startsOn > today) ?? semesters.data[semesters.data.length - 1];
      setSemesterId(next.id);
    }
  }, [semesters.data, semesterId]);
  const plans = useAssignmentPlans(semesterId || undefined);
  const previous = usePreviousSemester(semesterId || undefined);
  const { create } = useAssignmentActions();
  const canPrepare = ['room_manager', 'faculty_head', 'rectorate'].includes(user.role) && !!user.facultyId;
  const mine = plans.data?.find((p) => p.facultyId === user.facultyId);

  const prepare = async (copy: boolean) => {
    try {
      const plan = await create.mutateAsync({ semesterId, copyFromSemesterId: copy ? previous.data?.id : undefined });
      toast({
        title: copy
          ? t({ fr: 'Attribution copiée du semestre précédent', en: 'Allocation copied from the previous semester', ar: 'تم نسخ التخصيص من السداسي السابق' })
          : t({ fr: 'Brouillon créé', en: 'Draft created', ar: 'تم إنشاء المسودة' }),
        description: t({ fr: 'La copie reste modifiable avant publication (AT-03).', en: 'The copy remains editable before publication (AT-03).', ar: 'تبقى النسخة قابلة للتعديل قبل النشر (AT-03).' }),
        tone: 'success',
      });
      router.push(`/assignments/${plan.id}`);
    } catch (err) {
      toast({ title: t({ fr: 'Préparation impossible', en: 'Unable to prepare', ar: 'تعذّر التحضير' }), description: errorMessage(err, m), tone: 'error' });
    }
  };

  return (
    <>
      <PageHeader
        title={t({ fr: 'Attribution des salles par semestre', en: 'Room allocation by semester', ar: 'تخصيص القاعات حسب السداسي' })}
        description={t({
          fr: 'La faculté attribue chaque salle à un département ou la garde ; un amphi peut être partagé par créneaux hebdomadaires. Après publication, l’EDT (R2) n’utilise que les salles du département.',
          en: 'The faculty allocates each room to a department or keeps it; a lecture hall can be shared through weekly slots. After publication, the timetable (R2) only uses the department’s rooms.',
          ar: 'تخصص الكلية كل قاعة لقسم ما أو تحتفظ بها؛ ويمكن مشاركة مدرج عبر فترات أسبوعية. بعد النشر، لا يستعمل الجدول الزمني (R2) إلا قاعات القسم.',
        })}
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label={t({ fr: 'Semestre', en: 'Semester', ar: 'السداسي' })} className="w-72">
          {(p) => (
            <Select {...p} value={semesterId} onChange={(e) => setSemesterId(e.target.value)}>
              {semesters.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} ({formatDate(s.startsOn, 'd MMM yyyy')} <span className="inline-block rtl:rotate-180" aria-hidden>→</span> {formatDate(s.endsOn, 'd MMM yyyy')})
                </option>
              ))}
            </Select>
          )}
        </Field>
        {canPrepare && semesterId && !mine && (
          <>
            {previous.data && (
              <Button variant="primary" icon={<CopyPlus className="size-4" />} loading={create.isPending} onClick={() => prepare(true)}>
                {t({ fr: 'Copier l’attribution de {semester}', en: 'Copy the allocation for {semester}', ar: 'نسخ تخصيص {semester}' }, { semester: previous.data.label })}
              </Button>
            )}
            <Button icon={<FilePlus2 className="size-4" />} loading={create.isPending} onClick={() => prepare(false)}>
              {t({ fr: 'Brouillon vide', en: 'Empty draft', ar: 'مسودة فارغة' })}
            </Button>
          </>
        )}
      </div>
      <Panel flush title={t({ fr: 'Plans d’attribution', en: 'Allocation plans', ar: 'خطط التخصيص' })}>
        {plans.error ? (
          <ErrorState error={plans.error} onRetry={() => plans.refetch()} />
        ) : plans.isLoading ? (
          <LoadingBlock />
        ) : !plans.data?.length ? (
          <EmptyState
            title={t({ fr: 'Aucune attribution pour ce semestre', en: 'No allocation for this semester', ar: 'لا يوجد تخصيص لهذا السداسي' })}
            description={canPrepare
              ? t({ fr: 'Préparez-la en copiant le semestre précédent.', en: 'Prepare it by copying the previous semester.', ar: 'حضّرها بنسخ السداسي السابق.' })
              : t({ fr: 'La faculté n’a pas encore publié d’attribution.', en: 'The faculty has not yet published an allocation.', ar: 'لم تنشر الكلية أي تخصيص بعد.' })}
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>{t({ fr: 'Faculté', en: 'Faculty', ar: 'الكلية' })}</TH>
                <TH>{t({ fr: 'Semestre', en: 'Semester', ar: 'السداسي' })}</TH>
                <TH>{t({ fr: 'Statut', en: 'Status', ar: 'الوضع' })}</TH>
                <TH className="text-end">{t({ fr: 'Salles attribuées / partagées', en: 'Allocated / shared rooms', ar: 'القاعات المخصصة / المشتركة' })}</TH>
                <TH>{t({ fr: 'Publication', en: 'Publication', ar: 'النشر' })}</TH>
              </TR>
            </THead>
            <tbody>
              {plans.data.map((p) => (
                <TR key={p.id} interactive>
                  <TD>
                    <Link href={`/assignments/${p.id}`} className="font-medium text-brand-700 hover:underline">
                      {p.facultyCode}
                    </Link>
                  </TD>
                  <TD>{p.semesterLabel}</TD>
                  <TD>
                    <Badge tone={p.status === 'published' ? 'success' : 'warning'} dot>
                      {p.status === 'published'
                        ? t({ fr: 'Publiée (v{version})', en: 'Published (v{version})', ar: 'منشورة (الإصدار {version})' }, { version: p.version })
                        : t({ fr: 'Brouillon', en: 'Draft', ar: 'مسودة' })}
                    </Badge>
                  </TD>
                  <TD className="text-end tabular">{p.assignmentCount}</TD>
                  <TD>{p.publishedAt ? formatDate(p.publishedAt, 'd MMM yyyy, HH:mm') : '—'}</TD>
                </TR>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </>
  );
}

export default function AssignmentsPage() {
  return (
    <RequireRole allow={can.viewAssignments}>
      <Assignments />
    </RequireRole>
  );
}
