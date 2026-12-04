'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  MaintenancePlanInput,
  MaintenanceStatus,
  MaintenanceTicket,
  MaintenanceTicketSummary,
  MaintenanceTicketUpdateInput,
  MaintenanceUrgency,
  SignedUrl,
  UserRole,
} from '@r13/shared';
import { api } from '@/lib/api-client';

export interface TicketFilters {
  status?: MaintenanceStatus[];
  urgency?: MaintenanceUrgency[];
  roomId?: string;
  buildingId?: string;
  mine?: boolean;
  overdue?: boolean;
  recurrent?: boolean;
  q?: string;
  sort?: 'createdAt' | 'urgency' | 'status' | 'updatedAt' | 'dueAt';
  order?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export const maintenanceKeys = {
  all: ['maintenance'] as const,
  list: (f: TicketFilters) => ['maintenance', 'list', f] as const,
  detail: (id: string) => ['maintenance', 'detail', id] as const,
};

export function useTickets(filters: TicketFilters) {
  return useQuery({
    queryKey: maintenanceKeys.list(filters),
    queryFn: ({ signal }) => api.list<MaintenanceTicketSummary>('/maintenance/tickets', { ...filters }, signal),
    placeholderData: keepPreviousData,
  });
}

export function useTicket(id: string | undefined) {
  return useQuery({
    queryKey: maintenanceKeys.detail(id ?? ''),
    queryFn: () => api.get<MaintenanceTicket>(`/maintenance/tickets/${id}`),
    enabled: !!id,
  });
}

export function useAssignableAgents(roomId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['assignable', roomId],
    queryFn: () => api.get<{ id: string; firstName: string; lastName: string; role: UserRole }[]>('/users/assignable', { roomId }),
    enabled: !!roomId && enabled,
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return (ticket?: MaintenanceTicket) => {
    if (ticket) qc.setQueryData(maintenanceKeys.detail(ticket.id), ticket);
    void qc.invalidateQueries({ queryKey: maintenanceKeys.all });
    void qc.invalidateQueries({ queryKey: ['rooms'] });
    void qc.invalidateQueries({ queryKey: ['calendar'] });
    void qc.invalidateQueries({ queryKey: ['bookings'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
}

export function useReportFault() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (form: FormData) => api.upload<MaintenanceTicket>('/maintenance/tickets', form),
    onSuccess: (t) => invalidate(t),
  });
}

export function useTicketActions(id: string) {
  const invalidate = useInvalidate();
  const opts = { onSuccess: (t: MaintenanceTicket) => invalidate(t) };
  return {
    update: useMutation({ mutationFn: (input: MaintenanceTicketUpdateInput) => api.patch<MaintenanceTicket>(`/maintenance/tickets/${id}`, input), ...opts }),
    plan: useMutation({ mutationFn: (input: MaintenancePlanInput) => api.post<MaintenanceTicket>(`/maintenance/tickets/${id}/plan`, input), ...opts }),
    start: useMutation({ mutationFn: (note?: string) => api.post<MaintenanceTicket>(`/maintenance/tickets/${id}/start`, { note }), ...opts }),
    complete: useMutation({
      mutationFn: (resolutionNotes: string) => api.post<MaintenanceTicket>(`/maintenance/tickets/${id}/complete`, { resolutionNotes }),
      ...opts,
    }),
    accept: useMutation({
      mutationFn: (input: { note?: string; finalCost?: number | null }) => api.post<MaintenanceTicket>(`/maintenance/tickets/${id}/accept`, input),
      ...opts,
    }),
    upload: useMutation({ mutationFn: (form: FormData) => api.upload<MaintenanceTicket>(`/maintenance/tickets/${id}/attachments`, form), ...opts }),
  };
}

export async function openAttachment(attachmentId: string): Promise<void> {
  const { url } = await api.get<SignedUrl>(`/maintenance/attachments/${attachmentId}/url`);
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function useAttachmentUrl(attachmentId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['attachment-url', attachmentId],
    queryFn: () => api.get<SignedUrl>(`/maintenance/attachments/${attachmentId}/url`),
    enabled: !!attachmentId && enabled,
    staleTime: 4 * 60_000,
  });
}
