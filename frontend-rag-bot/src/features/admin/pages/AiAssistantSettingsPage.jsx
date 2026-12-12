import { useEffect, useState } from "react";
import { aiApi } from "../../ai/api/aiApi.js";

const initialSettings = {
  enabled: false,
  ui: { floatingWidget: false, fullPageAssistant: false },
  memory: { enabled: false, contextLimit: 20, summarizationEnabled: true },
  model: { provider: "gemini", model: "", temperature: 0.2, maxTokens: 1024 },
  agents: {},
};

function Toggle({ checked, label, onChange }) {
  return <label className="flex items-center justify-between gap-4 py-2 text-sm text-slate-700">
    <span>{label}</span>
    <input aria-label={label} checked={Boolean(checked)} className="h-4 w-4 accent-emerald-700" onChange={(event) => onChange(event.target.checked)} type="checkbox" />
  </label>;
}

function toSettings(value) {
  const rawAgents = value?.agents;
  const agents = Array.isArray(rawAgents)
    ? Object.fromEntries(rawAgents.map((agent, index) => {
      const name = agent?.name || agent?.id || `agent-${index + 1}`;
      const tools = Array.isArray(agent?.tools)
        ? Object.fromEntries(agent.tools.map((tool) => [typeof tool === "string" ? tool : tool.name, typeof tool === "string" ? true : Boolean(tool.enabled)]))
        : agent?.tools;
      return [name, { ...agent, ...(tools ? { tools } : {}) }];
    }))
    : rawAgents && typeof rawAgents === "object" ? rawAgents : {};
  return {
    ...initialSettings,
    ...(value || {}),
    ui: { ...initialSettings.ui, ...(value?.ui || {}) },
    memory: { ...initialSettings.memory, ...(value?.memory || {}) },
    model: { ...initialSettings.model, ...(value?.model || {}) },
    agents,
  };
}

export function AiAssistantSettingsPage() {
  const [settings, setSettings] = useState(initialSettings);
  const [availableModels, setAvailableModels] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    let active = true;
    aiApi.getAdminSettings()
      .then((result) => {
        if (!active) return;
        setSettings(toSettings(result?.settings));
        setAvailableModels(Array.isArray(result?.availableModels) ? result.availableModels : []);
      })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  function update(patch) {
    setSettings((current) => ({ ...current, ...patch }));
    setSuccess("");
  }

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const result = await aiApi.saveAdminSettings(settings);
      if (result?.settings) setSettings(toSettings(result.settings));
      setSuccess("AI assistant settings saved.");
    } catch (requestError) {
      setError(requestError.message || "Unable to save AI assistant settings.");
    } finally {
      setSaving(false);
    }
  }

  const agents = Object.entries(settings.agents).filter(([name]) => name !== "tools");
  const availableTools = settings.agents.tools && typeof settings.agents.tools === "object"
    ? Object.entries(settings.agents.tools)
    : [];
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
      <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Admin · App Settings</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-900">AI assistant settings</h1>
      <p className="mt-2 max-w-2xl text-slate-600">Control assistant availability, buyer surfaces, memory, and runtime limits. Secrets are not displayed or edited here.</p>
      {loading ? <p className="mt-8 text-slate-600" role="status">Loading AI settings…</p> : (
        <form className="mt-6 space-y-5" onSubmit={save}>
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-lg font-semibold">Availability and experience</h2>
            <Toggle checked={settings.enabled} label="Enable AI assistant" onChange={(enabled) => update({ enabled })} />
            <Toggle checked={settings.ui.floatingWidget} label="Show floating assistant on buyer pages" onChange={(floatingWidget) => update({ ui: { ...settings.ui, floatingWidget } })} />
            <Toggle checked={settings.ui.fullPageAssistant} label="Enable full-page assistant" onChange={(fullPageAssistant) => update({ ui: { ...settings.ui, fullPageAssistant } })} />
            <Toggle checked={settings.memory.enabled} label="Enable conversation memory" onChange={(enabled) => update({ memory: { ...settings.memory, enabled } })} />
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-lg font-semibold">Model and limits</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="text-sm font-medium text-slate-700">Model
                <select className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2" onChange={(event) => update({ model: { ...settings.model, model: event.target.value } })} value={settings.model.model || ""}>
                  <option value="">Select a model</option>
                  {availableModels.map((model) => <option key={model} value={model}>{model}</option>)}
                </select>
              </label>
              <label className="text-sm font-medium text-slate-700">Temperature
                <input className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" max="2" min="0" onChange={(event) => update({ model: { ...settings.model, temperature: Number(event.target.value) } })} step="0.1" type="number" value={settings.model.temperature ?? 0} />
              </label>
              <label className="text-sm font-medium text-slate-700">Max tokens
                <input className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" min="128" max="8192" onChange={(event) => update({ model: { ...settings.model, maxTokens: Number(event.target.value) } })} type="number" value={settings.model.maxTokens ?? 128} />
              </label>
              <label className="text-sm font-medium text-slate-700">Context limit
                <input className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" min="2" max="100" onChange={(event) => update({ memory: { ...settings.memory, contextLimit: Number(event.target.value) } })} type="number" value={settings.memory.contextLimit ?? 2} />
              </label>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-lg font-semibold">Agents and tools</h2>
            {!agents.length && <p className="mt-2 text-sm text-slate-500">No agent or tool controls were provided by the server.</p>}
            <div className="mt-2 divide-y divide-slate-100">
              {agents.map(([name, agent]) => {
                const normalized = agent && typeof agent === "object" ? agent : { enabled: Boolean(agent), tools: {} };
                const tools = normalized.tools && typeof normalized.tools === "object" ? Object.entries(normalized.tools) : [];
                return <div className="py-2" key={name}>
                  <Toggle checked={normalized.enabled} label={name} onChange={(enabled) => update({ agents: { ...settings.agents, [name]: { ...normalized, enabled } } })} />
                  {tools.map(([tool, enabled]) => <div className="pl-5" key={tool}>
                    <Toggle checked={enabled} label={`${name} · ${tool}`} onChange={(next) => update({ agents: { ...settings.agents, [name]: { ...normalized, tools: { ...normalized.tools, [tool]: next } } } })} />
                  </div>)}
                </div>;
              })}
            </div>
            {availableTools.length > 0 && <div className="mt-4 border-t border-slate-100 pt-3">
              <h3 className="font-medium text-slate-800">Tools</h3>
              {availableTools.map(([tool, enabled]) => <Toggle checked={enabled} key={tool} label={tool} onChange={(next) => update({ agents: { ...settings.agents, tools: { ...settings.agents.tools, [tool]: next } } })} />)}
            </div>}
          </section>
          {error && <p className="text-sm text-rose-700" role="alert">{error}</p>}
          {success && <p className="text-sm text-emerald-800" role="status">{success}</p>}
          <button className="rounded-xl bg-emerald-700 px-5 py-3 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50" disabled={saving} type="submit">{saving ? "Saving…" : "Save AI settings"}</button>
        </form>
      )}
    </main>
  );
}
