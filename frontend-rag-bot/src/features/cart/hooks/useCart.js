import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cartApi } from "../api/cartApi.js";

export const cartQueryKey = ["cart", "current"];

export function useCart() {
  return useQuery({
    queryKey: cartQueryKey,
    queryFn: ({ signal }) => cartApi.getCart(signal),
  });
}

function useCartMutation(mutationFn) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (result) => queryClient.setQueryData(cartQueryKey, result),
  });
}

export function useAddCartItem() {
  return useCartMutation(cartApi.addItem);
}

export function useUpdateCartItem() {
  return useCartMutation(({ itemId, body }) => cartApi.updateItem(itemId, body));
}

export function useRemoveCartItem() {
  return useCartMutation(cartApi.removeItem);
}

export function useClearCart() {
  return useCartMutation(cartApi.clearCart);
}
