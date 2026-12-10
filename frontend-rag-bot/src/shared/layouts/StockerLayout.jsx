import { PortalLayout } from "./PortalLayout";

export function StockerLayout() {
  return <PortalLayout title="Stocker" links={[{ label: "Workspace", to: "/stocker" }, { label: "Inventory", to: "/stocker/inventory" }, { label: "AI assistant", to: "/" }]} />;
}
