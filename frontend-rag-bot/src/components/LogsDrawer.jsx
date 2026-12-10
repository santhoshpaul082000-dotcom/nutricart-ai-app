export function LogsDrawer({ logs, onClear, onClose }) {
  const levelStyles = {
    info: "bg-slate-100 text-slate-700",
    warn: "bg-amber-100 text-amber-800",
    error: "bg-red-100 text-red-800",
  };

  return (
    <aside className="flex w-full flex-col border-l border-slate-200 bg-white sm:w-96">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <h2 className="text-sm font-semibold text-slate-900">
          Client Logs ({logs.length})
        </h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClear}
            disabled={logs.length === 0}
            className="rounded border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50"
          >
            Close
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {logs.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-400">
            No logs recorded yet.
          </p>
        ) : (
          logs.map((log) => (
            <div
              key={log.id}
              className="rounded-md border border-slate-200 bg-slate-50 p-2.5 text-xs"
            >
              <div className="mb-1 flex items-center justify-between gap-2">
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                    levelStyles[log.level] || levelStyles.info
                  }`}
                >
                  {log.level}
                </span>
                <span className="text-[11px] text-slate-400">
                  {new Date(log.timestamp).toLocaleTimeString()}
                </span>
              </div>
              <div className="font-medium text-slate-800">
                [{log.source}] {log.message}
              </div>
              {log.details && (
                <pre className="mt-1.5 overflow-x-auto rounded bg-white p-1.5 text-[11px] text-slate-600 border border-slate-200">
                  {typeof log.details === "string"
                    ? log.details
                    : JSON.stringify(log.details, null, 2)}
                </pre>
              )}
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
