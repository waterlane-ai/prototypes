"use strict";

const taskId = "TC-0241";
const names = { task: "任务", data: "数据", device: "设备" };
const symbols = { task: "▤", data: "▥", device: "▣", video: "▷" };
const statusMeta = {
  waiting: ["等待上传", "wait"], uploading: ["上传中", "work"],
  verifying: ["上传中", "work"], complete: ["上传完成", "good"], failed: ["上传失败", "error"]
};
const qcStates = {
  not_submitted: ["质检未开始", "", "待出结论"], queued: ["待质检", "wait", "待出结论"],
  processing: ["质检处理中", "work", "待出结论"], awaiting_review: ["待人工质检", "wait", "待出结论"],
  passed: ["质检通过", "good", "通过"], approved: ["质检通过", "good", "通过"],
  rejected: ["质检不通过", "error", "不通过"], failed: ["质检不通过", "error", "不通过"],
  held: ["质检不通过", "error", "不通过"], task_rejected: ["未达到任务要求", "error", "不通过"],
  needs_device_decode: ["待解析", "wait", "待出结论"], no_qc: ["无需质检", "", "无需质检"],
  frame_gap_pending: ["帧时间待核验", "wait", "待出结论"], frame_gap_exceeded: ["帧间隔异常", "error", "待出结论"],
  error: ["质检处理异常", "error", "待出结论"], unknown: ["质检待同步", "", "待出结论"]
};
const sampleQcReceipts = {
  "R-1038": { qc_status: "passed", review_accepted_duration_ns: 46_000_000_000 },
  "R-1037": { qc_status: "rejected", review_accepted_duration_ns: 0, reviewed_at: 1796606400000 }
};
const unreviewedSample = {
  id: "R-1039", task: taskId, status: "complete", duration: 50, size: 65,
  progress: 100, date: 1796610000000, qcReceipt: { qc_status: "not_submitted" }
};
const deviceId = "GILABS-0724";
const deviceModel = "stream Ego Lite 双目";
const storageKey = "tongcai-collection-mvp-v2";
const stampFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const dayFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "long", day: "numeric" });
const timeFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const screen = document.querySelector("#screen");
const nav = document.querySelector("#nav");
const sheet = document.querySelector("#sheet");
const simulation = document.querySelector("#simulation-controls");

function initialState() {
  return {
    device: { connected: false, wifi: "", phoneWifi: "", online: false },
    tutorialAcknowledged: false, recording: null, current: null,
    records: [
      { ...unreviewedSample },
      { id: "R-1038", task: "TC-0241", status: "complete", duration: 58, size: 74, progress: 100, date: 1796606400000 },
      { id: "R-1037", task: "TC-0242", status: "complete", duration: 42, size: 57, progress: 100, date: 1796517600000 },
      { id: "R-1036", task: "TC-0241", status: "failed", duration: 36, size: 48, progress: 45, date: 1796514000000 }
    ]
  };
}
function loadState() {
  try { return JSON.parse(localStorage.getItem(storageKey)) || initialState(); }
  catch { return initialState(); }
}
let state = loadState();
let page = "task";
let statusFilter = "all";
let toastTimer;
let storageNoticeShown = false;
let previewStream;
let previewRequest = 0;
let simulationMarkup = "";

function save() {
  try { localStorage.setItem(storageKey, JSON.stringify(state)); }
  catch { /* The demo stays usable when browser storage is unavailable. */ }
}
function escapeText(value) {
  const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(value).replace(/[&<>"']/g, char => entities[char]);
}
function icon(name) {
  return `<span class="ui-icon" aria-hidden="true">${symbols[name]}</span>`;
}
function btn(label, action, kind = "primary", attrs = "") {
  return `<button type="button" class="btn ${kind}" data-action="${action}" ${attrs}>${label}</button>`;
}
function badge(status) {
  const [label, color] = statusMeta[status];
  return `<span class="badge ${color}"><i class="dot"></i>${label}</span>`;
}
function recordQc(record) {
  const receipt = record.qcReceipt ?? (record.status === "complete" ? sampleQcReceipts[record.id] : null);
  const status = receipt?.qc_status ?? (record.status === "complete" ? "unknown" : "not_submitted");
  const [label, color, outcome] = qcStates[status] ?? qcStates.unknown;
  const accepted = receipt?.review_accepted_duration_ns;
  const effectiveNs = Number.isFinite(accepted) && accepted >= 0 ? accepted : null;
  const effective = effectiveNs == null ? "待确认" : duration(Math.floor(effectiveNs / 1e9));
  return { label, color, outcome, effective, effectiveNs, receipt };
}
function qcBadge(qc) {
  return `<span class="badge ${qc.color}"><i class="dot"></i>${qc.label}</span>`;
}
function appealDeadline(qc) {
  if (qc.outcome !== "不通过") return null;
  const receipt = qc.receipt;
  if (Number.isFinite(receipt?.appeal_deadline_at)) return receipt.appeal_deadline_at;
  if (!Number.isFinite(receipt?.reviewed_at)) return null;
  let deadline = receipt.reviewed_at;
  // The prototype uses weekdays in Shanghai. Production uses the platform deadline.
  for (let remaining = 2; remaining > 0;) {
    deadline += 86_400_000;
    const weekday = new Date(deadline + 8 * 3_600_000).getUTCDay();
    if (weekday !== 0 && weekday !== 6) remaining--;
  }
  return deadline;
}
function appealOptions(record, qc) {
  if (qc.outcome !== "不通过") return "";
  if (record.appeal) return '<p class="appeal-note">申诉已提交 · 等待复核</p>';
  const deadline = appealDeadline(qc);
  if (deadline == null) return '<p class="appeal-note">待同步申诉截止时间。</p>';
  const expired = Date.now() >= deadline;
  return `<div class="appeal-options" data-appeal-until="${deadline}">
    <p>截止 ${dayFormat.format(deadline)} ${timeFormat.format(deadline)}</p>
    <p class="appeal-expired" ${expired ? "" : "hidden"}>已超过两个工作日，无法申诉。</p>
    ${expired ? "" : btn("申诉", "open-appeal", "secondary", `data-id="${record.id}"`)}
  </div>`;
}
function qcDetails(record) {
  const qc = recordQc(record);
  return `<dl class="device-info"><div><dt>质检状态</dt><dd>${qcBadge(qc)}</dd></div>
    <div><dt>质检结论</dt><dd>${qc.outcome}</dd></div><div><dt>有效时长</dt><dd>${qc.effective}</dd></div></dl>${appealOptions(record, qc)}`;
}
function duration(seconds) {
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, "0")).join(":");
}
function currentRecord() { return state.records.find(record => record.id === state.current); }
function networkReady() { return Boolean(state.device.wifi && state.device.online); }
function sameWifi() { return networkReady() && state.device.phoneWifi === state.device.wifi; }

