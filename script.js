/**
 * script.js — TunaVision AI
 * Logic frontend: koneksi Flask API, upload gambar,
 * tampilkan hasil deteksi YOLOv8, riwayat, statistik.
 */

"use strict";

// ============================================================
// KONFIGURASI
// ============================================================
const API_BASE    = "https://ilham209091-tunavision-api.hf.space";
const API_DETECT  = `${API_BASE}/detect`;
const API_HEALTH  = `${API_BASE}/health`;
const LS_KEY      = "tunavision_history";
const MAX_HISTORY = 50;

// ============================================================
// STATE
// ============================================================
let selectedFile    = null;
let lastResult      = null;
let detectionHistory= loadHistory();
let sessionStats    = { total: 0, sumLength: 0, sumWeight: 0, sumConf: 0 };
let apiMode         = "offline"; // "real" | "sim" | "offline"
let loadingStepTimer= null;

// ============================================================
// DOM REFS
// ============================================================
const $ = id => document.getElementById(id);

const dom = {
  // Upload
  dropZone:     $("dropZone"),
  dropContent:  $("dropContent"),
  dropPreview:  $("dropPreview"),
  previewImg:   $("previewImg"),
  fileInput:    $("fileInput"),
  changeImgBtn: $("changeImgBtn"),
  fileInfo:     $("fileInfo"),
  fileName:     $("fileName"),
  fileSize:     $("fileSize"),
  fileDimensions:$("fileDimensions"),
  detectBtn:    $("detectBtn"),
  modeLabel:    $("modeLabel"),
  modeDot:      $("modeDot"),

  // API status
  apiStatusDot:   $("apiStatusDot"),
  apiStatusLabel: $("apiStatusLabel"),

  // Result states
  resultPlaceholder: $("resultPlaceholder"),
  resultLoading:     $("resultLoading"),
  resultContent:     $("resultContent"),
  resultError:       $("resultError"),
  loadingStep:       $("loadingStep"),
  errorMsg:          $("errorMsg"),

  // Result content
  resultImg:      $("resultImg"),
  detBadge:       $("detBadge"),
  detBadgeCount:  $("detBadgeCount"),
  timeBadge:      $("timeBadge"),
  metricLength:   $("metricLength"),
  metricWeight:   $("metricWeight"),
  metricConf:     $("metricConf"),
  metricSize:     $("metricSize"),
  detailRange:    $("detailRange"),
  detailMarket:   $("detailMarket"),
  detailCondition:$("detailCondition"),
  detailMode:     $("detailMode"),
  detailRecommendation: $("detailRecommendation"),

  // Actions
  saveBtn:       $("saveBtn"),
  downloadBtn:   $("downloadBtn"),
  resetBtn:      $("resetBtn"),
  errorResetBtn: $("errorResetBtn"),

  // Stats
  statTotal:    $("statTotal"),
  statAvgLength:$("statAvgLength"),
  statAvgConf:  $("statAvgConf"),
  statAvgWeight:$("statAvgWeight"),
  distBars:     $("distBars"),

  // History
  historyBody:  $("historyBody"),
  exportCsvBtn: $("exportCsvBtn"),
  clearHistBtn: $("clearHistBtn"),

  // Toast
  toast: $("toast"),
};

// ============================================================
// INIT
// ============================================================
document.addEventListener("DOMContentLoaded", () => {
  setupDragDrop();
  setupFileInput();
  setupButtons();
  checkApiHealth();
  renderHistory();
  renderStats();
  // Cek API setiap 30 detik
  setInterval(checkApiHealth, 30_000);
});

