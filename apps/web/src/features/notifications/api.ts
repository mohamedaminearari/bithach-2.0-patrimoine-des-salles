'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Notification } from '@r13/shared';
import { api } from '@/lib/api-client';
import { useSocket } from '@/providers/socket-provider';

export function useNotifications(opts: { unread?: boolean; page?: number; pageSize?: number }) {
  return useQuery({
    queryKey: ['notifications', 'list', opts],
    queryFn: () => api.list<Notification>('/notifications', { ...opts }),
  });
}

export function useUnreadCount() {
  return useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: () => api.get<{ unread: number }>('/notifications/unread-count'),
    refetchInterval: 60_000,
  });
}

export function useMarkRead() {
  const qc = useQueryClient();
  const { socket } = useSocket();
  return useMutation({
    // Uses the socket channel when connected (spec event `notification:mark_read`), HTTP otherwise.
    mutationFn: (id: string) =>
      socket?.connected
        ? new Promise<void>((resolve, reject) =>
            socket.emit('notification:mark_read', { notificationId: id }, (res) => (res.ok ? resolve() : reject(new Error(res.error?.message)))),
          )
        : api.patch<void>(`/notifications/${id}/read`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
}

export function useMarkAllRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ updated: number }>('/notifications/read-all'),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
}
