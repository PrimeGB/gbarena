import type { GbAiAgentCapability, GbAiCapabilities } from "@/lib/gbAi";

const stateLabels = {
  connected: "Connected",
  configured: "Configured",
  available: "Available",
  needs_connection: "Needs setup",
  disabled: "Disabled",
  online: "Online",
  offline: "Offline",
  blocked: "Blocked",
} as const;

function AgentCard({ agent }: { agent: GbAiAgentCapability }) {
  return (
    <article className="gai-agent-card">
      <header>
        <div><h4>{agent.name}</h4><span>{agent.kind === "on_demand" ? "On demand" : "Background worker"}</span></div>
        <span className={`gai-capability-state gai-state-${agent.state}`}>{stateLabels[agent.state]}</span>
      </header>
      <p>{agent.detail}</p>
    </article>
  );
}

export default function AgentsPanel({
  capabilities,
  loading,
  error,
}: {
  capabilities: GbAiCapabilities | null;
  loading: boolean;
  error: string;
}) {
  return (
    <section className="gai-agents-panel" aria-label="Agents and connected tools">
      <header className="gai-agents-heading">
        <div><h2>Agents &amp; connections</h2><p>Live workspace inventory. Configured does not mean independently verified.</p></div>
        {capabilities && <span>{capabilities.tools.length} registered tools</span>}
      </header>
      {!capabilities ? <p className="gai-agent-feedback" role={error ? "alert" : "status"}>
        {error || (loading ? "Loading the current inventory..." : "The current inventory is unavailable. Reload to try again.")}
      </p> : <>
        <section className="gai-agent-section" aria-label="Agents and workers">
          <h3>Agents &amp; workers</h3>
          <div className="gai-agent-list">{capabilities.agents.map((agent) => <AgentCard key={agent.id} agent={agent} />)}</div>
        </section>
        <section className="gai-agent-section" aria-label="Connections">
          <h3>Connections</h3>
          <div className="gai-agent-list">{capabilities.connections.map((connection) => <article className="gai-agent-card" key={connection.name}>
            <header><h4>{connection.name}</h4><span className={`gai-capability-state gai-state-${connection.state}`}>{stateLabels[connection.state]}</span></header>
            <p>{connection.detail}</p>
          </article>)}</div>
        </section>
        <section className="gai-agent-section gai-agent-tools" aria-label="Registered tools">
          <h3>Registered tools <span>{capabilities.tools.length}</span></h3>
          <div className="gai-agent-list">{capabilities.tools.map((tool) => <article className="gai-agent-card" key={tool.name}>
            <header><h4>{tool.name}</h4><span className="gai-tool-risk">{tool.risk}</span></header>
            <p>{tool.description}</p>
            <div className="gai-tool-meta"><span>Approval: {tool.approval}</span><span>Permission: {tool.permission}</span></div>
          </article>)}</div>
        </section>
      </>}
    </section>
  );
}
