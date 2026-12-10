import { Link, Outlet } from "react-router-dom";

export function PortalLayout({ title, links }) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <Link className="text-lg font-bold tracking-tight" to="/">
            NutriCart AI
          </Link>
          <nav aria-label={`${title} navigation`} className="flex flex-wrap gap-4 text-sm">
            {links.map((link) => (
              <Link className="text-slate-600 hover:text-emerald-700" key={link.to} to={link.to}>
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
      </header>
      <div className="mx-auto max-w-7xl px-4 py-3 text-xs text-slate-500 sm:px-6">
        {title} layout · Authentication is not configured yet
      </div>
      <Outlet />
    </div>
  );
}
