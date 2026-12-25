"use strict";

const activeTask = { id: "TC-0241", name: "桌面物品整理", effectiveLimitMinutes: 10 };
const names = { task: "采集", data: "记录", device: "设备" };
const statusMeta = {
  waiting: ["等待上传", "wait"], uploading: ["上传中", "process"],
  complete: ["上传完成", "good"], failed: ["上传失败", "error"]
};
const uploadFailures = {
  network: { type: "网络环境异常", message: "由于网络异常导致上传失败，待网络稳定后可以重新上传。" },
  damaged: { type: "视频文件损坏", message: "由于视频本身损坏无法上传视频，须重录，上段视频失效。" }
};
const reviewStages = {
  waiting: ["待质检", "wait"],
  processing: ["质检中", "process"],
  completed: ["质检完成", "good"]
};
// Example receipts only. The percentage is feedback, never a decision rule.
const demoFeedback = {
  passed: { reasons: ["符合任务要求"] },
  rejected: { review_feedback: [{ title: "手出镜比例", value: "50%", tone: "error" }] }
};
const sampleQcReceipts = {
  "R-1038": { qc_status: "passed", ...demoFeedback.passed, review_accepted_duration_ns: 46_000_000_000 },
  "R-1037": { qc_status: "rejected", reasons: ["未达到任务要求"], review_accepted_duration_ns: 0, reviewed_at: 1796606400000 }
};
const unreviewedSample = {
  id: "R-1039", task: activeTask.id, status: "complete", duration: 50, size: 65,
  progress: 100, date: 1796610000000, qcReceipt: { qc_status: "not_submitted" }
};
const demoDeviceIds = ["GILABS-0724", "GILABS-0831", "GILABS-0916"];
const defaultDeviceId = demoDeviceIds[0];
const deviceModel = "stream Ego Lite 双目";
// Compatible demo packages, newest first. The phone can send them over the device hotspot.
const firmwareReleases = [
  { version: "1.2.0", notes: "改善 Wi-Fi 断开后的自动重连，减少录像上传中断。" },
  { version: "1.1.8", notes: "优化设备启动速度和存储卡识别。" },
  { version: "1.1.7", notes: "改善长时间录制的稳定性。" }
];
const latestFirmware = firmwareReleases[0];
const appReleases = [
  { version: "0.2.1", notes: "优化设备状态同步，缩短重新连接的等待时间。" },
  { version: "0.2.0", notes: "优化采集页和录像记录的显示。" },
  { version: "0.1.9", notes: "改善设备连接的稳定性。" }
];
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
const unassignedAlert = document.querySelector("#unassigned-recording");
const recordSyncIndicator = document.querySelector("#record-sync-indicator");
const nav = document.querySelector("#nav");
const sheet = document.querySelector("#sheet");
const phone = document.querySelector(".phone");
const phoneOverlay = document.querySelector("#phone-overlay");
let modalBackground;
const simulation = document.querySelector("#simulation-controls");

function newDevice(id) {
  return { id, connected: false, wifi: "", phoneWifi: "", online: false, taskId: activeTask.id };
}
function initialState() {
  return {
    device: newDevice(defaultDeviceId),
    appVersion: appReleases[1].version, appRollbackUsed: false,
    tutorialAcknowledged: false, recording: null, current: null,
    issueReports: [],
    records: [
      { ...unreviewedSample },
      { id: "R-1038", task: activeTask.id, status: "complete", duration: 58, size: 74, progress: 100, date: 1796606400000 },
      { id: "R-1037", task: activeTask.id, status: "complete", duration: 42, size: 57, progress: 100, date: 1796517600000 },
      { id: "R-1036", task: activeTask.id, status: "failed", uploadFailure: uploadFailures.network, duration: 36, size: 48, progress: 45, date: 1796514000000 }
    ]
  };
}
function loadState() {
  try { return JSON.parse(localStorage.getItem(storageKey)) || initialState(); }
  catch { return initialState(); }
}
let state = loadState();
// Older demos stored the phone's APP version on the active camera.
state.appVersion ??= state.device.software ?? appReleases[1].version;
// Earlier sessions and example recordings all used the original demo device.
if (!demoDeviceIds.includes(state.device.id)) state.device.id = defaultDeviceId;
let page = "task";
let statusFilter = "all";
let toastTimer;
let previewStream;
let previewRequest = 0;
let simulationMarkup = "";
let issueContext;
let modalTrigger;
let example = null;
// Only count completed clips seen on this connection. Never persist them as task records.
let unassignedCount = 0;

function hasNoTask() {
  return state.device.taskId === null;
}

function canViewTaskRecords() {
  return state.device.connected && !hasNoTask();
}

