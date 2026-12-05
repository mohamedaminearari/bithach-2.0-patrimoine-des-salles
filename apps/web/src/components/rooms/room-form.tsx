'use client';

import { useState, type FormEvent } from 'react';
import { ROOM_STATUSES, ROOM_TYPES, roomCreateSchema, type EquipmentCode, type Room, type RoomStatus, type RoomType } from '@r13/shared';
import { useBuildings, useDepartments } from '@/features/rooms/api';
import { useI18n } from '@/providers/i18n-provider';
import { ApiError } from '@/lib/api-client';
import { localizeIssues } from '@/lib/i18n/validation';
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
  const { m, t } = useI18n();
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
      setErrors(localizeIssues(parsed.error.issues, t));
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await onSubmit(values);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fieldErrors);
        setFormError(
          err.code === 'CONFLICT'
            ? t({ fr: 'Ce code de salle existe déjà.', en: 'This room code already exists.', ar: 'رمز القاعة هذا موجود بالفعل.' })
            : err.message,
        );
      } else setFormError(t({ fr: 'Enregistrement impossible.', en: 'Unable to save.', ar: 'تعذّر الحفظ.' }));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      {formError && <Alert tone="danger">{formError}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t({ fr: 'Code', en: 'Code', ar: 'الرمز' })} error={errors.code} hint={t({ fr: 'ex. B-207', en: 'e.g. B-207', ar: 'مثال: B-207' })} required>
          {(p) => <Input {...p} dir="ltr" value={v.code} onChange={set('code')} />}
        </Field>
        <Field label={t({ fr: 'Nom', en: 'Name', ar: 'الاسم' })} error={errors.name} required>
          {(p) => <Input {...p} value={v.name} onChange={set('name')} />}
        </Field>
        <Field label={t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' })} error={errors.buildingId} required>
          {(p) => (
            <Select {...p} value={v.buildingId} onChange={set('buildingId')}>
              <option value="">{t({ fr: 'Choisir…', en: 'Select…', ar: 'اختر…' })}</option>
              {buildings.data?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={m.common.floor} error={errors.floor}>
          {(p) => <Input {...p} type="number" dir="ltr" value={v.floor} onChange={set('floor')} />}
        </Field>
        <Field label={t({ fr: 'Type', en: 'Type', ar: 'النوع' })} error={errors.type} required>
          {(p) => (
            <Select {...p} value={v.type} onChange={set('type')}>
              {ROOM_TYPES.map((rt) => (
                <option key={rt} value={rt}>
                  {m.roomType[rt]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t({ fr: 'Département gestionnaire', en: 'Managing department', ar: 'القسم المسيّر' })} error={errors.departmentId}>
          {(p) => (
            <Select {...p} value={v.departmentId} onChange={set('departmentId')}>
              <option value="">{t({ fr: 'Mutualisée (faculté)', en: 'Shared (faculty)', ar: 'مشتركة (الكلية)' })}</option>
              {departments.data?.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field
          label={t({ fr: 'Capacité', en: 'Capacity', ar: 'السعة' })}
          error={errors.capacity}
          hint={t({ fr: 'Places assises nominales', en: 'Nominal seating capacity', ar: 'عدد المقاعد الاسمي' })}
          required
        >
          {(p) => <Input {...p} type="number" min={1} dir="ltr" value={v.capacity} onChange={set('capacity')} />}
        </Field>
        <Field
          label={t({ fr: 'Capacité maximale', en: 'Maximum capacity', ar: 'السعة القصوى' })}
          error={errors.maxCapacity}
          hint={t({ fr: 'Limite de sécurité', en: 'Safety limit', ar: 'الحد الأمني' })}
        >
          {(p) => <Input {...p} type="number" min={1} dir="ltr" value={v.maxCapacity} onChange={set('maxCapacity')} />}
        </Field>
        <Field label={t({ fr: 'Surface (m²)', en: 'Area (m²)', ar: 'المساحة (م²)' })} error={errors.areaM2}>
          {(p) => <Input {...p} type="number" min={1} dir="ltr" value={v.areaM2} onChange={set('areaM2')} />}
        </Field>
        <Field label={t({ fr: 'État', en: 'Status', ar: 'الحالة' })} error={errors.status}>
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
        <span className="text-[13px] font-medium text-ink-2">{t({ fr: 'Équipements', en: 'Equipment', ar: 'العتاد' })}</span>
        <EquipmentToggleList value={v.equipment} onChange={(equipment) => setV((s) => ({ ...s, equipment }))} />
      </div>
      <Field label={t({ fr: 'Description', en: 'Description', ar: 'الوصف' })} error={errors.description}>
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
