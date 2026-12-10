import { Link } from "react-router-dom";

export function NotFoundPage() {
  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 px-4 text-center">
      <div>
        <p className="text-sm font-semibold text-emerald-700">404</p>
        <h1 className="mt-2 text-3xl font-bold text-slate-900">Page not found</h1>
        <Link className="mt-5 inline-block text-emerald-700 underline" to="/">
          Return to the RAG assistant
        </Link>
      </div>
    </main>
  );
}
