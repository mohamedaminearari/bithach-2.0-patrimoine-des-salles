'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AssessmentCreateInput,
  AssessmentUpdateInput,
  BuildingAssessment,
  BuildingAssessmentSummary,
  BuildingPropertyUpdateInput,
  Campus,
  CampusCreateInput,
  FindingCreateInput,
  FloorUpdateInput,
  MaintenanceUrgency,
  PropertyBuildingDetail,
  PropertyDocument,
  PropertyTree,
} from '@r13/shared';
import { api } from '@/lib/api-client';

export const propertyKeys = {
  tree: ['property', 'tree'] as const,
  campuses: ['property', 'campuses'] as const,
  building: (id: string) => ['property', 'building', id] as const,
  assessments: (filters: { buildingId?: string; year?: number }) => ['property', 'assessments', filters] as const,
  assessment: (id: string) => ['property', 'assessment', id] as const,
};

export function usePropertyTree() {
  return useQuery({ queryKey: propertyKeys.tree, queryFn: () => api.get<PropertyTree>('/property/tree') });
}

export function useCampuses() {
  return useQuery({ queryKey: propertyKeys.campuses, queryFn: () => api.get<Campus[]>('/property/campuses'), staleTime: 60_000 });
}

export function usePropertyBuilding(id: string | undefined) {
  return useQuery({ queryKey: propertyKeys.building(id ?? ''), queryFn: () => api.get<PropertyBuildingDetail>(`/property/buildings/${id}`), enabled: !!id });
}

export function useAssessments(filters: { buildingId?: string; year?: number }, enabled = true) {
  return useQuery({
    queryKey: propertyKeys.assessments(filters),
    queryFn: () => api.get<BuildingAssessmentSummary[]>('/property/assessments', { ...filters }),
    enabled,
  });
}

export function useAssessment(id: string | undefined) {
  return useQuery({ queryKey: propertyKeys.assessment(id ?? ''), queryFn: () => api.get<BuildingAssessment>(`/property/assessments/${id}`), enabled: !!id });
}

function useInvalidateProperty() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['property'] });
    void qc.invalidateQueries({ queryKey: ['buildings'] });
  };
}

export function useCreateCampus() {
  const invalidate = useInvalidateProperty();
  return useMutation({ mutationFn: (input: CampusCreateInput) => api.post<Campus>('/property/campuses', input), onSuccess: invalidate });
}

export function useBuildingActions(id: string) {
  const qc = useQueryClient();
  const invalidate = useInvalidateProperty();
  const set = (d: PropertyBuildingDetail) => {
    qc.setQueryData(propertyKeys.building(id), d);
    invalidate();
  };
  return {
    update: useMutation({ mutationFn: (input: BuildingPropertyUpdateInput) => api.patch<PropertyBuildingDetail>(`/property/buildings/${id}`, input), onSuccess: set }),
    updateFloor: useMutation({
      mutationFn: ({ level, ...input }: FloorUpdateInput & { level: number }) => api.put<PropertyBuildingDetail>(`/property/buildings/${id}/floors/${level}`, input),
      onSuccess: set,
    }),
    upload: useMutation({ mutationFn: (form: FormData) => api.upload<PropertyDocument>(`/property/buildings/${id}/documents`, form), onSuccess: invalidate }),
    removeDocument: useMutation({ mutationFn: (documentId: string) => api.delete<void>(`/property/documents/${documentId}`), onSuccess: invalidate }),
    createAssessment: useMutation({
      mutationFn: (input: AssessmentCreateInput) => api.post<BuildingAssessment>(`/property/buildings/${id}/assessments`, input),
      onSuccess: invalidate,
    }),
  };
}

export async function documentUrl(id: string): Promise<string> {
  const { url } = await api.get<{ url: string }>(`/property/documents/${id}/url`);
  return url;
}

export function useAssessmentActions(id: string) {
  const qc = useQueryClient();
  const set = (a: BuildingAssessment) => {
    qc.setQueryData(propertyKeys.assessment(id), a);
    void qc.invalidateQueries({ queryKey: ['property', 'assessments'] });
    void qc.invalidateQueries({ queryKey: ['property', 'building'] });
    void qc.invalidateQueries({ queryKey: ['property', 'tree'] });
  };
  return {
    update: useMutation({ mutationFn: (input: AssessmentUpdateInput) => api.patch<BuildingAssessment>(`/property/assessments/${id}`, input), onSuccess: set }),
    complete: useMutation({ mutationFn: () => api.post<BuildingAssessment>(`/property/assessments/${id}/complete`, {}), onSuccess: set }),
    addFinding: useMutation({ mutationFn: (input: FindingCreateInput) => api.post<BuildingAssessment>(`/property/assessments/${id}/findings`, input), onSuccess: set }),
    removeFinding: useMutation({ mutationFn: (findingId: string) => api.delete<BuildingAssessment>(`/property/findings/${findingId}`), onSuccess: set }),
    createTicket: useMutation({
      mutationFn: ({ findingId, ...input }: { findingId: string; roomId?: string; urgency?: MaintenanceUrgency }) =>
        api.post<BuildingAssessment>(`/property/findings/${findingId}/ticket`, input),
      onSuccess: (a) => {
        set(a);
        void qc.invalidateQueries({ queryKey: ['maintenance'] });
      },
    }),
  };
}
