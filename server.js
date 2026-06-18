const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFile } = require("child_process");

const PORT = Number(process.env.PORT || 8731);
const HOST = process.env.HOST || "0.0.0.0";
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const SIGNAL_SCRIPT = path.join(ROOT, "scripts", "read-codex-signals.py");
const ROLLOUT_SCRIPT = path.join(ROOT, "scripts", "read-codex-rollout.py");
const STATE_PATH = path.join(ROOT, "monitor-state.json");
const RUN_DIR = path.join(ROOT, ".run");
const AUTO_STATE_PATH = path.join(RUN_DIR, "auto-status.json");

const CODEX_HOME = path.join(os.homedir(), ".codex");
const CODEX_STATE_DB = path.join(CODEX_HOME, "state_5.sqlite");
const CODEX_SESSION_INDEX = path.join(CODEX_HOME, "session_index.jsonl");
const CODEX_SESSIONS_DIR = path.join(CODEX_HOME, "sessions");
const CODEX_GLOBAL_STATE = path.join(CODEX_HOME, ".codex-global-state.json");
const CODEX_LOG_DB = path.join(CODEX_HOME, "logs_2.sqlite");

fs.mkdirSync(RUN_DIR, { recursive: true });

const statusLabels = {
  idle: "Idle",
  running: "Running",
  completed: "Completed",
  needs_approval: "Needs approval",
  blocked: "Problem"
};

const defaultState = {
  vibe: {
    tool: "Codex",
    status: "auto",
    title: "Auto",
    detail: "Codex activity is detected automatically.",
    updatedAt: null
  },
  queue: [],
  notes: []
};

const defaultAutoState = {
  status: "idle",
  title: "Idle",
  detail: "Waiting for Codex activity.",
  lastGlobalMtimeMs: 0,
  lastActivityAtMs: 0,
  lastStatusChangeAtMs: 0,
  lastLogId: 0,
  completedUntilMs: 0,
  initializedAtMs: 0
};

const RUNNING_WINDOW_MS = 90 * 1000;
const COMPLETED_WINDOW_MS = 3 * 60 * 1000;
const STALE_ACTIVITY_BOOT_MS = 2 * 60 * 1000;

let lastCpuSample = null;
let slowTelemetry = {
  disks: [],
  battery: null,
  topProcesses: [],
  updatedAt: null
};

function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return { ...fallback, ...JSON.parse(fs.readFileSync(filePath, "utf8")) };
  } catch {
    return fallback;
  }
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

function readState() {
  try {
    if (!fs.existsSync(STATE_PATH)) {
      writeJson(STATE_PATH, defaultState);
      return defaultState;
    }

    const parsed = JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
    return {
      ...defaultState,
      ...parsed,
      vibe: { ...defaultState.vibe, ...(parsed.vibe || {}) },
      queue: Array.isArray(parsed.queue) ? parsed.queue : [],
      notes: Array.isArray(parsed.notes) ? parsed.notes : []
    };
  } catch (error) {
    return {
      ...defaultState,
      vibe: {
        ...defaultState.vibe,
        status: "blocked",
        title: "State file error",
        detail: error.message,
        updatedAt: new Date().toISOString()
      }
    };
  }
}

function writeState(nextState) {
  const requestedStatus = nextState.vibe?.status || "auto";
  const safeStatus = requestedStatus === "auto" || statusLabels[requestedStatus] ? requestedStatus : "auto";
  const current = readState();
  const state = {
    ...current,
    ...nextState,
    vibe: {
      ...current.vibe,
      ...(nextState.vibe || {}),
      status: safeStatus,
      updatedAt: new Date().toISOString()
    }
  };
  writeJson(STATE_PATH, state);
  return state;
}

function parseJsonlLastLine(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const content = fs.readFileSync(filePath, "utf8").trim();
    if (!content) return null;
    const lines = content.split(/\r?\n/).filter(Boolean);
    return JSON.parse(lines[lines.length - 1]);
  } catch {
    return null;
  }
}

function execPowerShell(script, timeout = 12000) {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
      { timeout, windowsHide: true },
      (error, stdout) => {
        if (error) {
          resolve(null);
          return;
        }

        try {
          resolve(JSON.parse(stdout.trim() || "null"));
        } catch {
          resolve(null);
        }
      }
    );
  });
}

function execPythonJson(args, timeout = 8000) {
  return new Promise((resolve) => {
    execFile("python", args, { timeout, windowsHide: true }, (error, stdout) => {
      if (error) {
        resolve(null);
        return;
      }

      try {
        resolve(JSON.parse(stdout.trim() || "null"));
      } catch {
        resolve(null);
      }
    });
  });
}

async function latestCodexThread() {
  const latestSession = parseJsonlLastLine(CODEX_SESSION_INDEX);
  const fallback = {
    title: latestSession?.thread_name || "Codex Desktop",
    threadId: latestSession?.id || null,
    updatedAt: latestSession?.updated_at || null
  };

  if (!fs.existsSync(CODEX_STATE_DB)) return fallback;

  const latestThread = await execPythonJson([
    "-c",
    [
      "import sqlite3, json, sys",
      "con=sqlite3.connect(sys.argv[1])",
      "row=con.execute('select id,title,updated_at from threads order by updated_at desc limit 1').fetchone()",
      "con.close()",
      "print(json.dumps({'threadId': row[0], 'title': row[1], 'updatedAt': row[2]} if row else None))"
    ].join(";"),
    CODEX_STATE_DB
  ]);

  return latestThread || fallback;
}

