const state = {
  paths: [],
  format: "JPEG",
  running: false,
  startedAt: 0,
  initialSizeText: "0 Б",
  latestPercent: 0,
};

if (!window.eel) {
  window.eel = {
    expose: () => {},
    inspect_selection: () => async () => ({ count: 0, sizeText: "0 Б" }),
    choose_files: () => async () => [],
    choose_folders: () => async () => [],
    choose_output_folder: () => async () => "",
    open_folder: () => async () => false,
    start_conversion: () => async () => {},
    get_system_stats: () => async () => ({ cpu: 0, ram: 0, disk: 0 }),
  };
}

const $ = (id) => document.getElementById(id);
const pathList = $("pathList");
const logBox = $("logBox");
const dropZone = $("dropZone");
const startBtn = $("startBtn");
const quality = $("quality");
const qualityValue = $("qualityValue");
const maxWidth = $("maxWidth");
const resizeEnabled = $("resizeEnabled");
const deleteOriginals = $("deleteOriginals");
const outputDir = $("outputDir");
const circumference = 2 * Math.PI * 48;
const metricHistory = {
  cpu: Array(22).fill(0),
  ram: Array(22).fill(0),
  disk: Array(22).fill(0),
};

function formatCount(count) {
  const last = count % 10;
  const lastTwo = count % 100;
  if (last === 1 && lastTwo !== 11) return `${count} файл`;
  if ([2, 3, 4].includes(last) && ![12, 13, 14].includes(lastTwo)) return `${count} файла`;
  return `${count} файлов`;
}

function nowStamp() {
  return new Date().toLocaleTimeString("ru-RU", { hour12: false });
}

function setRangeFill() {
  quality.style.setProperty("--range-fill", `${quality.value}%`);
}

function setRing(percent) {
  const value = Math.max(0, Math.min(100, Number(percent) || 0));
  $("ringValue").style.strokeDashoffset = String(circumference - (circumference * value) / 100);
  $("ringText").textContent = `${Math.round(value)}%`;
}