function taskModule(step, title, active, body, headingStatus = "") {
  return `<section class="card task-module${active ? " stage" : ""}" aria-labelledby="task-module-${step}"${active ? ' aria-current="step"' : ""}>
    <h3 id="task-module-${step}"><span class="module-number" aria-hidden="true">0${step}</span>${title}${headingStatus}</h3>
    ${body}
  </section>`;
}

const healthScenarios = {
  normal: { label: "全部正常" },
  lowBattery: { label: "低电量", key: "battery", detail: "12% · 电量低", level: "warn", reason: "电量较低，建议先接电源。" },
  hot: { label: "温度过高", key: "temperature", detail: "温度过高", level: "bad", reason: "温度过高，暂停使用，待设备降温后再采集。" },
  full: { label: "存储卡已满", key: "storage", level: "bad" },
  camera: { label: "左目异常", key: "camera", detail: "左目异常", level: "bad", reason: "左目异常，检查镜头连接后再采集。" }
};
function deviceHealth() {
  return healthScenarios[state.device.health] || healthScenarios.normal;
}
function deviceStorage() {
  const insufficient = deviceHealth().key === "storage";
  return { insufficient, available: insufficient ? "0 GB" : "38.6 GB", total: "64 GB" };
}
function deviceReadinessBadge() {
  const { level } = deviceHealth();
  if (!state.device.connected) return '<span class="badge">待连接</span>';
  if (level === "bad" || pendingRestart()) return '<span class="badge error">未就绪</span>';
  return `<span class="badge ${level === "warn" ? "wait" : "good"}">就绪</span>`;
}
function deviceModuleBody() {
  const connected = state.device.connected;
  const wifiOk = connected && sameWifi();
  const health = deviceHealth();
  const netLabel = wifiOk ? "已联网 · 同网" : networkReady() ? "已联网 · 手机未同网" : state.device.wifi ? "离线 · 待联网上传" : "未配网 · 可离线录制";
  const checks = [
    ["storage", "存储卡（内存）", `剩余 ${deviceStorage().available}`],
    ["network", "网络", netLabel, wifiOk ? "ready" : "bad"], ["temperature", "温度", "正常 · 39°C"],
    ["battery", "电量", "82%"], ["camera", "双目镜头", "左右目正常"]
  ];
  return `<div class="row module-body">${connected
    ? `<p>${deviceId}</p><button class="link-btn" data-action="open-device">${wifiOk ? "设备详情" : "去配网"} ›</button>`
    : `<p>核对机背的 GILABS 编号</p>${btn("连接双目设备", "connect")}`}</div>
    ${connected && health.reason ? `<p class="notice device-reason">${health.reason}</p>` : ""}
    <ul class="device-checks" aria-label="设备检查">
      ${checks.map(([key, label, value, normal = "ready"]) => {
        const level = !connected ? "unknown" : health.key === key ? health.level : normal;
        const result = !connected ? "待设备上报" : health.key === key ? health.detail ?? value : value;
        return `<li><span class="check-marker check-${level === "bad" ? "pending" : level}" aria-hidden="true">${{ready: "✓", bad: "×", warn: "!", unknown: "–"}[level]}</span><span><b>${label}</b><small>${result}</small></span></li>`;
      }).join("")}
    </ul>`;
}
function tutorialRequired() {
  return !state.tutorialAcknowledged && !state.recording && !state.records.some(record => record.ended != null || Array.isArray(record.restarts));
}
function captureGuide() {
  const required = tutorialRequired();
  return `<div class="module-body">
    <p>${required ? "首次采集前，请完成教程并确认开拍要求。" : deviceHealth().level === "bad" ? "请先处理设备检查中提示的问题。" : "设备就绪后，将机身开关拨到 I 开始录制。"}</p>
    ${required ? `<div class="actions">${btn("查看教程", "view-tutorial")}</div>` : '<button class="link-btn" data-action="view-tutorial">查看教程 ›</button>'}
  </div>`;
}
function captureStatus(label, color, time, finished = false, end) {
  return `<div class="row"><p>${time ? "开始时间 " + stampFormat.format(time) : "等待设备开始录制"}${finished ? `<br>结束时间 ${end ? stampFormat.format(end) : "未记录"}` : ""}</p>
    <span class="badge ${color}">${label}</span></div>`;
}
function recordingSegments(recording, finished) {
  const segments = [];
  let start = finished ? recording.date : recording.started;
  for (const event of recording.restarts || []) {
    if (start != null) segments.push({ start, end: event.at });
    start = event.resumedAt;
  }
  if (start != null) segments.push({ start, end: finished ? recording.ended : null });
  return segments;
}
function recordingRange(start, end, finished) {
  const format = end != null && dayFormat.format(start) !== dayFormat.format(end) ? stampFormat : timeFormat;
  return `${format.format(start)} – ${end != null ? format.format(end) : finished ? "结束时间未记录" : "录制中"}`;
}
function recordingSummary(recording, finished) {
  const events = recording.restarts || [];
  const segments = events.length ? recordingSegments(recording, finished) : [];
  return `<div class="recording-summary">
    <div class="row"><p>录制时长</p><strong ${finished ? "" : 'id="timer"'}>${duration(finished ? recording.duration : recordingSeconds())}</strong></div>
    ${events.length ? `<ul class="recording-events" aria-label="录制异常记录">
      ${events.map(event => `<li><b>${stampFormat.format(event.at)} · 设备重启</b><p>${event.resumedAt ? "重启后已恢复录制 · " + stampFormat.format(event.resumedAt) : finished ? "重启后未恢复录制" : "重启后尚未恢复录制"}</p></li>`).join("")}
    </ul>` : '<p>暂无设备异常记录</p>'}
    ${segments.length ? `<ol class="recording-segments" aria-label="录制时间轴">${segments.map(({ start, end }) =>
      `<li>${recordingRange(start, end, finished)}</li>`).join("")}</ol>` : ""}
  </div>`;
}
function captureAndUpload(record) {
  if (state.recording) {
    return `<div class="module-body">
      ${captureStatus(pendingRestart() ? "录制中断" : "正在录制", pendingRestart() ? "wait" : "work", state.recording.started)}
      ${recordingSummary(state.recording, false)}
      <p>将机身开关拨回 O 结束录制。</p>
    </div>`;
  }
  if (!record) return `<div class="module-body">${captureStatus("未开始", "")}</div>`;
  const uploadStatus = record.status === "waiting" ? "设备未联网，待联网后上传" : "已发起上传";
  return `<div class="module-body">
    ${captureStatus("录制结束", "good", record.date, true, record.ended)}
    ${recordingSummary(record, true)}<p>${uploadStatus}</p>
    <div class="actions">${btn("本次采集结束，开始新的任务", "new-capture")}</div>
  </div>`;
}
function renderTask() {
  const record = currentRecord();
  const step = !state.device.connected ? 1 : record || state.recording ? 3 : 2;
  return `<div class="content task-modules">
      <ol class="task-progress" aria-label="采集流程">
        ${["连接设备", "开始采集", "采集与上传"].map((label, i) => {
          const complete = i + 1 < step || (i === 2 && record?.status === "complete");
          const current = i + 1 === step && !complete;
          return `<li class="${complete ? "complete" : current ? "current" : ""}"${current ? ' aria-current="step"' : ""}><span class="progress-marker" aria-hidden="true">${complete ? "✓" : i + 1}</span>${label}</li>`;
        }).join("")}
      </ol>
      ${taskModule(1, "连接设备", step === 1, deviceModuleBody(), deviceReadinessBadge())}
      ${taskModule(2, "开始采集", step === 2, captureGuide())}
      ${taskModule(3, "采集与上传", step === 3, captureAndUpload(record))}
    </div>`;
}
function recordMessage(record) {
  switch (record.status) {
    case "waiting": return "等待设备自动上传，请保持设备通电和联网。";
    case "uploading": return record.uploadSource === "phone" ? "手机正在上传所选视频。" : "设备正在上传。";
    case "verifying": return "视频已发送，平台正在核对。";
    case "complete": return "平台已核对并收齐原件。";
    case "failed": return "上传中断。可等待设备自动重试，或从手机选择视频手动上传。";
  }
}
function renderData() {
  let recordedSeconds = 0;
  let effectiveNs = 0;
  let confirmedCount = 0;
  for (const record of state.records) {
    recordedSeconds += record.duration;
    const accepted = recordQc(record).effectiveNs;
    if (accepted == null) continue;
    effectiveNs += accepted;
    confirmedCount++;
  }
  const filters = [["all", "全部"], ["waiting", "等待上传"], ["uploading", "上传中"], ["complete", "上传完成"], ["failed", "上传失败"]];
  const records = state.records.filter(record => statusFilter === "all" || record.status === statusFilter ||
    (statusFilter === "uploading" && record.status === "verifying")).sort((a, b) => b.date - a.date);
  const days = new Map();
  for (const record of records) {
    const date = dayFormat.format(record.date);
    if (!days.has(date)) days.set(date, []);
    days.get(date).push(record);
  }
  return `<div class="content">
      <dl class="card recording-totals" aria-label="全部录像汇总">
        <div><dt>录制视频</dt><dd>${state.records.length} <small>段</small></dd></div>
        <div><dt>总录制时长</dt><dd>${duration(recordedSeconds)}</dd></div>
        <div><dt>已确认有效时长</dt><dd>${confirmedCount || !state.records.length ? duration(Math.floor(effectiveNs / 1e9)) : "待确认"}</dd></div>
      </dl>
      <section>
        <div class="section-head"><h3>录像记录</h3><span>${records.length} 段</span></div>
        <div class="filter" role="group" aria-label="上传状态">${filters.map(([id, label]) => `<button data-action="filter" data-id="${id}" aria-pressed="${statusFilter === id}">${label}</button>`).join("")}</div>
      </section>
      ${days.size ? Array.from(days, ([date, items]) => `<section class="data-day" aria-label="${date}">
        <h3>${date}</h3><div class="records">
          ${items.map(record => `<button class="card record" data-action="record-details" data-id="${record.id}">
            <div class="row"><span class="record-symbol">${icon("video")}</span><div class="record-title"><h3>${timeFormat.format(record.date)}</h3><small>录制时长 ${duration(record.duration)}</small><small>有效时长 ${recordQc(record).effective}</small></div>
              <div class="record-badges">${badge(record.status)}${qcBadge(recordQc(record))}</div></div>
          </button>`).join("")}
        </div>
      </section>`).join("") : '<div class="card"><p>当前筛选下没有录像。</p></div>'}
    </div>`;
}
function deviceSimulation() {
  const interrupted = Boolean(pendingRestart());
  const recording = state.recording;
  const needsTutorial = tutorialRequired();
  return `<section class="card">
    <h3>机身开关模拟</h3>
    <label class="health-simulation">模拟设备状态
      <select id="device-health-scenario" ${recording ? "disabled" : ""}>
        ${Object.entries(healthScenarios).map(([id, { label }]) => `<option value="${id}" ${(state.device.health || "normal") === id ? "selected" : ""}>${label}</option>`).join("")}
      </select>
    </label>
    <p>${recording ? interrupted ? "设备已重启，录制中断。" : "设备正在录制。" : currentRecord() ? "本次采集已结束。" : "可在这里模拟机身操作。"} </p>
    <div class="actions">
      ${recording ? `${btn("拨到 O · 停止录制", "stop", "secondary")}
        ${interrupted ? btn("模拟恢复录制", "resume-recording", "secondary") : btn("模拟设备重启", "restart-device", "secondary")}` : !currentRecord() ? btn("拨到 I · 开始录制", "start", "secondary", needsTutorial || deviceHealth().level === "bad" ? "disabled" : "") : ""}
      ${needsTutorial ? btn("先完成首次采集教程", "view-tutorial", "secondary") : ""}
      ${currentRecord()?.status === "uploading" && currentRecord().uploadSource !== "phone" ? btn("模拟上传失败", "fail-upload", "secondary") : ""}
    </div>
  </section>`;
}
function renderSimulation() {
  const markup = state.device.connected
    ? `<section class="card"><h3>网络模拟</h3><div class="actions">
        ${state.device.wifi ? btn(networkReady() ? "模拟设备断网" : "模拟恢复联网", "toggle-network", "secondary", state.recording ? "disabled" : "") : '<p>配置设备 Wi-Fi 后可模拟断网。</p>'}
      </div></section>${deviceSimulation()}`
    : '<section class="card"><p>连接双目设备后，可在这里模拟网络和机身操作。</p></section>';
  if (markup === simulationMarkup) return;
  const focused = simulation.contains(document.activeElement) ? document.activeElement : null;
  simulation.innerHTML = markup;
  simulationMarkup = markup;
  if (!focused) return;
  const replacement = focused.id ? document.getElementById(focused.id)
    : simulation.querySelector(`[data-action="${focused.dataset.action}"]`);
  replacement?.focus({ preventScroll: true });
}
function renderDevice() {
  const { connected, wifi, phoneWifi } = state.device;
  const connectivity = connected ? "已识别" : "未连接";
  const busy = Boolean(state.recording);
  const storage = deviceStorage();
  return `<div class="content">
      <section class="card device-summary">
        <div class="task-head"><span class="task-symbol">${icon("device")}</span><div><h3>${deviceModel}</h3><small>${connected ? deviceId : "连接后读取机背编号"}</small></div><span class="badge ${connected ? "good" : "wait"}">${connectivity}</span></div>
        <dl class="device-info"><div><dt>设备 Wi-Fi</dt><dd>${wifi ? escapeText(wifi) + (networkReady() ? " · 在线" : " · 离线") : "未配置"}</dd></div>
          <div><dt>手机 Wi-Fi</dt><dd>${phoneWifi ? escapeText(phoneWifi) : "—"}</dd></div>
          <div><dt>存储卡状态</dt><dd>${connected ? `<span class="badge ${storage.insufficient ? "error" : "good"}">${storage.insufficient ? "空间不足" : "正常"}</span>` : "待设备上报"}</dd></div>
          <div><dt>存储卡容量</dt><dd>${connected ? `剩余 ${storage.available} / 总计 ${storage.total}` : "—"}</dd></div>
          <div><dt>固件版本</dt><dd>${connected ? "1.1.8" : "—"}</dd></div></dl>
        <div class="actions">${connected ? btn(wifi ? "更换设备 Wi-Fi" : "给设备配置 Wi-Fi", "wifi-setup", "primary", busy ? "disabled" : "") : btn("查找并连接设备", "connect")}
          ${networkReady() && !sameWifi() ? btn("让手机加入同一 Wi-Fi", "join-phone", "secondary") : ""}
        </div>
        ${busy ? '<p class="mini" style="margin-top:7px">录制结束后可重新配网。</p>' : ""}
      </section>
      ${connected ? `<section class="card"><h3>网络状态</h3><p>${sameWifi() ? "手机和设备已连接同一网络，设备可以直传。" : networkReady() ? "设备已联网。手机加入同名 Wi-Fi 后可在同网连接设备。" : "设备当前离线。设备联网后会继续上传队列中的录像。"}</p>
      </section>` : '<section class="card"><h3>连接准备</h3><ol class="detail-list"><li>给设备接电源。</li><li>查看机背 GILABS 编号并选择对应热点。</li><li>给设备配置 Wi-Fi，再让手机加入同一个网络。</li></ol></section>'}
    </div>`;
}

