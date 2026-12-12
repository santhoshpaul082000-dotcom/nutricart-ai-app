import { PortalLayout } from "./PortalLayout";

export function AdminLayout() {
  return <PortalLayout title="Admin" links={[{ label: "Workspace", to: "/admin" }, { label: "App Settings", to: "/admin/settings" }, { label: "AI assistant", to: "/" }]} />;
}