async function recentCodexLogSignals(sinceId) {
  if (!fs.existsSync(CODEX_LOG_DB)) {
    return { maxId: sinceId || 0, needsApproval: false, blocked: false, hints: [] };
  }

  return (
    (await execPythonJson([
      SIGNAL_SCRIPT,
      CODEX_LOG_DB,
      String(sinceId || 0)
    ])) || { maxId: sinceId || 0, needsApproval: false, blocked: false, hints: [] }
  );
}

async function latestRolloutStatus() {
  if (!fs.existsSync(ROLLOUT_SCRIPT)) return null;
  return await execPythonJson([ROLLOUT_SCRIPT, CODEX_SESSIONS_DIR], 8000);
}

async function detectCodexStatus() {
  const now = Date.now();
  const autoState = readJson(AUTO_STATE_PATH, defaultAutoState);
  const globalStat = fs.existsSync(CODEX_GLOBAL_STATE) ? fs.statSync(CODEX_GLOBAL_STATE) : null;
  const globalMtimeMs = globalStat ? Math.floor(globalStat.mtimeMs) : 0;
  const thread = await latestCodexThread();
  const logSignals = await recentCodexLogSignals(autoState.lastLogId || 0);
  const rolloutStatus = await latestRolloutStatus();

  if (rolloutStatus && rolloutStatus.status) {
    const next = {
      ...autoState,
      status: rolloutStatus.status,
      title: rolloutStatus.title,
      detail: rolloutStatus.detail,
      lastLogId: logSignals.maxId || autoState.lastLogId || 0,
      lastStatusChangeAtMs: rolloutStatus.status !== autoState.status ? now : autoState.lastStatusChangeAtMs,
      initializedAtMs: autoState.initializedAtMs || now
    };
    writeJson(AUTO_STATE_PATH, next);
    return {
      status: next.status,
      title: next.title,
      detail: next.detail,
      updatedAt: new Date(now).toISOString(),
      signal: {
        source: "rollout-jsonl",
        rollout: rolloutStatus,
        lastLogId: next.lastLogId,
        logHints: logSignals.hints || []
      },
      thread
    };
  }

  let next = { ...autoState, lastLogId: logSignals.maxId || autoState.lastLogId || 0 };
  const firstRun = !next.initializedAtMs;
  if (firstRun) {
    next.initializedAtMs = now;
  }
  const globalChanged = globalMtimeMs > (autoState.lastGlobalMtimeMs || 0);

  if (globalChanged) {
    next.lastGlobalMtimeMs = globalMtimeMs;
    const isFreshAtBoot = firstRun && now - globalMtimeMs <= STALE_ACTIVITY_BOOT_MS;
    if (!firstRun || isFreshAtBoot) {
      next.lastActivityAtMs = globalMtimeMs;
    } else {
      next.lastActivityAtMs = 0;
      next.completedUntilMs = 0;
    }
  }

  const quietMs = now - (next.lastActivityAtMs || 0);
  const hasRecentActivity = next.lastActivityAtMs > 0 && quietMs < RUNNING_WINDOW_MS;
  const wasBusy = !firstRun && ["running", "needs_approval", "blocked"].includes(autoState.status);

  if (logSignals.needsApproval && hasRecentActivity) {
    next.status = "needs_approval";
    next.title = "Needs approval";
    next.detail = "Codex appears to be waiting for approval or permission.";
  } else if (logSignals.blocked && hasRecentActivity) {
    next.status = "blocked";
    next.title = "Problem";
    next.detail = "A recent Codex log entry looks like an error.";
  } else if (hasRecentActivity) {
    next.status = "running";
    next.title = "Running";
    next.detail = "Codex Desktop activity was detected recently.";
  } else if (wasBusy && next.lastActivityAtMs > 0 && quietMs < RUNNING_WINDOW_MS + COMPLETED_WINDOW_MS) {
    next.status = "completed";
    next.title = "Completed";
    next.detail = "Codex activity became quiet after running.";
    next.completedUntilMs = now + COMPLETED_WINDOW_MS;
  } else if ((autoState.completedUntilMs || 0) > now) {
    next.status = "completed";
    next.title = "Completed";
    next.detail = "Codex activity recently finished.";
  } else {
    next.status = "idle";
    next.title = "Idle";
    next.detail = "No recent Codex activity detected.";
  }

  if (next.status !== autoState.status) {
    next.lastStatusChangeAtMs = now;
  }

  writeJson(AUTO_STATE_PATH, next);

  return {
    status: next.status,
    title: next.title,
    detail: next.detail,
    updatedAt: new Date(now).toISOString(),
    signal: {
      source: "auto-state-machine",
      globalMtime: globalMtimeMs ? new Date(globalMtimeMs).toISOString() : null,
      lastActivityAt: next.lastActivityAtMs ? new Date(next.lastActivityAtMs).toISOString() : null,
      quietSeconds: next.lastActivityAtMs ? Math.round(quietMs / 1000) : null,
      lastLogId: next.lastLogId,
      logHints: logSignals.hints || []
    },
    thread
  };
}