const renders = { task: renderTask, data: renderData, device: renderDevice };
function render() {
  const oldFocus = screen.contains(document.activeElement) ? document.activeElement : null;
  const focusId = oldFocus?.id;
  const action = oldFocus?.dataset.action;
  const item = oldFocus?.dataset.id;
  screen.innerHTML = renders[page]();
  renderSimulation();
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
  else if (action) Array.from(screen.querySelectorAll("[data-action]"))
    .find(el => el.dataset.action === action && el.dataset.id === item)?.focus({ preventScroll: true });
  if (nav.dataset.page !== page) {
    nav.dataset.page = page;
    screen.setAttribute("aria-label", names[page] + "页");
    nav.innerHTML = Object.entries(names).map(([id, name]) =>
      `<button data-nav="${id}" ${id === page ? 'aria-current="page"' : ""}><span>${icon(id)}</span>${name}</button>`).join("");
    document.querySelectorAll(".journey button").forEach(button => {
      if (button.dataset.nav === page) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    document.querySelectorAll("[data-spec]").forEach(section => {
      section.hidden = section.dataset.spec !== page;
    });
    document.querySelector(".spec-body").scrollTop = 0;
  }
  const storageInsufficient = state.device.connected && deviceStorage().insufficient;
  if (!storageInsufficient) storageNoticeShown = false;
  if (page === "task" && storageInsufficient && !storageNoticeShown) {
    storageNoticeShown = true;
    toast("存储空间不足。请先处理待上传的录像，待设备确认空间恢复后再采集。", 5000);
  }
}
function navigate(to) {
  page = to;
  render();
  screen.scrollTop = 0;
  screen.focus({ preventScroll: true });
}
function toast(message, durationMs = 2300) {
  const node = document.querySelector("#toast");
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("show"), durationMs);
}
function modal(title, content, recordId = "") {
  stopTutorialPreview();
  sheet.classList.remove("tutorial-sheet");
  sheet.scrollTop = 0;
  sheet.dataset.record = recordId;
  sheet.innerHTML = `<div class="row"><h2 id="sheet-title">${title}</h2><button class="close" data-action="close" aria-label="关闭">×</button></div><div class="dialog-body">${content}</div>`;
  if (!sheet.open) sheet.showModal();
}
function closeModal() {
  stopTutorialPreview();
  if (sheet.open) sheet.close();
}
sheet.addEventListener("close", () => {
  if (!sheet.open) stopTutorialPreview();
});
function pendingRestart() {
  const last = state.recording?.restarts?.at(-1);
  return last && !last.resumedAt ? last : null;
}
function recordingSeconds(now = Date.now()) {
  const recording = state.recording;
  const pausedMs = (recording.restarts || []).reduce((total, event) => total + (event.resumedAt ?? now) - event.at, 0);
  return Math.max(0, Math.floor((now - recording.started - pausedMs) / 1000));
}

function openConnect() {
  modal("连接双目设备", `<p>请给设备接电源，选择与机背编号一致的热点。</p>
    <button class="card device-option" data-action="confirm-device"><span class="row"><b>${deviceId}</b><span class="badge good">已发现</span></span><span class="mini">${deviceModel} · 模拟系统热点选择</span></button>`);
}
function openWifi() {
  modal(state.device.wifi ? "更换设备 Wi-Fi" : "给设备配置 Wi-Fi", `<p>可选择演示网络，也可手动填写 Wi-Fi 名称。请使用演示密码。</p>
    <form id="wifi-form">
      <label>Wi-Fi 名称<input name="ssid" list="wifi-options" value="${escapeText(state.device.wifi || "Studio-5G")}" required maxlength="32"></label>
      <datalist id="wifi-options"><option value="Studio-5G"></option><option value="Workshop-2.4G"></option><option value="Guest-WiFi"></option></datalist>
      <label>Wi-Fi 密码<input type="password" name="password" placeholder="输入至少 8 位演示密码" autocomplete="off" required minlength="8" maxlength="63"></label>
      <label class="checkbox"><input type="checkbox" name="open">这个 Wi-Fi 没有密码</label>
      <button class="btn primary" type="submit">让设备连接这个 Wi-Fi</button>
    </form>`);
}
function openTutorial(step = 0) {
  const required = tutorialRequired();
  const steps = [
    `<section class="tutorial-section" aria-labelledby="tutorial-start">
      <h3 id="tutorial-start">开拍及起始动作要求</h3>
      <p>拨到 I 档开录后，先将双手向前伸，让双手完整入镜，并按示例姿势<strong>保持 5 秒</strong>，再开始正式操作。</p>
      <div class="tutorial-image tutorial-opening">
        <img src="./assets/tutorial-opening.png" alt="第一视角的起始动作示例，双手向前伸并同时入镜">
      </div>
      <p class="tutorial-warning"><strong>缺少起始动作会影响采集结算。</strong></p>
    </section>`,
    `<section class="tutorial-section" aria-labelledby="tutorial-setup">
      <h3 id="tutorial-setup">调整头戴设备角度</h3>
      <p>戴好设备后，分别把双手向前伸和收回身前。下一步打开预览，确认两种位置都能入镜。</p>
      <div class="tutorial-pair">
        <figure><div class="tutorial-image tutorial-framing tutorial-reach"><img src="./assets/tutorial-framing.png" alt="双手向前伸时的示例画面"></div><figcaption>双手向前伸</figcaption></figure>
        <figure><div class="tutorial-image tutorial-framing tutorial-return"><img src="./assets/tutorial-framing.png" alt="双手收回身前时的示例画面"></div><figcaption>双手收回身前</figcaption></figure>
      </div>
    </section>`,
    `<section class="tutorial-section" aria-labelledby="tutorial-preview-title">
      <h3 id="tutorial-preview-title">实时预览</h3>
      <p>打开预览后，边看画面边调整头戴设备，让双手和操作区域都在画面内。</p>
      <video id="tutorial-camera" autoplay muted playsinline hidden aria-label="摄像头实时画面"></video>
      <p id="tutorial-camera-status" role="status">点击「打开预览」并允许浏览器使用摄像头。接入可识别的头戴摄像头后，可切换画面来源。</p>
      <label class="tutorial-camera-choice" hidden>摄像头 <select id="tutorial-camera-source"></select></label>
      <div class="actions">${btn("打开预览", "open-preview")}</div>
    </section>`,
    `<section class="tutorial-section" aria-labelledby="tutorial-switch">
      <h3 id="tutorial-switch">拨开关开始和结束录制</h3>
      <img class="tutorial-switch" src="./assets/device-switch.jpg" alt="双目设备上的 I 和 O 两档实体开关">
      <dl class="tutorial-switch-steps"><div><dt>I 档</dt><dd>开始录制，先完成 5 秒起始动作。</dd></div>
      <div><dt>O 档</dt><dd>拨回 O 结束录制。设备联网后自动上传，可到数据页查看上传状态。</dd></div></dl>
    </section>`
  ];
  if (!Number.isInteger(step) || !steps[step]) return;
  const next = step === 2 ? "画面已调整好" : "下一步";
  modal(required ? "首次采集教程" : "采集教程", `<div class="tutorial-step" aria-label="教程进度">第 ${step + 1} 步 / 共 ${steps.length} 步</div>
    <div class="tutorial-panels">${steps[step]}</div><div class="tutorial-footer">
    ${step > 0 ? btn("上一步", "tutorial-step", "secondary", `data-id="${step - 1}"`) : ""}
    ${step === steps.length - 1
      ? required
        ? '<button class="btn primary" type="button" data-action="ack-tutorial">我已明确开拍及初始动作要求，<br>同意没有初始动作会影响采集结算。</button>'
        : btn("完成查看", "close")
      : btn(next, "tutorial-step", "primary", `data-id="${step + 1}"`)}
  </div>`);
  sheet.classList.add("tutorial-sheet");
  sheet.querySelector(".close").focus();
}
function stopTutorialPreview() {
  previewRequest++;
  previewStream?.getTracks().forEach(track => track.stop());
  previewStream = undefined;
}
async function startTutorialPreview(cameraId) {
  const video = sheet.querySelector("#tutorial-camera");
  const status = sheet.querySelector("#tutorial-camera-status");
  const select = sheet.querySelector("#tutorial-camera-source");
  const button = sheet.querySelector("[data-action=open-preview]");
  if (!video) return;
  stopTutorialPreview();
  const request = previewRequest;
  video.srcObject = null;
  video.hidden = true;
  button.disabled = true;
  status.textContent = "正在打开摄像头…";
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("unavailable");
    const stream = await navigator.mediaDevices.getUserMedia({
      video: cameraId ? { deviceId: { exact: cameraId } } : { facingMode: { ideal: "environment" } },
      audio: false
    });
    if (!sheet.open || request !== previewRequest) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    previewStream = stream;
    video.srcObject = stream;
    video.hidden = false;
    const activeCamera = stream.getVideoTracks()[0];
    status.textContent = activeCamera?.label ? "正在实时预览 · " + activeCamera.label : "正在实时预览";
    button.hidden = true;
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    if (request !== previewRequest) return;
    const cameras = devices.filter(device => device.kind === "videoinput" && device.deviceId);
    select.replaceChildren(...cameras.map((camera, i) => new Option(camera.label || "摄像头 " + (i + 1), camera.deviceId)));
    const activeId = activeCamera?.getSettings().deviceId;
    if (activeId) select.value = activeId;
    select.closest("label").hidden = cameras.length < 2;
  } catch (error) {
    if (request !== previewRequest) return;
    status.textContent = error.name === "NotAllowedError"
      ? "摄像头权限未开启。请在浏览器中允许使用摄像头后重试。"
      : "未能打开摄像头。请检查设备是否已连接或被其他应用占用。";
    button.hidden = false;
    button.textContent = "重新打开预览";
  } finally {
    if (request === previewRequest) button.disabled = false;
  }
}
function recordDetailContent(record) {
  return `<dl class="device-info"><div><dt>录像编号</dt><dd>${record.id}</dd></div>
    <div><dt>设备</dt><dd>${deviceId}</dd></div><div><dt>录制时间</dt><dd>${dayFormat.format(record.date)} ${timeFormat.format(record.date)}</dd></div>
    <div><dt>时长与大小</dt><dd>${duration(record.duration)} · ${record.size} MB</dd></div>
    <div><dt>上传状态</dt><dd id="detail-status">${badge(record.status)}</dd></div></dl>
    <p id="detail-message">${recordMessage(record)}</p>
    <section class="detail-qc" aria-labelledby="detail-qc-title"><h3 id="detail-qc-title">质检详情</h3><div id="detail-qc">${qcDetails(record)}</div></section>
    ${record.status === "failed" ? `<div class="actions">
      ${btn("等待设备自动重试", "wait-device-retry", "secondary", `data-id="${record.id}"`)}
      ${btn("手动上传", "pick-local-video", "primary")}
      <input type="file" id="local-video" accept="video/*,.mp4,.mov,.m4v,.webm,.mkv,.avi,.3gp" aria-label="从本地文件或相册选择视频" hidden>
      <p id="local-video-error" role="alert" hidden></p>
    </div>` : ""}`;
}
function openAppeal(record) {
  const deadline = appealDeadline(recordQc(record));
  if (record.appeal || deadline == null || Date.now() >= deadline) {
    modal("录像详情", recordDetailContent(record), record.id);
    return;
  }
  modal("质检申诉", `<form id="appeal-form" data-appeal-until="${deadline}">
    <p>录像 ${record.id} · 截止 ${dayFormat.format(deadline)} ${timeFormat.format(deadline)}</p>
    <label>申诉理由<textarea name="reason" rows="3" maxlength="500" required placeholder="请说明希望复核的问题"></textarea></label>
    <p class="appeal-expired" hidden>已超过两个工作日，无法申诉。</p>
    <div class="actions">
      <button type="submit" class="btn primary">提交申诉</button>
      ${btn("返回录像详情", "record-details", "secondary", `data-id="${record.id}"`)}
    </div>
  </form>`, record.id);
}
function refreshAppealDeadline(now) {
  if (!sheet.open) return;
  const panel = sheet.querySelector("[data-appeal-until]");
  if (!panel || now < Number(panel.dataset.appealUntil)) return;
  panel.querySelector(".appeal-expired").hidden = false;
  const submit = panel.querySelector("[type=submit]");
  if (submit) submit.disabled = true;
  panel.querySelector("[data-action=open-appeal]")?.remove();
}
function beginUpload(record, source = "device") {
  record.status = "uploading";
  record.uploadSource = source;
  record.uploadStarted = Date.now() - record.progress * 85;
  delete record.retryAt;
}
function toggleOnline(online) {
  state.device.online = online;
  state.records.forEach(record => {
    if (online && record.status === "waiting") beginUpload(record);
    if (!online && record.status === "uploading" && record.uploadSource !== "phone") record.status = "waiting";
  });
}
function askPhoneJoin() {
  modal("让手机加入同一 Wi-Fi", `<p>设备已连接 <b>${escapeText(state.device.wifi)}</b>。请在手机系统 WLAN 中选择同名网络。</p>
  <div class="actions">${btn("模拟手机已加入", "confirm-phone")}${btn("稍后加入", "close", "secondary")}</div>`);
}

