export function PortalHome({ role }) {
  return (
    <section className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
      <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">
        {role} workspace
      </p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-900">
        NutriCart AI setup
      </h1>
      <p className="mt-3 max-w-2xl text-slate-600">
        This role-specific application layout is ready. Marketplace features will be added in a later stage.
      </p>
    </section>
  );
}
