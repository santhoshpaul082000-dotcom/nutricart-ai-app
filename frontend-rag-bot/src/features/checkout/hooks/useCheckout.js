import { useMutation, useQueryClient } from "@tanstack/react-query";
import { cartQueryKey } from "../../cart/hooks/useCart.js";
import { checkoutApi } from "../api/checkoutApi.js";

export const checkoutQueryKey = (orderId) => ["checkout", orderId];

export function useCreateCheckout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ body, idempotencyKey }) => checkoutApi.create(body, idempotencyKey),
    onSuccess: (result) => client.setQueryData(checkoutQueryKey(result.order.id), result.order),
    onSettled: () => client.invalidateQueries({ queryKey: cartQueryKey }),
  });
}

export function useCancelCheckout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: checkoutApi.cancel,
    onSuccess: (result) => client.setQueryData(checkoutQueryKey(result.id), result),
    onSettled: () => client.invalidateQueries({ queryKey: cartQueryKey }),
  });
}