document.addEventListener("click", event => {
  const button = event.target.closest("button[data-action], button[data-nav]");
  if (!button || button.disabled) return;
  if (button.dataset.nav) { navigate(button.dataset.nav); return; }
  const { action, id } = button.dataset;
  switch (action) {
    case "close": closeModal(); return;
    case "open-device": navigate("device"); return;
    case "connect": openConnect(); return;
    case "confirm-device":
      state.device.connected = true;
      state.device.phoneWifi = state.device.wifi && state.device.online ? state.device.wifi : deviceId;
      closeModal();
      toast("双目设备已识别，可配网或开始采集");
      break;
    case "wifi-setup": openWifi(); return;
    case "join-phone": askPhoneJoin(); return;
    case "confirm-phone":
      state.device.phoneWifi = state.device.wifi;
      closeModal();
      toast("手机与设备已连接同一 Wi-Fi");
      break;
    case "toggle-network":
      toggleOnline(!networkReady());
      toast(networkReady() ? "设备已重新联网" : "设备已断网，上传进度已保留");
      break;
    case "view-tutorial": openTutorial(); return;
    case "tutorial-step": openTutorial(Number(id)); return;
    case "open-preview": void startTutorialPreview(); return;
    case "ack-tutorial":
      state.tutorialAcknowledged = true;
      closeModal();
      break;
    case "start":
      if (!state.device.connected || state.recording || currentRecord() || tutorialRequired() || deviceHealth().level === "bad") return;
      state.recording = { started: Date.now(), task: taskId, restarts: [] };
      break;
    case "restart-device":
      if (!state.recording || pendingRestart()) return;
      (state.recording.restarts ??= []).push({ at: Date.now() });
      break;
    case "resume-recording": {
      const event = pendingRestart();
      if (!event) return;
      event.resumedAt = Date.now();
      break;
    }
    case "stop": {
      if (!state.recording) return;
      const ended = Date.now();
      const seconds = Math.max(0, recordingSeconds(ended));
      const record = { id: `R-${ended.toString(36).toUpperCase()}`, task: state.recording.task, status: "waiting", duration: seconds, size: Math.max(2, Math.round(seconds * 1.3)), progress: 0, date: state.recording.started, ended, restarts: state.recording.restarts || [] };
      if (networkReady()) beginUpload(record);
      state.records.unshift(record);
      state.current = record.id;
      state.recording = null;
      break;
    }
    case "new-capture":
      if (state.recording || !currentRecord()) return;
      state.current = null;
      toast("已准备好，请拨到 I 开始录制");
      break;
    case "filter": statusFilter = id; break;
    case "fail-upload": {
      const record = currentRecord();
      if (record?.status !== "uploading" || record.uploadSource === "phone") return;
      record.status = "failed";
      break;
    }
    case "pick-local-video":
      sheet.querySelector("#local-video")?.click();
      return;
    case "wait-device-retry": {
      const record = state.records.find(item => item.id === id);
      if (!record || record.status !== "failed") return;
      record.status = "waiting";
      record.retryAt = Date.now() + 2500;
      modal("录像详情", recordDetailContent(record), id);
      break;
    }
    case "open-appeal": {
      const record = state.records.find(item => item.id === id);
      if (record) openAppeal(record);
      return;
    }
    case "record-details": {
      const record = state.records.find(item => item.id === id);
      if (!record) return;
      modal("录像详情", recordDetailContent(record), id);
      return;
    }
    case "reset":
      modal("重置演示？", `<p>清除本浏览器的模拟采集和配网记录，恢复到演示初始状态。</p><div class="actions">${btn("确认重置", "confirm-reset")}${btn("取消", "close", "secondary")}</div>`);
      return;
    case "confirm-reset":
      state = initialState();
      statusFilter = "all";
      closeModal();
      save();
      navigate("task");
      toast("演示已重置");
      return;
    default: return;
  }
  save();
  render();
});

