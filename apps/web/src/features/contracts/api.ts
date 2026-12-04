'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ContractCreateInput,
  ContractState,
  ContractUpdateInput,
  ExpenseCreateInput,
  MaintenanceContract,
  MaintenanceContractListItem,
  MaintenanceCostSummary,
  MaintenanceExpense,
  MaintenanceUrgency,
  PreventiveTask,
  PreventiveTaskState,
} from '@r13/shared';
import { api } from '@/lib/api-client';

export function useContracts(filters: { state?: ContractState[]; buildingId?: string; q?: string }) {
  return useQuery({
    queryKey: ['contracts', 'list', filters],
    queryFn: () => api.get<MaintenanceContractListItem[]>('/maintenance-contracts', { ...filters }),
    placeholderData: keepPreviousData,
  });
}

export function useContract(id: string | undefined) {
  return useQuery({ queryKey: ['contracts', 'detail', id ?? ''], queryFn: () => api.get<MaintenanceContract>(`/maintenance-contracts/${id}`), enabled: !!id });
}

export function usePreventiveTasks(filters: { state?: PreventiveTaskState[]; contractId?: string; buildingId?: string; from?: string; to?: string; limit?: number }) {
  return useQuery({
    queryKey: ['contracts', 'tasks', filters],
    queryFn: () => api.get<PreventiveTask[]>('/maintenance-contracts/tasks', { ...filters }),
  });
}

export function useCostSummary(filters: { from: string; to: string; buildingId?: string; contractId?: string }) {
  return useQuery({
    queryKey: ['contracts', 'costs', filters],
    queryFn: () => api.get<MaintenanceCostSummary>('/maintenance-contracts/costs', { ...filters }),
    placeholderData: keepPreviousData,
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['contracts'] });
    void qc.invalidateQueries({ queryKey: ['property'] });
  };
}

export function useCreateContract() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (input: ContractCreateInput) => api.post<MaintenanceContract>('/maintenance-contracts', input), onSuccess: invalidate });
}

export function useContractActions(id: string) {
  const invalidate = useInvalidate();
  return {
    update: useMutation({ mutationFn: (input: ContractUpdateInput) => api.patch<MaintenanceContract>(`/maintenance-contracts/${id}`, input), onSuccess: invalidate }),
    schedule: useMutation({
      mutationFn: () => api.post<{ generated: number; cancelled: number }>(`/maintenance-contracts/${id}/schedule`, {}),
      onSuccess: invalidate,
    }),
  };
}

export function useTaskActions() {
  const qc = useQueryClient();
  const invalidate = useInvalidate();
  return {
    ticket: useMutation({
      mutationFn: ({ id, ...input }: { id: string; roomId: string; urgency?: MaintenanceUrgency; description?: string }) =>
        api.post<PreventiveTask>(`/maintenance-contracts/tasks/${id}/ticket`, input),
      onSuccess: () => {
        invalidate();
        void qc.invalidateQueries({ queryKey: ['maintenance'] });
      },
    }),
    complete: useMutation({
      mutationFn: ({ id, ...input }: { id: string; notes?: string; amount?: number | null; invoiceReference?: string }) =>
        api.post<PreventiveTask>(`/maintenance-contracts/tasks/${id}/complete`, input),
      onSuccess: invalidate,
    }),
    skip: useMutation({
      mutationFn: ({ id, notes }: { id: string; notes: string }) => api.post<PreventiveTask>(`/maintenance-contracts/tasks/${id}/skip`, { notes }),
      onSuccess: invalidate,
    }),
  };
}

export function useCreateExpense() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (input: ExpenseCreateInput) => api.post<MaintenanceExpense>('/maintenance-contracts/expenses', input), onSuccess: invalidate });
}
