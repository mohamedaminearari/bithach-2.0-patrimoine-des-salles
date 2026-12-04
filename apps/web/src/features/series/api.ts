'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BookingConfirmation,
  CheckinVerification,
  OccurrenceRebookInput,
  SemesterSeries,
  SemesterSeriesInput,
  SemesterSeriesListItem,
  SeriesBulkResult,
  SeriesPreviewResult,
  SeriesQrConfirmation,
} from '@r13/shared';
import { api } from '@/lib/api-client';

export const seriesKeys = {
  all: ['booking-series'] as const,
  list: (scope: 'mine' | 'manage', includeCancelled: boolean) => ['booking-series', 'list', scope, includeCancelled] as const,
  detail: (id: string) => ['booking-series', 'detail', id] as const,
  qr: (id: string) => ['booking-series', 'qr', id] as const,
};

export function useSeriesList(scope: 'mine' | 'manage', includeCancelled = false, enabled = true) {
  return useQuery({
    queryKey: seriesKeys.list(scope, includeCancelled),
    queryFn: () => api.get<SemesterSeriesListItem[]>('/booking-series', { scope, includeCancelled }),
    enabled,
  });
}

export function useSeries(id: string | undefined) {
  return useQuery({ queryKey: seriesKeys.detail(id ?? ''), queryFn: () => api.get<SemesterSeries>(`/booking-series/${id}`), enabled: !!id });
}

export function useSeriesQr(id: string | undefined, enabled: boolean) {
  return useQuery({ queryKey: seriesKeys.qr(id ?? ''), queryFn: () => api.get<SeriesQrConfirmation>(`/booking-series/${id}/qr`), enabled: !!id && enabled });
}

export function usePreviewSeries() {
  return useMutation({ mutationFn: (input: SemesterSeriesInput) => api.post<SeriesPreviewResult>('/booking-series/preview', input) });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: seriesKeys.all });
    void qc.invalidateQueries({ queryKey: ['bookings'] });
    void qc.invalidateQueries({ queryKey: ['calendar'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
}

export function useCreateSeries() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: (input: SemesterSeriesInput) => api.post<SemesterSeries>('/booking-series', input), onSuccess: invalidate });
}

export function useSeriesActions(id: string) {
  const qc = useQueryClient();
  const invalidate = useInvalidate();
  const onBulk = (r: SeriesBulkResult) => {
    qc.setQueryData(seriesKeys.detail(id), r.series);
    invalidate();
  };
  return {
    approve: useMutation({ mutationFn: (note?: string) => api.post<SeriesBulkResult>(`/booking-series/${id}/approve`, { note }), onSuccess: onBulk }),
    refuse: useMutation({ mutationFn: (note: string) => api.post<SeriesBulkResult>(`/booking-series/${id}/refuse`, { note }), onSuccess: onBulk }),
    cancel: useMutation({
      mutationFn: (input: { reason?: string; fromDate?: string }) => api.post<SeriesBulkResult>(`/booking-series/${id}/cancel`, input),
      onSuccess: onBulk,
    }),
    relocate: useMutation({
      mutationFn: (input: { roomId: string; fromDate?: string }) => api.post<SeriesBulkResult>(`/booking-series/${id}/relocate`, input),
      onSuccess: onBulk,
    }),
    rebook: useMutation({
      mutationFn: ({ index, ...input }: OccurrenceRebookInput & { index: number }) =>
        api.post<SemesterSeries>(`/booking-series/${id}/occurrences/${index}/rebook`, input),
      onSuccess: (s) => {
        qc.setQueryData(seriesKeys.detail(id), s);
        invalidate();
      },
    }),
    revokeQr: useMutation({
      mutationFn: () => api.post<SeriesQrConfirmation>(`/booking-series/${id}/qr/revoke`, {}),
      onSuccess: (r) => qc.setQueryData(seriesKeys.qr(id), r),
    }),
  };
}

// ---------------------------------------------------------------------------
// Confirmation & check-in
// ---------------------------------------------------------------------------
export function useBookingConfirmation(id: string | undefined) {
  return useQuery({
    queryKey: ['bookings', 'confirmation', id ?? ''],
    queryFn: () => api.get<BookingConfirmation>(`/bookings/${id}/confirmation`),
    enabled: !!id,
  });
}

export function useConfirmationActions(id: string) {
  const qc = useQueryClient();
  const set = (c: BookingConfirmation) => qc.setQueryData(['bookings', 'confirmation', id], c);
  return {
    revoke: useMutation({ mutationFn: (reason?: string) => api.post<BookingConfirmation>(`/bookings/${id}/qr/revoke`, { reason }), onSuccess: set }),
    manualCheckIn: useMutation({ mutationFn: () => api.post<BookingConfirmation>(`/bookings/${id}/check-in`, {}), onSuccess: set }),
  };
}

export function useVerifyToken(token: string | undefined) {
  return useQuery({
    queryKey: ['check-in', 'verify', token ?? ''],
    queryFn: () => api.post<CheckinVerification>('/check-in/verify', { token }),
    enabled: !!token,
    retry: false,
  });
}

export function useCheckIn(token: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<CheckinVerification>('/check-in', { token }),
    onSuccess: (v) => qc.setQueryData(['check-in', 'verify', token], v),
  });
}
