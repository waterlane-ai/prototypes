"use strict";

const activeTask = { id: "TC-0241", name: "桌面物品整理", effectiveLimitMinutes: 10 };
const names = { task: "采集", data: "记录", device: "设备" };
const symbols = { device: "▣", video: "▷" };
const navIcons = {
  task: '<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="2" width="6" height="5" rx="1" fill="var(--nav-icon-background, white)"/><path d="m8.5 13 1.5 1.5 3-3M12.5 17H16"/>',
  data: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>',
  device: '<rect x="2.5" y="7" width="19" height="10" rx="3"/><circle cx="8" cy="12" r="2.3"/><circle cx="16" cy="12" r="2.3"/>'
};
const statusMeta = {
  waiting: ["等待上传", "wait"], uploading: ["上传中", "work"],
  complete: ["上传完成", "good"], failed: ["上传失败", "error"], pending: ["状态待同步", "sync"]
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
  id: "R-1039", task: activeTask.id, status: "complete", duration: 50, size: 65,
  progress: 100, date: 1796610000000, qcReceipt: { qc_status: "not_submitted" }
};
const deviceId = "GILABS-0724";
const deviceModel = "stream Ego Lite 双目";
const switchPhoto = `<img class="device-switch-photo" src="./assets/device-switch.jpg" width="780" height="573" alt="双目设备右侧的实体开关，上方是 O 档，下方是 I 档">`;
const collectorAccount = { name: "采集员 007", regionalManager: "华东区经理", subaccount: "华东采集组 01" };
const collectorHierarchy = [
  ["区域经理", collectorAccount.regionalManager],
  ["子账号", collectorAccount.subaccount],
  ["采集员", collectorAccount.name]
];
const demoWifiNetworks = [
  { name: "Studio-5G", secure: true },
  { name: "Workshop-2.4G", secure: true },
  { name: "Guest-WiFi", secure: false },
  { name: "Studio-2.4G", secure: true },
  { name: "Workshop-IoT", secure: true },
  { name: "North-Lab", secure: true },
  { name: "Warehouse-A", secure: true },
  { name: "Field-Guest", secure: false },
  { name: "Meeting-2F", secure: true },
  { name: "Service-5G", secure: true },
  { name: "Loading-Area", secure: true },
  { name: "Office-Guest", secure: false },
  { name: "Operations-5G", secure: true }
];
const storageKey = "tongcai-collection-mvp-v2";
const stampFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const dayFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "long", day: "numeric" });
const timeFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const screen = document.querySelector("#screen");
const nav = document.querySelector("#nav");
const sheet = document.querySelector("#sheet");
const phone = document.querySelector(".phone");
const phoneOverlay = document.querySelector("#phone-overlay");
const modalBackground = document.querySelectorAll(".phone-app, .intro, .simulation");
const simulation = document.querySelector("#simulation-controls");

