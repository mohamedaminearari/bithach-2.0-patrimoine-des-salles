'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AssignmentPlan,
  AssignmentPlanCreateInput,
  AssignmentPlanSummary,
  Booking,
  BuildingOpeningHours,
  OpeningHoursUpdateInput,
  CalendarDerogation,
  ClockAdvanceResult,
  ClockState,
  DepartmentDashboard,
  FacultyDashboard,
  InventoryAsset,
  InventoryCreateInput,
  InventoryMoveInput,
  MaintenanceDashboard,
  RectorateDashboard,
  RoomAssignmentUpdateInput,
  RuleSettings,
  RuleSettingsUpdateInput,
  Semester,
  UniversityCalendar,
} from '@r13/shared';
import { api } from '@/lib/api-client';

// ---------------------------------------------------------------------------
// University calendar, semesters, derogations (RG-04)
// ---------------------------------------------------------------------------
export function useUniversityCalendar() {
  return useQuery({ queryKey: ['university', 'calendar'], queryFn: () => api.get<UniversityCalendar>('/university/calendar'), staleTime: 300_000 });
}

/** RG-05: opening hours of a building (default of the rectorate or specific). */
export function useOpeningHours(buildingId: string | undefined) {
  return useQuery({
    queryKey: ['university', 'opening-hours', buildingId ?? ''],
    queryFn: () => api.get<BuildingOpeningHours>(`/university/buildings/${buildingId}/opening-hours`),
    enabled: !!buildingId,
  });
}

export function useSetOpeningHours(buildingId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: OpeningHoursUpdateInput) => api.put<BuildingOpeningHours>(`/university/buildings/${buildingId}/opening-hours`, input),
    onSuccess: (data) => {
      qc.setQueryData(['university', 'opening-hours', buildingId], data);
      void qc.invalidateQueries({ queryKey: ['rooms'] });
    },
  });
}

export function useSemesters() {
  return useQuery({ queryKey: ['university', 'semesters'], queryFn: () => api.get<Semester[]>('/university/semesters'), staleTime: 300_000 });
}

export function useDerogations() {
  return useQuery({ queryKey: ['university', 'derogations'], queryFn: () => api.get<CalendarDerogation[]>('/university/derogations') });
}

export function useCreateDerogation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { onDate: string; roomId?: string; reason: string }) => api.post<CalendarDerogation>('/university/derogations', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['university', 'derogations'] }),
  });
}

// ---------------------------------------------------------------------------
// Rule settings & demo clock
// ---------------------------------------------------------------------------
export function useRuleSettings() {
  return useQuery({ queryKey: ['settings', 'rules'], queryFn: () => api.get<RuleSettings>('/settings/rules') });
}

export function useUpdateRuleSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: RuleSettingsUpdateInput) => api.put<RuleSettings>('/admin/rule-settings', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings', 'rules'] }),
  });
}

export function useClock() {
  return useQuery({ queryKey: ['settings', 'clock'], queryFn: () => api.get<ClockState>('/settings/clock'), refetchInterval: 30_000 });
}

export function useClockActions() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries();
  return {
    advance: useMutation({
      mutationFn: (hours: number) => api.post<ClockAdvanceResult>('/admin/clock/advance', { hours, runJobs: true }),
      onSuccess: done,
    }),
    reset: useMutation({ mutationFn: () => api.post<ClockState>('/admin/clock/reset', {}), onSuccess: done }),
  };
}

// ---------------------------------------------------------------------------
// Semester assignment (M2 / W1)
// ---------------------------------------------------------------------------
export const assignmentKeys = {
  list: (semesterId?: string) => ['assignments', 'list', semesterId ?? ''] as const,
  plan: (id: string) => ['assignments', 'plan', id] as const,
};

export function useAssignmentPlans(semesterId?: string) {
  return useQuery({
    queryKey: assignmentKeys.list(semesterId),
    queryFn: () => api.get<AssignmentPlanSummary[]>('/assignments/plans', { semesterId }),
    placeholderData: keepPreviousData,
  });
}

export function useAssignmentPlan(id: string | undefined) {
  return useQuery({ queryKey: assignmentKeys.plan(id ?? ''), queryFn: () => api.get<AssignmentPlan>(`/assignments/plans/${id}`), enabled: !!id });
}

