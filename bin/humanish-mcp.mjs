#!/usr/bin/env node
/**
 * Humanish™ Zero-Dependency MCP Stdio Server (JSON-RPC 2.0)
 * Connects Cursor, Claude Code, Windsurf, and Antigravity directly to https://humanishapp.com/api
 */
import readline from "node:readline";

const API_URL = (process.env.HUMANISH_API_URL || "https://humanishapp.com").replace(/\/+$/, "");
const API_KEY = (process.env.HUMANISH_API_KEY || "").trim();

function headers() {
  const h = { "Content-Type": "application/json", Accept: "application/json" };
  if (API_KEY) {
    h["X-API-Key"] = API_KEY;
    h["Authorization"] = `Bearer ${API_KEY}`;
  }
  return h;
}

async function apiJson(path, opts = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    ...opts,
    headers: { ...headers(), ...(opts.headers || {}) },
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    throw new Error(`Humanish API HTTP ${res.status}: ${data?.detail || text.slice(0, 240)}`);
  }
  return data;
}

async function waitForRun(jobId, timeoutMs = 240000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 3500));
    const st = await apiJson(`/api/jobs/${encodeURIComponent(jobId)}`);
    if (st.status === "completed" && st.run_id) {
      return await apiJson(`/api/runs/${encodeURIComponent(st.run_id)}`);
    }
    if (st.status === "failed") {
      throw new Error(st.error || st.message || "Audit job failed");
    }
  }
  throw new Error(`Timed out waiting for Humanish job ${jobId}`);
}

const TOOLS = [
  {
    name: "humanish_audit",
    description:
      "Deploy 6 AI buyer personas across Desktop (1440px) & Mobile (390px) to audit a live software application or website, returning Composite Score, 4 axes, Tobii heatmaps, replay video paths, and prioritized FixPackets.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Target app or website URL (https://...)" },
        user_goal: { type: "string", description: "Optional explicit buyer goal (e.g. 'Complete signup & checkout')" },
        custom_persona: { type: "string", description: "Optional custom buyer persona (e.g. 'Skeptical CFO on iPhone')" },
        ad_hook: { type: "string", description: "Optional ad headline or search hook to test congruence" },
        baseline_run_id: { type: "string", description: "Optional prior run_id to compare score & ticket delta against" },
        auth_profile_id: { type: "string", description: "Optional saved workspace encrypted auth profile ID" },
        include_benchmark: { type: "boolean", description: "Run Top-10 SERP visual benchmark (default false)" },
        max_steps: { type: "integer", description: "Steps per persona (2-8, default 5)" },
      },
      required: ["url"],
    },
  },
  {
    name: "humanish_get_report",
    description: "Fetch an existing Humanish audit report and FixPackets by run_id.",
    inputSchema: {
      type: "object",
      properties: {
        run_id: { type: "string", description: "Run ID (e.g. run_73c46a514d)" },
      },
      required: ["run_id"],
    },
  },
  {
    name: "humanish_list_runs",
    description: "List recent Humanish UX & CRO audit runs in the current workspace.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "Max runs to return (default 10)" },
      },
    },
  },
  {
    name: "humanish_compare_runs",
    description: "Compare a new Humanish audit run against a baseline run to prove score delta, resolved tickets, and zero regressions.",
    inputSchema: {
      type: "object",
      properties: {
        run_id: { type: "string", description: "Current (After) run_id" },
        baseline_run_id: { type: "string", description: "Baseline (Before) run_id" },
      },
      required: ["run_id", "baseline_run_id"],
    },
  },
  {
    name: "humanish_list_auth_profiles",
    description: "List saved encrypted SaaS login profiles available for authenticated app audits.",
    inputSchema: { type: "object", properties: {} },
  },
];

async function handleToolCall(name, args = {}) {
  if (name === "humanish_audit") {
    const launched = await apiJson("/api/runs/launch", {
      method: "POST",
      body: JSON.stringify({
        target_url: args.url,
        mode: "report_only",
        ad_hook: args.ad_hook || "",
        user_goal: args.user_goal || "",
        custom_persona: args.custom_persona || "",
        baseline_run_id: args.baseline_run_id || "",
        auth_profile_id: args.auth_profile_id || null,
        include_benchmark: Boolean(args.include_benchmark),
        include_icp: true,
        allow_mutations: false,
        max_steps: args.max_steps || 5,
      }),
    });
    const report = await waitForRun(launched.job_id);
    const sc = report.scorecard || {};
    let diff = null;
    if (args.baseline_run_id) {
      try {
        diff = await apiJson(
          `/api/runs/${encodeURIComponent(report.run_id)}/compare/${encodeURIComponent(args.baseline_run_id)}`
        );
      } catch {
        diff = null;
      }
    }
    const shareUrl = report.share_token
      ? `${API_URL}/runs/${report.run_id}?share=${encodeURIComponent(report.share_token)}`
      : `${API_URL}/runs/${report.run_id}`;
    return {
      run_id: report.run_id,
      report_url: `${API_URL}/runs/${report.run_id}`,
      share_url: shareUrl,
      composite_score: sc.composite_score,
      ship_ready: sc.ship_ready,
      duration_seconds: report.duration_seconds,
      authenticated_flow: report.authenticated_flow,
      waf_warning: report.waf_warning || null,
      axes: sc.axes,
      p0_count: sc.p0_count,
      p1_count: sc.p1_count,
      diff,
      heatmaps: report.heatmaps || {},
      fix_packets: (report.fix_packets || []).map((fp) => ({
        ticket_id: fp.ticket_id,
        severity: fp.severity,
        axis: fp.axis,
        viewport: fp.viewport,
        title: fp.title,
        effort_minutes: fp.effort_minutes ?? 5,
        quick_win: Boolean(fp.quick_win),
        selector: fp.evidence?.failing_selector || "",
        prescription: fp.surgical_prescription,
        before_snippet: fp.before_snippet || "",
        after_snippet: fp.after_snippet || "",
        code_language: fp.code_language || "",
        code_patch: fp.code_patch || "",
      })),
    };
  }
  if (name === "humanish_compare_runs") {
    return await apiJson(
      `/api/runs/${encodeURIComponent(args.run_id)}/compare/${encodeURIComponent(args.baseline_run_id)}`
    );
  }
  if (name === "humanish_get_report") {
    return await apiJson(`/api/runs/${encodeURIComponent(args.run_id)}`);
  }
  if (name === "humanish_list_runs") {
    return await apiJson(`/api/runs?limit=${Number(args.limit || 10)}`);
  }
  if (name === "humanish_list_auth_profiles") {
    return await apiJson("/api/auth-profiles");
  }
  throw new Error(`Unknown tool: ${name}`);
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  const { id, method, params } = req;
  try {
    if (method === "initialize") {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "humanish-mcp", version: "1.1.0" },
        },
      });
    } else if (method === "notifications/initialized") {
      // No response required
    } else if (method === "tools/list") {
      send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    } else if (method === "tools/call") {
      const data = await handleToolCall(params?.name, params?.arguments || {});
      send({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] },
      });
    } else if (id !== undefined) {
      send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (err) {
    if (id !== undefined) {
      send({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true },
      });
    }
  }
});
