'use client';

import { useRouter } from 'next/navigation';
import { can } from '@/features/auth/permissions';
import { useCreateContract } from '@/features/contracts/api';
import { useI18n } from '@/providers/i18n-provider';
import { ContractForm } from '@/components/contracts/contract-form';
import { RequireRole } from '@/components/layout/require-role';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { useToast } from '@/components/ui/toast';

export default function NewContractPage() {
  const { t } = useI18n();
  const router = useRouter();
  const create = useCreateContract();
  const toast = useToast();
  return (
    <RequireRole allow={can.manageProperty}>
      <PageHeader
        breadcrumbs={[
          { label: t({ fr: 'Contrats de maintenance', en: 'Maintenance contracts', ar: 'عقود الصيانة' }), href: '/maintenance/contracts' },
          { label: t({ fr: 'Nouveau contrat', en: 'New contract', ar: 'عقد جديد' }) },
        ]}
        title={t({ fr: 'Nouveau contrat de maintenance', en: 'New maintenance contract', ar: 'عقد صيانة جديد' })}
      />
      <Panel className="max-w-3xl">
        <ContractForm
          submitLabel={t({ fr: 'Créer le contrat', en: 'Create the contract', ar: 'إنشاء العقد' })}
          onSubmit={async (input) => {
            try {
              const c = await create.mutateAsync(input);
              toast({
                title: t({ fr: 'Contrat créé', en: 'Contract created', ar: 'تم إنشاء العقد' }),
                description: t(
                  { fr: '{count} visite(s) planifiée(s).', en: '{count} visit(s) scheduled.', ar: 'تمت جدولة {count} زيارة.' },
                  { count: c.plannedTasks },
                ),
                tone: 'success',
              });
              router.push(`/maintenance/contracts/${c.id}`);
            } catch (err) {
              toast({
                title: t({ fr: 'Création impossible', en: 'Unable to create', ar: 'تعذّر الإنشاء' }),
                description: err instanceof Error ? err.message : undefined,
                tone: 'error',
              });
              throw err;
            }
          }}
        />
      </Panel>
    </RequireRole>
  );
}
