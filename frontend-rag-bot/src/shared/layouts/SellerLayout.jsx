import { PortalLayout } from "./PortalLayout";

export function SellerLayout() {
  return <PortalLayout title="Seller" links={[{ label: "Workspace", to: "/seller" }, { label: "AI assistant", to: "/" }]} />;
}