// ============================================================
// API HEALTH CHECK
// ============================================================
async function checkApiHealth() {
  try {
    const res  = await fetch(API_HEALTH, { signal: AbortSignal.timeout(4000) });
    const data = await res.json();

    const isReal = data.model_loaded;
    apiMode      = isReal ? "real" : "sim";

    setApiStatus(isReal ? "online" : "sim",
      isReal
        ? `API Online · YOLOv8 Aktif`
        : `API Online · Mode Simulasi`);

    setModeIndicator(isReal ? "real" : "sim",
      isReal
        ? `YOLOv8 Real — model terlatih aktif`
        : `Mode Simulasi — jalankan train_yolov8.py untuk melatih model`);

  } catch {
    apiMode = "offline";
    setApiStatus("offline", "API Offline — jalankan python app.py");
    setModeIndicator("offline", "API tidak terhubung");
  }
}

function setApiStatus(state, label) {
  dom.apiStatusDot.className   = `status-dot ${state}`;
  dom.apiStatusLabel.textContent = label;
}

function setModeIndicator(mode, label) {
  dom.modeLabel.textContent = label;
  dom.modeDot.style.background = mode === "real" ? "var(--c-success)"
    : mode === "sim" ? "var(--c-warning)" : "var(--c-error)";
  dom.modeDot.style.boxShadow = mode === "real"
    ? "0 0 6px var(--c-success)"
    : mode === "sim" ? "0 0 6px var(--c-warning)" : "0 0 6px var(--c-error)";
}

// ============================================================
// DRAG & DROP
// ============================================================
function setupDragDrop() {
  const dz = dom.dropZone;

  dz.addEventListener("click", e => {
    if (e.target !== dom.changeImgBtn) dom.fileInput.click();
  });
  dz.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      dom.fileInput.click();
    }
  });

  dz.addEventListener("dragover", e => {
    e.preventDefault();
    dz.classList.add("drag-over");
  });
  dz.addEventListener("dragleave", e => {
    if (!dz.contains(e.relatedTarget)) dz.classList.remove("drag-over");
  });
  dz.addEventListener("drop", e => {
    e.preventDefault();
    dz.classList.remove("drag-over");
    const file = e.dataTransfer.files[0];
    if (file) handleFileSelect(file);
  });

  dom.changeImgBtn.addEventListener("click", e => {
    e.stopPropagation();
    dom.fileInput.click();
  });
}

function setupFileInput() {
  dom.fileInput.addEventListener("change", e => {
    const file = e.target.files[0];
    if (file) handleFileSelect(file);
    dom.fileInput.value = "";
  });
}

function handleFileSelect(file) {
  const allowed = ["image/jpeg", "image/jpg", "image/png", "image/bmp", "image/webp"];
  if (!allowed.includes(file.type)) {
    showToast("Format file tidak didukung", "warn");
    return;
  }
  if (file.size > 20 * 1024 * 1024) {
    showToast("File terlalu besar (maks 20MB)", "warn");
    return;
  }

  selectedFile = file;
  resetResultPanel();

  // Preview
  const reader = new FileReader();
  reader.onload = ev => {
    dom.previewImg.src = ev.target.result;
    dom.dropContent.hidden = true;
    dom.dropPreview.hidden = false;

    // Get image dimensions
    const img = new Image();
    img.onload = () => {
      dom.fileDimensions.textContent = `${img.naturalWidth} × ${img.naturalHeight} px`;
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);

  // File info
  dom.fileName.textContent = file.name.length > 28
    ? file.name.slice(0, 25) + "…" : file.name;
  dom.fileSize.textContent  = formatBytes(file.size);
  dom.fileInfo.hidden       = false;
  dom.detectBtn.disabled    = false;
}

// ============================================================
// BUTTON SETUP
// ============================================================
function setupButtons() {
  dom.detectBtn.addEventListener("click",    runDetection);
  dom.saveBtn.addEventListener("click",      saveToHistory);
  dom.downloadBtn.addEventListener("click",  downloadAnnotated);
  dom.resetBtn.addEventListener("click",     resetAll);
  dom.errorResetBtn.addEventListener("click",resetAll);
  dom.exportCsvBtn.addEventListener("click", exportCsv);
  dom.clearHistBtn.addEventListener("click", clearHistory);
}

// ============================================================
// DETECTION
// ============================================================
async function runDetection() {
  if (!selectedFile || apiMode === "offline") {
    if (apiMode === "offline") {
      showToast("API tidak terhubung — jalankan: python app.py", "err");
      return;
    }
    return;
  }

  showResultState("loading");
  dom.detectBtn.disabled = true;
  startLoadingSteps();

  const formData = new FormData();
  formData.append("image", selectedFile);

  try {
    const res = await fetch(API_DETECT, {
      method: "POST",
      body: formData,
      signal: AbortSignal.timeout(30_000),
    });

    stopLoadingSteps();

    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: "Server error" }));
      throw new Error(err.error || `HTTP ${res.status}`);
    }

    const data = await res.json();

    if (!data.success) throw new Error(data.error || "Deteksi gagal");

    lastResult = data;
    renderResult(data);
    showResultState("content");
    updateSessionStats(data);
    renderStats();

  } catch (err) {
    stopLoadingSteps();
    dom.errorMsg.textContent = err.message || "Terjadi kesalahan. Coba lagi.";
    showResultState("error");
    showToast(err.message || "Terjadi kesalahan", "err");
  } finally {
    dom.detectBtn.disabled = false;
  }
}

