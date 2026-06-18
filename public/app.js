const els = {
  rail: document.getElementById("statusRail"),
  toolName: document.getElementById("toolName"),
  statusTitle: document.getElementById("statusTitle"),
  statusDetail: document.getElementById("statusDetail"),
  statusBadge: document.getElementById("statusBadge"),
  cpuUsage: document.getElementById("cpuUsage"),
  cpuBar: document.getElementById("cpuBar"),
  memUsage: document.getElementById("memUsage"),
  memBar: document.getElementById("memBar"),
  uptime: document.getElementById("uptime"),
  hostName: document.getElementById("hostName"),
  disks: document.getElementById("disks"),
  diskSummary: document.getElementById("diskSummary"),
  battery: document.getElementById("battery"),
  platform: document.getElementById("platform"),
  cpuModel: document.getElementById("cpuModel"),
  network: document.getElementById("network"),
  processes: document.getElementById("processes"),
  updatedAt: document.getElementById("updatedAt")
};

const labels = {
  idle: "待命",
  running: "运行中",
  completed: "已完成",
  needs_approval: "需要授权",
  blocked: "遇到问题"
};

const statusTitles = {
  auto: "Auto",
  running: "Running",
  needs_approval: "Needs approval",
  completed: "Completed",
  blocked: "Problem",
  idle: "Idle"
};

function formatBytes(value) {
  if (!Number.isFinite(value)) return "--";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let next = value;
  let unit = 0;
  while (next >= 1024 && unit < units.length - 1) {
    next /= 1024;
    unit += 1;
  }
  return `${next.toFixed(unit < 2 ? 0 : 1)} ${units[unit]}`;
}

function formatDuration(seconds) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days) return `${days}天 ${hours}小时`;
  if (hours) return `${hours}小时 ${minutes}分`;
  return `${minutes}分钟`;
}

function setBar(el, value) {
  el.style.width = `${Math.max(0, Math.min(100, value || 0))}%`;
}

async function getJson(url) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`${url} ${response.status}`);
  return response.json();
}

async function setStatus(status) {
  const title = statusTitles[status] || status;
  await fetch("/api/status", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      vibe: {
        tool: "Codex",
        status,
        title,
        detail: status === "auto" ? "Codex activity is detected automatically when possible." : `Status set to ${title}.`
      }
    })
  });
  await refresh();
}

function renderStatus(data) {
  const vibe = data.vibe || {};
  const state = vibe.status || "idle";
  els.rail.dataset.state = state;
  els.toolName.textContent = vibe.tool || "Codex";
  els.statusTitle.textContent = vibe.title || labels[state] || "待命";
  els.statusDetail.textContent = vibe.detail || "暂无详情";
  els.statusBadge.textContent = labels[state] || data.labels?.[state] || state;
}

function renderSystem(data) {
  els.cpuUsage.textContent = `${data.cpu.usage}%`;
  setBar(els.cpuBar, data.cpu.usage);
  els.memUsage.textContent = `${data.memory.usage}%`;
  setBar(els.memBar, data.memory.usage);
  els.uptime.textContent = formatDuration(data.host.uptimeSeconds);
  els.hostName.textContent = data.host.name;
  els.platform.textContent = data.host.platform;
  els.cpuModel.textContent = `${data.cpu.cores}核 ${data.cpu.model}`;
  els.network.textContent = data.network.map((item) => item.name).join(" / ") || "未连接";
  els.updatedAt.textContent = new Date(data.at).toLocaleTimeString();

  if (data.battery) {
    const plugged = [2, 6, 7, 8, 9].includes(data.battery.BatteryStatus);
    els.battery.textContent = `${data.battery.EstimatedChargeRemaining}% ${plugged ? "供电中" : "电池"}`;
  } else {
    els.battery.textContent = "无电池";
  }

  const disks = data.disks || [];
  const total = disks.reduce((sum, disk) => sum + (disk.Size || 0), 0);
  const free = disks.reduce((sum, disk) => sum + (disk.Free || 0), 0);
  els.diskSummary.textContent = `${formatBytes(total - free)} / ${formatBytes(total)}`;
  els.disks.innerHTML = disks
    .map((disk) => {
      const used = disk.Size - disk.Free;
      const usage = disk.Size ? Math.round((used / disk.Size) * 100) : 0;
      return `<div class="disk-row">
        <div><b>${disk.DeviceID}</b><span>${formatBytes(used)} / ${formatBytes(disk.Size)}</span></div>
        <div class="bar"><i style="width:${usage}%"></i></div>
      </div>`;
    })
    .join("");

  els.processes.innerHTML = (data.topProcesses || [])
    .map(
      (item) => `<div class="process-row">
        <b>${item.ProcessName}</b>
        <span>CPU ${item.CPU ?? 0}</span>
        <span>${item.WorkingSetMB ?? 0} MB</span>
      </div>`
    )
    .join("");
}

async function refresh() {
  try {
    const status = await getJson("/api/status");
    renderStatus(status);
  } catch (error) {
    els.rail.dataset.state = "blocked";
    els.statusTitle.textContent = "监视器连接失败";
    els.statusDetail.textContent = error.message;
    els.statusBadge.textContent = "错误";
    return;
  }

  try {
    const system = await getJson("/api/system");
    renderSystem(system);
  } catch (error) {
    els.updatedAt.textContent = "系统信息重试中";
  }
}

refresh();
setInterval(refresh, 2500);

document.querySelectorAll(".quick-actions button").forEach((button) => {
  button.addEventListener("click", () => {
    setStatus(button.dataset.status).catch((error) => {
      els.updatedAt.textContent = error.message;
    });
  });
});