function save() {
  // Presets are temporary. Only the regular walkthrough owns browser storage.
  if (example) return;
  try { localStorage.setItem(storageKey, JSON.stringify(state)); }
  catch { /* The demo stays usable when browser storage is unavailable. */ }
}
function escapeText(value) {
  const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(value).replace(/[&<>"']/g, char => entities[char]);
}
function btn(label, action, kind = "primary", attrs = "") {
  return `<button type="button" class="btn ${kind}" data-action="${action}" ${attrs}>${label}</button>`;
}
function recordingDeviceId(record) {
  return record.deviceId ?? defaultDeviceId;
}
function recordingDevice(record) {
  const id = recordingDeviceId(record);
  return id === state.device.id ? state.device : state.otherDevices?.[id] ?? null;
}
function canSyncUpload(record) {
  return !recordingDevice(record)?.uploadSyncUnavailable || record.uploadSource === "phone";
}
function rememberUploadStatus(record, now = Date.now()) {
  const last = record.lastUploadStatus;
  const failure = record.uploadFailure;
  if (canSyncUpload(record) && (record.status !== last?.status || !Number.isFinite(last?.updatedAt)
    || failure?.type !== last?.uploadFailure?.type || failure?.message !== last?.uploadFailure?.message)) {
    record.lastUploadStatus = { status: record.status, updatedAt: now, uploadFailure: failure };
    return true;
  }
  return false;
}
function setUploadStatus(record, status, now = Date.now(), failure) {
  delete record.holdExample;
  delete record.verifyAt;
  if (status === "failed") record.uploadFailure = failure;
  else delete record.uploadFailure;
  record.status = status;
  rememberUploadStatus(record, now);
}
function canRetryUpload(record) {
  return record?.status === "failed" && record.uploadFailure?.type === uploadFailures.network.type && canSyncUpload(record);
}
function uploadView(record) {
  const fresh = canSyncUpload(record);
  const last = fresh ? record : record.lastUploadStatus;
  const status = (fresh || Number.isFinite(last?.updatedAt)) && Object.hasOwn(statusMeta, last.status)
    ? last.status : null;
  return { status, fresh, last, failure: status === "failed" ? last.uploadFailure : null };
}
function uploadNeedsSync({ status, fresh }) {
  return !status || !fresh;
}
function recordStatusBadge([label, color]) {
  return `<span class="badge record-status ${color}"><i class="dot" aria-hidden="true"></i>${label}</span>`;
}
function recordDetailUploadStatus({ status, fresh, last }) {
  if (!status) return recordStatusBadge(["状态待同步", "sync"]);
  return recordStatusBadge(statusMeta[status]) + (!fresh
    ? `<small class="upload-last-sync"><strong>状态待同步</strong>上次更新 ${stampFormat.format(last.updatedAt)}</small>` : "");
}
function recordQc(record) {
  const receipt = record.qcReceipt ?? sampleQcReceipts[record.id];
  const status = receipt?.qc_status;
  const outcome = ["passed", "approved"].includes(status) ? "通过"
    : ["rejected", "failed", "held", "task_rejected"].includes(status) ? "不通过" : null;
  const reviewing = ["processing", "awaiting_review"].includes(status);
  const review = outcome ? reviewStages.completed : reviewing ? reviewStages.processing : reviewStages.waiting;
  const accepted = receipt?.review_accepted_duration_ns;
  const effectiveNs = Number.isFinite(accepted) && accepted >= 0 ? accepted : null;
  const effective = effectiveNs == null ? "待确认" : duration(Math.floor(effectiveNs / 1e9));
  return { review, outcome, effective, effectiveNs, receipt };
}
function recordProgress(record) {
  const upload = uploadView(record);
  const qc = recordQc(record);
  const appeal = record.appeal && qc.outcome === "不通过" ? ["申诉中", "process"] : null;
  return { upload, qc, appeal };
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
  if (qc.outcome !== "不通过" || record.appeal) return "";
  const deadline = appealDeadline(qc);
  if (deadline == null) return "";
  const expired = Date.now() >= deadline;
  return `<div class="appeal-options" data-appeal-until="${deadline}">
    <p>截止 ${dayFormat.format(deadline)} ${timeFormat.format(deadline)}</p>
    <p class="appeal-expired" ${expired ? "" : "hidden"}>已超过两个工作日，无法申诉。</p>
    ${expired ? "" : btn("申诉", "open-appeal", "secondary", `data-id="${record.id}"`)}
  </div>`;
}
function qcReasons(receipt) {
  const lines = new Map();
  const add = text => {
    if (typeof text !== "string" || !text.trim()) return;
    // The compatibility list can repeat structured feedback as “title：value”.
    const key = text.replace(/[\s：:]/g, "");
    if (!lines.has(key)) lines.set(key, text.trim());
  };
  if (Array.isArray(receipt.review_feedback)) {
    for (const item of receipt.review_feedback) {
      if (typeof item?.value !== "string" || !item.value.trim()) continue;
      const title = typeof item.title === "string" ? item.title.trim() : "";
      add([title, item.value.trim()].filter(Boolean).join(" "));
    }
  }
  if (Array.isArray(receipt.reasons)) receipt.reasons.forEach(add);
  return [...lines.values()];
}
function qcDetails(record) {
  const qc = recordQc(record);
  if (!qc.outcome && qc.effectiveNs == null) return "";
  const result = qc.outcome ? `<div class="qc-result"><dt>质检结论</dt><dd>
    <strong class="${qc.outcome === "通过" ? "qc-pass" : "qc-fail"}">${qc.outcome}</strong>
    ${qcReasons(qc.receipt).map(reason => `<span class="qc-reason">${escapeText(reason)}</span>`).join("")}
  </dd></div>` : "";
  return `<dl class="device-info">${result}
    <div><dt>有效时长</dt><dd>${qc.effective}</dd></div></dl>${appealOptions(record, qc)}`;
}
function duration(seconds) {
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, "0")).join(":");
}
function currentRecord() {
  return state.records.find(record => belongsToActiveTask(record) && record.id === state.current && recordingDeviceId(record) === state.device.id);
}
function ongoingDeviceUpload() {
  return state.records.find(record => recordingDeviceId(record) === state.device.id && record.status === "uploading" && record.uploadSource !== "phone");
}
function networkReady(device = state.device) { return Boolean(device?.wifi && device.online); }
function sameWifi() { return networkReady() && state.device.phoneWifi === state.device.wifi; }
function phoneConnected() {
  const { connected, phoneWifi, id, wifi } = state.device;
  return connected && (sameWifi() || phoneWifi === id || !wifi);
}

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
  const { id: deviceId, connected, wifi } = state.device;
  const online = connected && networkReady();
  const sameNetwork = sameWifi();
  const phoneStatus = !connected ? "手机还没连上设备" : phoneConnected() ? "手机已连上设备" : online ? "手机还没和设备同网" : "手机已识别设备";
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
      ${connected && storage.hint ? `<p class="device-note storage-warning">不能录制。${storage.hint}</p>` : ""}
      ${connected && !online && !hasNoTask() && !storage.hint && !state.recording && !tutorialRequired() ? '<p class="device-note">可以先录，设备联网后会自动上传</p>' : ""}
      ${pendingRestart() ? '<p class="device-note storage-warning">设备重启后等待恢复录制。要结束这段，把设备开关拨回 O。</p>' : ""}
      ${state.recording?.restarts?.length ? '<button type="button" class="link-btn capture-help" data-action="report-capture">上报录制异常 ›</button>' : ""}
    </section>`;
}
function tutorialRequired() {
  return !hasNoTask() && !state.tutorialAcknowledged && !state.recording && !state.records.some(record => record.ended != null || Array.isArray(record.restarts));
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
function renderRecordingStatus() {
  if (!state.recording) return '<span class="brand-mark" role="img" aria-label="汲光"></span>';
  const interrupted = Boolean(pendingRestart());
  return `<div class="capture-timer${interrupted ? " interrupted" : ""}">
    <span>${interrupted ? "录制中断" : "正在录制"}</span>
    <strong id="timer" aria-label="已录时长">${duration(recordingSeconds())}</strong>
  </div>`;
}
function renderCaptureState() {
  const { connected } = state.device;
  const warn = connected && hasNoTask();
  let content;
  if (!connected) {
    content = `
      <h3 id="capture-state-title">连接设备</h3>
      <p class="capture-hint">先给设备接上电源，再点下方按钮。</p>
      <div class="actions">${btn("连接设备", "connect")}</div>`;
  } else if (warn) {
    content = `
      <h3 id="capture-state-title"><span>当前无采集任务，<wbr>请勿开始录制</span></h3>
      <p class="capture-hint">请联系区域经理或运营人员为本设备安排任务，分配后会自动更新。无采集任务期间录制的数据不会计入任务记录，且可能无法进行结算。</p>
      ${state.recording ? "" : btn("实时预览", "live-preview", "secondary preview-button", 'aria-haspopup="dialog"')}`;
  } else {
    content = `
      <h3 id="capture-state-title">把设备开关拨到 I</h3>
      <p class="capture-hint">拨到 I 开始录制，拨回 O 停止录制。</p>
      <p class="capture-tutorial-help">不知道怎么操作？ <button type="button" class="link-btn" data-action="view-tutorial">查看教程</button></p>`;
  }
  return `<section class="card capture-state${warn ? " task-warning" : ""}" aria-labelledby="capture-state-title">${content}</section>`;
}
function renderTask() {
  return `<div class="content capture-page">
      <header class="capture-heading">
        <h2 class="page-title">采集</h2>
        ${renderRecordingStatus()}
      </header>
      ${renderCaptureDevice()}
      ${renderCaptureState()}
    </div>`;
}
function belongsToActiveTask(record) {
  // Older saved task records have no task field. An explicit null is never a task.
  return !hasNoTask() && (record.task === undefined || record.task === activeTask.id);
}
function taskRecord(id) {
  return state.records.find(record => record.id === id && belongsToActiveTask(record));
}
function renderRecordNotice() {
  const { connected } = state.device;
  const message = connected
    ? '<strong>当前无采集任务。</strong>未安排任务时录制的数据不会显示在此处，且可能无法进行结算，请联系区域经理或运营人员安排任务。'
    : '<strong>当前未连接设备。</strong>请先到<button type="button" class="link-btn" data-nav="task" aria-label="前往采集页">「采集」</button>页连接设备。';
  return `<div class="content records-page">
    <h2 class="page-title">记录</h2>
    <section class="card task-warning"><p>${message}</p></section>
    ${connected && unassignedCount ? `<p class="unassigned-count" role="status">刚才检测到设备完成 ${unassignedCount} 段未关联任务的录制，暂无法计入结算，请联系区域经理或运营人员确认。</p>` : ""}
  </div>`;
}
function renderData() {
  if (!canViewTaskRecords()) return renderRecordNotice();
  const taskRecords = state.records.filter(belongsToActiveTask);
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
  const records = taskRecords.filter(record => statusFilter === "all" || statusFilter === uploadView(record).status)
    .sort((a, b) => b.date - a.date);
  const days = new Map();
  for (const record of records) {
    const date = dayFormat.format(record.date);
    if (!days.has(date)) days.set(date, []);
    days.get(date).push(record);
  }
  return `<div class="content records-page">
      <h2 class="page-title">记录</h2>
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
              ${items.map(record => {
                const { upload, qc, appeal } = recordProgress(record);
                const review = qc.outcome ? [`质检${qc.outcome}`, qc.outcome === "通过" ? "good" : "error"] : qc.review;
                return `<button class="card record" data-action="record-details" data-id="${record.id}">
                  <div class="row"><span class="record-symbol" aria-hidden="true"></span><div class="record-title"><h3>${timeFormat.format(record.date)}</h3><small>录制时长 ${duration(record.duration)}</small><small>有效时长 ${qc.effective}</small></div>
                    <div class="record-current-status">
                      ${upload.status ? recordStatusBadge(statusMeta[upload.status]) : ""}
                      ${recordStatusBadge(appeal || review)}
                    </div></div>
                </button>`;
              }).join("")}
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
  const uploading = !hasNoTask() && ongoingDeviceUpload();
  return `<section class="card">
    <h3>机身开关模拟</h3>
    <label class="health-simulation">任务安排
      <select id="task-assignment" ${recording ? "disabled" : ""}>
        <option value="assigned" ${hasNoTask() ? "" : "selected"}>已安排任务</option>
        <option value="none" ${hasNoTask() ? "selected" : ""}>无采集任务</option>
      </select>
    </label>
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
  const deviceMarkup = state.device.connected
    ? `<section class="card"><h3>网络模拟</h3><div class="actions">
        ${state.device.wifi ? btn(networkReady() ? "模拟设备断网" : "模拟恢复联网", "toggle-network", "secondary", state.recording ? "disabled" : "") : '<p>配置设备 Wi-Fi 后可模拟断网。</p>'}
        ${btn(state.device.uploadSyncUnavailable ? "恢复上传状态同步" : "模拟上传状态暂不可读", "toggle-upload-sync", "secondary")}
      </div></section>${deviceSimulation()}`
    : '<section class="card"><p>连接双目设备后，可在这里模拟网络和机身操作。</p></section>';
  const markup = examplePicker() + deviceMarkup;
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
  const { id: deviceId, connected, wifi, phoneWifi } = state.device;
  const connectivity = connected ? "已识别" : "未连接";
  const busy = Boolean(state.recording);
  const storage = deviceStorage();
  return `<div class="content">
      <h2 class="page-title">设备</h2>
      <section class="card device-summary">
        <div class="task-head">
          <span class="task-symbol" aria-hidden="true"></span>
          <div class="device-identity"><h3${connected ? ' class="device-id"' : ""}>${connected ? deviceId : deviceModel}</h3>
            <small>${connected ? deviceModel : "连接后读取机背编号"}</small></div>
          <span class="badge ${connected ? "good" : "wait"}">${connectivity}</span>
        </div>
        <dl class="device-info">
          <div class="device-network-row">
            <dt>设备 Wi-Fi</dt><dd class="device-wifi">
              ${wifi ? `<span>${escapeText(wifi)}</span>` : ""}
              <span class="network-actions">${deviceNetworkBadge()}
                ${connected ? `<button type="button" class="link-btn" data-action="wifi-setup" aria-haspopup="dialog" ${busy ? "disabled" : ""}>${wifi ? "更换" : "去配网"} ›</button>` : ""}
              </span>
            </dd>
            ${connected && !networkReady() ? '<dd class="device-wifi-hint">设备联网后会自动上传待传录像</dd>' : ""}
          </div>
          <div><dt>手机 Wi-Fi</dt><dd class="device-wifi">
            <span>${phoneWifi ? escapeText(phoneWifi) : "—"}</span>
            ${networkReady() && !sameWifi() ? '<button type="button" class="link-btn" data-action="join-phone">让手机同网 ›</button>' : ""}
          </dd></div>
          <div><dt>存储卡状态</dt><dd>${connected ? `<span class="badge ${storage.hint ? "error" : "good"}">${storage.hint ? storage.label : "正常"}</span>` : "待设备上报"}</dd></div>
          <div><dt>存储卡容量</dt><dd>${connected && storage.available ? `剩余 ${storage.available} / 总计 64 GB` : "—"}</dd></div>
          ${versionRow("firmware")}
          ${versionRow("app")}
        </dl>
        <div class="actions">
          ${connected ? btn("切换设备", "switch-device", "primary", busy ? 'disabled aria-describedby="switch-busy"' : 'aria-haspopup="dialog"') : btn("查找并连接设备", "connect")}
        </div>
        ${busy ? '<p class="mini" id="switch-busy" style="margin-top:7px">结束录制后可切换设备或重新配网。</p>' : ""}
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
  if (!area) return;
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
  const showingRecords = page === "data" && canViewTaskRecords();
  const filterScroll = showingRecords ? screen.querySelector(".filter")?.scrollLeft : 0;
  const model = String(state.device.model || state.device.deviceModel || deviceModel).normalize("NFKC").trim();
  const isEgoLite = /^(?:stream[\s_-]*)?ego[\s_-]*lite(?:[\s_-]*双目)?$/i.test(model);
  screen.dataset.deviceArt = state.device.connected && isEgoLite ? "ego-lite" : "b2";
  unassignedAlert.hidden = state.recording?.task !== null;
  screen.innerHTML = renders[page]();
  recordSyncIndicator.hidden = !showingRecords || !state.records.some(record =>
    belongsToActiveTask(record) && uploadNeedsSync(uploadView(record)));
  if (filterScroll) screen.querySelector(".filter").scrollLeft = filterScroll;
  renderSimulation();
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
  else if (action) Array.from(screen.querySelectorAll("[data-action]"))
    .find(el => el.dataset.action === action && el.dataset.id === item)?.focus({ preventScroll: true });
  if (nav.dataset.page !== page) {
    nav.dataset.page = page;
    screen.setAttribute("aria-label", names[page] + "页");
    nav.innerHTML = Object.entries(names).map(([id, name]) =>
      `<button data-nav="${id}" ${id === page ? 'aria-current="page"' : ""}><span class="nav-icon-slot" aria-hidden="true"></span>${name}</button>`).join("");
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
    // The physical switch can still be flipped while the phone is previewing.
    modalBackground = document.querySelectorAll(mode === "preview"
      ? ".phone-app, .intro, .simulation select, .simulation button:not([data-action=start])"
      : ".phone-app, .intro, .simulation");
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
  if (sheet.querySelector("#firmware-progress")) return;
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
  if (state.recording) return;
  setupProgress(1, "查找附近设备", "请给设备接上电源，并确认机背的 GILABS 编号。", showNearbyDevices);
}
function showNearbyDevices() {
  const { connected, id: currentId } = state.device;
  const candidates = connected ? demoDeviceIds.filter(id => id !== currentId) : [defaultDeviceId];
  setupSheet(1, connected ? "切换设备" : "核对机背编号", `
    ${connected ? `<div class="setup-summary row">
      <span><small>当前设备</small><b>${currentId}</b></span>
      ${btn("重新扫描", "rescan-devices", "secondary")}
    </div>
    <p class="switch-instructions">核对机背编号，选择要连接的设备。识别成功后才会切换。</p>`
      : "<p>选择与机背标签一致的设备。首次连接会通过设备热点读取并核对身份。</p>"}
    ${candidates.map(id => `<button type="button" class="card device-option setup-option" data-action="confirm-device" data-id="${id}">
      <span><b class="setup-device-id">${id}</b><small>${deviceModel}</small></span>
      ${connected ? '<span class="switch-target">切换 ›</span>' : '<span class="badge good">已发现</span>'}
    </button>`).join("")}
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
function identifySelectedDevice(id) {
  if (state.recording || !demoDeviceIds.includes(id)) return;
  setupProgress(1, "正在核对设备", `正在通过 ${id} 热点读取设备身份和联网状态。`, () => {
    const previous = state.device;
    // Commit the switch only after identification. Closing the sheet cancels the scan.
    if (previous.id !== id) {
      unassignedCount = 0;
      statusFilter = "all";
      const devices = state.otherDevices ??= {};
      devices[previous.id] = previous;
      state.device = devices[id] ?? newDevice(id);
      delete devices[id];
    }
    state.device.connected = true;
    state.device.phoneWifi = networkReady() && previous.phoneWifi === state.device.wifi ? state.device.wifi : id;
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
      <div class="setup-summary row"><span><small>设备编号</small><b class="wifi-device-id">${state.device.id}</b></span>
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
      ${!networkReady() && !hasNoTask() ? '<button type="button" class="link-btn" data-action="continue-offline">先离线采集</button>' : ""}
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
function versionInfo(component) {
  const isApp = component === "app";
  const releases = isApp ? appReleases : firmwareReleases;
  const installed = isApp ? state.appVersion : state.device.firmware;
  const current = releases.find(release => release.version === installed) ?? releases[1];
  const older = releases.slice(releases.indexOf(current) + 1);
  return {
    name: isApp ? "汲光APP" : "设备固件",
    label: isApp ? "APP版本" : "固件版本",
    action: isApp ? "app-version" : "firmware",
    current, latest: releases[0],
    previous: isApp ? (state.appRollbackUsed ? [] : older.slice(0, 1)) : older
  };
}
function versionRow(component) {
  const { label, action, current, latest } = versionInfo(component);
  const visible = component === "app" || state.device.connected;
  const hasUpdate = visible && current !== latest;
  const notice = component === "app" ? "有新APP版本可更新" : "有新固件可更新";
  return `<div class="version-row ${component}-row"><dt id="${component}-label">${label}</dt><dd>
    <button type="button" class="version-link ${component}-link" data-action="${action}" aria-haspopup="dialog"
      aria-labelledby="${component}-label ${component}-value${hasUpdate ? ` ${component}-alert` : ""}">
      <span id="${component}-value">${visible ? current.version : "连接后查看"}</span>
      ${hasUpdate ? `<span class="update-alert" id="${component}-alert" role="img" aria-label="${notice}" title="${notice}"></span>` : ""}
      <span aria-hidden="true">›</span>
    </button>
  </dd></div>`;
}
function updateBlocker(component) {
  if (state.recording) return { message: "请先把开关拨回 O 结束录制，再更新或回退版本。" };
  if (component === "app") return null;
  if (!state.device.connected) return { message: "请先连接设备，再检查更新。", label: "连接设备", action: "connect" };
  if (!phoneConnected()) {
    return networkReady()
      ? { message: "手机和设备还没连到同一个 Wi-Fi。", label: "让手机同网", action: "join-phone" }
      : { message: "设备已离线，请先恢复连接。", label: "给设备配网", action: "wifi-setup" };
  }
  return null;
}
function updateNotice(blocker) {
  return blocker ? `<div class="firmware-notice"><p>${blocker.message}</p>
    ${blocker.action ? btn(blocker.label, blocker.action, "secondary") : ""}</div>` : "";
}
function versionSummary(component, current) {
  const isApp = component === "app";
  return `<div class="firmware-summary">
    <div><small>当前版本</small><strong>${current.version}</strong><span>${isApp ? "汲光APP" : state.device.id}</span></div>
    <span class="${isApp ? "brand-mark" : "firmware-art"}" aria-hidden="true"></span>
  </div>`;
}
function openVersion(component) {
  const isApp = component === "app";
  const { label, current, latest, previous } = versionInfo(component);
  const blocker = updateBlocker(component);
  if (!isApp && !state.device.connected) {
    modal(label, updateNotice(blocker));
    return;
  }
  const update = current !== latest;
  const button = (release, text, kind) => btn(text, `choose-${component}`, kind,
    `data-id="${release.version}" aria-label="${text}至 ${release.version}" ${blocker ? "disabled" : ""}`);
  const empty = isApp && state.appRollbackUsed ? "已回退到上一个版本，不能继续回退。" : "暂无更早的可用版本。";
  modal(label, `${versionSummary(component, current)}
    ${updateNotice(blocker)}
    <section class="firmware-update">
      <h3>${update ? `新版本 ${latest.version}` : '<span class="firmware-latest">✓ 已是最新版本</span>'}</h3>
      <p>${latest.notes}</p>
      ${update ? button(latest, isApp ? "更新APP" : "更新固件", "primary") : ""}
    </section>
    <section class="firmware-history">
      <h3>${isApp ? "回退到上一个版本" : "可回退版本"}</h3>
      ${previous.map(release => `<div class="row">
        <div><strong>${release.version}</strong><p>${release.notes}</p></div>
        ${button(release, "回退", "secondary")}
      </div>`).join("") || `<p>${empty}</p>`}
    </section>`);
}
function changeVersion(component, confirmed, target) {
  const item = versionInfo(component);
  const { current, latest, previous } = item;
  const release = target === latest.version ? latest : previous.find(entry => entry.version === target);
  if (updateBlocker(component) || !release || release === current) return openVersion(component);
  const rollback = release !== latest;
  const action = rollback ? "回退" : "更新";
  const isApp = component === "app";
  const transfer = isApp ? "正在下载安装包" : "正在传输设备固件";
  const device = state.device;
  const versions = `<div class="firmware-change">
    <small>${isApp ? item.name : device.id}</small><strong>${current.version} <span>→</span> ${release.version}</strong>
  </div>`;
  if (!confirmed) {
    const appNote = rollback ? "只能回退到上一个版本。回退后可重新更新到最新版。" : release.notes;
    modal(`确认${action}${item.name}？`, `${versions}
      <p>${isApp ? appNote : `${rollback ? "回退后将失去新版的改进。" : ""}设备会自动重启，请保持供电，直到${action}完成。`}</p>
      <div class="actions firmware-confirm">
        ${btn("取消", item.action, "secondary")}
        ${btn("确认" + action, `install-${component}`, "primary", `data-id="${release.version}"`)}
      </div>`, "", "alert");
    return;
  }
  modal(`正在${action}${item.name}`, `${versions}
    <div class="row firmware-stage"><span role="status">${transfer}</span><b>0%</b></div>
    <progress id="firmware-progress" aria-label="${item.name}${action}进度" value="0" max="100"></progress>
    <p>${isApp ? `请保持网络连接，等待${action}完成。` : "请保持设备通电，不要拨动开关。"}</p>`);
  sheet.querySelector(".close").remove();
  const progress = sheet.querySelector("#firmware-progress");
  const stage = sheet.querySelector(".firmware-stage span");
  const percent = sheet.querySelector(".firmware-stage b");
  const started = performance.now();
  const timer = setInterval(() => {
    if (!sheet.open || !progress.isConnected || state.device !== device) {
      clearInterval(timer);
      return;
    }
    const value = Math.min(100, Math.floor((performance.now() - started) / 45));
    progress.value = value;
    percent.textContent = value + "%";
    const message = value < 35 ? transfer : value < 80 ? "正在安装" + item.name : isApp ? "正在核对版本" : "设备正在重启";
    if (stage.textContent !== message) stage.textContent = message;
    if (value < 100) return;
    clearInterval(timer);
    if (updateBlocker(component)) return isApp ? openVersion(component) : firmwareFailed(target);
    if (isApp) {
      state.appVersion = release.version;
      state.appRollbackUsed = rollback;
    } else {
      device.firmware = release.version;
    }
    save();
    render();
    modal(`${item.name}${action}成功`, `${versionSummary(component, release)}
      <p class="firmware-latest">✓ ${isApp ? `汲光APP 已${action}至 ${release.version}。` : "设备已重启并重新连接。"}</p>
      <div class="actions">${btn("完成", "close")}</div>`);
  }, 100);
}
function firmwareFailed(target) {
  modal("固件传输中断", `<p>${state.device.id} 的固件仍为 ${versionInfo("firmware").current.version}。请检查设备连接后重试。</p>
    <div class="actions">${btn("重试", "choose-firmware", "primary", `data-id="${target}"`)}
      ${btn("返回固件版本", "firmware", "secondary")}</div>`);
}
function cameraPanel() {
  return `<video id="tutorial-camera" autoplay muted playsinline hidden aria-label="摄像头实时画面"></video>
    <p id="tutorial-camera-status" role="status">点击「打开预览」并允许浏览器使用摄像头。接入可识别的头戴摄像头后，可切换画面来源。</p>
    <label class="tutorial-camera-choice" hidden>摄像头 <select id="tutorial-camera-source"></select></label>
    <div class="actions">${btn("打开预览", "open-preview")}</div>`;
}
function openTutorial(step = 0) {
  const required = tutorialRequired();
  const steps = [
    `<section class="tutorial-section" aria-labelledby="tutorial-start">
      <h3 id="tutorial-start">确认双手入镜</h3>
      <p>拨到 I 档开录，确认双手入镜后就可以操作。</p>
      <div class="tutorial-image tutorial-opening">
        <img src="./assets/tutorial-opening.png" alt="头戴设备拍摄的画面中可以看到双手">
      </div>
    </section>`,
    `<section class="tutorial-section" aria-labelledby="tutorial-setup">
      <h3 id="tutorial-setup">调整头戴设备角度</h3>
      <p>戴好设备，按平时操作的姿势摆好双手。下一步打开预览，看看双手是否入镜。</p>
      <div class="tutorial-pair">
        <figure><div class="tutorial-image tutorial-framing tutorial-reach"><img src="./assets/tutorial-framing.png" alt="双手向前伸时的示例画面"></div><figcaption>双手向前伸</figcaption></figure>
        <figure><div class="tutorial-image tutorial-framing tutorial-return"><img src="./assets/tutorial-framing.png" alt="双手收回身前时的示例画面"></div><figcaption>双手收回身前</figcaption></figure>
      </div>
    </section>`,
    `<section class="tutorial-section" aria-labelledby="tutorial-preview-title">
      <h3 id="tutorial-preview-title">实时预览</h3>
      <p>打开预览，调整头戴设备的角度，直到画面里能看到双手。</p>
      ${cameraPanel()}
    </section>`,
    `<section class="tutorial-section" aria-labelledby="tutorial-switch">
      <h3 id="tutorial-switch">拨开关开始和结束录制</h3>
      ${switchPhoto}
      <dl class="tutorial-switch-steps"><div><dt>I 档</dt><dd>开始录制，确认双手入镜即可。</dd></div>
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
        ? btn("我已确认双手入镜", "ack-tutorial")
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
    const mode = example?.preset.camera;
    if (mode) {
      if (!cameraId) {
        await new Promise(resolve => setTimeout(resolve, 650));
        if (!sheet.open || request !== previewRequest) return;
        const retry = button.dataset.retried === "true";
        button.dataset.retried = "true";
        if (!retry && mode === "denied") throw new DOMException("Demo", "NotAllowedError");
        if (!retry && mode === "unavailable") throw new DOMException("Demo", "NotFoundError");
      }
      // Reuse the tutorial pictures. Never request access to the camera for this preset.
      const frame = document.createElement("div");
      frame.className = "tutorial-image tutorial-framing preview-example " + (cameraId === "near" ? "tutorial-return" : "tutorial-reach");
      frame.innerHTML = `<img src="./assets/tutorial-framing.png" alt="教程示例画面">`;
      sheet.querySelector(".preview-example")?.remove();
      video.before(frame);
      select.replaceChildren(new Option("示例画面 1", "far"), new Option("示例画面 2", "near"));
      select.value = cameraId || "far";
      select.closest("label").hidden = false;
      status.textContent = cameraId ? "正在实时预览 · " + select.selectedOptions[0].text : "正在实时预览";
      button.hidden = true;
      return;
    }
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
  ["upload", "上传失败"],
  ["other", "其他问题"]
];
function openIssueReport(source = "device", recording = null) {
  const restartAt = source === "capture" ? recording?.restarts?.at(-1)?.at : null;
  const startedAt = recording?.date ?? recording?.started;
  const linkedDevice = recording ? recordingDeviceId(recording) : state.device.connected ? state.device.id : "";
  const failure = source === "upload" ? uploadView(recording).failure : null;
  issueContext = {
    source, device: linkedDevice, recordingId: recording?.id ?? null,
    uploadFailure: failure,
    recordingStartedAt: startedAt ?? null, eventAt: restartAt ?? null
  };
  const availableRecordings = state.records.filter(record => belongsToActiveTask(record) && (!linkedDevice || recordingDeviceId(record) === linkedDevice))
    .sort((a, b) => b.date - a.date);
  modal("问题上报", `<p>描述发生的问题，按需附上设备日志${availableRecordings.length ? "或录像" : ""}。</p>
    <form id="issue-form" data-logs="none">
      <dl class="report-context">
        <div><dt>设备</dt><dd>${escapeText(linkedDevice) || "未连接"}</dd></div>
        ${issueContext.recordingId ? `<div><dt>关联录像</dt><dd>${issueContext.recordingId}</dd></div>` : ""}
        ${startedAt != null ? `<div><dt>录制时间</dt><dd>${stampFormat.format(startedAt)}</dd></div>` : ""}
        ${restartAt != null ? `<div><dt>设备重启</dt><dd>${stampFormat.format(restartAt)}</dd></div>` : ""}
        ${failure ? `<div><dt>上传状态</dt><dd>上传失败 · ${escapeText(failure.type)}</dd></div>` : ""}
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
      ${availableRecordings.length ? `<label>录像附件（可选）<select name="attachment">
        <option value="">不添加录像</option>
        ${availableRecordings.map(record => `<option value="${record.id}">${stampFormat.format(record.date)} · ${duration(record.duration)} · ${record.id}</option>`).join("")}
      </select></label>` : ""}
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
  const differentDevice = issueContext.device !== state.device.id;
  const canRead = state.device.connected && !differentDevice && !cannotBoot && !recording;
  if (cannotBoot) form.dataset.logs = "none";
  const withLogs = form.dataset.logs === "attached";
  const logButton = form.querySelector("[data-action=read-report-logs]");
  logButton.disabled = !canRead || withLogs;
  form.querySelector("#report-log-status").textContent = withLogs ? "已提取 3 个日志文件（模拟）。"
    : cannotBoot ? "设备无法开机，可先提交问题描述。"
    : !state.device.connected ? "连接设备后可提取日志，也可以先提交问题描述。"
    : differentDevice ? `请切换到 ${issueContext.device} 后再提取日志，也可以先提交问题描述。`
    : recording ? "建议停录后提取日志，可先提交问题描述。"
    : "提取后会随本次上报附上设备诊断日志。";
  form.querySelector("#report-payload").textContent = "上报内容：设备信息和问题描述"
    + (withLogs ? "、设备诊断日志" : "") + (form.elements.attachment?.value ? "、所选录像" : "")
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
    attachmentId: form.elements.attachment?.value || null
  };
  (state.issueReports ??= []).push(report);
  save();
  modal("问题已记录", `<p>演示报告已保存在本机。</p><dl class="report-context">
    <div><dt>报告编号</dt><dd>${report.id}</dd></div>
    <div><dt>提交时间</dt><dd>${stampFormat.format(submittedAt)}</dd></div>
  </dl><div class="actions">${btn("完成", "close")}</div>`);
}
function recordProgressContent(record) {
  const { upload, qc, appeal } = recordProgress(record);
  return `<div class="record-stage"><dt>上传状态</dt><dd>${recordDetailUploadStatus(upload)}</dd></div>
    <div class="record-stage"><dt>质检</dt><dd>${recordStatusBadge(qc.review)}</dd></div>
    ${appeal ? `<div class="record-stage"><dt>申诉</dt><dd>${recordStatusBadge(appeal)}
      <p class="record-stage-note">已提交申诉，等待平台复核。</p></dd></div>` : ""}`;
}
function uploadFailureActions(record) {
  const { failure } = uploadView(record);
  if (!failure) return "";
  const disabled = canRetryUpload(record) ? "" : "disabled";
  return `<div class="actions">
    <p class="upload-failure"><strong class="qc-fail">${escapeText(failure.type)}</strong><br>${escapeText(failure.message)}</p>
    ${failure.type === uploadFailures.network.type ? `
      ${btn("等待网络连接后自动上传", "wait-device-retry", "secondary", `data-id="${record.id}" ${disabled}`)}
      ${btn("手动上传", "pick-local-video", "primary", disabled)}
      <input type="file" id="local-video" accept="video/*,.mp4,.mov,.m4v,.webm,.mkv,.avi,.3gp" aria-label="从本地文件或相册选择视频" hidden>
      <p id="local-video-error" role="alert" hidden></p>` : ""}
    <button type="button" class="link-btn" data-action="report-upload" data-id="${record.id}">问题上报<span aria-hidden="true"> ›</span></button>
  </div>`;
}
function recordDetailContent(record) {
  return `<dl class="device-info"><div><dt>录像编号</dt><dd>${record.id}</dd></div>
    <div><dt>设备</dt><dd>${escapeText(recordingDeviceId(record))}</dd></div><div><dt>开始时间</dt><dd>${dayFormat.format(record.date)} ${timeFormat.format(record.date)}</dd></div>
    <div><dt>结束时间</dt><dd>${record.ended != null ? `${dayFormat.format(record.ended)} ${timeFormat.format(record.ended)}` : "未记录"}</dd></div>
    <div><dt>时长与大小</dt><dd>${duration(record.duration)} · ${record.size} MB</dd></div></dl>
    <section class="record-stage-section" aria-labelledby="record-stage-title">
      <h3 id="record-stage-title">处理进度</h3>
      <dl id="detail-progress" class="record-stage-list">${recordProgressContent(record)}</dl>
    </section>
    ${recordRestartDetails(record)}
    <section class="detail-qc" aria-labelledby="detail-qc-title"><h3 id="detail-qc-title">质检详情</h3><div id="detail-qc">${qcDetails(record)}</div></section>
    ${uploadFailureActions(record)}`;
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
  for (const record of state.records) {
    if (recordingDeviceId(record) !== state.device.id) continue;
    if (online && record.status === "waiting" && (record.retryAt ?? 0) <= now) {
      beginUpload(record, "device", now);
    } else if (!online && record.status === "uploading" && record.uploadSource !== "phone") {
      setUploadStatus(record, "failed", now, uploadFailures.network);
    }
  }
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
  setupProgress(3, "正在核对连接", `检查手机网络并重新识别 ${state.device.id}。`, () => {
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
      <div><dt>双目设备</dt><dd>${state.device.id}</dd></div>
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
    case "leave-example": leaveExample(); return;
    case "repeat-example": if (example) startExample(example.preset); return;
    case "close": closeModal(); return;
    case "open-device": navigate("device"); return;
    case "app-version": openVersion("app"); return;
    case "choose-app":
    case "install-app": changeVersion("app", action === "install-app", id); return;
    case "firmware": openVersion("firmware"); return;
    case "choose-firmware":
    case "install-firmware": changeVersion("firmware", action === "install-firmware", id); return;
    case "switch-device":
    case "rescan-devices":
    case "connect": openConnect(); return;
    case "setup-device-help": showDiscoveryHelp(); return;
    case "confirm-device": identifySelectedDevice(id); return;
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
    case "live-preview":
      modal("实时预览", `<div class="tutorial-section preview-only">${cameraPanel()}</div>`, "", "preview");
      void startTutorialPreview();
      return;
    case "view-tutorial": openTutorial(); return;
    case "tutorial-step": openTutorial(Number(id)); return;
    case "open-preview": void startTutorialPreview(); return;
    case "ack-tutorial":
      state.tutorialAcknowledged = true;
      closeModal();
      break;
    case "start":
      if (!state.device.connected || state.recording || tutorialRequired() || deviceStorage().hint) return;
      if (sheet.open && sheet.querySelector(".preview-only")) closeModal();
      state.recording = { deviceId: state.device.id, started: Date.now(), task: hasNoTask() ? null : activeTask.id, restarts: [] };
      if (hasNoTask()) phone.scrollIntoView({ block: "nearest" });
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
      if (state.recording.task === null) {
        unassignedCount++;
        state.recording = null;
        state.current = null;
        phone.scrollIntoView({ block: "nearest" });
        break;
      }
      const ended = Date.now();
      const seconds = Math.max(0, recordingSeconds(ended));
      const record = { id: `R-${ended.toString(36).toUpperCase()}`, deviceId: recordingDeviceId(state.recording),
        task: state.recording.task, status: "waiting", duration: seconds, size: Math.max(2, Math.round(seconds * 1.3)), progress: 0, date: state.recording.started, ended, restarts: state.recording.restarts || [] };
      if (networkReady()) beginUpload(record, "device", ended);
      else rememberUploadStatus(record, ended);
      state.records.unshift(record);
      state.current = record.id;
      state.recording = null;
      break;
    }
    case "filter": statusFilter = id; break;
    case "fail-upload": {
      const record = taskRecord(id);
      if (record?.status !== "uploading" || record.uploadSource === "phone") return;
      setUploadStatus(record, "failed", Date.now(), uploadFailures.network);
      break;
    }
    case "report-device": openIssueReport(); return;
    case "report-capture": {
      const record = id ? taskRecord(id) : state.recording ?? currentRecord();
      if (record) openIssueReport("capture", record);
      return;
    }
    case "report-upload": {
      const record = taskRecord(id);
      if (record) openIssueReport("upload", record);
      return;
    }
    case "read-report-logs": {
      const form = sheet.querySelector("#issue-form");
      if (!form || !state.device.connected || issueContext.device !== state.device.id || state.recording || form.elements["issue-type"].value === "power") return;
      form.dataset.logs = "attached";
      refreshIssueForm(form);
      return;
    }
    case "pick-local-video":
      sheet.querySelector("#local-video")?.click();
      return;
    case "wait-device-retry": {
      const record = taskRecord(id);
      if (!canRetryUpload(record)) return;
      const now = Date.now();
      record.retryAt = networkReady(recordingDevice(record)) ? now + 2500 : now;
      setUploadStatus(record, "waiting", now);
      modal("录像详情", recordDetailContent(record), id);
      break;
    }
    case "open-appeal": {
      const record = taskRecord(id);
      if (record) openAppeal(record);
      return;
    }
    case "record-details": {
      const record = taskRecord(id);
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
      example = null;
      unassignedCount = 0;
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
  if (event.target.id === "task-assignment") {
    if (!state.device.connected || state.recording) return;
    state.device.taskId = event.target.value === "none" ? null : activeTask.id;
    state.current = null;
    statusFilter = "all";
    unassignedCount = 0;
    screen.scrollTop = 0;
    save();
    render();
    phone.scrollIntoView({ block: "nearest" });
    return;
  }
  if (event.target.id === "device-health-scenario") {
    if (state.recording || !Object.hasOwn(storageScenarios, event.target.value)) return;
    state.device.health = event.target.value;
    save();
    render();
    return;
  }
  if (event.target.matches("[data-example-picker]")) {
    const preset = examplesForPage().find(item => item.key === event.target.value);
    if (preset) startExample(preset);
    return;
  }
  if (event.target.id === "tutorial-camera-source") {
    void startTutorialPreview(event.target.value);
    return;
  }
  if (event.target.id === "local-video") {
    const input = event.target;
    const file = input.files[0];
    const record = taskRecord(sheet.dataset.record);
    if (!file || !canRetryUpload(record)) return;
    const video = file.type.startsWith("video/") || /[.](mp4|mov|m4v|webm|mkv|avi|3gp)$/i.test(file.name);
    if (!video || !file.size) {
      showInvalidVideo();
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
    const record = taskRecord(sheet.dataset.record);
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
    render();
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
  setupProgress(2, "正在给设备联网", `等待 ${state.device.id} 确认已连接到 ${escapeText(target)}。`, () => {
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
    if (record.holdExample) continue;
    if (record.status === "waiting" && record.retryAt && now >= record.retryAt && networkReady(recordingDevice(record))) {
      beginUpload(record, "device", now);
      updating = true;
      changed.add(record.id);
    } else if (record.status === "uploading" && record.verifyAt) {
      if (now < record.verifyAt) continue;
      setUploadStatus(record, "complete", now);
      record.qcReceipt = { qc_status: "queued" };
      record.qcStartAt = now + 2500;
      updating = true;
      changed.add(record.id);
    } else if (record.status === "uploading") {
      record.uploadStarted ??= now - record.progress * 85;
      record.progress = Math.min(100, Math.max(record.progress, Math.floor((now - record.uploadStarted) / 85)));
      if (record.progress === 100) record.verifyAt = now + 2500;
      updating = true;
    } else if (record.status === "complete" && now >= record.qcStartAt) {
      if (record.qcReceipt?.qc_status === "queued") record.qcReceipt.qc_status = "processing";
      delete record.qcStartAt;
      updating = true;
      changed.add(record.id);
    }
  }
  if (!updating) return;
  save();
  if (!changed.size) return;
  render();
  const detailProgress = sheet.open && document.querySelector("#detail-progress");
  if (detailProgress && changed.has(sheet.dataset.record)) {
    const record = taskRecord(sheet.dataset.record);
    if (!record) return;
    detailProgress.innerHTML = recordProgressContent(record);
    document.querySelector("#detail-qc").innerHTML = qcDetails(record);
  }
}

// Each preset feeds the regular screen and dialog renderers. Only the sidebar
// contains the selectors, and only the temporary sample is held at a given step.
const disconnectedExample = { key: "disconnected", label: "未连接设备", network: "disconnected" };
const noTaskExample = { key: "no_task", label: "无采集任务", noTask: true };
const uploadOverview = { key: "upload_overview", label: "全部上传状态" };
const connectionExamples = [
  disconnectedExample,
  noTaskExample,
  { key: "unconfigured", label: "已识别，未配网", network: "unconfigured" },
  { key: "offline", label: "设备离线", network: "offline" },
  { key: "different", label: "手机和设备未同网", network: "different" },
  { key: "ready", label: "已连接，可以录制" }
];
const recordingExamples = [
  { key: "full", label: "存储卡已满", health: "full" },
  { key: "missing", label: "没检测到存储卡", health: "missing" },
  { key: "recording", label: "正在录制", recording: true },
  { key: "restart", label: "录制中断", recording: true, restart: "interrupted" },
  { key: "resumed", label: "重启后已恢复录制", recording: true, restart: "resumed" }
];
const exampleGroups = {
  data: {
    "设备与任务": [disconnectedExample, noTaskExample],
    "质检": [
      { key: "queued", label: "待质检", qc: "queued" },
      { key: "processing", label: "质检中", qc: "processing" },
      { key: "passed", label: "质检通过", qc: "passed" },
      { key: "rejected", label: "质检不通过", qc: "rejected" }
    ],
    "申诉": [
      { key: "expired", label: "已超过申诉期限", qc: "rejected", deadline: "expired" },
      { key: "expiring", label: "填写申诉时到期（5 秒后）", qc: "rejected", deadline: "expiring", open: () => openAppeal(state.records[0]) },
      { key: "appealing", label: "申诉中", qc: "rejected", appealed: true }
    ],
    "上传状态": [
      uploadOverview,
      { key: "waiting_offline", label: "等待上传 · 离线", upload: "waiting", network: "offline" },
      { key: "waiting_online", label: "等待上传 · 在线", upload: "waiting" },
      { key: "retry_offline", label: "自动重试 · 离线", upload: "waiting", retry: true, network: "offline" },
      { key: "retry_online", label: "自动重试 · 在线", upload: "waiting", retry: true },
      { key: "uploading", label: "设备上传中", upload: "uploading" },
      { key: "phone_upload", label: "手机上传中", upload: "uploading", phone: true },
      { key: "upload_complete", label: "上传完成", upload: "complete" },
      { key: "upload_failed", label: "上传失败 · 网络环境异常", upload: "failed", failure: uploadFailures.network, network: "offline" },
      { key: "video_damaged", label: "上传失败 · 视频文件损坏", upload: "failed", failure: uploadFailures.damaged },
      { key: "invalid_video", label: "手动上传 · 无效文件", upload: "failed", failure: uploadFailures.network, open: showInvalidFileExample },
      { key: "unsynced", label: "状态待同步 · 无历史", upload: "waiting", sync: "none" },
      { key: "stale", label: "状态待同步 · 有历史", upload: "waiting", sync: "cached" }
    ],
    "录像记录": [
      { key: "empty", label: "当前筛选下没有录像", filter: "failed" },
      { key: "recovered", label: "重启后已恢复录制", restart: "resumed" },
      { key: "not_recovered", label: "重启后未恢复录制", restart: "interrupted" }
    ]
  },
  task: {
    "采集与设备": [
      ...connectionExamples, ...recordingExamples,
      { key: "saved", label: "录制结束后", saved: true }
    ],
    "采集教程": [
      { key: "first", label: "首次采集", first: true },
      { key: "tutorial", label: "首次采集教程", first: true, open: () => openTutorial() },
      { key: "tutorial_again", label: "再次查看教程", open: () => openTutorial() },
      { key: "camera_demo", label: "实时预览 · 示例画面", camera: "preview" },
      { key: "camera_denied", label: "摄像头权限未开启", camera: "denied" },
      { key: "camera_busy", label: "未能打开摄像头", camera: "unavailable" }
    ]
  },
  device: {
    "设备状态": [...connectionExamples, ...recordingExamples.slice(0, 3)],
    "连接与配网": [
      { key: "connect", label: "查找附近设备", network: "disconnected", open: openConnect },
      { key: "switch_device", label: "切换设备", open: openConnect },
      { key: "not_found", label: "找不到设备", network: "disconnected", open: showDiscoveryHelp },
      { key: "wifi", label: "让设备联网", network: "unconfigured", open: openWifi },
      { key: "change_wifi", label: "更换设备 Wi-Fi", open: openWifi },
      { key: "manual_wifi", label: "手动添加 Wi-Fi", open: () => openWifiForm(null) },
      { key: "join", label: "让手机和设备同网", network: "different", open: () => askPhoneJoin() },
      { key: "unchanged", label: "手机还未切换网络", network: "different", open: () => askPhoneJoin(true) },
      { key: "joined", label: "设备已连接", open: showSetupComplete }
    ],
    "版本更新": [
      { key: "app_update", label: "有新版本 · 更新APP", open: () => openVersion("app") },
      { key: "app_latest", label: "已是最新版本 · 回退APP", appVersion: appReleases[0].version, open: () => openVersion("app") },
      { key: "firmware_update", label: "有新版本 · 更新固件", network: "unconfigured", open: () => openVersion("firmware") },
      { key: "firmware_latest", label: "已是最新版本 · 回退固件", firmware: latestFirmware.version, open: () => openVersion("firmware") },
      { key: "firmware_retry", label: "固件传输中断 · 重试", open: () => firmwareFailed(latestFirmware.version) }
    ],
    "问题上报": [
      { key: "report", label: "上报问题 · 可提取日志", open: () => openIssueReport() },
      { key: "report_offline", label: "上报问题 · 未连接", network: "disconnected", open: () => openIssueReport() },
      { key: "report_busy", label: "上报问题 · 录制中", recording: true, open: () => openIssueReport() },
      { key: "report_power", label: "上报问题 · 无法开机", network: "disconnected", open: showPowerExample }
    ]
  }
};

function examplesForPage() {
  return Object.values(exampleGroups[page]).flat();
}
function examplePicker() {
  const records = page === "data";
  const overview = records && canViewTaskRecords() && example?.preset === uploadOverview;
  const showRecord = records && canViewTaskRecords() && !overview;
  const id = records ? "record-demo-stage" : "device-demo-stage";
  const current = hasNoTask() ? (example?.preset.noTask ? noTaskExample : null)
    : example?.page === page && !example.preset.noTask ? example.preset : null;
  const options = Object.entries(exampleGroups[page]).map(([group, entries]) =>
    `<optgroup label="${group}">${entries.map(item =>
      `<option value="${item.key}" ${current === item ? "selected" : ""}>${item.label}</option>`).join("")}</optgroup>`
  ).join("");
  return `<section class="card record-status-simulation">
    <h3><label for="${id}">${records ? "录像状态演示" : names[page] + "提示演示"}</label></h3>
    <select id="${id}" data-example-picker>
      <option value="" disabled ${current ? "" : "selected"}>选择演示场景</option>${options}
    </select>
    <p>${overview ? "点开上传失败的录像，查看原因和处理方式。" : current && showRecord ? `示例录像 ${unreviewedSample.id}。退出后恢复原记录。` : current?.camera ? "使用教程示例图，不调用摄像头。" : example ? "临时示例，退出后恢复原进度。" : "选择场景即可预览，不改动已存记录。"}</p>
    <div class="example-actions">
      ${showRecord ? `<button type="button" class="link-btn" data-action="record-details" data-id="${unreviewedSample.id}">查看示例详情 ›</button>` : ""}
      ${current ? '<button type="button" class="link-btn" data-action="repeat-example">重新演示</button>' : ""}
      ${example ? '<button type="button" class="link-btn" data-action="leave-example">退出示例</button>' : ""}
    </div>
  </section>`;
}
function showPowerExample() {
  openIssueReport();
  const form = sheet.querySelector("#issue-form");
  form.elements["issue-type"].value = "power";
  refreshIssueForm(form);
}
function showInvalidVideo() {
  const message = sheet.querySelector("#local-video-error");
  message.textContent = "请选择有效的视频文件。";
  message.hidden = false;
}
function showInvalidFileExample() {
  const record = state.records[0];
  modal("录像详情", recordDetailContent(record), record.id);
  showInvalidVideo();
  sheet.querySelector(".dialog-body").scrollTop = sheet.querySelector(".dialog-body").scrollHeight;
}
function uploadExampleRecords(now) {
  const examples = [
    { upload: "failed", failure: uploadFailures.network, duration: 52 },
    { upload: "failed", failure: uploadFailures.damaged, duration: 38 },
    { upload: "waiting", duration: 61 },
    { upload: "uploading", duration: 45 },
    { upload: "complete", duration: 50 }
  ];
  return examples.map((preset, index) => {
    const sample = { ...unreviewedSample, id: `R-${1043 - index}`, date: unreviewedSample.date - index * 180000,
      duration: preset.duration, size: Math.round(preset.duration * 1.3) };
    setupRecordExample(sample, preset, now);
    return sample;
  });
}
function setupRecordExample(sample, preset, now) {
  const { qc, upload, restart } = preset;
  if (upload) {
    delete sample.qcReceipt;
    sample.status = upload;
    sample.uploadSource = preset.phone ? "phone" : "device";
    sample.progress = upload === "complete" ? 100 : upload === "waiting" ? 0 : 45;
    sample.ended = sample.date + sample.duration * 1000;
    if (preset.failure) sample.uploadFailure = preset.failure;
    sample.holdExample = true;
    if (preset.retry) sample.retryAt = now;
    if (preset.sync) {
      state.device.uploadSyncUnavailable = true;
      if (preset.sync === "cached") sample.lastUploadStatus = { status: "waiting", updatedAt: now - 60000 };
    }
  } else if (qc) {
    const receipt = sample.qcReceipt = { qc_status: qc, ...demoFeedback[qc] };
    if (qc === "passed") receipt.review_accepted_duration_ns = sample.duration * 1e9;
    if (recordQc(sample).outcome === "不通过") {
      receipt.review_accepted_duration_ns = 0;
      if (preset.deadline === "expiring") receipt.appeal_deadline_at = now + 5000;
      else receipt.reviewed_at = now - (preset.deadline === "expired" ? 7 * 86400000 : 0);
      if (preset.appealed) sample.appeal = { reason: "申请复核", submittedAt: now };
    }
  }
  if (restart) {
    const event = { at: sample.date + 20000 };
    if (restart === "resumed") event.resumedAt = event.at + 5000;
    else sample.duration = 20;
    sample.restarts = [event];
  }
  rememberUploadStatus(sample, now);
}
function startExample(preset) {
  const original = example?.original ?? { state, statusFilter, unassignedCount };
  example = { original, page, preset };
  unassignedCount = 0;
  state = initialState();
  const now = Date.now();
  const wifi = demoWifiNetworks[0].name;
  if (preset.appVersion) state.appVersion = preset.appVersion;
  if (preset.network !== "disconnected") {
    state.device = {
      id: defaultDeviceId, connected: true, health: preset.health || "normal", firmware: preset.firmware,
      taskId: preset.noTask ? null : activeTask.id,
      wifi: preset.network === "unconfigured" ? "" : wifi,
      phoneWifi: preset.network === "unconfigured" ? defaultDeviceId : preset.network === "different" ? "" : wifi,
      online: !["offline", "unconfigured"].includes(preset.network)
    };
  }
  state.tutorialAcknowledged = !preset.first;
  if (preset.recording) {
    const restarts = [];
    if (preset.restart) {
      const event = { at: now - 8000 };
      if (preset.restart === "resumed") event.resumedAt = now - 3000;
      restarts.push(event);
    }
    state.recording = { started: now - 28000, task: activeTask.id, restarts };
  }
  const sample = state.records[0];
  if (preset === uploadOverview) {
    state.records = uploadExampleRecords(now);
  } else if (page === "data" && canViewTaskRecords()) {
    state.records = [sample];
    setupRecordExample(sample, preset, now);
  } else if (preset.saved) {
    state.current = sample.id;
    sample.ended = sample.date + sample.duration * 1000;
  }
  statusFilter = preset.filter || "all";
  screen.scrollTop = 0;
  render();
  phone.scrollIntoView({ block: "nearest" });
  if (preset.camera) {
    openTutorial(2);
    void startTutorialPreview();
  } else {
    preset.open?.();
  }
}
function leaveExample() {
  if (!example) return;
  ({ state, statusFilter, unassignedCount } = example.original);
  example = null;
  screen.scrollTop = 0;
  render();
  phone.scrollIntoView({ block: "nearest" });
}

// Queue recordings saved by the earlier prototype before automatic upload.
const savedDrafts = state.records.filter(record => record.status === "draft");
for (const record of savedDrafts) {
  if (networkReady(recordingDevice(record))) beginUpload(record);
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
  // Earlier demos only supported retryable upload failures.
  for (const snapshot of [record, record.lastUploadStatus]) {
    if (snapshot?.status === "interrupted" || (snapshot?.status === "failed" && !snapshot.uploadFailure)) {
      snapshot.status = "failed";
      snapshot.uploadFailure = uploadFailures.network;
      cachedUploadStatus = true;
    } else if (snapshot?.status === "verifying") {
      snapshot.status = "uploading";
      cachedUploadStatus = true;
    }
  }
  if (rememberUploadStatus(record, syncedAt)) cachedUploadStatus = true;
}
if (cachedUploadStatus) save();

if (document.body.dataset.preview === uploadOverview.key) {
  page = "data";
  startExample(uploadOverview);
} else {
  render();
}
setInterval(tick, 850);
