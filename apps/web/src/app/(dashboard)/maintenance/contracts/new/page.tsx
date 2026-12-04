'use client';

import { useRouter } from 'next/navigation';
import { can } from '@/features/auth/permissions';
import { useCreateContract } from '@/features/contracts/api';
import { ContractForm } from '@/components/contracts/contract-form';
import { RequireRole } from '@/components/layout/require-role';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { useToast } from '@/components/ui/toast';

export default function NewContractPage() {
  const router = useRouter();
  const create = useCreateContract();
  const toast = useToast();
  return (
    <RequireRole allow={can.manageProperty}>
      <PageHeader
        breadcrumbs={[{ label: 'Contrats de maintenance', href: '/maintenance/contracts' }, { label: 'Nouveau contrat' }]}
        title="Nouveau contrat de maintenance"
      />
      <Panel className="max-w-3xl">
        <ContractForm
          submitLabel="Créer le contrat"
          onSubmit={async (input) => {
            try {
              const c = await create.mutateAsync(input);
              toast({ title: 'Contrat créé', description: `${c.plannedTasks} visite(s) planifiée(s).`, tone: 'success' });
              router.push(`/maintenance/contracts/${c.id}`);
            } catch (err) {
              toast({ title: 'Création impossible', description: err instanceof Error ? err.message : undefined, tone: 'error' });
              throw err;
            }
          }}
        />
      </Panel>
    </RequireRole>
  );
}