async function statusSnapshot() {
  const state = readState();
  const manualStatus = state.vibe?.status;
  if (manualStatus && manualStatus !== "auto") {
    return { ...state, labels: statusLabels, source: "manual" };
  }

  const detected = await detectCodexStatus();
  return {
    ...state,
    labels: statusLabels,
    source: "auto",
    codex: detected,
    vibe: {
      ...state.vibe,
      tool: "Codex",
      status: detected.status,
      title: detected.title,
      detail: detected.detail,
      updatedAt: detected.updatedAt
    }
  };
}

function cpuTimes() {
  return os.cpus().reduce(
    (sum, cpu) => {
      Object.entries(cpu.times).forEach(([key, value]) => {
        sum[key] = (sum[key] || 0) + value;
      });
      return sum;
    },
    { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 }
  );
}

function cpuUsagePercent() {
  const current = cpuTimes();
  if (!lastCpuSample) {
    lastCpuSample = current;
    return 0;
  }

  const idle = current.idle - lastCpuSample.idle;
  const total = Object.keys(current).reduce((sum, key) => sum + current[key] - lastCpuSample[key], 0);
  lastCpuSample = current;
  return total > 0 ? Math.round((1 - idle / total) * 100) : 0;
}

async function systemSnapshot() {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const interfaces = os.networkInterfaces();
  const addresses = Object.values(interfaces)
    .flat()
    .filter((item) => item && item.family === "IPv4" && !item.internal)
    .map((item) => ({ name: item.address, mac: item.mac }));

  return {
    at: new Date().toISOString(),
    host: {
      name: os.hostname(),
      platform: `${os.type()} ${os.release()}`,
      uptimeSeconds: os.uptime()
    },
    cpu: {
      model: os.cpus()[0]?.model || "Unknown CPU",
      cores: os.cpus().length,
      usage: cpuUsagePercent()
    },
    memory: {
      total: totalMem,
      free: freeMem,
      used: totalMem - freeMem,
      usage: Math.round(((totalMem - freeMem) / totalMem) * 100)
    },
    disks: slowTelemetry.disks,
    battery: slowTelemetry.battery,
    network: addresses,
    topProcesses: slowTelemetry.topProcesses,
    telemetryUpdatedAt: slowTelemetry.updatedAt
  };
}

async function refreshSlowTelemetry() {
  const [disks, battery, topProcesses] = await Promise.all([
    execPowerShell(
      "Get-PSDrive -PSProvider FileSystem | Where-Object {$_.Free -ne $null} | Select-Object @{n='DeviceID';e={$_.Name+':'}},@{n='Size';e={[int64]($_.Used+$_.Free)}},@{n='Free';e={[int64]$_.Free}} | ConvertTo-Json -Compress"
    ),
    execPowerShell(
      "$b=Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1 EstimatedChargeRemaining,BatteryStatus; if($b){$b|ConvertTo-Json -Compress}else{'null'}"
    ),
    execPowerShell(
      "Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 6 ProcessName,Id,@{n='CPU';e={[math]::Round(($_.CPU),1)}},@{n='WorkingSetMB';e={[math]::Round($_.WorkingSet64/1MB,0)}} | ConvertTo-Json -Compress"
    )
  ]);

  slowTelemetry = {
    disks: Array.isArray(disks) ? disks : disks ? [disks] : slowTelemetry.disks,
    battery: battery || null,
    topProcesses: Array.isArray(topProcesses)
      ? topProcesses
      : topProcesses
        ? [topProcesses]
        : slowTelemetry.topProcesses,
    updatedAt: new Date().toISOString()
  };
}

function sendJson(res, data, status = 200) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function serveFile(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const rawPath = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
  const filePath = path.normalize(path.join(PUBLIC_DIR, rawPath));

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    const ext = path.extname(filePath);
    const type = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "application/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8"
    }[ext] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === "/api/status" && req.method === "GET") {
    sendJson(res, await statusSnapshot());
    return;
  }

  if (url.pathname === "/api/status" && req.method === "POST") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 64 * 1024) req.destroy();
    });
    req.on("end", () => {
      try {
        sendJson(res, writeState(JSON.parse(body || "{}")));
      } catch (error) {
        sendJson(res, { error: error.message }, 400);
      }
    });
    return;
  }

  if (url.pathname === "/api/system" && req.method === "GET") {
    sendJson(res, await systemSnapshot());
    return;
  }

  serveFile(req, res);
});

server.listen(PORT, HOST, () => {
  console.log(`VibeCoding Monitor is running at http://${HOST}:${PORT}`);
  console.log(`Local access: http://127.0.0.1:${PORT}`);
  console.log("For USB Android: adb reverse tcp:8731 tcp:8731");
});

refreshSlowTelemetry();
setInterval(refreshSlowTelemetry, 15000);
