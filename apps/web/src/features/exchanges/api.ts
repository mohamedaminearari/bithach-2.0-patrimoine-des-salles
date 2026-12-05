'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DepartmentExchange, ExchangeCreateInput, ExchangeResponseInput, ExchangeStatus } from '@r13/shared';
import { api } from '@/lib/api-client';

export interface ExchangeFilters {
  status?: ExchangeStatus;
  q?: string;
  page?: number;
  pageSize?: number;
}

export const exchangeKeys = {
  all: ['exchanges'] as const,
  list: (filters: ExchangeFilters) => ['exchanges', 'list', filters] as const,
};

export function useExchanges(filters: ExchangeFilters = {}) {
  return useQuery({
    queryKey: exchangeKeys.list(filters),
    queryFn: ({ signal }) => api.list<DepartmentExchange>('/exchanges', { ...filters }, signal),
    placeholderData: keepPreviousData,
  });
}

function useInvalidateExchanges() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: exchangeKeys.all });
    void qc.invalidateQueries({ queryKey: ['notifications'] });
  };
}

export function useCreateExchange() {
  const invalidate = useInvalidateExchanges();
  return useMutation({
    mutationFn: (input: ExchangeCreateInput) => api.post<DepartmentExchange>('/exchanges', input),
    onSuccess: invalidate,
  });
}

export function useRespondToExchange() {
  const invalidate = useInvalidateExchanges();
  return useMutation({
    mutationFn: ({ id, ...input }: ExchangeResponseInput & { id: string }) =>
      api.patch<DepartmentExchange>(`/exchanges/${id}/response`, input),
    onSuccess: invalidate,
  });
}