function initialState() {
  return {
    device: { connected: false, wifi: "", phoneWifi: "", online: false },
    tutorialAcknowledged: false, recording: null, current: null,
    issueReports: [],
    records: [
      { ...unreviewedSample },
      { id: "R-1038", task: activeTask.id, status: "complete", duration: 58, size: 74, progress: 100, date: 1796606400000 },
      { id: "R-1037", task: activeTask.id, status: "complete", duration: 42, size: 57, progress: 100, date: 1796517600000 },
      { id: "R-1036", task: activeTask.id, status: "failed", duration: 36, size: 48, progress: 45, date: 1796514000000 }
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
let previewStream;
let previewRequest = 0;
let simulationMarkup = "";
let issueContext;
let modalTrigger;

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
function canSyncUpload(record) {
  return !state.device.uploadSyncUnavailable || record.uploadSource === "phone";
}
function rememberUploadStatus(record, now = Date.now()) {
  const last = record.lastUploadStatus;
  if (canSyncUpload(record) && (record.status !== last?.status || !Number.isFinite(last?.updatedAt))) {
    record.lastUploadStatus = { status: record.status, updatedAt: now };
    if (record.status === "complete" && record.verifyAt != null) record.qcReceipt ??= { qc_status: "queued" };
    return true;
  }
  return false;
}
function setUploadStatus(record, status, now = Date.now()) {
  record.status = status;
  rememberUploadStatus(record, now);
}
function uploadView(record) {
  const fresh = canSyncUpload(record);
  const last = fresh ? record : record.lastUploadStatus;
  const category = last?.status === "verifying" ? "uploading" : last?.status;
  const status = (fresh || Number.isFinite(last?.updatedAt)) && Object.hasOwn(statusMeta, category)
    ? category : "pending";
  return { status, fresh, last };
}
function uploadBadge(record) {
  const { status, fresh, last } = uploadView(record);
  const [label, color] = statusMeta[status];
  return `<span class="badge upload-state ${color}"><i class="dot" aria-hidden="true"></i>${label}</span>${!fresh && status !== "pending"
    ? `<small class="upload-last-sync"><strong>${statusMeta.pending[0]}</strong>上次更新 ${stampFormat.format(last.updatedAt)}</small>` : ""}`;
}
function recordQc(record) {
  const uploaded = uploadView(record).status === "complete";
  const receipt = record.qcReceipt ?? (uploaded ? sampleQcReceipts[record.id] : null);
  const status = receipt?.qc_status ?? (uploaded ? "unknown" : "not_submitted");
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
function ongoingDeviceUpload() {
  return state.records.find(record => record.status === "uploading" && record.uploadSource !== "phone");
}
function networkReady() { return Boolean(state.device.wifi && state.device.online); }
function sameWifi() { return networkReady() && state.device.phoneWifi === state.device.wifi; }

const storageScenarios = {
  normal: { label: "空间充足", available: "38.6 GB" },
  full: { label: "存储卡已满", available: "0 GB", hint: "请联系现场负责人处理存储卡。" },
  missing: { label: "没检测到存储卡", hint: "请检查存储卡是否插好。" }
};
function deviceStorage() {
  return storageScenarios[state.device.health] ?? storageScenarios.normal;
}
function deviceNetworkBadge() {
  const { connected, wifi } = state.device;
  const online = connected && networkReady();
  const label = !connected ? "待连接" : online ? "已联网" : wifi ? "离线" : "未配网";
  const color = online ? "good" : connected ? "wait" : "";
  return `<span class="badge network-state ${color}"><i class="dot" aria-hidden="true"></i>${label}</span>`;
}
function renderCaptureDevice() {
  const { connected, wifi, phoneWifi } = state.device;
  const online = connected && networkReady();
  const sameNetwork = sameWifi();
  const phoneConnected = sameNetwork || phoneWifi === deviceId || !wifi;
  const phoneStatus = !connected ? "手机还没连上设备" : phoneConnected ? "手机已连上设备" : online ? "手机还没和设备同网" : "手机已识别设备";
  const wifiStatus = !connected ? "待连接" : online ? "设备已连上 Wi-Fi" : "设备还没连上 Wi-Fi";
  const storage = deviceStorage();
  const connectionAction = sameNetwork ? ["设备详情", "open-device"] : online
    ? ["让手机同网", "join-phone"] : ["去配网", "wifi-setup"];
  return `<section class="card capture-device" aria-labelledby="capture-device-title">
      <div class="row capture-device-heading"><h3 id="capture-device-title">设备</h3><p>${phoneStatus}</p></div>
      <dl class="device-info">
        <div><dt>双目设备编号</dt><dd>${connected ? `<strong class="capture-device-id">${deviceId}</strong>` : "待识别"}</dd></div>
        <div><dt>设备 Wi-Fi</dt><dd class="device-wifi">
          ${connected && wifi ? `<span class="capture-ssid">${escapeText(wifi)}</span>` : ""}
          <span class="badge ${online ? "good" : connected ? "wait" : ""}"><i class="dot" aria-hidden="true"></i>${wifiStatus}</span>
          ${connected ? `<button type="button" class="link-btn" data-action="${connectionAction[1]}" ${state.recording && !online ? "disabled" : ""}>${connectionAction[0]} ›</button>` : ""}
        </dd></div>
        <div><dt>存储卡</dt><dd>
          ${connected
            ? `<span class="badge ${storage.hint ? "error" : "good"}"><i class="dot" aria-hidden="true"></i>${storage.label}</span>
              ${storage.available ? `<small class="capture-storage-available">剩余 ${storage.available}</small>` : ""}`
            : "待设备上报"}
        </dd></div>
      </dl>
    </section>`;
}
function tutorialRequired() {
  return !state.tutorialAcknowledged && !state.recording && !state.records.some(record => record.ended != null || Array.isArray(record.restarts));
}
function recordingSegments(record) {
  const segments = [];
  let start = record.date;
  for (const event of record.restarts || []) {
    if (start != null) segments.push({ start, end: event.at });
    start = event.resumedAt;
  }
  if (start != null) segments.push({ start, end: record.ended });
  return segments;
}
function recordingRange(start, end) {
  const format = end != null && dayFormat.format(start) !== dayFormat.format(end) ? stampFormat : timeFormat;
  return `${format.format(start)} – ${end != null ? format.format(end) : "结束时间未记录"}`;
}
function recordRestartDetails(record) {
  if (!record.restarts?.length) return "";
  const segments = recordingSegments(record);
  return `<section class="recording-history" aria-labelledby="recording-history-title">
    <h3 id="recording-history-title">录制异常记录</h3>
    <ul class="recording-events">
      ${record.restarts.map(event => `<li><b>${stampFormat.format(event.at)} · 设备重启</b><p>${event.resumedAt ? "重启后已恢复录制 · " + stampFormat.format(event.resumedAt) : "重启后未恢复录制"}</p></li>`).join("")}
    </ul>
    ${segments.length ? `<ol class="recording-segments" aria-label="录制时间轴">${segments.map(({ start, end }) =>
      `<li>${recordingRange(start, end)}</li>`).join("")}</ol>` : ""}
    <button type="button" class="link-btn" data-action="report-capture" data-id="${record.id}">上报录制异常 ›</button>
  </section>`;
}
function captureState() {
  if (!state.device.connected) return {
    title: "手机还没连上设备",
    hint: "先给设备接上电源，再点下方按钮。",
    controls: `<div class="actions">${btn("连接设备", "connect")}</div>`
  };
  if (state.recording) {
    const interrupted = Boolean(pendingRestart());
    return {
      title: interrupted ? "录制中断" : "正在录制",
      hint: interrupted ? "设备重启后等待恢复录制。要结束这段，把设备开关拨回 O。" : "录完后，把设备开关拨回 O。",
      controls: `<p class="capture-timer">已录 <strong id="timer">${duration(recordingSeconds())}</strong></p>
        ${state.recording.restarts?.length ? '<button type="button" class="link-btn capture-help" data-action="report-capture">上报录制异常 ›</button>' : ""}`
    };
  }
  const storage = deviceStorage();
  if (storage.hint) return {
    title: `${storage.label}，不能录制`, hint: storage.hint, blocked: true
  };
  if (tutorialRequired()) return {
    title: "先看采集教程",
    hint: "首次录制前，请在教程里确认开拍要求。",
    controls: `<div class="actions">${btn("查看教程", "view-tutorial")}</div>`
  };
  const record = currentRecord();
  if (record) return {
    title: "上一段已保存",
    hint: "要录下一段，把设备开关拨到 I。",
    controls: `<button type="button" class="link-btn capture-help" data-action="record-details" data-id="${record.id}">在「记录」页看这段的上传情况 ›</button>`,
    canRecord: true
  };
  return {
    title: "把设备开关拨到 I",
    hint: "拨到 I 开始录制，拨回 O 停止录制。",
    canRecord: true
  };
}
function renderTask() {
  const { title, hint, controls = "", canRecord, blocked } = captureState();
  return `<div class="content capture-page">
      <header class="capture-heading">
        <h2 class="capture-title">采集</h2>
        <span class="capture-brand"><span class="brand-mark" aria-hidden="true"></span>汲光</span>
      </header>
      ${renderCaptureDevice()}
      <section class="card capture-state${blocked ? " capture-blocked" : ""}" aria-labelledby="capture-state-title">
        <h3 id="capture-state-title">${title}</h3>
        <p class="capture-hint">${hint}</p>
        ${canRecord ? '<p class="capture-tutorial-help">不知道怎么操作？ <button type="button" class="link-btn" data-action="view-tutorial">查看教程</button></p>' : ""}
        ${canRecord && !networkReady() ? '<p class="capture-offline-tip">可以先录，设备联网后会自动上传</p>' : ""}
        ${controls}
      </section>
    </div>`;
}
function recordMessage(record) {
  const { status, fresh, last } = uploadView(record);
  if (status === "pending") return "暂未收到上传状态，等待同步。";
  if (!fresh) return "暂时无法读取最新上传状态。";
  switch (status) {
    case "waiting":
      if (!networkReady()) return record.retryAt ? "设备离线，联网后自动重试。" : "设备离线，联网后自动上传。";
      return record.retryAt ? "设备在线，等待自动重试。" : "设备在线，等待自动上传。";
    case "uploading":
      if (last.status === "verifying") return "视频已发送，平台正在核对。";
      return record.uploadSource === "phone" ? "手机正在上传所选视频。" : "设备正在上传。";
    case "complete": return "平台已核对并收齐原件。";
    case "failed": return "可等待设备自动重试，或从手机手动上传。";
  }
}
function renderData() {
  const taskRecords = state.records.filter(record => (record.task ?? activeTask.id) === activeTask.id);
  let recordedSeconds = 0;
  let effectiveNs = 0;
  let confirmedCount = 0;
  for (const record of taskRecords) {
    recordedSeconds += record.duration;
    const accepted = recordQc(record).effectiveNs;
    if (accepted == null) continue;
    effectiveNs += accepted;
    confirmedCount++;
  }
  const filters = [["all", "全部"], ...Object.entries(statusMeta).map(([status, [label]]) => [status, label])];
  const records = taskRecords.filter(record => {
    const { status, fresh } = uploadView(record);
    return statusFilter === "all" || statusFilter === status || (statusFilter === "pending" && !fresh);
  }).sort((a, b) => b.date - a.date);
  const days = new Map();
  for (const record of records) {
    const date = dayFormat.format(record.date);
    if (!days.has(date)) days.set(date, []);
    days.get(date).push(record);
  }
  return `<div class="content records-page">
      <section class="card collector-card" aria-labelledby="collector-title">
        <h3 id="collector-title">采集员信息</h3>
        <dl class="collector-hierarchy">
          ${collectorHierarchy.map(([role, account]) => `<div><dt>${role}</dt><dd>${account}</dd></div>`).join("")}
        </dl>
      </section>
      <div class="record-task-area">
        <div class="record-summary-anchor">
          <div class="record-sticky-summary">
            <div class="record-sticky-main"><strong>${activeTask.name}</strong><span>${collectorAccount.name}</span></div>
            <div class="record-sticky-meta">
              <span>任务 ID ${activeTask.id}</span>
              <span>区域经理 ${collectorAccount.regionalManager}</span>
              <span>子账号 ${collectorAccount.subaccount}</span>
            </div>
          </div>
        </div>
        <section class="card task-overview" aria-labelledby="linked-task-title">
          <div class="task-overview-heading">
            <div><h3 id="linked-task-title">${activeTask.name}</h3><p>任务 ID ${activeTask.id}</p></div>
            <div class="task-effective-limit"><span>有效时长上限</span><strong>${activeTask.effectiveLimitMinutes} 分钟</strong></div>
          </div>
          <dl class="recording-totals" aria-label="任务录像汇总">
            <div><dt>录制视频</dt><dd>${taskRecords.length} <small>段</small></dd></div>
            <div><dt>总录制时长</dt><dd>${duration(recordedSeconds)}</dd></div>
            <div><dt>已确认有效时长</dt><dd>${confirmedCount || !taskRecords.length ? duration(Math.floor(effectiveNs / 1e9)) : "待确认"}</dd></div>
          </dl>
        </section>
        <section class="record-list" aria-labelledby="record-list-title">
          <div class="record-toolbar">
            <div class="section-head"><h3 id="record-list-title">录像记录</h3><span>${records.length} 段</span></div>
            <div class="filter" role="group" aria-label="上传状态">${filters.map(([id, label]) => `<button data-action="filter" data-id="${id}" aria-pressed="${statusFilter === id}">${label}</button>`).join("")}</div>
          </div>
          ${days.size ? Array.from(days, ([date, items]) => `<section class="data-day" aria-label="${date}">
            <h3>${date}</h3><div class="records">
              ${items.map(record => `<button class="card record" data-action="record-details" data-id="${record.id}">
                <div class="row"><span class="record-symbol">${icon("video")}</span><div class="record-title"><h3>${timeFormat.format(record.date)}</h3><small>录制时长 ${duration(record.duration)}</small><small>有效时长 ${recordQc(record).effective}</small></div>
                  <div class="record-badges">${uploadBadge(record)}${qcBadge(recordQc(record))}</div></div>
              </button>`).join("")}
            </div>
          </section>`).join("") : '<div class="card"><p>当前筛选下没有录像。</p></div>'}
        </section>
      </div>
    </div>`;
}
function deviceSimulation() {
  const interrupted = Boolean(pendingRestart());
  const recording = state.recording;
  const needsTutorial = tutorialRequired();
  const storage = deviceStorage();
  const uploading = ongoingDeviceUpload();
  return `<section class="card">
    <h3>机身开关模拟</h3>
    <label class="health-simulation">模拟存储卡
      <select id="device-health-scenario" ${recording ? "disabled" : ""}>
        ${Object.entries(storageScenarios).map(([id, { label }]) => `<option value="${id}" ${(state.device.health || "normal") === id ? "selected" : ""}>${label}</option>`).join("")}
      </select>
    </label>
    <div class="actions">
      ${recording ? `${btn("拨到 O · 停止录制", "stop", "secondary")}
        ${interrupted ? btn("模拟恢复录制", "resume-recording", "secondary") : btn("模拟设备重启", "restart-device", "secondary")}` : btn("拨到 I · 开始录制", "start", "secondary", needsTutorial || storage.hint ? "disabled" : "")}
      ${needsTutorial ? btn("先完成首次采集教程", "view-tutorial", "secondary") : ""}
      ${uploading ? btn("模拟上传失败", "fail-upload", "secondary", `data-id="${uploading.id}"`) : ""}
    </div>
  </section>`;
}
function renderSimulation() {
  const markup = state.device.connected
    ? `<section class="card"><h3>网络模拟</h3><div class="actions">
        ${state.device.wifi ? btn(networkReady() ? "模拟设备断网" : "模拟恢复联网", "toggle-network", "secondary", state.recording ? "disabled" : "") : '<p>配置设备 Wi-Fi 后可模拟断网。</p>'}
        ${btn(state.device.uploadSyncUnavailable ? "恢复上传状态同步" : "模拟上传状态暂不可读", "toggle-upload-sync", "secondary")}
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
        <div class="task-head">
          <span class="task-symbol">${icon("device")}</span>
          <div class="device-identity"><h3${connected ? ' class="device-id"' : ""}>${connected ? deviceId : deviceModel}</h3>
            <small>${connected ? deviceModel : "连接后读取机背编号"}</small></div>
          <span class="badge ${connected ? "good" : "wait"}">${connectivity}</span>
        </div>
        <dl class="device-info">
          <div class="device-network-row">
            <dt>设备 Wi-Fi</dt><dd class="device-wifi">${wifi ? `<span>${escapeText(wifi)}</span>` : ""}${deviceNetworkBadge()}</dd>
            ${connected && !networkReady() ? '<dd class="device-wifi-hint">设备联网后会自动上传待传录像</dd>' : ""}
          </div>
          <div><dt>手机 Wi-Fi</dt><dd>${phoneWifi ? escapeText(phoneWifi) : "—"}</dd></div>
          <div><dt>存储卡状态</dt><dd>${connected ? `<span class="badge ${storage.hint ? "error" : "good"}">${storage.hint ? storage.label : "正常"}</span>` : "待设备上报"}</dd></div>
          <div><dt>存储卡容量</dt><dd>${connected && storage.available ? `剩余 ${storage.available} / 总计 64 GB` : "—"}</dd></div>
          <div><dt>固件版本</dt><dd>${connected ? "1.1.8" : "—"}</dd></div></dl>
        <div class="actions">${connected ? btn(wifi ? "更换设备 Wi-Fi" : "给设备配置 Wi-Fi", "wifi-setup", "primary", busy ? "disabled" : "") : btn("查找并连接设备", "connect")}
          ${networkReady() && !sameWifi() ? btn("让手机加入同一 Wi-Fi", "join-phone", "secondary") : ""}
        </div>
        ${busy ? '<p class="mini" style="margin-top:7px">录制结束后可重新配网。</p>' : ""}
      </section>
      <section class="card row device-report">
        <div><h3>问题上报</h3><p>开不了机、连不上设备或录制遇到问题时使用。</p></div>
        ${btn("上报问题", "report-device", "secondary", 'aria-label="上报设备问题"')}
      </section>
      ${!connected ? '<section class="card"><h3>连接准备</h3><ol class="detail-list"><li>给设备接电源。</li><li>查看机背 GILABS 编号并选择对应热点。</li><li>给设备配置 Wi-Fi，再让手机加入同一个网络。</li></ol></section>' : ""}
    </div>`;
}

const renders = { task: renderTask, data: renderData, device: renderDevice };
function syncRecordStickyHeader() {
  if (page !== "data") return;
  const area = screen.querySelector(".record-task-area");
  const stuck = area.getBoundingClientRect().top <= screen.getBoundingClientRect().top + 8;
  area.classList.toggle("is-stuck", stuck);
}
screen.addEventListener("scroll", syncRecordStickyHeader, { passive: true });
window.addEventListener("resize", syncRecordStickyHeader);

function render() {
  const oldFocus = screen.contains(document.activeElement) ? document.activeElement : null;
  const focusId = oldFocus?.id;
  const action = oldFocus?.dataset.action;
  const item = oldFocus?.dataset.id;
  const filterScroll = page === "data" ? screen.querySelector(".filter")?.scrollLeft : 0;
  screen.innerHTML = renders[page]();
  if (filterScroll) screen.querySelector(".filter").scrollLeft = filterScroll;
  renderSimulation();
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
  else if (action) Array.from(screen.querySelectorAll("[data-action]"))
    .find(el => el.dataset.action === action && el.dataset.id === item)?.focus({ preventScroll: true });
  if (nav.dataset.page !== page) {
    nav.dataset.page = page;
    screen.setAttribute("aria-label", names[page] + "页");
    nav.innerHTML = Object.entries(names).map(([id, name]) =>
      `<button data-nav="${id}" ${id === page ? 'aria-current="page"' : ""}><span class="nav-icon-slot"><svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${navIcons[id]}</svg></span>${name}</button>`).join("");
    document.querySelectorAll(".journey button").forEach(button => {
      if (button.dataset.nav === page) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    document.querySelectorAll("[data-spec]").forEach(section => {
      section.hidden = section.dataset.spec !== page;
    });
    document.querySelector(".spec-body").scrollTop = 0;
  }
  syncRecordStickyHeader();
}
function navigate(to) {
  page = to;
  screen.scrollTop = 0;
  render();
  screen.focus({ preventScroll: true });
}
function toast(message) {
  const node = document.querySelector("#toast");
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("show"), 2300);
}
function modal(title, content, recordId = "", mode = "sheet") {
  stopTutorialPreview();
  const opening = !sheet.open;
  if (opening) {
    modalTrigger = document.activeElement;
    if (!phone.contains(modalTrigger)) phone.scrollIntoView({ block: "nearest" });
  }
  sheet.classList.toggle("tutorial-sheet", mode === "tutorial");
  sheet.classList.toggle("dialog-alert", mode === "alert");
  sheet.classList.toggle("wifi-sheet", mode === "wifi");
  sheet.dataset.record = recordId;
  sheet.innerHTML = `<header class="row dialog-header"><h2 id="sheet-title" tabindex="-1" autofocus>${title}</h2><button type="button" class="close" data-action="close" aria-label="关闭">×</button></header><div class="dialog-body">${content}</div>`;
  if (opening) {
    phoneOverlay.hidden = false;
    sheet.show();
    modalBackground.forEach(region => { region.inert = true; });
  }
  sheet.querySelector("#sheet-title").focus({ preventScroll: true });
}
function releaseModal() {
  if (sheet.open || phoneOverlay.hidden) return;
  stopTutorialPreview();
  phoneOverlay.hidden = true;
  modalBackground.forEach(region => { region.inert = false; });
  const target = modalTrigger?.isConnected && !modalTrigger.disabled && modalTrigger !== document.body ? modalTrigger : screen;
  modalTrigger = null;
  target.focus({ preventScroll: phone.contains(target) });
}
function closeModal() {
  if (sheet.open) sheet.close();
  releaseModal();
}
sheet.addEventListener("close", releaseModal);
phoneOverlay.addEventListener("pointerdown", event => {
  if (event.target === phoneOverlay) event.preventDefault();
});
document.addEventListener("keydown", event => {
  if (!sheet.open || event.defaultPrevented) return;
  if (event.key === "Escape") {
    event.preventDefault();
    closeModal();
    return;
  }
  if (event.key !== "Tab") return;
  const focusable = [...sheet.querySelectorAll('button, [href], input, select, textarea, [tabindex]')]
    .filter(element => element.tabIndex >= 0 && !element.matches(":disabled") && element.getClientRects().length);
  const index = focusable.indexOf(document.activeElement);
  if (event.shiftKey ? index <= 0 : index === -1 || index === focusable.length - 1) {
    event.preventDefault();
    const target = event.shiftKey ? focusable.at(-1) : focusable[0];
    (target ?? sheet.querySelector("#sheet-title")).focus();
  }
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

function setupSheet(step, title, content, { complete = false, mode = "sheet" } = {}) {
  const labels = ["识别设备", "设备联网", "手机同网"];
  modal(title, `<ol class="setup-progress" aria-label="连接进度">
    ${labels.map((label, index) => {
      const done = complete || index < step - 1;
      const current = !complete && index === step - 1;
      return `<li class="${done ? "done" : current ? "current" : ""}"${current ? ' aria-current="step"' : ""}>
        <span aria-hidden="true">${done ? "✓" : index + 1}</span>${label}</li>`;
    }).join("")}
  </ol>${content}`, "", mode);
}
function setupProgress(step, title, detail, finish) {
  setupSheet(step, title, `<div class="setup-checking" role="status"><span aria-hidden="true"></span><p>${detail}</p></div>`);
  const view = sheet.querySelector(".setup-checking");
  setTimeout(() => {
    if (sheet.open && view.isConnected) finish();
  }, 520);
}
function openConnect() {
  if (sameWifi()) { showSetupComplete(); return; }
  if (networkReady() && state.device.connected) { askPhoneJoin(); return; }
  if (state.device.connected) { openWifi(); return; }
  setupProgress(1, "查找附近设备", "请给设备接上电源，并确认机背的 GILABS 编号。", showNearbyDevice);
}
function showNearbyDevice() {
  setupSheet(1, "核对机背编号", `<p>选择与机背标签一致的设备。首次连接会通过设备热点读取并核对身份。</p>
    <button class="card device-option setup-option" data-action="confirm-device">
      <span><b class="setup-device-id">${deviceId}</b><small>${deviceModel}</small></span><span class="badge good">已发现</span>
    </button>
    <button class="link-btn" data-action="setup-device-help">没找到我的设备</button>
    <p class="setup-demo">原型模拟系统 WLAN 选择与设备识别。</p>`);
}
function showDiscoveryHelp() {
  setupSheet(1, "找不到设备？", `<ol class="detail-list">
    <li>确认设备已接电，并靠近设备。</li>
    <li>重新核对机背标签上的 GILABS 编号。</li>
    <li>如果系统打开 WLAN 设置，选择同编号热点后返回 App。</li>
  </ol><div class="actions">${btn("重新查找", "connect")}</div>`);
}
function identifySelectedDevice() {
  setupProgress(1, "正在核对设备", `正在通过 ${deviceId} 热点读取设备身份和联网状态。`, () => {
    state.device.connected = true;
    if (!sameWifi()) state.device.phoneWifi = deviceId;
    save();
    render();
    if (sameWifi()) showSetupComplete();
    else if (networkReady()) askPhoneJoin();
    else openWifi();
  });
}
function openWifi() {
  if (!state.device.connected || state.recording) return;
  setupSheet(2, state.device.wifi ? "更换设备 Wi-Fi" : "让设备联网", `<div class="wifi-picker">
    <div class="wifi-picker-header">
      <div class="setup-summary row"><span><small>设备编号</small><b class="wifi-device-id">${deviceId}</b></span>
        ${btn("重新扫描", "rescan-wifi", "secondary")}
      </div>
      <p id="wifi-scan-status" role="status">附近 Wi-Fi · ${demoWifiNetworks.length} 个演示网络</p>
    </div>
    <div class="wifi-network-list setup-options" role="region" aria-label="附近的 Wi-Fi 网络" tabindex="0">
      ${demoWifiNetworks.map((network, index) => `<button type="button" class="setup-option" data-action="choose-setup-wifi" data-id="${index}">
        <span><b>${escapeText(network.name)}</b><small>${network.secure ? "有密码" : "开放网络"}</small></span><span aria-hidden="true">›</span>
      </button>`).join("")}
    </div>
    <div class="wifi-picker-footer">
      ${!networkReady() ? '<button type="button" class="link-btn" data-action="continue-offline">先离线采集</button>' : ""}
      ${btn("手动输入 Wi-Fi", "choose-setup-wifi")}
    </div>
  </div>`, { mode: "wifi" });
}
function rescanWifi(button) {
  const list = sheet.querySelector(".wifi-network-list");
  const status = sheet.querySelector("#wifi-scan-status");
  if (!list || button.getAttribute("aria-disabled") === "true") return;
  button.setAttribute("aria-disabled", "true");
  list.setAttribute("aria-busy", "true");
  status.textContent = "正在重新扫描附近 Wi-Fi…";
  setTimeout(() => {
    if (!sheet.open || !list.isConnected) return;
    list.scrollTop = 0;
    list.removeAttribute("aria-busy");
    button.removeAttribute("aria-disabled");
    status.textContent = `扫描完成，找到 ${demoWifiNetworks.length} 个演示网络`;
  }, 500);
}
function openWifiForm(network) {
  if (!state.device.connected || state.recording) return;
  const name = network ? escapeText(network.name) : "";
  const isOpen = network?.secure === false;
  setupSheet(2, network ? `连接 ${name}` : "手动添加 Wi-Fi", `<p>请使用演示网络信息。App 在设备确认联网后再引导手机切换。</p>
    <form id="wifi-form">
      ${network
        ? `<input type="hidden" name="ssid" value="${name}">`
        : '<label>Wi-Fi 名称<input name="ssid" placeholder="输入网络名称" required maxlength="32"></label>'}
      <label>Wi-Fi 密码<input type="password" name="password" placeholder="至少 8 位演示密码" autocomplete="off" ${isOpen ? "disabled" : "required"} minlength="8" maxlength="63"></label>
      <label class="checkbox"><input type="checkbox" name="open" ${isOpen ? "checked" : ""}>这个 Wi-Fi 没有密码</label>
      <button class="btn primary" type="submit">让设备连接这个 Wi-Fi</button>
      ${btn("重新选 Wi-Fi", "wifi-setup", "secondary")}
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
      ${switchPhoto}
      <dl class="tutorial-switch-steps"><div><dt>I 档</dt><dd>开始录制，先完成 5 秒起始动作。</dd></div>
      <div><dt>O 档</dt><dd>拨回 O 结束录制。设备联网后自动上传，可到「记录」页查看上传状态。</dd></div></dl>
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
  </div>`, "", "tutorial");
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
const issueTypes = [
  ["connection", "连接或配网"],
  ["power", "设备无法开机"],
  ["capture", "录制异常"],
  ["upload", "上传异常"],
  ["other", "其他问题"]
];
function openIssueReport(source = "device", recording = null) {
  const restartAt = source === "capture" ? recording?.restarts?.at(-1)?.at : null;
  const startedAt = recording?.date ?? recording?.started;
  const linkedDevice = state.device.connected || recording ? deviceId : "";
  issueContext = {
    source, device: linkedDevice, recordingId: recording?.id ?? null,
    recordingStartedAt: startedAt ?? null, eventAt: restartAt ?? null
  };
  const availableRecordings = state.records.slice().sort((a, b) => b.date - a.date);
  modal("问题上报", `<p>描述发生的问题，按需附上设备日志或录像。</p>
    <form id="issue-form" data-logs="none">
      <dl class="report-context">
        <div><dt>设备</dt><dd>${linkedDevice || "未连接"}</dd></div>
        ${issueContext.recordingId ? `<div><dt>关联录像</dt><dd>${issueContext.recordingId}</dd></div>` : ""}
        ${startedAt != null ? `<div><dt>录制时间</dt><dd>${stampFormat.format(startedAt)}</dd></div>` : ""}
        ${restartAt != null ? `<div><dt>设备重启</dt><dd>${stampFormat.format(restartAt)}</dd></div>` : ""}
        ${source === "upload" ? '<div><dt>上传状态</dt><dd>上传失败</dd></div>' : ""}
      </dl>
      ${!linkedDevice ? '<label>机背编号（可选）<input name="device-label" placeholder="例如 GILABS-0724" maxlength="40"></label>' : ""}
      <label>问题类型<select name="issue-type">
        ${issueTypes.map(([value, label]) => `<option value="${value}" ${value === (source === "device" ? "connection" : source) ? "selected" : ""}>${label}</option>`).join("")}
      </select></label>
      <label>问题描述<textarea name="issue-description" rows="3" minlength="10" maxlength="500" required placeholder="例如：拨到 I 后没有开始录制，设备反复重启。"></textarea>
        <small>请至少填写 10 个字。</small>
      </label>
      <section class="report-diagnostics" aria-labelledby="report-log-title">
        <h3 id="report-log-title">设备诊断日志</h3>
        <p id="report-log-status" role="status"></p>
        ${btn("提取设备日志", "read-report-logs", "secondary")}
      </section>
      <label>录像附件（可选）<select name="attachment">
        <option value="">不添加录像</option>
        ${availableRecordings.map(record => `<option value="${record.id}">${stampFormat.format(record.date)} · ${duration(record.duration)} · ${record.id}</option>`).join("")}
      </select></label>
      <div class="report-footer">
        <p id="report-payload" aria-live="polite"></p>
        <button class="btn primary" type="submit">提交上报</button>
      </div>
    </form>`);
  refreshIssueForm(sheet.querySelector("#issue-form"));
}
function refreshIssueForm(form) {
  const cannotBoot = form.elements["issue-type"].value === "power";
  const recording = Boolean(state.recording);
  const canRead = state.device.connected && !cannotBoot && !recording;
  if (cannotBoot) form.dataset.logs = "none";
  const withLogs = form.dataset.logs === "attached";
  const logButton = form.querySelector("[data-action=read-report-logs]");
  logButton.disabled = !canRead || withLogs;
  form.querySelector("#report-log-status").textContent = withLogs ? "已提取 3 个日志文件（模拟）。"
    : cannotBoot ? "设备无法开机，可先提交问题描述。"
    : !state.device.connected ? "连接设备后可提取日志，也可以先提交问题描述。"
    : recording ? "建议停录后提取日志，可先提交问题描述。"
    : "提取后会随本次上报附上设备诊断日志。";
  form.querySelector("#report-payload").textContent = "上报内容：设备信息和问题描述"
    + (withLogs ? "、设备诊断日志" : "") + (form.elements.attachment.value ? "、所选录像" : "")
    + "。原型仅保存在本机。";
}
function submitIssueReport(form) {
  const input = form.elements["issue-description"];
  const description = input.value.trim();
  if (Array.from(description).length < 10) {
    input.setCustomValidity("请至少填写 10 个字描述问题。");
    input.reportValidity();
    return;
  }
  const type = form.elements["issue-type"].value;
  const submittedAt = Date.now();
  const report = {
    ...issueContext,
    id: `P-${submittedAt.toString(36).toUpperCase()}`,
    type, description, submittedAt,
    device: issueContext.device || form.elements["device-label"]?.value.trim() || null,
    diagnosticLogs: form.dataset.logs === "attached",
    attachmentId: form.elements.attachment.value || null
  };
  (state.issueReports ??= []).push(report);
  save();
  modal("问题已记录", `<p>演示报告已保存在本机。</p><dl class="report-context">
    <div><dt>报告编号</dt><dd>${report.id}</dd></div>
    <div><dt>提交时间</dt><dd>${stampFormat.format(submittedAt)}</dd></div>
  </dl><div class="actions">${btn("完成", "close")}</div>`);
}
function recordDetailContent(record) {
  return `<dl class="device-info"><div><dt>录像编号</dt><dd>${record.id}</dd></div>
    <div><dt>设备</dt><dd>${deviceId}</dd></div><div><dt>开始时间</dt><dd>${dayFormat.format(record.date)} ${timeFormat.format(record.date)}</dd></div>
    <div><dt>结束时间</dt><dd>${record.ended != null ? `${dayFormat.format(record.ended)} ${timeFormat.format(record.ended)}` : "未记录"}</dd></div>
    <div><dt>时长与大小</dt><dd>${duration(record.duration)} · ${record.size} MB</dd></div>
    <div><dt>上传状态</dt><dd id="detail-status">${uploadBadge(record)}</dd></div></dl>
    <p id="detail-message">${recordMessage(record)}</p>
    ${recordRestartDetails(record)}
    <section class="detail-qc" aria-labelledby="detail-qc-title"><h3 id="detail-qc-title">质检详情</h3><div id="detail-qc">${qcDetails(record)}</div></section>
    ${canSyncUpload(record) && record.status === "failed" ? `<div class="actions">
      ${btn("等待设备自动重试", "wait-device-retry", "secondary", `data-id="${record.id}"`)}
      ${btn("手动上传", "pick-local-video", "primary")}
      <button type="button" class="link-btn" data-action="report-upload" data-id="${record.id}">上报上传问题 ›</button>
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
function beginUpload(record, source = "device", now = Date.now()) {
  record.uploadSource = source;
  record.uploadStarted = now - record.progress * 85;
  delete record.retryAt;
  setUploadStatus(record, "uploading", now);
}
function toggleOnline(online) {
  state.device.online = online;
  const now = Date.now();
  state.records.forEach(record => {
    if (online && record.status === "waiting" && (record.retryAt ?? 0) <= now) beginUpload(record, "device", now);
    if (!online && record.status === "uploading" && record.uploadSource !== "phone") setUploadStatus(record, "waiting", now);
  });
}
function askPhoneJoin(returnedWithoutSwitch = false) {
  if (!state.device.connected || !networkReady()) return;
  if (sameWifi()) { showSetupComplete(); return; }
  const wifi = escapeText(state.device.wifi);
  setupSheet(3, "让手机和设备同网", `<div class="setup-summary row">
    <span><small>设备已联网</small><b>${wifi}</b></span><span class="badge good">在线</span>
  </div>
  <p>${returnedWithoutSwitch ? "手机还未切换网络。可以重新打开 WLAN，或稍后再加入。" : "打开手机 WLAN，加入上面的网络。返回后会核对手机网络和设备编号。"}</p>
  <div class="actions">${btn("打开手机 WLAN", "open-phone-wlan")}${btn("稍后加入", "close", "secondary")}</div>`);
}
function openPhoneWlan() {
  if (!networkReady()) return;
  const wifi = escapeText(state.device.wifi);
  setupSheet(3, "手机 WLAN", `<p>选择双目设备正在使用的网络。</p>
    <div class="setup-options">
      <button class="setup-option" data-action="confirm-phone"><span><b>${wifi}</b><small>设备当前网络</small></span><span aria-hidden="true">›</span></button>
    </div>
    <button class="link-btn" data-action="phone-wlan-unchanged">保留手机当前网络</button>
    <p class="setup-demo">原型模拟手机系统 WLAN 设置。</p>`);
}
function verifyPhoneConnection() {
  const target = state.device.wifi;
  if (!networkReady()) return;
  setupProgress(3, "正在核对连接", `检查手机网络并重新识别 ${deviceId}。`, () => {
    if (!networkReady() || state.device.wifi !== target) {
      if (networkReady()) askPhoneJoin(true);
      else openWifi();
      return;
    }
    state.device.phoneWifi = target;
    save();
    render();
    showSetupComplete();
  });
}
function showSetupComplete() {
  const wifi = escapeText(state.device.wifi);
  setupSheet(3, "设备已连接", `<p>已核对机背编号，设备和手机已连到同一个 Wi-Fi。</p>
    <dl class="setup-result">
      <div><dt>双目设备</dt><dd>${deviceId}</dd></div>
      <div><dt>设备 Wi-Fi</dt><dd>${wifi} · 在线</dd></div>
      <div><dt>手机 Wi-Fi</dt><dd>${wifi} · 同网</dd></div>
    </dl>
    <div class="actions">${btn("完成", "close")}</div>`, { complete: true });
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
    case "setup-device-help": showDiscoveryHelp(); return;
    case "confirm-device": identifySelectedDevice(); return;
    case "wifi-setup": openWifi(); return;
    case "rescan-wifi": rescanWifi(button); return;
    case "choose-setup-wifi": openWifiForm(id == null ? null : demoWifiNetworks[Number(id)]); return;
    case "continue-offline":
      closeModal();
      return;
    case "join-phone": askPhoneJoin(); return;
    case "open-phone-wlan": openPhoneWlan(); return;
    case "phone-wlan-unchanged": askPhoneJoin(true); return;
    case "confirm-phone": verifyPhoneConnection(); return;
    case "toggle-network":
      toggleOnline(!networkReady());
      toast(networkReady() ? "设备已重新联网" : "设备已断网，上传进度已保留");
      break;
    case "toggle-upload-sync":
      state.device.uploadSyncUnavailable = !state.device.uploadSyncUnavailable;
      if (!state.device.uploadSyncUnavailable) state.records.forEach(record => rememberUploadStatus(record));
      break;
    case "view-tutorial": openTutorial(); return;
    case "tutorial-step": openTutorial(Number(id)); return;
    case "open-preview": void startTutorialPreview(); return;
    case "ack-tutorial":
      state.tutorialAcknowledged = true;
      closeModal();
      break;
    case "start":
      if (!state.device.connected || state.recording || tutorialRequired() || deviceStorage().hint) return;
      state.recording = { started: Date.now(), task: activeTask.id, restarts: [] };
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
      if (networkReady()) beginUpload(record, "device", ended);
      else rememberUploadStatus(record, ended);
      state.records.unshift(record);
      state.current = record.id;
      state.recording = null;
      break;
    }
    case "filter": statusFilter = id; break;
    case "fail-upload": {
      const record = state.records.find(item => item.id === id);
      if (record?.status !== "uploading" || record.uploadSource === "phone") return;
      setUploadStatus(record, "failed");
      break;
    }
    case "report-device": openIssueReport(); return;
    case "report-capture": {
      const record = id ? state.records.find(item => item.id === id) : state.recording ?? currentRecord();
      if (record) openIssueReport("capture", record);
      return;
    }
    case "report-upload": {
      const record = state.records.find(item => item.id === id);
      if (record) openIssueReport("upload", record);
      return;
    }
    case "read-report-logs": {
      const form = sheet.querySelector("#issue-form");
      if (!form || !state.device.connected || state.recording || form.elements["issue-type"].value === "power") return;
      form.dataset.logs = "attached";
      refreshIssueForm(form);
      return;
    }
    case "pick-local-video":
      sheet.querySelector("#local-video")?.click();
      return;
    case "wait-device-retry": {
      const record = state.records.find(item => item.id === id);
      if (record?.status !== "failed" || !canSyncUpload(record)) return;
      const now = Date.now();
      record.retryAt = now + 2500;
      setUploadStatus(record, "waiting", now);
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
      if (page === "task") {
        statusFilter = "all";
        navigate("data");
      }
      modal("录像详情", recordDetailContent(record), id);
      return;
    }
    case "reset":
      modal("重置演示？", `<p>清除本浏览器的模拟采集和配网记录，恢复到演示初始状态。</p><div class="actions">${btn("确认重置", "confirm-reset")}${btn("取消", "close", "secondary")}</div>`, "", "alert");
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
  if (event.target.form?.id === "issue-form") {
    refreshIssueForm(event.target.form);
    return;
  }
  if (event.target.id === "device-health-scenario") {
    if (state.recording || !Object.hasOwn(storageScenarios, event.target.value)) return;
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
    if (!file || record?.status !== "failed" || !canSyncUpload(record)) return;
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
  if (event.target.id === "issue-form") {
    event.preventDefault();
    submitIssueReport(event.target);
    return;
  }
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
  if (!state.device.connected || state.recording) return;
  const target = name.value.trim();
  setupProgress(2, "正在给设备联网", `等待 ${deviceId} 确认已连接到 ${escapeText(target)}。`, () => {
    state.device.wifi = target;
    toggleOnline(true);
    save();
    render();
    askPhoneJoin();
  });
});
sheet.addEventListener("input", event => {
  if (event.target.name === "issue-description") event.target.setCustomValidity("");
  if (["ssid", "reason"].includes(event.target.name)) event.target.setCustomValidity("");
});

function tick() {
  const now = Date.now();
  refreshAppealDeadline(now);
  const timer = document.querySelector("#timer");
  if (timer && state.recording) timer.textContent = duration(recordingSeconds());
  let updating = false;
  const changed = new Set();
  for (const record of state.records) {
    if (record.status === "waiting" && record.retryAt && now >= record.retryAt && networkReady()) {
      beginUpload(record, "device", now);
      updating = true;
      changed.add(record.id);
    } else if (record.status === "uploading") {
      record.uploadStarted ??= now - record.progress * 85;
      record.progress = Math.min(100, Math.max(record.progress, Math.floor((now - record.uploadStarted) / 85)));
      if (record.progress === 100) {
        setUploadStatus(record, "verifying", now);
        record.verifyAt = now + 2500;
        changed.add(record.id);
      }
      updating = true;
    } else if (record.status === "verifying" && now >= record.verifyAt) {
      setUploadStatus(record, "complete", now);
      updating = true;
      changed.add(record.id);
    }
  }
  if (!updating) return;
  save();
  if (!changed.size) return;
  render();
  const detailStatus = sheet.open && document.querySelector("#detail-status");
  if (detailStatus && changed.has(sheet.dataset.record)) {
    const record = state.records.find(item => item.id === sheet.dataset.record);
    detailStatus.innerHTML = uploadBadge(record);
    document.querySelector("#detail-message").textContent = recordMessage(record);
    document.querySelector("#detail-qc").innerHTML = qcDetails(record);
  }
}

// Queue recordings saved by the earlier prototype before automatic upload.
const savedDrafts = state.records.filter(record => record.status === "draft");
for (const record of savedDrafts) {
  if (networkReady()) beginUpload(record);
  else setUploadStatus(record, "waiting");
}
if (savedDrafts.length) save();

// Add the new demo record to existing browser sessions once.
if (!state.records.some(record => record.id === unreviewedSample.id)) {
  state.records.unshift({ ...unreviewedSample });
  save();
}
if (state.device.health && !Object.hasOwn(storageScenarios, state.device.health)) {
  delete state.device.health;
  save();
}

// Earlier demo builds labeled this sample as a second task.
const legacyTaskSample = state.records.find(record => record.id === "R-1037" && record.task === "TC-0242");
if (legacyTaskSample) {
  legacyTaskSample.task = activeTask.id;
  save();
}

const syncedAt = Date.now();
let cachedUploadStatus = false;
for (const record of state.records) {
  if (rememberUploadStatus(record, syncedAt)) cachedUploadStatus = true;
}
if (cachedUploadStatus) save();

render();
setInterval(tick, 850);
