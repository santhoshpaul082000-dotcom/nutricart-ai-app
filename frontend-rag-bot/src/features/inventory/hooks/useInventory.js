import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { inventoryApi } from "../api/inventoryApi.js";

export const inventoryKeys = {
  seller: ["inventory", "seller"],
  stocker: ["inventory", "stocker"],
  variants: ["inventory", "seller", "variants"],
};

export function useInventory(role, params = {}) {
  const isSeller = role === "seller";
  return useQuery({
    queryKey: [...(isSeller ? inventoryKeys.seller : inventoryKeys.stocker), params],
    queryFn: ({ signal }) => isSeller ? inventoryApi.listSeller(params, signal) : inventoryApi.listStocker(params, signal),
  });
}

export function useSellerVariants(enabled = true) {
  return useQuery({
    queryKey: inventoryKeys.variants,
    queryFn: ({ signal }) => inventoryApi.listSellerVariants(signal),
    enabled,
  });
}

export function useCreateInventoryBatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: inventoryApi.createBatch,
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: inventoryKeys.seller }),
      queryClient.invalidateQueries({ queryKey: inventoryKeys.stocker }),
    ]),
  });
}

export function useUpdateInventoryBatch(role) {
  const queryClient = useQueryClient();
  const update = role === "stocker" ? inventoryApi.updateStockerBatch : inventoryApi.updateSellerBatch;
  return useMutation({
    mutationFn: ({ batchId, body }) => update(batchId, body),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: inventoryKeys.seller }),
      queryClient.invalidateQueries({ queryKey: inventoryKeys.stocker }),
    ]),
  });
}
