import { PortalLayout } from "./PortalLayout";

export function BuyerLayout() {
  return <PortalLayout title="Buyer" links={[{ label: "Shop", to: "/buyer" }, { label: "Cart", to: "/buyer/cart" }, { label: "AI assistant", to: "/" }]} />;
}