document.addEventListener("change", event => {
  if (event.target.id === "device-health-scenario") {
    if (state.recording || !Object.hasOwn(healthScenarios, event.target.value)) return;
    state.device.health = event.target.value;
    save();
    render();
    return;
  }
  if (event.target.id === "tutorial-camera-source") {
    void startTutorialPreview(event.target.value);
    return;
  }
  if (event.target.id === "local-video") {
    const input = event.target;
    const file = input.files[0];
    const record = state.records.find(item => item.id === sheet.dataset.record);
    if (!file || record?.status !== "failed") return;
    const video = file.type.startsWith("video/") || /[.](mp4|mov|m4v|webm|mkv|avi|3gp)$/i.test(file.name);
    if (!video || !file.size) {
      const message = sheet.querySelector("#local-video-error");
      message.textContent = "请选择有效的视频文件。";
      message.hidden = false;
      input.value = "";
      return;
    }
    record.progress = 0;
    beginUpload(record, "phone");
    save();
    render();
    modal("录像详情", recordDetailContent(record), record.id);
    return;
  }
  if (event.target.name === "open" && event.target.form?.id === "wifi-form") {
    const password = event.target.form.elements.password;
    password.disabled = event.target.checked;
    password.required = !event.target.checked;
  }
});
document.addEventListener("submit", event => {
  if (event.target.id === "appeal-form") {
    event.preventDefault();
    const record = state.records.find(item => item.id === sheet.dataset.record);
    if (!record || record.appeal) return;
    const deadline = appealDeadline(recordQc(record));
    const submittedAt = Date.now();
    if (deadline == null || submittedAt >= deadline) {
      modal("录像详情", recordDetailContent(record), record.id);
      return;
    }
    const input = event.target.elements.reason;
    const reason = input.value.trim();
    if (!reason) {
      input.setCustomValidity("请填写申诉理由");
      input.reportValidity();
      return;
    }
    record.appeal = { reason, submittedAt };
    save();
    modal("录像详情", recordDetailContent(record), record.id);
    return;
  }
  if (event.target.id !== "wifi-form") return;
  event.preventDefault();
  const name = event.target.elements.ssid;
  if (!name.value.trim()) {
    name.setCustomValidity("请输入 Wi-Fi 名称");
    name.reportValidity();
    return;
  }
  state.device.wifi = name.value.trim();
  toggleOnline(true);
  save();
  render();
  askPhoneJoin();
});
sheet.addEventListener("input", event => {
  if (["ssid", "reason"].includes(event.target.name)) event.target.setCustomValidity("");
});