const LOADING_STEPS = [
  "Menginisialisasi model YOLOv8…",
  "Memproses gambar…",
  "Menjalankan inferensi…",
  "Menghitung ukuran ikan…",
  "Mengklasifikasi hasil…",
  "Menyiapkan visualisasi…",
];

function startLoadingSteps() {
  let i = 0;
  dom.loadingStep.textContent = LOADING_STEPS[0];
  loadingStepTimer = setInterval(() => {
    i = (i + 1) % LOADING_STEPS.length;
    dom.loadingStep.textContent = LOADING_STEPS[i];
  }, 900);
}

function stopLoadingSteps() {
  clearInterval(loadingStepTimer);
}

// ============================================================
// RENDER RESULT
// ============================================================
function renderResult(data) {
  const s = data.summary || {};
  const n = data.n_detections || 0;

  // Annotated image (base64)
  if (data.annotated_image) {
    dom.resultImg.src = `data:image/jpeg;base64,${data.annotated_image}`;
  } else {
    dom.resultImg.src = dom.previewImg.src;
  }

  // Badges
  dom.detBadgeCount.textContent = n;
  dom.timeBadge.textContent     = `${data.inference_ms ?? "—"} ms`;

  if (n === 0) {
    // No detection
    dom.metricLength.textContent  = "—";
    dom.metricWeight.textContent  = "—";
    dom.metricConf.textContent    = "—";
    dom.metricSize.textContent    = "Tidak terdeteksi";
    dom.detailRange.textContent   = "—";
    dom.detailMarket.textContent  = "—";
    dom.detailCondition.textContent = "—";
    dom.detailMode.textContent    = data.is_simulated ? "Simulasi" : "YOLOv8 Real";
    dom.detailRecommendation.textContent = "Ikan tidak terdeteksi. Pastikan gambar menampilkan ikan tuna dengan jelas.";
    return;
  }

  // Metrics
  dom.metricLength.textContent = `${s.length_cm} cm`;
  dom.metricWeight.textContent = `${s.weight_kg} kg`;
  dom.metricConf.textContent   = `${(s.confidence * 100).toFixed(1)}%`;
  dom.metricSize.textContent   = s.size_category || "—";

  // Details
  dom.detailRange.textContent   = s.size_range    || "—";
  dom.detailMarket.textContent  = s.market_value  || "—";
  
  // Set condition text and color code directly (instead of using emoji circle)
  dom.detailCondition.textContent = s.condition || "—";
  const condColors = {
    "Sangat Baik": "var(--c-success)",
    "Baik": "var(--c-success)",
    "Cukup Baik": "var(--c-warning)",
    "Perlu Verifikasi": "var(--c-error)"
  };
  dom.detailCondition.style.color = condColors[s.condition] || "var(--text-secondary)";
  
  dom.detailMode.textContent    = data.is_simulated ? "Simulasi" : "YOLOv8 Real";
  dom.detailRecommendation.textContent = s.recommendation || "—";

  // Colour-code confidence metric
  const confColor = s.confidence >= .90 ? "var(--c-success)"
    : s.confidence >= .70 ? "var(--c-warning)" : "var(--c-error)";
  dom.metricConf.style.color = confColor;
}

