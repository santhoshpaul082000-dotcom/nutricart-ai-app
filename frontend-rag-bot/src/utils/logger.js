const STORAGE_KEY = "rag_bot_logs";
const MAX_LOGS = 100;

let logs = loadInitialLogs();
const listeners = new Set();

function loadInitialLogs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function persistLogs(nextLogs) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextLogs));
  } catch {
    // Ignore storage quota errors
  }
}

function notify() {
  for (const listener of listeners) {
    listener(logs);
  }
}

export function subscribeLogs(listener) {
  listeners.add(listener);
  listener(logs);
  return () => listeners.delete(listener);
}

export function clearLogs() {
  logs = [];
  persistLogs(logs);
  notify();
}

export function addLog(level, source, message, details = null) {
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    level,
    source,
    message,
    details,
  };

  logs = [entry, ...logs].slice(0, MAX_LOGS);
  persistLogs(logs);
  notify();

  const consoleFn =
    level === "error"
      ? console.error
      : level === "warn"
      ? console.warn
      : console.info;
  consoleFn(`[${entry.timestamp}] [${level.toUpperCase()}] [${source}] ${message}`, details ?? "");

  return entry;
}

export const logger = {
  info: (source, message, details) => addLog("info", source, message, details),
  warn: (source, message, details) => addLog("warn", source, message, details),
  error: (source, message, details) => addLog("error", source, message, details),
};