function tick() {
  const now = Date.now();
  refreshAppealDeadline(now);
  const timer = document.querySelector("#timer");
  if (timer && state.recording) timer.textContent = duration(recordingSeconds());
  let updating = false;
  let deviceChanged = false;
  for (const record of state.records) {
    if (record.status === "waiting" && record.retryAt && now >= record.retryAt && networkReady()) {
      beginUpload(record);
      updating = true;
      deviceChanged ||= record.id === state.current;
    } else if (record.status === "uploading") {
      record.uploadStarted ??= now - record.progress * 85;
      record.progress = Math.min(100, Math.max(record.progress, Math.floor((now - record.uploadStarted) / 85)));
      if (record.progress === 100) {
        record.status = "verifying";
        record.verifyAt = now + 2500;
        deviceChanged ||= record.id === state.current;
      }
      updating = true;
    } else if (record.status === "verifying" && now >= record.verifyAt) {
      record.status = "complete";
      record.qcReceipt ??= { qc_status: "queued" };
      updating = true;
    }
  }
  if (!updating) return;
  save();
  if (page === "data" || (page === "task" && currentRecord()) || (page === "device" && deviceChanged)) render();
  const record = sheet.open && state.records.find(item => item.id === sheet.dataset.record);
  if (sheet.open && record && document.querySelector("#detail-status")) {
    document.querySelector("#detail-status").innerHTML = badge(record.status);
    document.querySelector("#detail-message").textContent = recordMessage(record);
    document.querySelector("#detail-qc").innerHTML = qcDetails(record);
  }
}

// Queue recordings saved by the earlier prototype before automatic upload.
const savedDrafts = state.records.filter(record => record.status === "draft");
for (const record of savedDrafts) {
  if (networkReady()) beginUpload(record);
  else record.status = "waiting";
}
if (savedDrafts.length) save();

// Add the new demo record to existing browser sessions once.
if (!state.records.some(record => record.id === unreviewedSample.id)) {
  state.records.unshift({ ...unreviewedSample });
  save();
}
if (state.device.health === "config") {
  delete state.device.health;
  save();
}

render();
setInterval(tick, 850);