export function usePreviousSemester(semesterId: string | undefined) {
  return useQuery({
    queryKey: ['assignments', 'previous', semesterId ?? ''],
    queryFn: () => api.get<Semester | null>(`/assignments/semesters/${semesterId}/previous`),
    enabled: !!semesterId,
  });
}

export function useAssignmentActions() {
  const qc = useQueryClient();
  const refresh = (plan: AssignmentPlan) => {
    qc.setQueryData(assignmentKeys.plan(plan.id), plan);
    void qc.invalidateQueries({ queryKey: ['assignments', 'list'] });
  };
  return {
    create: useMutation({ mutationFn: (input: AssignmentPlanCreateInput) => api.post<AssignmentPlan>('/assignments/plans', input), onSuccess: refresh }),
    update: useMutation({
      mutationFn: ({ planId, roomId, ...input }: RoomAssignmentUpdateInput & { planId: string; roomId: string }) =>
        api.put<AssignmentPlan>(`/assignments/plans/${planId}/rooms/${roomId}`, input),
      onSuccess: refresh,
    }),
    publish: useMutation({
      mutationFn: ({ planId, note }: { planId: string; note?: string }) => api.post<AssignmentPlan>(`/assignments/plans/${planId}/publish`, { note }),
      onSuccess: refresh,
    }),
  };
}

// ---------------------------------------------------------------------------
// Inventory (RG-15)
// ---------------------------------------------------------------------------
export interface InventoryFilters {
  roomId?: string;
  buildingId?: string;
  condition?: string;
  q?: string;
  page?: number;
  pageSize?: number;
}

export function useInventory(filters: InventoryFilters) {
  return useQuery({
    queryKey: ['inventory', 'list', filters],
    queryFn: ({ signal }) => api.list<InventoryAsset>('/inventory/assets', { ...filters }, signal),
    placeholderData: keepPreviousData,
  });
}

export function useInventoryAsset(id: string | undefined) {
  return useQuery({ queryKey: ['inventory', 'asset', id ?? ''], queryFn: () => api.get<InventoryAsset>(`/inventory/assets/${id}`), enabled: !!id });
}

export function useInventoryActions() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['inventory'] });
  return {
    create: useMutation({ mutationFn: (input: InventoryCreateInput) => api.post<InventoryAsset>('/inventory/assets', input), onSuccess: done }),
    move: useMutation({
      mutationFn: ({ id, ...input }: InventoryMoveInput & { id: string }) => api.post<InventoryAsset>(`/inventory/assets/${id}/move`, input),
      onSuccess: done,
    }),
  };
}

// ---------------------------------------------------------------------------
// Dashboards (M9)
// ---------------------------------------------------------------------------
export function useDepartmentDashboard(enabled: boolean, departmentId?: string) {
  return useQuery({
    queryKey: ['dashboards', 'department', departmentId ?? ''],
    queryFn: () => api.get<DepartmentDashboard>('/dashboards/department', { departmentId }),
    enabled,
  });
}
export function useMaintenanceDashboard(enabled: boolean) {
  return useQuery({ queryKey: ['dashboards', 'maintenance'], queryFn: () => api.get<MaintenanceDashboard>('/dashboards/maintenance'), enabled });
}
export function useFacultyDashboard(enabled: boolean, facultyId?: string) {
  return useQuery({
    queryKey: ['dashboards', 'faculty', facultyId ?? ''],
    queryFn: () => api.get<FacultyDashboard>('/dashboards/faculty', { facultyId }),
    enabled,
  });
}
export function useRectorateDashboard(enabled: boolean) {
  return useQuery({ queryKey: ['dashboards', 'rectorate'], queryFn: () => api.get<RectorateDashboard>('/dashboards/rectorate'), enabled });
}

// ---------------------------------------------------------------------------
// Bookings — RG-11 usage declaration
// ---------------------------------------------------------------------------
export function useDeclareUsage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, used }: { id: string; used: boolean }) => api.post<Booking>(`/bookings/${id}/usage`, { used }),
    onSuccess: (b) => qc.invalidateQueries({ queryKey: ['bookings'] }).then(() => qc.setQueryData(['bookings', 'detail', b.id], b)),
  });
}
