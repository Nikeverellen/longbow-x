"use client";
// The one screen (spec §2): the market on top, the Territory Plan in the
// centre, signals rising on the left, actions coming down on the right.
// Polls its data route every 3 s, so it follows Slack live. Every number shows
// where it came from: seed, code or target.

import { useCallback, useEffect, useState } from "react";
import type { Figure, ScreenModel } from "../lib/screen/model";

const POLL_MS = 3000;

function Num({ f }: { f: Figure }) {
  return (
    <span className="sc-fig" title={f.basis}>
      <span className="sc-fig-value">{f.display}</span>
      <span className={`sc-src sc-src-${f.source}`}>{f.source}</span>
    </span>
  );
}

function FigureRow({ f }: { f: Figure }) {
  return (
    <div className="sc-row">
      <span className="sc-label">{f.label}</span>
      <Num f={f} />
    </div>
  );
}

function GapChip({ gap }: { gap: string }) {
  return <span className={`sc-gap sc-gap-${gap}`}>{gap}</span>;
}

export interface ScreenProps {
  /** Public read-only view (longbow.team): no Build plan, nothing that changes data. */
  readonly readOnly?: boolean;
}

export function Screen({ readOnly = false }: ScreenProps) {
  const endpoint = readOnly ? "/api/public/screen" : "/api/owner/screen";
  const [m, setM] = useState<ScreenModel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [building, setBuilding] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(endpoint, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setM(body as ScreenModel);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [endpoint]);

  useEffect(() => {
    void load();
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  const build = async () => {
    setBuilding("Building the plan from the market facts…");
    try {
      const res = await fetch("/api/owner/plan/build", { method: "POST" });
      const body = await res.json();
      setBuilding(body.ok ? (body.sentToSlack ? "Draft sent to your Slack: Approve or Change there." : "Draft saved.") : `Couldn't build: ${body.error}`);
      void load();
    } catch (e) {
      setBuilding(`Couldn't build: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  if (!m) return <main className="sc-page"><p className="sc-muted">{error ?? "Loading…"}</p></main>;
  const live = m.plan.status === "live";

  return (
    <main className="sc-page">
      <header className="sc-top lb-blueprint">
        <div className="sc-eyebrow">OUTSIDE-IN{readOnly ? " · READ-ONLY DEMO ON INVENTED DATA" : ""}</div>
        <h1 className="sc-title">{m.territory}</h1>
        <div className="sc-market">
          <section>
            <h2 className="sc-h">Market</h2>
            {m.market.map((f) => <FigureRow key={f.label} f={f} />)}
          </section>
          <section>
            <h2 className="sc-h">Who holds the doors</h2>
            {m.holders.map((f) => <FigureRow key={f.label} f={f} />)}
          </section>
          <section>
            <h2 className="sc-h">Competitors (share of volume)</h2>
            {m.competitors.map((f) => <FigureRow key={f.label} f={f} />)}
          </section>
        </div>
      </header>

      <div className="sc-grid">
        <section className="sc-col">
          <h2 className="sc-colhead">▲ Signals up</h2>
          {m.patterns.length > 0 && (
            <div className="sc-card sc-patterns">
              <h3 className="sc-h3">Patterns (code count)</h3>
              {m.patterns.map((p) => <p key={p} className="sc-pattern">{p}</p>)}
            </div>
          )}
          {m.signals.length === 0 && <p className="sc-muted">No signals yet.</p>}
          {m.signals.map((s) => (
            <article key={s.id} className={`sc-card sc-signal ${s.status === "listed" ? "sc-listed" : ""}`}>
              <div className="sc-meta">
                {s.status === "listed" ? <span className="sc-gap sc-gap-none">listed for you</span> : s.gaps.length ? s.gaps.map((g) => <GapChip key={g} gap={g} />) : <span className="sc-gap sc-gap-none">not in the plan</span>}
                <span className="sc-muted">{s.wholesaler ?? "no account"} · {s.source} · {new Date(s.heardAt).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
              </div>
              <p className="sc-text">{s.text}</p>
            </article>
          ))}
        </section>

        <section className="sc-col sc-centre">
          <div className="sc-card sc-plan">
            <div className="sc-planhead">
              <h2 className="sc-colhead">Territory Plan</h2>
              <span className={`sc-status ${live ? "sc-status-live" : ""}`}>{live ? "Live" : "Open"}</span>
            </div>
            {!live && !readOnly && (
              <div className="sc-build">
                <button className="sc-btn" onClick={build} disabled={building === "Building the plan from the market facts…"}>Build plan</button>
                {building && <span className="sc-muted">{building}</span>}
              </div>
            )}
            {live && m.plan.approvedBy && <p className="sc-muted">Approved by {m.plan.approvedBy === "nicolas" ? "Nicolas" : m.plan.approvedBy} in Slack.</p>}
            <div className="sc-kpis">
              {m.plan.figures.map((f) => (
                <div key={f.label} className="sc-kpi">
                  <span className="sc-label">{f.label}</span>
                  <Num f={f} />
                </div>
              ))}
            </div>
            <h3 className="sc-h3">The gap</h3>
            <div className="sc-split">
              {m.plan.gapSplit.map((g) => (
                <div key={g.gap} className={`sc-splitcell sc-gapbg-${g.gap}`}>
                  <GapChip gap={g.gap} />
                  <Num f={g.share} />
                  <Num f={g.litres} />
                </div>
              ))}
            </div>
            {m.plan.summary && <p className="sc-summary">{m.plan.summary}</p>}
            {m.plan.priorities.map((p, i) => (
              <div key={p.gap} className="sc-priority">
                <span className="sc-pnum">{i + 1}</span>
                <div>
                  <div className="sc-ptitle"><GapChip gap={p.gap} /> {p.title}</div>
                  <p className="sc-text">{p.text}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="sc-col">
          <h2 className="sc-colhead">Actions down ▼</h2>
          {m.actions.length === 0 && <p className="sc-muted">No actions yet.</p>}
          {m.actions.map((a) => (
            <article key={a.id} className="sc-card">
              <div className="sc-meta">
                <GapChip gap={a.gap} />
                <span className={`sc-status ${a.status === "approved" ? "sc-status-live" : ""}`}>{a.status}</span>
              </div>
              <p className="sc-ptitle">{a.title}</p>
              {a.leading && (
                <p className="sc-text">
                  Leading indicator: {a.leading}
                  {a.baseline && <> · baseline <Num f={a.baseline} /></>}
                </p>
              )}
              {a.outcome && <p className="sc-muted">Outcome: {a.outcome}</p>}
            </article>
          ))}
        </section>
      </div>
      <footer className="sc-foot sc-muted">
        {error ? `Not updating: ${error}` : `Live · updated ${new Date(m.updatedAt).toLocaleTimeString("en-GB")}`} · Fake demo data only{readOnly ? " · Read-only demo" : ""}
      </footer>
    </main>
  );
}
