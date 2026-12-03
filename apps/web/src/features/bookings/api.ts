'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Arbitration,
  Booking,
  BookingAlternative,
  BookingArbitrateInput,
  BookingCreateInput,
  BookingCreateResult,
  BookingStatus,
  BookingType,
  PriorityRule,
} from '@r13/shared';
import { api } from '@/lib/api-client';

export interface BookingFilters {
  status?: BookingStatus[];
  bookingType?: BookingType[];
  roomId?: string;
  buildingId?: string;
  from?: string;
  to?: string;
  q?: string;
  flagged?: boolean;
  sort?: 'startsAt' | 'createdAt' | 'priority';
  order?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export const bookingKeys = {
  all: ['bookings'] as const,
  list: (scope: 'all' | 'my', f: BookingFilters) => ['bookings', scope, f] as const,
  detail: (id: string) => ['bookings', 'detail', id] as const,
  alternatives: (id: string) => ['bookings', 'alternatives', id] as const,
  arbitrations: (status: string) => ['bookings', 'arbitrations', status] as const,
};

export function useBookings(filters: BookingFilters, scope: 'all' | 'my' = 'all') {
  return useQuery({
    queryKey: bookingKeys.list(scope, filters),
    queryFn: ({ signal }) => api.list<Booking>(scope === 'my' ? '/bookings/my' : '/bookings', { ...filters }, signal),
    placeholderData: keepPreviousData,
  });
}

export function useBooking(id: string | undefined) {
  return useQuery({
    queryKey: bookingKeys.detail(id ?? ''),
    queryFn: () => api.get<Booking>(`/bookings/${id}`),
    enabled: !!id,
  });
}

export function useAlternatives(id: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: bookingKeys.alternatives(id ?? ''),
    queryFn: () => api.get<BookingAlternative[]>(`/bookings/${id}/alternatives`, { limit: 5 }),
    enabled: !!id && enabled,
  });
}

export function usePriorityRules() {
  return useQuery({ queryKey: ['priority-rules'], queryFn: () => api.get<PriorityRule[]>('/priority-rules'), staleTime: 5 * 60_000 });
}

export function useArbitrations(status: 'pending' | 'resolved' | 'all') {
  return useQuery({
    queryKey: bookingKeys.arbitrations(status),
    queryFn: () => api.get<Arbitration[]>('/bookings/arbitrations', { status }),
  });
}

function useInvalidateBookings() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: bookingKeys.all });
    void qc.invalidateQueries({ queryKey: ['calendar'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
    void qc.invalidateQueries({ queryKey: ['rooms'] });
  };
}

export function useCreateBooking() {
  const invalidate = useInvalidateBookings();
  return useMutation({
    mutationFn: (input: BookingCreateInput) => api.post<BookingCreateResult>('/bookings', input),
    onSuccess: invalidate,
  });
}

export function useBookingAction(id: string) {
  const invalidate = useInvalidateBookings();
  const opts = { onSuccess: invalidate };
  return {
    cancel: useMutation({ mutationFn: (reason?: string) => api.patch<Booking>(`/bookings/${id}/cancel`, { reason }), ...opts }),
    approve: useMutation({ mutationFn: (note?: string) => api.post<Booking>(`/bookings/${id}/approve`, { note }), ...opts }),
    refuse: useMutation({ mutationFn: (note: string) => api.post<Booking>(`/bookings/${id}/refuse`, { note }), ...opts }),
    relocate: useMutation({
      mutationFn: (input: { roomId: string; note?: string }) => api.post<Booking>(`/bookings/${id}/relocate`, input),
      ...opts,
    }),
  };
}

export function useArbitrate() {
  const invalidate = useInvalidateBookings();
  return useMutation({
    mutationFn: ({ bookingId, ...input }: BookingArbitrateInput & { bookingId: string }) =>
      api.post<Arbitration>(`/bookings/${bookingId}/arbitrate`, input),
    onSuccess: invalidate,
  });
}
