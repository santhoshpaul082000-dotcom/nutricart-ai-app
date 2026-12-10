import { PortalLayout } from "./PortalLayout";

export function BuyerLayout() {
  return <PortalLayout title="Buyer" links={[{ label: "Workspace", to: "/buyer" }, { label: "AI assistant", to: "/" }]} />;
}
