'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BookingSocketPayload,
  BookingStatus,
  BookingType,
  CalendarResponse,
  CalendarSubscriptionPayload,
  RoomBlockedPayload,
  RoomType,
} from '@r13/shared';
import { api } from '@/lib/api-client';
import { useSocket } from '@/providers/socket-provider';

export interface CalendarParams {
  from: string;
  to: string;
  buildingId?: string;
  roomId?: string;
  departmentId?: string;
  roomType?: RoomType[];
  bookingType?: BookingType[];
  status?: BookingStatus[];
  includeMaintenance?: boolean;
}

export function useCalendar(params: CalendarParams, enabled = true) {
  return useQuery({
    queryKey: ['calendar', params],
    queryFn: ({ signal }) => api.get<CalendarResponse>('/calendar', { ...params }, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/**
 * Subscribes to calendar channels (room / building / department) and refreshes calendar
 * queries when the server announces a committed change. Returns the ids of recently
 * changed events so the UI can highlight them.
 */
export function useCalendarRealtime(channels: CalendarSubscriptionPayload[]) {
  const { socket, connected } = useSocket();
  const qc = useQueryClient();
  const [flashIds, setFlashIds] = useState<Set<string>>(new Set());
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const channelKey = useMemo(() => JSON.stringify(channels), [channels]);

  useEffect(() => {
    if (!socket) return;
    const list = JSON.parse(channelKey) as CalendarSubscriptionPayload[];
    const subscribe = () => list.forEach((c) => socket.emit('calendar:subscribe', c));
    if (socket.connected) subscribe();
    socket.on('connect', subscribe);

    const refresh = (id?: string) => {
      setLastUpdate(new Date());
      if (id) {
        setFlashIds((prev) => new Set(prev).add(id));
        setTimeout(() => setFlashIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        }), 2600);
      }
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void qc.invalidateQueries({ queryKey: ['calendar'] }), 120);
    };
    const onBooking = (p: BookingSocketPayload) => refresh(p.event.id);
    const onBlocked = (p: RoomBlockedPayload) => refresh(p.blockId);
    const onOther = () => refresh();
    const bookingEvents = ['booking:created', 'booking:confirmed', 'booking:updated', 'booking:cancelled'] as const;
    for (const ev of bookingEvents) socket.on(ev, onBooking);
    socket.on('maintenance:room_blocked', onBlocked);
    socket.on('maintenance:room_released', onOther);
    socket.on('calendar:room_updated', onOther);

    return () => {
      list.forEach((c) => socket.emit('calendar:unsubscribe', c));
      socket.off('connect', subscribe);
      for (const ev of bookingEvents) socket.off(ev, onBooking);
      socket.off('maintenance:room_blocked', onBlocked);
      socket.off('maintenance:room_released', onOther);
      socket.off('calendar:room_updated', onOther);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [socket, channelKey, qc]);

  return { flashIds, lastUpdate, connected };
}
