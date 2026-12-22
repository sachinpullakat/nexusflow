"use client";
import recording from "./recording.json";
import { useState, useEffect, useMemo } from "react";
import { ReactFlow, Background, Controls, Position } from "@xyflow/react";
import { ResponsiveContainer, AreaChart, Area, XAxis, Tooltip } from "recharts";
import {
  Workflow,
  Server,
  Activity,
  Plus,
  LayoutDashboard,
  Terminal,
  LogOut,
} from "lucide-react";
type Task = { ID: string; Depends: string[] | null; Type: string };
type Run = {
  ID: string;
  State: string;
  Created: string;
  Updated: string;
  Workflow: { ID: string; Version: number; Tasks: Task[] };
  Slots: Record<
    string,
    { State: string; Attempt: number; Worker: string; Output: string }
  >;
  Events: {
    Task: string;
    At: string;
    State: string;
    Attempt: number;
    Reason: string;
    Worker: string;
  }[];
};
type Snapshot = { runs: Run[]; stats: Record<string, number> };
type Worker = {
  id: string;
  busy: number;
  capacity: number;
  healthy: boolean;
  seen: string;
};
const samples = {
  Checkout: [
    { id: "payment", type: "payment", delay: 3200, retries: 2 },
    { id: "inventory", type: "inventory", delay: 2000, retries: 2 },
    { id: "receipt", type: "notify", depends: ["payment", "inventory"] },
  ],
  Retry: [{ id: "sync", type: "transient", delay: 800, retries: 2 }],
  Failure: [{ id: "verify", type: "fail" }],
};
const example = (id: keyof typeof samples) =>
  JSON.stringify({ id, version: 1, tasks: samples[id] }, null, 2);
