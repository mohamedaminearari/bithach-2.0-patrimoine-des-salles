'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AdminUser,
  AuditLogEntry,
  DashboardSummary,
  OccupancyReport,
  PriorityRule,
  PriorityRulesUpdateInput,
  UserRole,
  UserRoleUpdateInput,
} from '@r13/shared';
import { api } from '@/lib/api-client';

export function useDashboard() {
  return useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<DashboardSummary>('/users/me/dashboard') });
}

export function useAdminUsers(filters: { q?: string; role?: UserRole[]; page?: number; pageSize?: number }) {
  return useQuery({
    queryKey: ['admin', 'users', filters],
    queryFn: () => api.list<AdminUser>('/admin/users', { ...filters }),
    placeholderData: keepPreviousData,
  });
}

export function useUpdateUserRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: UserRoleUpdateInput & { id: string }) => api.patch<AdminUser>(`/admin/users/${id}/role`, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin'] }),
  });
}

export function useAdminPriorityRules() {
  return useQuery({ queryKey: ['admin', 'priority-rules'], queryFn: () => api.get<PriorityRule[]>('/admin/priority-rules') });
}

export function useUpdatePriorityRules() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PriorityRulesUpdateInput) => api.put<PriorityRule[]>('/admin/priority-rules', input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'priority-rules'] });
      void qc.invalidateQueries({ queryKey: ['priority-rules'] });
    },
  });
}

export function useAuditLogs(filters: { entityType?: string; action?: string; page?: number; pageSize?: number }) {
  return useQuery({
    queryKey: ['admin', 'audit', filters],
    queryFn: () => api.list<AuditLogEntry>('/admin/audit-logs', { ...filters }),
    placeholderData: keepPreviousData,
  });
}

export function useOccupancyReport(params: { from: string; to: string; buildingId?: string }) {
  return useQuery({
    queryKey: ['admin', 'occupancy', params],
    queryFn: () => api.get<OccupancyReport>('/admin/reports/occupancy', params),
    placeholderData: keepPreviousData,
  });
}
