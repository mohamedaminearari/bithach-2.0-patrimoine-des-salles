'use client';

import { useRouter } from 'next/navigation';
import { useCreateRoom } from '@/features/rooms/api';
import { can } from '@/features/auth/permissions';
import { RequireRole } from '@/components/layout/require-role';
import { RoomForm } from '@/components/rooms/room-form';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { useToast } from '@/components/ui/toast';

export default function NewRoomPage() {
  const router = useRouter();
  const toast = useToast();
  const create = useCreateRoom();
  return (
    <RequireRole allow={can.manageRooms}>
      <PageHeader
        title="Nouvelle salle"
        breadcrumbs={[{ label: 'Annuaire des salles', href: '/rooms' }, { label: 'Nouvelle salle' }]}
        description="La salle est créée dans votre périmètre de gestion (bâtiment, département ou faculté)."
      />
      <Panel className="max-w-3xl">
        <RoomForm
          submitLabel="Créer la salle"
          onCancel={() => router.back()}
          onSubmit={async (values) => {
            const room = await create.mutateAsync(values);
            toast({ title: `Salle ${room.code} créée`, tone: 'success' });
            router.push(`/rooms/${room.id}`);
          }}
        />
      </Panel>
    </RequireRole>
  );
}
