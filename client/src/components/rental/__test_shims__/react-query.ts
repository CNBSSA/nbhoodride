const pendingKey = "__wo11156OwnerCarSavePending";

export function setOwnerCarSavePending(pending: boolean) {
  (globalThis as Record<string, unknown>)[pendingKey] = pending;
}

function savePending() {
  return Boolean((globalThis as Record<string, unknown>)[pendingKey]);
}

export function useMutation() {
  return { isPending: savePending(), mutate: () => {} };
}

export function useQuery() {
  return { data: undefined, isLoading: false };
}

export function useQueryClient() {
  return { invalidateQueries: () => {} };
}