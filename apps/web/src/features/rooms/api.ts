'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Building,
  Department,
  Equipment,
  EquipmentCode,
  MaintenanceTicketSummary,
  Room,
  RoomCreateInput,
  RoomEquipmentItem,
  RoomStatus,
  RoomType,
  RoomUpdateInput,
} from '@r13/shared';
import { api } from '@/lib/api-client';

export interface RoomFilters {
  q?: string;
  buildingId?: string;
  departmentId?: string;
  type?: RoomType[];
  status?: RoomStatus[];
  minCapacity?: number;
  minExamCapacity?: number;
  equipment?: EquipmentCode[];
  availableFrom?: string;
  availableTo?: string;
  onlyAvailable?: boolean;
  sort?: 'code' | 'name' | 'capacity' | 'building' | 'type';
  order?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export const roomKeys = {
  all: ['rooms'] as const,
  list: (f: RoomFilters) => ['rooms', 'list', f] as const,
  detail: (id: string) => ['rooms', 'detail', id] as const,
  history: (id: string) => ['maintenance', 'room-history', id] as const,
};

export function useRooms(filters: RoomFilters, enabled = true) {
  return useQuery({
    queryKey: roomKeys.list(filters),
    queryFn: ({ signal }) => api.list<Room>('/rooms', { ...filters }, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useRoom(id: string | undefined) {
  return useQuery({
    queryKey: roomKeys.detail(id ?? ''),
    queryFn: () => api.get<Room>(`/rooms/${id}`),
    enabled: !!id,
  });
}

export function useRoomHistory(id: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: roomKeys.history(id ?? ''),
    queryFn: () => api.get<MaintenanceTicketSummary[]>(`/maintenance/rooms/${id}/history`),
    enabled: !!id && enabled,
  });
}

export function useBuildings() {
  return useQuery({ queryKey: ['buildings'], queryFn: () => api.get<Building[]>('/buildings'), staleTime: 60_000 });
}

export function useDepartments() {
  return useQuery({ queryKey: ['departments'], queryFn: () => api.get<Department[]>('/departments'), staleTime: 10 * 60_000 });
}

export function useEquipmentCatalog() {
  return useQuery({ queryKey: ['equipment'], queryFn: () => api.get<Equipment[]>('/equipment'), staleTime: 10 * 60_000 });
}

export function useCreateRoom() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: RoomCreateInput) => api.post<Room>('/rooms', input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: roomKeys.all });
      void qc.invalidateQueries({ queryKey: ['buildings'] });
    },
  });
}

export function useUpdateRoom(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: RoomUpdateInput) => api.patch<Room>(`/rooms/${id}`, input),
    onSuccess: (room) => {
      qc.setQueryData(roomKeys.detail(id), room);
      void qc.invalidateQueries({ queryKey: roomKeys.all });
      void qc.invalidateQueries({ queryKey: ['buildings'] });
    },
  });
}

export function useUpdateRoomEquipment(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (equipment: { code: EquipmentCode; quantity: number }[]) =>
      api.put<RoomEquipmentItem[]>(`/rooms/${id}/equipment`, { equipment }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: roomKeys.all }),
  });
}
