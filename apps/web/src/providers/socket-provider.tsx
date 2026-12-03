'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ServerToClientEvents } from '@r13/shared';
import { getSocket, type R13Socket } from '@/lib/socket';
import { useToast } from '@/components/ui/toast';
import { useAuth } from './auth-provider';

interface SocketContextValue {
  socket: R13Socket | null;
  connected: boolean;
}

const SocketContext = createContext<SocketContextValue>({ socket: null, connected: false });

/**
 * Maintains the authenticated Socket.IO connection and applies global reactions:
 * in-app notifications (toast + badge) and invalidation of booking/maintenance data.
 * Pages subscribe to specific calendar channels through `useCalendarRealtime`.
 */
export function SocketProvider({ children }: { children: ReactNode }) {
  const { status, user } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [socket, setSocket] = useState<R13Socket | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (status !== 'authenticated') return;
    const s = getSocket();
    setSocket(s);
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);
    const invalidateBookings = () => {
      void queryClient.invalidateQueries({ queryKey: ['bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    };
    const invalidateMaintenance = () => {
      void queryClient.invalidateQueries({ queryKey: ['maintenance'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    };
    const invalidateRooms = () => {
      void queryClient.invalidateQueries({ queryKey: ['rooms'] });
      void queryClient.invalidateQueries({ queryKey: ['buildings'] });
    };

    const onNotification = (n: Parameters<ServerToClientEvents['notification:new']>[0]) => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      toast({ title: n.title, description: n.body, href: n.link ?? undefined });
      invalidateBookings();
    };
    const onRoomChange = () => {
      invalidateMaintenance();
      invalidateRooms();
    };
    const bookingEvents = [
      'booking:created',
      'booking:confirmed',
      'booking:updated',
      'booking:cancelled',
      'booking:arbitration_required',
      'booking:arbitration_resolved',
    ] as const;

    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);
    s.on('notification:new', onNotification);
    for (const ev of bookingEvents) s.on(ev, invalidateBookings);
    s.on('maintenance:ticket_updated', invalidateMaintenance);
    s.on('maintenance:room_blocked', onRoomChange);
    s.on('maintenance:room_released', onRoomChange);
    s.on('calendar:room_updated', invalidateRooms);

    if (!s.connected) s.connect();
    else setConnected(true);

    return () => {
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
      s.off('notification:new', onNotification);
      for (const ev of bookingEvents) s.off(ev, invalidateBookings);
      s.off('maintenance:ticket_updated', invalidateMaintenance);
      s.off('maintenance:room_blocked', onRoomChange);
      s.off('maintenance:room_released', onRoomChange);
      s.off('calendar:room_updated', invalidateRooms);
    };
    // Reconnect with the new identity when the user changes.
  }, [status, user?.id, queryClient, toast]);

  return <SocketContext.Provider value={{ socket, connected }}>{children}</SocketContext.Provider>;
}

export function useSocket() {
  return useContext(SocketContext);
}
