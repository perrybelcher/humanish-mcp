#!/usr/bin/env node
/**
 * Humanish™ Zero-Dependency CLI (`humanish audit <url> --min-score 85`)
 */
const API_URL = (process.env.HUMANISH_API_URL || "https://humanishapp.com").replace(/\/+$/, "");
const API_KEY = (process.env.HUMANISH_API_KEY || "").trim();

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith("--")) {
      const k = tok.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[k] = true;
      } else {
        args[k] = next;
        i++;
      }
    } else {
      args._.push(tok);
    }
  }
  return args;
}

async function apiJson(path, opts = {}) {
  const h = { "Content-Type": "application/json", Accept: "application/json", ...(opts.headers || {}) };
  if (API_KEY) {
    h["X-API-Key"] = API_KEY;
    h["Authorization"] = `Bearer ${API_KEY}`;
  }
  const res = await fetch(`${API_URL}${path}`, { ...opts, headers: h });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${data?.detail || text.slice(0, 240)}`);
  }
  return data;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];

  if (!cmd || cmd === "help" || args.help) {
    console.log(`Humanish™ CLI v1.1.0

Usage:
  humanish audit <url> [--min-score 85] [--goal "Complete signup"] [--persona "Skeptical CFO on iPhone"] [--hook "Ad headline"] [--compare run_baseline] [--auth-profile auth_xxx] [--steps 5] [--benchmark] [--json]
  humanish compare <run_id> <baseline_run_id> [--json]
  humanish runs [--limit 10]

Environment:
  HUMANISH_API_KEY   Workspace key (hm_live_...)
  HUMANISH_API_URL   Default: https://humanishapp.com`);
    return;
  }

  if (cmd === "compare") {
    const rId = args._[1];
    const bId = args._[2];
    if (!rId || !bId) {
      console.error("Usage: humanish compare <run_id> <baseline_run_id>");
      process.exit(2);
    }
    const diff = await apiJson(`/api/runs/${encodeURIComponent(rId)}/compare/${encodeURIComponent(bId)}`);
    if (args.json) {
      console.log(JSON.stringify(diff, null, 2));
    } else {
      console.log(diff.markdown_summary || diff.summary_headline);
    }
    return;
  }

  if (cmd === "runs") {
    const runs = await apiJson(`/api/runs?limit=${Number(args.limit || 10)}`);
    if (args.json) {
      console.log(JSON.stringify(runs, null, 2));
      return;
    }
    for (const r of runs) {
      console.log(`${r.run_id} | ${Math.round(r.composite_score)}/100 | P0:${r.p0_count} P1:${r.p1_count} | ${r.target_url}`);
    }
    return;
  }

  if (cmd !== "audit") {
    console.error(`Unknown command: ${cmd}. Run 'humanish help'.`);
    process.exit(2);
  }

  const targetUrl = args._[1];
  if (!targetUrl) {
    console.error("Missing URL. Example: humanish audit https://app.yourproduct.com");
    process.exit(2);
  }

  const minScore = Number(args["min-score"] ?? 80);
  const launched = await apiJson("/api/runs/launch", {
    method: "POST",
    body: JSON.stringify({
      target_url: targetUrl,
      mode: args.mode === "autopilot" ? "autopilot" : "report_only",
      ad_hook: args.hook || "",
      user_goal: args.goal || "",
      custom_persona: args.persona || "",
      baseline_run_id: args.compare || "",
      auth_profile_id: args["auth-profile"] || null,
      include_benchmark: Boolean(args.benchmark),
      include_icp: args["no-icp"] ? false : true,
      allow_mutations: Boolean(args["allow-mutations"]),
      max_steps: Number(args.steps || 5),
    }),
  });

  if (!args.json) {
    console.error(`Humanish™ audit queued (${launched.job_id}) for ${targetUrl}...`);
  }

  let runId = null;
  for (let i = 0; i < 90; i++) {
    await new Promise((r) => setTimeout(r, 3500));
    const st = await apiJson(`/api/jobs/${encodeURIComponent(launched.job_id)}`);
    if (!args.json) {
      console.error(`  [${st.progress_pct}%] ${st.stage}: ${st.message}`);
    }
    if (st.status === "completed" && st.run_id) {
      runId = st.run_id;
      break;
    }
    if (st.status === "failed") {
      throw new Error(st.error || st.message || "Audit failed");
    }
  }

  if (!runId) {
    throw new Error("Audit timed out");
  }

  const report = await apiJson(`/api/runs/${encodeURIComponent(runId)}`);
  const sc = report.scorecard || {};
  const reportUrl = report.share_token
    ? `${API_URL}/runs/${runId}?share=${encodeURIComponent(report.share_token)}`
    : `${API_URL}/runs/${runId}`;

  if (args.json) {
    console.log(JSON.stringify({ ...report, report_url: reportUrl }, null, 2));
  } else {
    console.log(`\n=== HUMANISH™ AUDIT REPORT (${runId}) ===`);
    console.log(`Target:    ${report.target_url}`);
    console.log(`Score:     ${sc.composite_score}/100 (${sc.ship_ready ? "SHIP READY" : "NEEDS FIXES"})`);
    console.log(
      `Axes:      Functional ${sc.axes?.functional}/25 | Human Feel ${sc.axes?.human_feel}/25 | Dwell ${sc.axes?.dwell_gravity}/25 | CRO ${sc.axes?.cro_flow}/25`
    );
    console.log(`Tickets:   P0=${sc.p0_count} | P1=${sc.p1_count} | P2=${sc.p2_count} | Runtime=${report.duration_seconds || "?"}s`);
    console.log(`Report:    ${reportUrl}`);
    for (const fp of (report.fix_packets || []).slice(0, 6)) {
      console.log(`  - [${fp.severity}] (~${fp.effort_minutes ?? 5}m) ${fp.title}`);
    }
    if (args.compare) {
      try {
        const diff = await apiJson(`/api/runs/${encodeURIComponent(runId)}/compare/${encodeURIComponent(args.compare)}`);
        console.log(`\n${diff.markdown_summary}`);
      } catch {
        // ignore compare failure
      }
    }
  }

  if ((sc.p0_count || 0) > 0 || Number(sc.composite_score || 0) < minScore) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`Humanish CLI Error: ${err.message}`);
  process.exit(1);
});
