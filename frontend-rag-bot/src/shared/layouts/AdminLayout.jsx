import { PortalLayout } from "./PortalLayout";

export function AdminLayout() {
  return <PortalLayout title="Admin" links={[{ label: "Workspace", to: "/admin" }, { label: "AI assistant", to: "/" }]} />;
}