// ============================================================
// PANEL STATE MANAGEMENT
// ============================================================
function showResultState(state) {
  dom.resultPlaceholder.hidden = state !== "placeholder";
  dom.resultLoading.hidden     = state !== "loading";
  dom.resultContent.hidden     = state !== "content";
  dom.resultError.hidden       = state !== "error";

  // aria-busy
  dom.resultLoading.setAttribute("aria-busy", state === "loading");
}

function resetResultPanel() {
  lastResult = null;
  showResultState("placeholder");
}

function resetAll() {
  selectedFile = null;
  dom.previewImg.src = "";
  dom.dropContent.hidden = false;
  dom.dropPreview.hidden = true;
  dom.fileInfo.hidden    = true;
  dom.detectBtn.disabled = true;
  dom.fileInput.value    = "";
  resetResultPanel();
}

// ============================================================
// SAVE / DOWNLOAD
// ============================================================
function saveToHistory() {
  if (!lastResult || lastResult.n_detections === 0) {
    showToast("Tidak ada hasil untuk disimpan", "warn");
    return;
  }

  const s   = lastResult.summary || {};
  const entry = {
    id:         Date.now(),
    timestamp:  new Date().toLocaleString("id-ID"),
    length_cm:  s.length_cm,
    weight_kg:  s.weight_kg,
    size_cat:   s.size_category,
    confidence: s.confidence,
    condition:  s.condition,
    market:     s.market_value,
    simulated:  lastResult.is_simulated,
  };

  detectionHistory.unshift(entry);
  if (detectionHistory.length > MAX_HISTORY)
    detectionHistory.pop();

  saveHistory();
  renderHistory();
  showToast("Hasil disimpan ke riwayat", "ok");
}

function downloadAnnotated() {
  if (!lastResult?.annotated_image) {
    showToast("Tidak ada gambar hasil untuk diunduh", "warn");
    return;
  }

  const a   = document.createElement("a");
  a.href    = `data:image/jpeg;base64,${lastResult.annotated_image}`;
  a.download = `tuna_detection_${Date.now()}.jpg`;
  a.click();
  showToast("Gambar berhasil diunduh", "ok");
}

// ============================================================
// SESSION STATS
// ============================================================
function updateSessionStats(data) {
  if (data.n_detections === 0) return;
  const s = data.summary;
  sessionStats.total++;
  sessionStats.sumLength += s.length_cm || 0;
  sessionStats.sumWeight += s.weight_kg || 0;
  sessionStats.sumConf   += s.confidence || 0;
}

function renderStats() {
  const t = sessionStats.total;

  dom.statTotal.textContent     = t;
  dom.statAvgLength.textContent = t ? `${(sessionStats.sumLength / t).toFixed(1)} cm` : "—";
  dom.statAvgConf.textContent   = t ? `${((sessionStats.sumConf / t) * 100).toFixed(1)}%` : "—";
  dom.statAvgWeight.textContent = t ? `${(sessionStats.sumWeight / t).toFixed(2)} kg` : "—";

  renderDistChart();
}