function sparkPath(values) {
  const points = values.map((value, index) => {
    const x = 1 + index * (90 / (values.length - 1));
    const y = 19 - (Math.max(0, Math.min(100, value)) / 100) * 16;
    return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  return points.join(" ");
}

function pushMetric(name, value) {
  metricHistory[name].push(value);
  metricHistory[name].shift();
  $(`${name}Value`).textContent = `${value}%`;
  $(`${name}Spark`).setAttribute("d", sparkPath(metricHistory[name]));
}

async function refreshSystemStats() {
  try {
    const stats = await eel.get_system_stats()();
    pushMetric("cpu", Number(stats.cpu) || 0);
    pushMetric("ram", Number(stats.ram) || 0);
    pushMetric("disk", Number(stats.disk) || 0);
  } catch {
    pushMetric("cpu", 0);
    pushMetric("ram", 0);
    pushMetric("disk", 0);
  }
}

function addPaths(paths) {
  const known = new Set(state.paths.map((p) => p.toLowerCase()));
  for (const path of paths || []) {
    if (!path || known.has(path.toLowerCase())) continue;
    state.paths.push(path);
    known.add(path.toLowerCase());
  }
  renderPaths();
  inspect();
}

function fileRow(path, index, countText, sample = false) {
  const row = document.createElement("div");
  row.className = "file-row";

  const icon = document.createElement("span");
  icon.className = "folder-icon";

  const text = document.createElement("span");
  text.className = "path-text";
  text.textContent = path;
  text.title = path;

  const count = document.createElement("span");
  count.className = "path-count";
  count.textContent = countText;

  const remove = document.createElement("button");
  remove.className = "remove-path";
  remove.textContent = "×";
  remove.title = sample ? "Пример строки" : "Убрать";
  remove.disabled = sample;
  remove.addEventListener("click", () => {
    state.paths.splice(index, 1);
    renderPaths();
    inspect();
  });

  row.append(icon, text, count, remove);
  return row;
}

function renderPaths() {
  pathList.innerHTML = "";

  if (!state.paths.length) {
    $("sourceCount").textContent = "0";
    pathList.classList.add("empty-list");
    pathList.textContent = "Добавь файлы или папки. Левых путей тут больше нет.";
    return;
  }

  pathList.classList.remove("empty-list");
  $("sourceCount").textContent = state.paths.length;
  state.paths.forEach((path, index) => {
    pathList.append(fileRow(path, index, "сканируется"));
  });
}

async function inspect() {
  if (!window.eel) return;
  const info = await eel.inspect_selection(state.paths)();
  const count = info.count || 0;
  const totalText = info.sizeText || "0 Б";
  state.initialSizeText = totalText;
  $("fileCount").textContent = count.toLocaleString("ru-RU");
  $("sourceSize").textContent = totalText;
  if (!state.running) {
    $("processedText").textContent = `0 / ${count.toLocaleString("ru-RU")}`;
    setRing(0);
    $("elapsedText").textContent = "00:00:00";
    $("leftText").textContent = "00:00:00";
    $("compressedSize").textContent = "0 Б";
    $("savedStat").textContent = "0 Б (0%)";
    $("avgStat").textContent = "0%";
    $("speedStat").textContent = "0 файлов/мин";
    $("currentFile").textContent = "—";
  }
}

function options() {
  return {
    format: state.format,
    quality: Number(quality.value),
    resizeEnabled: resizeEnabled.checked,
    maxWidth: Number(maxWidth.value || 1920),
    deleteOriginals: deleteOriginals.checked,
    outputDir: outputDir.value.trim(),
  };
}

function logHtml(message) {
  const stamp = `<span class="log-muted">[${nowStamp()}]</span>`;
  const escaped = String(message)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const colored = escaped
    .replace(/^(\[\+\].*)$/gm, '<span class="log-success">$1</span>')
    .replace(/^(\[!\].*)$/gm, '<span class="log-error">$1</span>');
  return `${stamp} ${colored}`;
}

function pushLocalLog(message) {
  logBox.insertAdjacentHTML("beforeend", `\n${logHtml(message)}`);
  if ($("autoscroll").checked) logBox.scrollTop = logBox.scrollHeight;
}

eel.expose(pushLog);
function pushLog(message) {
  pushLocalLog(message);
  const fileMatch = String(message).match(/:\s(.+?)\s->/);
  if (fileMatch) $("currentFile").textContent = fileMatch[1].trim();
}

eel.expose(updateProgress);
function updateProgress(progress) {
  const done = progress.done || 0;
  const total = progress.total || 0;
  const percent = total ? Math.round((done / total) * 100) : 0;
  state.latestPercent = percent;
  setRing(percent);
  $("processedText").textContent = `${done.toLocaleString("ru-RU")} / ${total.toLocaleString("ru-RU")}`;
  $("compressedSize").textContent = progress.compressedText || "0 Б";
  $("savedStat").textContent = `${progress.savedText || "0 Б"} (${progress.savedPercent || 0}%)`;
  $("avgStat").textContent = `${progress.savedPercent || 0}%`;

  const elapsed = state.startedAt ? Math.floor((Date.now() - state.startedAt) / 1000) : 0;
  $("elapsedText").textContent = new Date(elapsed * 1000).toISOString().slice(11, 19);
  $("leftText").textContent = percent > 0 && percent < 100
    ? new Date(Math.floor((elapsed / percent) * (100 - percent)) * 1000).toISOString().slice(11, 19)
    : "00:00:00";
  $("speedStat").textContent = elapsed > 0 ? `${Math.round((done / elapsed) * 60)} файлов/мин` : "0 файлов/мин";
}

eel.expose(finishRun);
function finishRun(result) {
  state.running = false;
  startBtn.disabled = false;
  startBtn.querySelector("span:last-child").textContent = "Старт";
  if (result && result.ok) {
    $("compressedSize").textContent = result.afterText || "0 Б";
    $("savedStat").textContent = `${result.savedText || "0 Б"} (${result.percent || 0}%)`;
    $("avgStat").textContent = `${result.percent || 0}%`;
    setRing(100);
    pushLocalLog(`Готово: сжато ${result.savedText} | экономия ${result.percent}%`);
  }
  inspect();
}

quality.addEventListener("input", () => {
  qualityValue.value = quality.value;
  setRangeFill();
});

qualityValue.addEventListener("input", () => {
  const next = Math.max(1, Math.min(100, Number(qualityValue.value) || 1));
  quality.value = next;
  qualityValue.value = next;
  setRangeFill();
});

$("formatGrid").addEventListener("click", (event) => {
  const button = event.target.closest(".format");
  if (!button) return;
  document.querySelectorAll(".format").forEach((item) => item.classList.remove("active"));
  button.classList.add("active");
  state.format = button.dataset.format;
  if (state.format === "JPEG") quality.value = 85;
  if (state.format === "WEBP" || state.format === "AVIF") quality.value = 65;
  if (state.format === "PNG" || state.format === "BMP" || state.format === "TIFF") quality.value = 100;
  qualityValue.value = quality.value;
  setRangeFill();
});

$("chooseFilesBtn").addEventListener("click", async () => {
  const files = await eel.choose_files()();
  addPaths(files);
});

$("chooseFoldersBtn").addEventListener("click", async () => {
  const folders = await eel.choose_folders()();
  addPaths(folders);
});

$("clearBtn").addEventListener("click", () => {
  state.paths = [];
  renderPaths();
  inspect();
  logBox.innerHTML = `<span class="log-muted">[${nowStamp()}]</span> Очередь очищена.`;
  updateProgress({ done: 0, total: 0, savedText: "0 Б" });
  $("compressedSize").textContent = "0 Б";
  $("savedStat").textContent = "0 Б (0%)";
  $("avgStat").textContent = "0%";
  $("currentFile").textContent = "—";
});

$("clearLogBtn").addEventListener("click", () => {
  logBox.innerHTML = `<span class="log-muted">[${nowStamp()}]</span> Логи очищены.`;
});

$("resetBtn").addEventListener("click", () => {
  document.querySelector('[data-format="JPEG"]').click();
  resizeEnabled.checked = true;
  maxWidth.value = 1920;
  deleteOriginals.checked = false;
  outputDir.value = "";
});

$("openOutputBtn").addEventListener("click", async () => {
  if (outputDir.value && window.eel && eel.open_folder) {
    await eel.open_folder(outputDir.value)();
  } else if (window.eel && eel.open_output_folder) {
    await eel.open_output_folder(state.paths)();
  } else {
    pushLocalLog("Папка вывода появится рядом с исходниками: GlassSqueeze_out");
  }
});

$("chooseOutputBtn").addEventListener("click", async () => {
  const folder = await eel.choose_output_folder()();
  if (!folder) return;
  outputDir.value = folder;
  pushLocalLog(`Папка сохранения: ${folder}`);
});

startBtn.addEventListener("click", async () => {
  if (state.running) return;
  logBox.innerHTML = "";
  updateProgress({ done: 0, total: 0, savedText: "0 Б" });
  $("compressedSize").textContent = "0 Б";
  $("savedStat").textContent = "0 Б (0%)";
  $("currentFile").textContent = "—";
  state.running = true;
  state.startedAt = Date.now();
  startBtn.disabled = true;
  startBtn.querySelector("span:last-child").textContent = "Сжимаем";
  pushLocalLog(`Стартовый вес: ${state.initialSizeText}`);
  await eel.start_conversion(state.paths, options())();
});

["dragenter", "dragover"].forEach((eventName) => {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.add("drag-over");
  });
});

["dragleave", "drop"].forEach((eventName) => {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.remove("drag-over");
  });
});

dropZone.addEventListener("drop", (event) => {
  const files = Array.from(event.dataTransfer.files || []);
  const paths = files.map((file) => file.path || file.name).filter(Boolean);
  addPaths(paths);
  if (!paths.length) pushLocalLog("[!] Chromium не отдал путь файла. Используй кнопки добавления.");
});

document.documentElement.style.setProperty("--range-fill", "85%");
$("ringValue").style.strokeDasharray = String(circumference);
setRing(0);
setRangeFill();
renderPaths();
inspect();
refreshSystemStats();
setInterval(refreshSystemStats, 500);