const time = (s: string) => new Date(s).toLocaleTimeString("en-GB");
function Badge({ s }: { s: string }) {
  return <em className={s}>{s.toLowerCase().replace("_", " ")}</em>;
}
function Graph({ r, pick }: { r: Run; pick: (s: string) => void }) {
  const graph = useMemo(() => {
    const tasks = r.Workflow.Tasks,
      levels = new Map<string, number>(),
      counts: number[] = [];
    function depth(t: Task): number {
      if (!levels.has(t.ID))
        levels.set(
          t.ID,
          1 +
            Math.max(
              -1,
              ...(t.Depends || []).map((p) =>
                depth(tasks.find((x) => x.ID === p)!),
              ),
            ),
        );
      return levels.get(t.ID)!;
    }
    for (const t of tasks) {
      const d = depth(t);
      counts[d] = (counts[d] || 0) + 1;
    }
    const index = counts.map(() => 0);
    return {
      nodes: tasks.map((t) => {
        const d = depth(t);
        return {
          id: t.ID,
          position: { x: d * 255, y: (index[d]++ - (counts[d] - 1) / 2) * 106 },
          sourcePosition: Position.Right,
          targetPosition: Position.Left,
          data: {
            label: (
              <>
                <strong>{t.ID}</strong>
                <Badge s={r.Slots[t.ID].State} />
              </>
            ),
          },
        };
      }),
      edges: tasks.flatMap((t) =>
        (t.Depends || []).map((p) => ({
          id: p + ":" + t.ID,
          source: p,
          target: t.ID,
          animated: r.Slots[p].State === "RUNNING",
        })),
      ),
    };
  }, [r]);
  return (
    <div className="graph">
      <ReactFlow
        key={r.ID}
        className="dark"
        {...graph}
        fitView
        fitViewOptions={{ maxZoom: 1.1 }}
        nodesDraggable={false}
        nodesConnectable={false}
        onNodeClick={(_, n) => pick(n.id)}
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
async function api(
  key: string,
  path: string,
  body?: string,
  signal?: AbortSignal,
) {
  const res = await fetch(
    (process.env.NEXT_PUBLIC_API_ORIGIN || "") + "/v1/" + path,
    {
      redirect: "error",
      body,
      signal,
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
    },
  );
  if (!res.ok)
    throw Error(
      res.status === 401
        ? "Invalid key"
        : res.status === 403
          ? "Operator access required"
          : "Request failed · " + res.status,
    );
  return res;
}
function Brand() {
  return (
    <h2 className="brand">
      <Workflow />
      NexusFlow
    </h2>
  );
}
export default function Home() {
  const [key, connect] = useState(""),
    [error, warn] = useState("");
  if (process.env.NEXT_PUBLIC_RECORDED === "true") return <Recorded />;
  if (key) return <Console token={key} leave={connect} message={warn} />;
  return (
    <main className="gate">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          connect(String(new FormData(e.currentTarget).get("key")).trim());
        }}
      >
        <Brand />
        <h1>Connect to your workspace</h1>
        <p>Enter your coordinator API key to inspect live executions.</p>
        <input name="key" type="password" placeholder="API key" required />
        <button className="primary">Connect</button>
        <p role="alert">{error}</p>
      </form>
    </main>
  );
}
function Console({
  token,
  leave,
  message,
}: {
  token: string;
  leave: (s: string) => void;
  message: (s: string) => void;
}) {
  const [data, set] = useState<Snapshot>(),
    [workers, fleet] = useState<Worker[]>([]),
    [tab, view] = useState("Overview"),
    [id, select] = useState(""),
    [task, pick] = useState(""),
    [query, find] = useState(""),
    [filter, scope] = useState(""),
    [offset, page] = useState(0),
    [error, warn] = useState(""),
    [draft, edit] = useState(""),
    [problem, report] = useState(""),
    [busy, lock] = useState(false),
    [history, record] = useState<{ at: string; tasks: number }[]>([]),
    [now, clock] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController(),
      signal = ctrl.signal;
    async function follow() {
      while (!signal.aborted) {
        let reader: ReadableStreamDefaultReader<string> | undefined;
        try {
          reader = (
            await api(token, "events?offset=" + offset, undefined, signal)
          )
            .body!.pipeThrough(new TextDecoderStream())
            .getReader();
          let buffer = "",
            ticks = 0;
          while (!signal.aborted) {
            const part = await reader.read();
            if (part.done) throw Error("Connection lost");
            buffer += part.value;
            while (buffer.includes("\n\n")) {
              const end = buffer.indexOf("\n\n"),
                v: Snapshot = JSON.parse(buffer.slice(6, end));
              buffer = buffer.slice(end + 2);
              set(v);
              clock(Date.now());
              warn("");
              const at = time(new Date().toISOString());
              record((h) => [
                ...h.slice(-59),
                { at, tasks: v.stats.tasks_minute },
              ]);
              if (ticks++ % 4 === 0)
                fleet(
                  await (await api(token, "workers", undefined, signal)).json(),
                );
            }
          }
        } catch (e) {
          if (signal.aborted) return;
          const msg = (e as Error).message;
          if (msg === "Invalid key") {
            message(msg);
            leave("");
            return;
          }
          warn(msg + " · Reconnecting…");
          await reader?.cancel().catch(() => {});
          await new Promise((r) => setTimeout(r, 3000));
        }
      }
    }
    follow();
    return () => ctrl.abort();
  }, [offset, token, leave, message]);
  const s = data?.stats,
    list = (data?.runs || []).filter(
      (r) =>
        (r.Workflow.ID + r.ID).toLowerCase().includes(query.toLowerCase()) &&
        (!filter || r.State === filter),
    ),
    r = list.find((v) => v.ID === id) || list[0];
  const t =
      r?.Workflow.Tasks.find((x) => x.ID === task) || r?.Workflow.Tasks[0],
    slot = r?.Slots[t.ID],
    events = r?.Events.filter((e) => e.Task === t.ID) || [];
  const start = events
    .slice()
    .reverse()
    .find((e) => e.State === "RUNNING");
  async function mutate(path: string, body = "{}") {
    lock(true);
    report("");
    try {
      const result = await (await api(token, path, body)).json();
      edit("");
      if (result.ID) {
        select(result.ID);
        pick("");
        page(0);
        view("Executions");
        scope("");
        find("");
      }
    } catch (e) {
      report((e as Error).message);
    } finally {
      lock(false);
    }
  }
  function open() {
    edit(example("Checkout"));
    report("");
  }
  return (
    <div className="shell">
      <aside>
        <Brand />
        <small>WORKSPACE</small>
        {[LayoutDashboard, Workflow, Server, Terminal].map((Icon, i) => {
          const name = ["Overview", "Executions", "Workers", "Playground"][i];
          return (
            <button
              key={name}
              className={tab === name ? "active" : ""}
              onClick={() => (i === 3 ? open() : view(name))}
            >
              <Icon />
              {name}
            </button>
          );
        })}
        <button
          className="logout"
          onClick={() => {
            leave("");
            message("");
          }}
        >
          <LogOut />
          Disconnect
        </button>
      </aside>
      <main>
        <header>
          Workspace / <strong>{tab}</strong>
          <span className="grow" />
          <Badge s={error ? "Offline" : s ? "Live" : "Loading"} />
        </header>
        <div className="bar">
          <h1>{tab}</h1>
          <button className="primary" onClick={open}>
            <Plus /> New execution
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        {problem && !draft && <p role="alert">{problem}</p>}
        {!s ? (
          <p>Loading workspace…</p>
        ) : (
          <>
            {tab === "Overview" && (
              <>
                <div className="cards">
                  {[
                    ["Total runs", "runs"],
                    ["Running", "running"],
                    ["Succeeded", "success"],
                    ["Failed", "failed"],
                    ["Active workers", "workers"],
                  ].map(([label, k]) => (
                    <article key={k}>
                      {label}
                      <b>{s[k]}</b>
                    </article>
                  ))}
                </div>
                <section>
                  <header>
                    <Activity />
                    <h2>Task throughput</h2>
                    <span className="grow" />
                    <strong>{s.tasks_minute} / min</strong>
                  </header>
                  <div className="chart">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={history}>
                        <defs>
                          <linearGradient id="fill" x1="0" x2="0" y1="0" y2="1">
                            <stop stopColor="#57dcc0" stopOpacity=".35" />
                            <stop
                              offset="1"
                              stopColor="#57dcc0"
                              stopOpacity="0"
                            />
                          </linearGradient>
                        </defs>
                        <XAxis
                          dataKey="at"
                          minTickGap={55}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={{
                            background: "#121923",
                            border: "1px solid #303945",
                          }}
                        />
                        <Area
                          dataKey="tasks"
                          stroke="#57dcc0"
                          fill="url(#fill)"
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                  <footer>
                    Ready <strong>{s.queue}</strong> Mean run{" "}
                    <strong>{s.latency_seconds.toFixed(2)}s</strong> Retries{" "}
                    <strong>{s.retries}</strong> Expired leases{" "}
                    <strong>{s.expired}</strong>
                  </footer>
                </section>
              </>
            )}
            {tab === "Workers" ? (
              <section>
                <h2>Worker fleet</h2>
                {!workers.length && <p>No registered workers</p>}
                {workers.map((w) => (
                  <footer key={w.id}>
                    <Server />
                    <code>{w.id}</code>
                    <Badge s={w.healthy ? "Online" : "Stale"} />
                    <span>
                      {w.busy} / {w.capacity} busy
                    </span>
                    <span>Last seen {new Date(w.seen).toLocaleString()}</span>
                  </footer>
                ))}
              </section>
            ) : (
              <div className="panels">
                <section>
                  <h2>Executions</h2>
                  <div className="bar">
                    <input
                      aria-label="Search executions"
                      placeholder="Find on page…"
                      value={query}
                      onChange={(e) => find(e.target.value)}
                    />
                    <select
                      aria-label="State"
                      value={filter}
                      onChange={(e) => scope(e.target.value)}
                    >
                      <option value="">All states</option>
                      {["RUNNING", "SUCCEEDED", "CANCELLED", "FAILED"].map(
                        (state) => (
                          <option key={state}>{state}</option>
                        ),
                      )}
                    </select>
                  </div>
                  {!list.length && <p>No matching executions</p>}
                  {list.map((v) => (
                    <button
                      key={v.ID}
                      className={"run " + (v === r ? "chosen" : "")}
                      onClick={() => {
                        select(v.ID);
                        pick("");
                        report("");
                      }}
                    >
                      <span>
                        <strong>{v.Workflow.ID}</strong>
                        <code>
                          {v.ID.slice(0, 8)} · {time(v.Created)}
                        </code>
                      </span>
                      <span>
                        <Badge s={v.State} />
                        <code>
                          {((v.State === "RUNNING"
                            ? now
                            : Date.parse(v.Updated)) -
                            Date.parse(v.Created)) /
                            1000}
                          s
                        </code>
                      </span>
                    </button>
                  ))}
                  <footer>
                    <button
                      disabled={!offset}
                      onClick={() => page(offset - 30)}
                    >
                      Previous
                    </button>
                    {offset / 30 + 1}
                    <button
                      disabled={(data?.runs.length || 0) < 30}
                      onClick={() => page(offset + 30)}
                    >
                      Next
                    </button>
                  </footer>
                </section>
                <section>
                  {!r ? (
                    <p>Start a workflow to inspect its graph.</p>
                  ) : (
                    <>
                      <header>
                        <Workflow />
                        <h2>{r.Workflow.ID}</h2>v{r.Workflow.Version}
                        <span className="grow" />
                        {["FAILED", "RUNNING"].includes(r.State) && (
                          <button
                            disabled={busy}
                            onClick={() =>
                              mutate(
                                "runs/" +
                                  r.ID +
                                  (r.State === "FAILED" ? "/retry" : "/cancel"),
                              )
                            }
                          >
                            {r.State === "FAILED" ? "Replay" : "Cancel"}
                          </button>
                        )}
                      </header>
                      <code>
                        {r.ID} · {new Date(r.Created).toLocaleString()}
                      </code>
                      <Graph r={r} pick={pick} />
                      <h2>
                        {t.ID} <Badge s={slot.State} />
                      </h2>
                      <p>
                        {t.Type} · Attempt {slot.Attempt} ·{" "}
                        {start
                          ? (slot.State === "RUNNING"
                              ? now
                              : Date.parse(events.at(-1)!.At)) -
                            Date.parse(start.At) +
                            " ms"
                          : "Waiting"}
                      </p>
                      <code>
                        Depends on {t.Depends?.join(", ") || "—"}
                        <br />
                        Worker {slot.Worker || "—"}
                      </code>
                      <p>{slot.Output || events.at(-1)?.Reason}</p>
                      <h2>Execution timeline</h2>
                      <div className="timeline">
                        {r.Events.map((e, i) => (
                          <footer key={i}>
                            <code>{time(e.At)}</code>
                            <strong>
                              {e.Task || "Workflow"}{" "}
                              {e.Attempt ? "#" + e.Attempt : ""}
                            </strong>
                            <Badge s={e.State} />
                            {e.Reason}
                          </footer>
                        ))}
                      </div>
                    </>
                  )}
                </section>
              </div>
            )}
          </>
        )}
      </main>
      {draft && (
        <div className="overlay">
          <section role="dialog" aria-label="Playground">
            <h2>Developer playground</h2>
            <footer>
              {(Object.keys(samples) as (keyof typeof samples)[])
                .filter((name) => name === "Checkout" || s?.demo_mode)
                .map((name) => (
                  <button key={name} onClick={() => edit(example(name))}>
                    {name}
                  </button>
                ))}
            </footer>
            <textarea
              aria-label="Workflow JSON"
              value={draft}
              onChange={(e) => edit(e.target.value || " ")}
            />
            <p role="alert">{problem}</p>
            <footer>
              <button onClick={() => edit("")}>Close</button>
              <button
                disabled={busy}
                className="primary"
                onClick={() => mutate("runs", draft)}
              >
                Execute workflow
              </button>
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}
function Recorded() {
  const [live, setLive] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const r: Run = live || recording;
  const [task, pick] = useState("reserve");
  useEffect(() => {
    if (!busy) return;
    let worker: globalThis.Worker | undefined;
    function failed() {
      setLive(null);
      setBusy(false);
      setError(
        "The browser run stopped. Showing the recording. Try again in an active tab.",
      );
    }
    const timer = setTimeout(failed, 25000);
    try {
      worker = new window.Worker("/demo/worker.js");
      worker.onerror = failed;
      worker.onmessage = ({ data }) => {
        if (data === "error") return failed();
        const next: Run = JSON.parse(data);
        setLive(next);
        if (next.State !== "RUNNING") setBusy(false);
      };
    } catch {
      failed();
    }
    return () => {
      clearTimeout(timer);
      worker?.terminate();
    };
  }, [busy]);
  const elapsed = (s: string) =>
    ((Date.parse(s) - Date.parse(r.Created)) / 1000).toFixed(3);
  return (
    <main style={{ maxWidth: 1080, margin: "auto" }}>
      <header>
        <Brand />
        <span className="grow" />
        <strong aria-live="polite">
          {live ? "Browser run · " + live.State : "Recorded demo · Read only"}
        </strong>
      </header>
      <div className="bar">
        <h1>Recovering an order</h1>
        <a href="https://github.com/sachinpullakat/nexusflow">View source ↗</a>
      </div>
      {process.env.NEXT_PUBLIC_BROWSER_DEMO === "true" && (
        <section style={{ marginBottom: 16 }}>
          <header>
            <button
              className="primary"
              disabled={busy}
              onClick={() => {
                pick("reserve");
                setLive(null);
                setError("");
                setBusy(true);
              }}
            >
              {busy
                ? live
                  ? "Running…"
                  : "Loading engine…"
                : live
                  ? "Run again"
                  : "Run live in browser"}
            </button>
            {(live || busy) && (
              <button
                onClick={() => {
                  setBusy(false);
                  setLive(null);
                  pick("reserve");
                }}
              >
                {busy ? "Stop and view recording" : "View recording"}
              </button>
            )}
            Go · WebAssembly · In memory only
          </header>
          <p>
            Run four simulated tasks in this tab. The first worker abandons a
            six-second lease. Watch another claim inventory and retry sync. No
            server or database is involved.
          </p>
          {error && <p role="alert">{error}</p>}
        </section>
      )}
      {live ? (
        <p aria-live="polite">
          Run {r.ID} · {elapsed(r.Updated)}s at last event · {r.Events.length}{" "}
          events
        </p>
      ) : (
        <p>
          This local run took {elapsed(r.Updated)} seconds. We stopped a worker
          after it claimed inventory. When its lease expired, another worker
          finished the reservation. Payment and sync could then run together.
        </p>
      )}
      <section>
        <header>
          <h2>Order / v1</h2>
          <Badge s={r.State} />
          <span className="grow" />
          Select a task to inspect its attempts
        </header>
        <Graph r={r} pick={pick} />
        <h2>
          {task} · {r.Slots[task].Attempt}{" "}
          {r.Slots[task].Attempt === 1 ? "attempt" : "attempts"}
        </h2>
        {r.Events.filter((e) => e.Task === task).map((e, i) => (
          <footer key={i}>
            <code>+{elapsed(e.At)}s</code>
            <Badge s={e.State} />
            {e.Reason}
            <code>{e.Worker && "Worker " + e.Worker.slice(0, 8)}</code>
          </footer>
        ))}
      </section>
      <section style={{ marginTop: 18 }}>
        <h2>
          Workflow timeline · {r.Events.length} {live ? "browser" : "recorded"}{" "}
          events
        </h2>
        {r.Events.map((e, i) => (
          <footer key={i}>
            <code>+{elapsed(e.At)}s</code>
            <strong>{e.Task || "Workflow"}</strong>
            <Badge s={e.State} />
            {e.Reason}
          </footer>
        ))}
      </section>
    </main>
  );
}
