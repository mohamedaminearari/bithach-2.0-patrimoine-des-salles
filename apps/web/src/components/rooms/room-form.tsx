'use client';

import { useState, type FormEvent } from 'react';
import { ROOM_STATUSES, ROOM_TYPES, roomCreateSchema, type EquipmentCode, type Room, type RoomStatus, type RoomType } from '@r13/shared';
import { useBuildings, useDepartments } from '@/features/rooms/api';
import { ApiError } from '@/lib/api-client';
import { m } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/states';
import { EquipmentToggleList } from './equipment';

export interface RoomFormValues {
  buildingId: string;
  departmentId: string | null;
  code: string;
  name: string;
  type: RoomType;
  floor: number;
  capacity: number;
  maxCapacity: number;
  status: RoomStatus;
  description: string | null;
  areaM2: number | null;
  equipment: { code: EquipmentCode; quantity: number }[];
}

export function RoomForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: Room;
  submitLabel: string;
  onSubmit: (values: RoomFormValues) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const buildings = useBuildings();
  const departments = useDepartments();
  const [v, setV] = useState({
    buildingId: initial?.buildingId ?? '',
    departmentId: initial?.departmentId ?? '',
    code: initial?.code ?? '',
    name: initial?.name ?? '',
    type: (initial?.type ?? 'tutorial_room') as RoomType,
    floor: String(initial?.floor ?? 0),
    capacity: String(initial?.capacity ?? ''),
    maxCapacity: String(initial?.maxCapacity ?? ''),
    status: (initial?.status ?? 'available') as RoomStatus,
    description: initial?.description ?? '',
    areaM2: initial?.areaM2 ? String(initial.areaM2) : '',
    equipment: (initial?.equipment.map((e) => e.code) ?? []) as EquipmentCode[],
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const values: RoomFormValues = {
      buildingId: v.buildingId,
      departmentId: v.departmentId || null,
      code: v.code,
      name: v.name,
      type: v.type,
      floor: Number(v.floor),
      capacity: Number(v.capacity),
      maxCapacity: Number(v.maxCapacity || v.capacity),
      status: v.status,
      description: v.description || null,
      areaM2: v.areaM2 ? Number(v.areaM2) : null,
      equipment: v.equipment.map((code) => ({ code, quantity: initial?.equipment.find((x) => x.code === code)?.quantity ?? 1 })),
    };
    const parsed = roomCreateSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await onSubmit(values);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fieldErrors);
        setFormError(err.code === 'CONFLICT' ? 'Ce code de salle existe déjà.' : err.message);
      } else setFormError('Enregistrement impossible.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      {formError && <Alert tone="danger">{formError}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Code" error={errors.code} hint="ex. B-207" required>
          {(p) => <Input {...p} value={v.code} onChange={set('code')} />}
        </Field>
        <Field label="Nom" error={errors.name} required>
          {(p) => <Input {...p} value={v.name} onChange={set('name')} />}
        </Field>
        <Field label="Bâtiment" error={errors.buildingId} required>
          {(p) => (
            <Select {...p} value={v.buildingId} onChange={set('buildingId')}>
              <option value="">Choisir…</option>
              {buildings.data?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Étage" error={errors.floor}>
          {(p) => <Input {...p} type="number" value={v.floor} onChange={set('floor')} />}
        </Field>
        <Field label="Type" error={errors.type} required>
          {(p) => (
            <Select {...p} value={v.type} onChange={set('type')}>
              {ROOM_TYPES.map((t) => (
                <option key={t} value={t}>
                  {m.roomType[t]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Département gestionnaire" error={errors.departmentId}>
          {(p) => (
            <Select {...p} value={v.departmentId} onChange={set('departmentId')}>
              <option value="">Mutualisée (faculté)</option>
              {departments.data?.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Capacité" error={errors.capacity} hint="Places assises nominales" required>
          {(p) => <Input {...p} type="number" min={1} value={v.capacity} onChange={set('capacity')} />}
        </Field>
        <Field label="Capacité maximale" error={errors.maxCapacity} hint="Limite de sécurité">
          {(p) => <Input {...p} type="number" min={1} value={v.maxCapacity} onChange={set('maxCapacity')} />}
        </Field>
        <Field label="Surface (m²)" error={errors.areaM2}>
          {(p) => <Input {...p} type="number" min={1} value={v.areaM2} onChange={set('areaM2')} />}
        </Field>
        <Field label="État" error={errors.status}>
          {(p) => (
            <Select {...p} value={v.status} onChange={set('status')}>
              {ROOM_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {m.roomStatus[s]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium text-ink-2">Équipements</span>
        <EquipmentToggleList value={v.equipment} onChange={(equipment) => setV((s) => ({ ...s, equipment }))} />
      </div>
      <Field label="Description" error={errors.description}>
        {(p) => <Textarea {...p} value={v.description} onChange={set('description')} />}
      </Field>
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button onClick={onCancel} disabled={saving}>
            {m.common.cancel}
          </Button>
        )}
        <Button type="submit" variant="primary" loading={saving}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