function renderDistChart() {
  if (detectionHistory.length === 0) {
    dom.distBars.innerHTML = `<div class="dist-empty">Belum ada data deteksi</div>`;
    return;
  }

  const cats = ["Sangat Kecil", "Kecil", "Sedang", "Besar", "Jumbo"];
  const colors= ["#FF6B6B", "#FFA94D", "#FFD43B", "#69DB7C", "#74C0FC"];
  const counts = {};
  cats.forEach(c => counts[c] = 0);

  detectionHistory.forEach(h => {
    if (counts[h.size_cat] !== undefined) counts[h.size_cat]++;
  });

  const max = Math.max(...Object.values(counts), 1);

  dom.distBars.innerHTML = cats.map((cat, i) => `
    <div class="dist-bar-row">
      <span class="dist-bar-label">${cat}</span>
      <div class="dist-bar-track">
        <div class="dist-bar-fill"
             style="width:${(counts[cat]/max*100).toFixed(1)}%; background:${colors[i]}"></div>
      </div>
      <span class="dist-bar-count">${counts[cat]}</span>
    </div>
  `).join("");
}

// ============================================================
// HISTORY
// ============================================================
function renderHistory() {
  if (detectionHistory.length === 0) {
    dom.historyBody.innerHTML = `
      <tr class="history-empty">
        <td colspan="8">Belum ada riwayat deteksi</td>
      </tr>`;
    return;
  }

  dom.historyBody.innerHTML = detectionHistory.map((h, idx) => {
    const condClass = h.condition === "Sangat Baik" ? "cond-good"
      : h.condition === "Baik" ? "cond-ok" : "cond-warn";
    const simTag    = h.simulated ? " <sup title='Hasil Simulasi' style='color: var(--c-warning); font-size: 0.75em; font-weight: 600;'>Simulasi</sup>" : "";

    return `
      <tr class="fade-in" style="animation-delay:${idx * .05}s">
        <td>${detectionHistory.length - idx}</td>
        <td>${h.timestamp}</td>
        <td>${h.length_cm ?? "—"} cm</td>
        <td>${h.weight_kg ?? "—"} kg</td>
        <td class="hist-size">${h.size_cat ?? "—"}</td>
        <td class="hist-conf">${h.confidence ? (h.confidence * 100).toFixed(1) + "%" : "—"}${simTag}</td>
        <td><span class="hist-badge ${condClass}">${h.condition ?? "—"}</span></td>
        <td>${h.market ?? "—"}</td>
      </tr>`;
  }).join("");
}

function clearHistory() {
  if (!confirm("Hapus semua riwayat deteksi?")) return;
  detectionHistory = [];
  saveHistory();
  renderHistory();
  renderDistChart();
  showToast("Riwayat dihapus", "warn");
}

function exportCsv() {
  if (detectionHistory.length === 0) {
    showToast("Tidak ada data untuk diekspor", "warn");
    return;
  }

  const headers = ["No","Waktu","Panjang (cm)","Berat (kg)","Kategori","Confidence (%)","Kondisi","Nilai Pasar","Simulasi"];
  const rows = detectionHistory.map((h, i) => [
    detectionHistory.length - i,
    h.timestamp,
    h.length_cm ?? "",
    h.weight_kg ?? "",
    h.size_cat  ?? "",
    h.confidence ? (h.confidence * 100).toFixed(1) : "",
    h.condition  ?? "",
    h.market     ?? "",
    h.simulated  ? "Ya" : "Tidak",
  ]);

  const csv = [headers, ...rows].map(r => r.map(v => `"${v}"`).join(",")).join("\n");

  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const a    = document.createElement("a");
  a.href     = URL.createObjectURL(blob);
  a.download = `tuna_riwayat_${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast("Riwayat diekspor ke CSV", "ok");
}

// ============================================================
// LOCAL STORAGE
// ============================================================
function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || "[]");
  } catch { return []; }
}

function saveHistory() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(detectionHistory));
  } catch { /* quota exceeded */ }
}

// ============================================================
// TOAST
// ============================================================
let toastTimer = null;
function showToast(msg, type = "") {
  const t     = dom.toast;
  t.textContent = msg;
  t.className = `toast ${type ? "toast-" + type : ""} show`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 3000);
}

// ============================================================
// UTILS
// ============================================================
function formatBytes(bytes) {
  if (bytes < 1024)       return `${bytes} B`;
  if (bytes < 1048576)    return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}
