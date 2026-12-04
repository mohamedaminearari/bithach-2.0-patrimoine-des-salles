'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { MonthlyOccupancyReport, RoomMonthlyOccupancy } from '@r13/shared';
import { api } from '@/lib/api-client';

export function useMonthlyOccupancy(params: { month: string; buildingId?: string; campusId?: string }) {
  return useQuery({
    queryKey: ['analytics', 'occupancy', params],
    queryFn: ({ signal }) => api.get<MonthlyOccupancyReport>('/analytics/occupancy/monthly', { ...params }, signal),
    placeholderData: keepPreviousData,
  });
}

export function useRoomMonthlyOccupancy(roomId: string | undefined, month: string) {
  return useQuery({
    queryKey: ['analytics', 'occupancy', 'room', roomId ?? '', month],
    queryFn: ({ signal }) => api.get<RoomMonthlyOccupancy>(`/analytics/occupancy/monthly/rooms/${roomId}`, { month }, signal),
    enabled: !!roomId,
    placeholderData: keepPreviousData,
  });
}
