'use client';

import { useRouter } from 'next/navigation';
import { useCreateRoom } from '@/features/rooms/api';
import { can } from '@/features/auth/permissions';
import { useI18n } from '@/providers/i18n-provider';
import { RequireRole } from '@/components/layout/require-role';
import { RoomForm } from '@/components/rooms/room-form';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { useToast } from '@/components/ui/toast';

export default function NewRoomPage() {
  const { m, t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const create = useCreateRoom();
  return (
    <RequireRole allow={can.manageRooms}>
      <PageHeader
        title={t({ fr: 'Nouvelle salle', en: 'New room', ar: 'قاعة جديدة' })}
        breadcrumbs={[{ label: m.nav.rooms, href: '/rooms' }, { label: t({ fr: 'Nouvelle salle', en: 'New room', ar: 'قاعة جديدة' }) }]}
        description={t({ fr: 'Créée dans votre périmètre.', en: 'Created in your scope.', ar: 'تُنشأ ضمن نطاقك.' })}
      />
      <Panel className="max-w-3xl">
        <RoomForm
          submitLabel={t({ fr: 'Créer la salle', en: 'Create room', ar: 'إنشاء القاعة' })}
          onCancel={() => router.back()}
          onSubmit={async (values) => {
            const room = await create.mutateAsync(values);
            toast({ title: t({ fr: 'Salle {code} créée', en: 'Room {code} created', ar: 'تم إنشاء القاعة {code}' }, { code: room.code }), tone: 'success' });
            router.push(`/rooms/${room.id}`);
          }}
        />
      </Panel>
    </RequireRole>
  );
}
