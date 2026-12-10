export function Header({
  healthStatus,
  onRefreshHealth,
  onClearChat,
  hasMessages,
  logCount,
  showLogs,
  onToggleLogs,
}) {
  const statusConfig = {
    online: {
      dot: "bg-emerald-500",
      text: "text-emerald-700 bg-emerald-50 border-emerald-200",
      label: "Connected",
    },
    offline: {
      dot: "bg-red-500",
      text: "text-red-700 bg-red-50 border-red-200",
      label: "Disconnected",
    },
    checking: {
      dot: "bg-amber-500 animate-pulse",
      text: "text-amber-700 bg-amber-50 border-amber-200",
      label: "Checking...",
    },
  };

  const current = statusConfig[healthStatus] || statusConfig.checking;

  return (
    <header className="border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
      <div className="mx-auto flex max-w-4xl items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold tracking-tight text-slate-900">
            RAG Assistant
          </h1>
          <button
            type="button"
            onClick={onRefreshHealth}
            title="Click to re-check backend health"
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition hover:opacity-80 ${current.text}`}
          >
            <span className={`h-2 w-2 rounded-full ${current.dot}`} />
            {current.label}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleLogs}
            className={`rounded-md border px-3 py-1.5 text-xs font-medium transition ${
              showLogs
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            Logs ({logCount})
          </button>

          {hasMessages && (
            <button
              type="button"
              onClick={onClearChat}
              className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
            >
              Clear Chat
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
