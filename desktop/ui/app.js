import {
  HOUR_HEIGHT,
  icon,
  button,
  small,
  escape as esc,
  renderPool,
  renderToday,
  renderAxis,
  hh,
  fmt,
  waiting,
} from "./view.js";
import {
  day,
  uid,
  find,
  today,
  collect,
  addTask,
  assign,
  carry,
  toggle,
  toggleStar,
  minutes,
  suggestSlots,
  schedule,
  unschedule,
  remove,
  resolve,
  requireThat,
  parseStep,
} from "./model.js";
import { initTimelineDrag } from "./drag.js";
import { convert, summary } from "./transfer.js";
import {
  invoke as rawInvoke,
  read as rawRead,
  write as rawWrite,
  message,
} from "./bridge.js";
const markReloadable = (e) => {
  if (e === "CONFLICT" || e === "DATE_CHANGED") return e;
  if (e && typeof e === "object") {
    e.reloadable = true;
    return e;
  }
  const err = Error(String(e));
  err.reloadable = true;
  return err;
};
const invoke = (name, args) =>
  rawInvoke(name, args).catch((e) => {
    throw markReloadable(e);
  });
const read = () =>
  rawRead().catch((e) => {
    throw markReloadable(e);
  });
const write = (expected, data, restore = false, date = day()) =>
  rawWrite(expected, data, restore, date).catch((e) => {
    throw markReloadable(e);
  });
const $ = (s) => document.querySelector(s);
const dialog = $("dialog"),
  editor = $("#editor");
let s,
  rev,
  date,
  submit,
  prompt,
  busy = false,
  toastTimer,
  backupList = [],
  currentDialog = null,
  currentItemId = null,
  highlightBlockId = null,
  lastNowMinute = -1;
const main = $("main");
const collapsed = new Set();
const status = (msg = "") => {
  clearTimeout(toastTimer);
  $("#toast").textContent = msg;
  toastTimer = setTimeout(() => ($("#toast").textContent = ""), 3300);
};
let errorSequence = 0;
let dialogDirty = false;
function error(e) {
  errorSequence++;
  status();
  const msg = message(e);
  const reloadable =
    e === "CONFLICT" ||
    e === "DATE_CHANGED" ||
    Boolean(e?.reloadable) ||
    /请刷新/.test(msg);
  const html = esc(msg) + (reloadable ? button("reload", "刷新") : "");
  if (dialog.open) $("#error").innerHTML = html;
  else $("#alert").innerHTML = html;
}
function guard(fn) {
  return async (e) => {
    try {
      await fn(e);
    } catch (e) {
      error(e);
    }
  };
}
function render() {
  const now = new Date();
  lastNowMinute = now.getHours() * 60 + now.getMinutes();
  date = day(now);
  const items = today(s, date);
  const drafts = [...document.querySelectorAll("main form input")].map((x) => [
    x.getAttribute("aria-label"),
    x.value,
  ]);
  const active = document.activeElement;
  const activeLabel = active?.matches("main input")
    ? active.getAttribute("aria-label")
    : null;
  const activeAct = active?.dataset?.act,
    activeId = active?.dataset?.id,
    scope = active?.closest(".focus,#axis,#pool,#today,#tabs");
  $("#date").textContent = now.toLocaleDateString("zh-CN", {
    month: "long",
    day: "numeric",
    weekday: "short",
  });
  $("#tools").innerHTML =
    button("history", "历史", "", "", "history") +
    button("review", "复盘", "", "", "review") +
    button("data", "备份", "", "", "database");
  $("#plus").innerHTML = icon("plus");
  $("kbd").textContent = navigator.platform.startsWith("Mac")
    ? "⌘ K"
    : "Ctrl K";
  const fresh = s.inbox.filter((i) => i.fresh).length;
  $("#tabs").innerHTML = [
    ["today", "今日", "sun"],
    ["pool", "收集与任务", "inbox"],
    ["axis", "时间轴", "clock"],
  ]
    .map(([id, title, sym]) => {
      const b = button(
        "tab",
        title,
        id,
        main.dataset.tab === id ? "primary" : "",
        sym,
      );
      return id === "pool" && fresh
        ? b.replace(
            "</button>",
            '<span class="badge">' + fresh + "</span></button>",
          )
        : b;
    })
    .join("");
  $("#pool").innerHTML = renderPool(s, date);
  $("#today").innerHTML = renderToday(items, s, date, prompt);
  $("#axis").innerHTML = renderAxis(items, s, now);
  for (const x of document.querySelectorAll("main details")) {
    x.open = !collapsed.has(x.id);
    x.ontoggle = guard(() => {
      if (!x.isConnected) return;
      if (!x.open) {
        collapsed.add(x.id);
        return;
      }
      if (
        collapsed.delete(x.id) &&
        x.id === "inbox" &&
        s.inbox.some((i) => i.fresh)
      )
        return action("seen");
    });
  }
  for (const [label, value] of drafts) {
    const field = main.querySelector('[aria-label="' + label + '"]');
    if (field && value) field.value = value;
  }
  if (activeLabel)
    main
      .querySelector('[aria-label="' + activeLabel + '"]')
      ?.focus({ preventScroll: true });
  if (scope && activeAct) {
    const root = scope.classList.contains("focus") ? $(".focus") : scope;
    const match = [...root.querySelectorAll("button")].find(
      (b) => b.dataset.act === activeAct && b.dataset.id === activeId,
    );
    match?.focus({ preventScroll: true });
  }
}
function focusScheduledBlock(id) {
  const el = document.querySelector(
    `#axis .block[data-id="${CSS.escape(id)}"]`,
  );
  if (!el) return;
  if (el.offsetParent !== null) {
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  el.classList.remove("just-scheduled");
  void el.offsetWidth;
  el.classList.add("just-scheduled");
  setTimeout(() => el.classList.remove("just-scheduled"), 1250);
}
async function refresh(force = false) {
  if (busy || (!force && dialog.open)) return;
  const snapshot = await read();
  if (snapshot.rev < rev) return;
  if (
    busy ||
    (!force && (dialog.open || (snapshot.rev <= rev && date === day())))
  )
    return;
  if (force) {
    dialog.close();
    $("#alert").textContent = "";
  }
  if (date !== day()) {
    prompt = null;
    $("#today").scrollTop = 0;
    status();
  }
  s = snapshot.data;
  rev = snapshot.rev;
  render();
}
async function change(edit, notice = "", restore = false, keepDialog = false) {
  if (busy) return;
  if (day() !== date) throw "DATE_CHANGED";
  const sequence = errorSequence;
  status();
  const next = restore ? {} : structuredClone(s);
  const after = edit(next);
  busy = true;
  try {
    const result = await write(rev, next, restore, date);
    rev = result;
    s = next;
    if (!keepDialog && dialog.open) dialog.close();
    if (sequence === errorSequence) $("#alert").textContent = "";
    prompt = null;
    if (typeof after === "function") after();
    render();
    if (highlightBlockId) {
      const targetId = highlightBlockId;
      highlightBlockId = null;
      focusScheduledBlock(targetId);
    }
    if (prompt) $("#next input")?.focus();
    if (sequence === errorSequence) status(notice);
  } finally {
    busy = false;
  }
}
const field = (label, name, value = "", attrs = "") =>
  `<label>${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const mins = (label, name, value = "", required = false) =>
  field(
    label,
    name,
    value,
    `type="number" min="1" max="1440" ${required ? "required" : ""}`,
  );
const area = (label, name, value = "", rows = 3) =>
  `<label>${label}<textarea name="${name}" rows="${rows}">${esc(value)}</textarea></label>`;
function modal(title, html, fn, ok = "保存", opts = {}) {
  status();
  dialogDirty = false;
  submit = fn;
  currentDialog = opts.kind || null;
  currentItemId = opts.itemId || null;
  dialog.className = opts.cls || "";
  editor.innerHTML = `<h2>${esc(title)}<span class="push"></span>${small("close", "", "close", "关闭")}</h2>${html}<div id="error" role="alert"></div>${fn ? `<div class="bar dialog-actions">${opts.leftAction ? `<span class="dialog-left">${opts.leftAction}</span>` : ""}${button("close", "取消")}<button class="primary">${ok}</button></div>` : ""}`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  if (!opts.skipAutoFocus) {
    editor
      .querySelector("input:not([type=file]),textarea")
      ?.focus({ preventScroll: true });
  }
}
editor.addEventListener("input", () => {
  dialogDirty = true;
  const errEl = $("#error");
  if (errEl && errEl.innerHTML) errEl.innerHTML = "";
});
editor.onsubmit = guard(async (e) => {
  e.preventDefault();
  const form = Object.fromEntries(new FormData(editor));
  for (const k in form) form[k] = form[k].trim();
  if (submit && !busy) await submit(form);
});
const get = (list, id) => {
  const i = find(list, id);
  requireThat(i, "条目已变化，请刷新");
  return i;
};
function applyItemForm(n, id, f) {
  requireThat(f.title, "请填入内容");
  const est = f.est ? Number(f.est) : null;
  requireThat(
    est == null || (Number.isInteger(est) && est >= 1 && est <= 1440),
    "预计分钟应在 1 至 1440 之间",
  );
  const actual = f.actual ? Number(f.actual) : null;
  requireThat(
    actual == null ||
      (Number.isInteger(actual) && actual >= 1 && actual <= 1440),
    "实际耗时应在 1 至 1440 之间",
  );
  const x = get(n.items, id);
  Object.assign(x, {
    title: f.title,
    est,
    actual,
    next: f.next,
  });
  const t = find(n.tasks, x.task);
  if (t) {
    if (x.step)
      Object.assign(get(t.steps, x.step), { text: x.title, est: x.est });
    else Object.assign(t, { title: x.title, est: x.est });
  }
}
function itemDialog(i) {
  const scheduledInfo =
    i.start != null
      ? `<p class="item-schedule-meta">已排时段：<span class="range">${hh(i.start)}–${hh(i.start + i.len)}</span>（${fmt(i.len)}）</p>`
      : "";
  modal(
    i.extra ? "计划外完成" : "今日行动",
    field("内容", "title", i.title, "required") +
      (i.parent ? "<p>" + esc(i.parent) + "</p>" : "") +
      scheduledInfo +
      (!i.step && !i.extra ? field("下一步（选填）", "next", i.next) : "") +
      (!i.extra ? mins("预计分钟（选填）", "est", i.est) : "") +
      (i.done ? mins("实际耗时 · 分钟（选填）", "actual", i.actual) : "") +
      `<div class="bar">${!i.done && i.date === date ? button("schedule", i.start != null ? "修改排期" : "安排时间", i.id, "light", "clock") : ""}${!i.done ? button("back", "退回任务池", i.id) : ""}${!i.done || i.extra ? button("remove", "移除", i.id, "danger") : ""}</div>`,
    (f) => change((n) => applyItemForm(n, i.id, f)),
    "保存",
    { kind: "item", itemId: i.id },
  );
}
const DURATION_PRESETS = [
  [15, "15分"],
  [30, "30分"],
  [45, "45分"],
  [60, "1小时"],
  [90, "1.5小时"],
  [120, "2小时"],
];
function parseHHMM(v) {
  if (!/^\d{2}:\d{2}$/.test(v || "")) return null;
  const [h, m] = v.split(":").map(Number);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}
function scheduleDialog(i, opts = {}) {
  const now = new Date();
  const isEditing = Boolean(i && i.start != null);
  const unscheduledPool = !i
    ? today(s, date).filter((x) => !x.done && x.start == null)
    : [];
  const createNewMode = !i && unscheduledPool.length === 0;
  let selectedId = i
    ? i.id
    : unscheduledPool.length === 1
      ? unscheduledPool[0].id
      : null;
  const selectedItem = () => (selectedId ? find(s.items, selectedId) : null);
  const initItem = selectedItem();
  const initLen = Math.max(15, initItem?.len || initItem?.est || 30);
  const initSlots = suggestSlots(s, initLen, now, 3, selectedId);
  const initStartMin =
    opts.start != null
      ? opts.start
      : initItem?.start != null
        ? initItem.start
        : (initSlots[0] ?? null);
  const initStartVal = initStartMin != null ? hh(initStartMin) : "";

  const targetHtml = i
    ? `<div class="sched-target">${i.star ? `<span class="gold">${icon("star")}</span>` : ""}<div class="sched-target-text"><b>${esc(i.title)}</b>${i.parent ? `<small>${esc(i.parent)}</small>` : ""}</div></div>`
    : createNewMode
      ? field(
          "新建今日待办",
          "newTitle",
          "",
          'placeholder="新建今日待办并排入此时段…" required autocomplete="off"',
        )
      : `<div class="sched-section"><span class="sched-label">选择待办</span><div class="pick-list" role="listbox" aria-label="选择待办">${unscheduledPool
          .map(
            (x) =>
              `<button type="button" class="pick-item ${x.id === selectedId ? "selected" : ""}" data-pick-id="${esc(x.id)}" role="option" aria-selected="${x.id === selectedId}"><span class="pick-item-main">${x.star ? `<span class="gold">${icon("star")}</span>` : ""}<span class="pick-item-title"><b>${esc(x.title)}</b>${x.parent ? `<small>${esc(x.parent)}</small>` : ""}</span></span>${x.est ? `<span class="pick-item-est">${fmt(x.est)}</span>` : ""}</button>`,
          )
          .join("")}</div></div>`;

  const bodyHtml = `${targetHtml}
<div class="sched-section"><span class="sched-label">推荐空闲</span><div class="chip-row" id="sched-slots"></div></div>
<div class="sched-row">
  ${field("开始时间", "start", initStartVal, 'type="time" required')}
  ${field("时长（分钟）", "len", initLen, 'type="number" min="15" max="1440" step="5" required')}
</div>
<div class="sched-preview" id="sched-preview"></div>
<div class="sched-section"><span class="sched-label">常用时长</span><div class="chip-row" id="sched-durs">${DURATION_PRESETS.map(([m, label]) => `<button type="button" class="chip ${m === initLen ? "active" : ""}" data-dur="${m}">${label}</button>`).join("")}</div></div>`;

  modal(
    isEditing ? "修改排期" : "安排时间",
    bodyHtml,
    (f) => {
      const startMin = parseHHMM(f.start);
      requireThat(startMin != null, "请选择有效的开始时间。");
      const lenVal = Number(f.len);
      if (createNewMode) {
        requireThat(f.newTitle, "请填写待办内容");
        return change((n) => {
          const newId = collect(n, f.newTitle, true);
          schedule(n, get(n.items, newId), startMin, lenVal);
          return () => {
            highlightBlockId = newId;
          };
        }, "时间已安排");
      }
      requireThat(selectedId, "请先选择一条待办");
      const targetId = selectedId;
      return change((n) => {
        schedule(n, get(n.items, targetId), startMin, lenVal);
        return () => {
          highlightBlockId = targetId;
        };
      }, "时间已安排");
    },
    "确认排期",
    {
      cls: "schedule-modal",
      kind: "schedule",
      itemId: i?.id || null,
      leftAction: isEditing
        ? button("unschedule", "取消排期", i.id, "light")
        : "",
      skipAutoFocus: !createNewMode,
    },
  );

  const startInput = editor.elements.namedItem("start");
  const lenInput = editor.elements.namedItem("len");
  const slotsBox = editor.querySelector("#sched-slots");
  const previewBox = editor.querySelector("#sched-preview");
  const dursBox = editor.querySelector("#sched-durs");
  const pickList = editor.querySelector(".pick-list");

  function syncUI() {
    const curStart = parseHHMM(startInput.value);
    const rawLen = Number(lenInput.value);
    const curLen = Number.isInteger(rawLen) && rawLen >= 15 ? rawLen : null;
    const slotLen = curLen || 30;
    const slots = suggestSlots(s, slotLen, new Date(), 3, selectedId);

    if (slots.length) {
      slotsBox.innerHTML = slots
        .map(
          (m) =>
            `<button type="button" class="chip ${curStart === m ? "active" : ""}" data-slot="${m}">${hh(m)}–${hh(m + slotLen)}</button>`,
        )
        .join("");
    } else {
      slotsBox.innerHTML =
        '<span class="sched-empty-slots">今日剩余空闲不足，可手动改选或补排</span>';
    }

    for (const btn of dursBox.querySelectorAll("[data-dur]")) {
      btn.classList.toggle("active", Number(btn.dataset.dur) === rawLen);
    }

    if (curStart == null || !curLen) {
      previewBox.className = "sched-preview";
      previewBox.textContent = "预计时段：请选择开始时间与时长";
    } else if (curStart + curLen > 1440) {
      previewBox.className = "sched-preview warn";
      previewBox.textContent = "预计时段：超出当天 24:00";
    } else {
      const curNowMin = Math.floor(minutes(new Date()));
      const isPast = curStart < curNowMin;
      previewBox.className = "sched-preview";
      previewBox.innerHTML = `<span>预计时段：${hh(curStart)} — ${hh(curStart + curLen)}（${fmt(curLen)}）</span>${isPast ? '<span class="past-tag">补排过去时段</span>' : ""}`;
    }
  }

  syncUI();

  startInput.addEventListener("input", syncUI);
  lenInput.addEventListener("input", syncUI);
  slotsBox.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-slot]");
    if (!btn) return;
    startInput.value = hh(Number(btn.dataset.slot));
    dialogDirty = true;
    const errEl = $("#error");
    if (errEl) errEl.innerHTML = "";
    syncUI();
  });
  dursBox.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-dur]");
    if (!btn) return;
    lenInput.value = btn.dataset.dur;
    dialogDirty = true;
    const errEl = $("#error");
    if (errEl) errEl.innerHTML = "";
    syncUI();
  });
  if (pickList) {
    pickList.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-pick-id]");
      if (!btn) return;
      selectedId = btn.dataset.pickId;
      for (const el of pickList.querySelectorAll("[data-pick-id]")) {
        const active = el.dataset.pickId === selectedId;
        el.classList.toggle("selected", active);
        el.setAttribute("aria-selected", String(active));
      }
      const chosen = find(s.items, selectedId);
      lenInput.value = String(Math.max(15, chosen?.est || 30));
      const errEl = $("#error");
      if (errEl) errEl.innerHTML = "";
      syncUI();
    });
  }
}
function showPreview(data, legacy = false, local = false) {
  modal(
    local ? "恢复预览" : "导入预览",
    `<h3>${legacy ? "旧版 v2.5" : "ClamDay 3.0"}</h3><p>${summary(data)}</p>
<h3>本机当前</h3><p>${summary(s)}</p>
<p class="note">确认后将替换当前全部数据。恢复前会自动备份当前数据，可在「备份」中找回。${legacy ? "旧版时长仅作历史参考，不计为实耗。" : ""}</p>`,
    () => change((n) => Object.assign(n, data), "已恢复并保护原数据", true),
    "确认替换",
  );
}
async function dataDialog() {
  backupList = await invoke("backups");
  modal(
    "本机数据与备份",
    `<p>${summary(s)}</p><div class="bar">${button("import", "导入 JSON", "", "primary")}${button("export", "导出 JSON", "", "light")}</div>
<h3>自动备份 · 有改动的日子保留最近 7 份</h3>
${backupList.map((b, index) => `<article><div class="title">${b.kind === "daily" ? "每日备份" : "替换前保护"}<small>${esc(new Date(b.stamp).toLocaleString("zh-CN"))}</small></div>${button("preview", "预览恢复", index, "light")}</article>`).join("") || "<p>首次保存后，备份会出现在这里。</p>"}
<small>数据仅保存在本机，建议定期导出到其他位置。</small>`,
  );
}
$("#import").onchange = guard(async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  e.target.value = "";
  let source;
  try {
    source = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
  } catch {
    throw Error("无法解析 JSON，请检查备份文件。");
  }
  showPreview(convert(source), !source.version);
});
function report(d) {
  const records = s.items.filter((i) => i.date === d);
  const lines = [
    "# " + d + " 工作日报",
    "",
    "## 已完成",
    ...records
      .filter((i) => i.done)
      .map(
        (i) =>
          "- " +
          i.title +
          (i.parent ? " · " + i.parent : "") +
          (i.extra ? "（计划外）" : "") +
          (i.actual ? " · 实耗 " + fmt(i.actual) : ""),
      ),
  ];
  for (const h of s.history.filter((h) => h.date === d)) {
    lines.push(
      ...h.doneList.map(
        (x) =>
          "- " +
          x.text +
          (x.duration ? " · 旧版记录 " + fmt(Math.round(x.duration * 60)) : ""),
      ),
      "",
      "## 旧版焦点",
      ...(h.focus || []).map((x) => (x.done ? "- [x] " : "- [ ] ") + x.text),
      "",
      "## 旧版已完成时间块",
      ...(h.timelineDone || []).map((x) => "- " + x.title),
    );
  }
  lines.push(
    "",
    "## 核心焦点",
    ...records
      .filter((i) => i.star)
      .map((i) => (i.done ? "- [x] " : "- [ ] ") + i.title),
  );
  if (d === date)
    lines.push(
      "",
      "## 尚未完成",
      ...records.filter((i) => !i.done).map((i) => "- " + i.title),
      "",
      "## 等待跟进",
      ...waiting(s).map(
        (i) => "- " + i.text + (i.owner ? " · " + i.owner : ""),
      ),
    );
  return lines.join("\n");
}
function review(d) {
  modal(
    d === date ? "今日复盘" : "历史 · " + d,
    area("Markdown 日报", "report", report(d), 14) +
      button("copy", "复制日报", "", "light") +
      (d === date
        ? "<p>未完成项将留在往日待整理中，明天自行挑选，不自动排期。</p>"
        : button("history", "返回历史")),
  );
  editor.querySelector("textarea").readOnly = true;
}

function taskDialog(t, multi = t?.multi) {
  const p = t?.plan || {},
    who = p.stakeholders || {};
  const active = t && s.items.some((i) => i.task === t.id && !i.step);
  const steps = t?.steps || [];
  modal(
    t ? "梳理与拆解" : multi ? "新建跨天事项" : "新建单日任务",
    field("事项名称", "title", t?.title, "required") +
      `<div class="bar">${mins("预计分钟", "est", t?.est)}${field("目标日期", "deadline", t?.deadline, 'type="date"')}</div>
<details><summary>事前梳理 · 目标、协作与风险</summary>
${area("目标与完成标准", "dod", p.dod)}${area("边界", "boundary", p.boundary)}
<div class="bar">${field("拍板人", "a", who.a)}${field("协作人", "c", who.c)}${field("知会人", "i", who.i)}</div>
${area("前置资源（每行一项，负责人写在 @ 后）", "resources", (p.resources || []).map((r) => r.name + (r.owner ? " @" + r.owner : "")).join("\n"))}
${area("风险", "risk", p.risk)}${area("预案", "mitigation", p.mitigation)}
<label><input type="checkbox" name="sync"> 将未就绪资源、预案加入步骤</label></details>
<h3>行动步骤</h3>
${steps
  .map((step, k) => {
    const linked = s.items.find((i) => i.step === step.id);
    return `<article><div class="title">${esc(step.text)}<small>${[fmt(step.est), step.done ? "已完成" : step.waiting ? "等待中" : linked ? (linked.date === date ? "已入今日" : "往日未完") : ""].filter(Boolean).join(" · ")}</small></div>
${!step.done && (!linked || linked.date < date) && !step.waiting ? button("assign", "入今日", step.id, "light") : ""}
${!step.done ? small("step", step.id, "more", "编辑步骤") : ""}</article>`;
  })
  .join("")}
${
  active
    ? "<small>如需拆解，请先将今日行动退回任务池。</small>"
    : area("追加步骤 · 每行一步，可在末尾写 30m 或 1.5h", "lines") +
      '<div class="bar">' +
      ["最小启动", "三步迭代", "标准交付", "倒推里程碑"]
        .map((v, k) => button("template", v, k, "light"))
        .join("") +
      "</div>"
}
<div class="bar">${t ? button("deleteTask", "删除事项", t.id, "danger") : ""}${steps.length && steps.every((x) => x.done) ? button("finish", "确认完结", t.id, "light") : ""}</div>`,
    (f) =>
      change((n) => {
        requireThat(f.title, "请填写事项名称");
        const task = t ? get(n.tasks, t.id) : addTask(n, f.title, multi);
        const remaining = [...(p.resources || [])];
        const resources = f.resources
          .split("\n")
          .filter((x) => x.trim())
          .map((line) => {
            const [name, ...owner] = line.split(/\s+@/);
            const index = remaining.findIndex((r) => r.name === name.trim());
            const old = index < 0 ? null : remaining.splice(index, 1)[0];
            return {
              id: old?.id || uid(),
              name: name.trim(),
              owner: owner.join("@"),
              ready: old?.ready || false,
            };
          });
        const plan = {
          dod: f.dod,
          boundary: f.boundary,
          risk: f.risk,
          mitigation: f.mitigation,
          stakeholders: { a: f.a, c: f.c, i: f.i },
          resources,
        };
        Object.assign(task, {
          title: f.title,
          est: +f.est || null,
          deadline: f.deadline,
          plan,
        });
        if (!active) {
          if (f.sync) {
            for (const raw of [
              ...resources
                .filter((r) => !r.ready)
                .map((r) => "获取：" + r.name),
              f.mitigation,
            ]) {
              if (raw && !task.steps.some((x) => x.text === raw))
                task.steps.push({ id: uid(), text: raw });
            }
          }
          task.steps.push(
            ...f.lines
              .split("\n")
              .filter((x) => x.trim())
              .map(parseStep),
          );
        }
        for (const i of n.items.filter((i) => i.task === task.id && !i.done)) {
          if (i.step) i.parent = f.title;
          else {
            i.title = f.title;
            i.est = task.est;
          }
        }
      }),
    "保存事项",
  );
}
function taskFor(id) {
  return s.tasks.find((t) => find(t.steps, id));
}
function stepDialog(id) {
  const task = taskFor(id),
    step = get(task.steps, id),
    linked = s.items.some((i) => i.step === id);
  modal(
    "编辑步骤",
    field("行动", "text", step.text, "required") +
      mins("预计分钟", "est", step.est) +
      field("负责人", "owner", step.owner) +
      mins("顺序", "position", task.steps.indexOf(step) + 1, true) +
      (linked
        ? "<p>已加入待办，退回任务池后可设为等待或删除。</p>"
        : `<label><input type="checkbox" name="waiting" ${step.waiting ? "checked" : ""}> 等待对方</label>${button("delStep", "删除步骤", id, "danger")}`),
    (f) =>
      change((n) => {
        requireThat(f.text, "请输入行动");
        const list = get(n.tasks, task.id).steps,
          x = get(list, id);
        Object.assign(x, {
          text: f.text,
          owner: f.owner,
          est: +f.est || null,
          waiting: !!f.waiting,
        });
        list.splice(list.indexOf(x), 1);
        list.splice(+f.position - 1, 0, x);
        const i = n.items.find((i) => i.step === id);
        if (i) {
          i.title = x.text;
          i.est = x.est;
        }
      }),
  );
}
function confirmAction(title, body, edit) {
  modal(title, "<p>" + esc(body) + "</p>", () => change(edit), "确认");
}
function add(id, step) {
  return change((n) => {
    const t = get(n.tasks, id);
    assign(n, t, find(t.steps, step));
    return () => (main.dataset.tab = "today");
  }, "已加入今日，未排时");
}
function sortDialog(i) {
  modal(
    "整理收集",
    field("内容", "text", i.text, "required") +
      `<div class="bar">${button("take", "加入今日", i.id, "light")}${button("single", "转单日", i.id)}${button("multi", "转跨天", i.id)}${button("discard", "删除", i.id, "danger")}</div>`,
    (f) =>
      change((n) => {
        requireThat(f.text, "内容不能为空");
        Object.assign(get(n.inbox, i.id), { text: f.text, fresh: false });
      }),
  );
}
async function action(a, id, el) {
  if (a === "reload") return refresh(true);
  if (a === "close") return dialog.close();
  if (!s || busy) return;
  if (
    dialogDirty &&
    dialog.open &&
    [
      "step",
      "assign",
      "deleteTask",
      "delStep",
      "finish",
      "back",
      "remove",
    ].includes(a)
  ) {
    throw Error("有未保存的编辑，请先保存或取消。");
  }
  const item = () => get(s.items, id);
  const editItem = (fn, msg) => change((n) => fn(n, get(n.items, id)), msg);
  switch (a) {
    case "tab":
      main.dataset.tab = id;
      if (id === "pool" && s.inbox.some((i) => i.fresh)) {
        collapsed.delete("inbox");
        return action("seen");
      }
      render();
      break;
    case "seen":
      return change((n) => n.inbox.forEach((i) => (i.fresh = false)));
    case "sort":
      return sortDialog(get(s.inbox, id));
    case "discard":
      return confirmAction("删除收集", get(s.inbox, id).text, (n) => {
        n.inbox = n.inbox.filter((x) => x.id !== id);
      });
    case "take":
    case "single":
    case "multi": {
      const text = dialog.open
        ? editor.elements.namedItem("text").value.trim()
        : get(s.inbox, id).text;
      return change(
        (n) => {
          requireThat(text, "内容不能为空");
          n.inbox = n.inbox.filter((x) => x.id !== id);
          if (a === "take") collect(n, text, true);
          else addTask(n, text, a === "multi");
          return () => (main.dataset.tab = a === "take" ? "today" : "pool");
        },
        a === "take" ? "已加入今日，未排时" : "已移至任务池",
      );
    }
    case "item":
      return itemDialog(item());
    case "schedule":
      if (dialog.open && currentDialog === "item" && currentItemId === id) {
        if (dialogDirty) {
          const form = Object.fromEntries(new FormData(editor));
          for (const k in form) form[k] = form[k].trim();
          await change((n) => applyItemForm(n, id, form), "", false, true);
        }
      }
      return scheduleDialog(item());
    case "unschedule":
      return editItem((_, i) => unschedule(i), "已取消排期");
    case "check":
      return editItem((n, i) => toggle(n, i));
    case "star": {
      if (!item().star && today(s).filter((x) => x.star).length >= 3)
        return status("今日焦点已满 3 项，可先取消一项再添加");
      return editItem((n, i) => {
        if (toggleStar(n, i)) return () => (prompt = id);
      });
    }
    case "skip":
      prompt = null;
      render();
      $(".focus .gold")?.focus();
      break;
    case "remove":
      return confirmAction("移除记录", item().title, (n) =>
        remove(n, get(n.items, id)),
      );
    case "back":
      return editItem((n, i) => remove(n, i, true), "已退回任务池");
    case "carry":
      return editItem((_, i) => carry(i));
    case "later":
      el.closest(".leftover").hidden = true;
      break;
    case "all":
      return change((n) =>
        n.items.filter((i) => i.date < date && !i.done).forEach(carry),
      );
    case "resolve":
      return change((n) => resolve(n, id));
    case "pick":
      return scheduleDialog(null);
    case "capacity":
      return modal(
        "每日建议容量",
        mins("分钟", "capacity", s.capacity, true),
        (f) =>
          change((n) => {
            n.capacity = +f.capacity;
          }),
      );
    case "new":
      return taskDialog(null, id === "multi");
    case "task":
      return taskDialog(get(s.tasks, id));
    case "choose": {
      const t = get(s.tasks, id),
        step = t.steps.find((x) => !x.done && !x.waiting);
      if (!step && (t.multi || t.steps.length)) return taskDialog(t);
      return add(id, step?.id);
    }
    case "assign":
      return add(taskFor(id).id, id);
    case "step":
      return stepDialog(id);
    case "template": {
      const template = [
        "准备材料\n做第一个小动作 15m",
        "做出初稿\n收集反馈\n调整并交付",
        "确认目标\n梳理资源\n执行\n复核\n交付",
        "明确交付日\n倒推关键节点\n确认今天的动作",
      ][id];
      const input = editor.elements.namedItem("lines");
      input.value += (input.value ? "\n" : "") + template;
      dialogDirty = true;
      input.focus();
      break;
    }
    case "delStep":
      return confirmAction("删除步骤", get(taskFor(id).steps, id).text, (n) => {
        const t = get(n.tasks, taskFor(id).id);
        t.steps = t.steps.filter((x) => x.id !== id);
      });
    case "finish":
      return confirmAction("完结事项", get(s.tasks, id).title, (n) => {
        get(n.tasks, id).closed = true;
      });
    case "deleteTask":
      return confirmAction(
        "删除事项及步骤",
        "已完成记录保留。请先将未完成的关联待办退回任务池。",
        (n) => {
          for (const i of n.items.filter((i) => i.task === id)) {
            requireThat(i.done, "请先退回未完成待办");
            delete i.task;
            delete i.step;
          }
          n.tasks = n.tasks.filter((t) => t.id !== id);
        },
      );
    case "history": {
      const days = new Set([
        ...s.items.filter((i) => i.date !== date && i.done).map((i) => i.date),
        ...s.history.map((h) => h.date),
      ]);
      return modal(
        "完成历史",
        [...days]
          .sort()
          .reverse()
          .map(
            (d) =>
              "<article>" +
              button("report", d, d, "title", "history") +
              "</article>",
          )
          .join("") || "<p>过往的完成记录会保存在这里。</p>",
      );
    }
    case "review":
      return review(date);
    case "report":
      return review(id);
    case "copy": {
      const text = editor.querySelector("textarea");
      text.select();
      try {
        await navigator.clipboard.writeText(text.value);
      } catch {
        if (!document.execCommand("copy"))
          throw Error("已选中日报，请手动复制");
      }
      el.textContent = "已复制";
      break;
    }
    case "data":
      return dataDialog();
    case "export":
      if (await invoke("export_json")) {
        dialog.close();
        status("已导出 JSON");
      }
      break;
    case "import":
      $("#import").click();
      break;
    case "preview":
      return showPreview(
        convert(await invoke("preview", backupList[id])),
        false,
        true,
      );
  }
}
const dragCtrl = initTimelineDrag({
  getState: () => s,
  getDate: () => date,
  isBusy: () => busy,
  isDialogOpen: () => dialog.open,
  onSchedule: (id, start, len) =>
    guard(() =>
      change((n) => {
        schedule(n, get(n.items, id), start, len);
        return () => {
          highlightBlockId = id;
        };
      }, "时间已安排"),
    )(),
  onToast: (msg) => status(msg),
});
document.addEventListener(
  "click",
  guard((e) => {
    const el = e.target.closest("[data-act]");
    if (el) {
      e.preventDefault();
      return action(el.dataset.act, el.dataset.id, el);
    }
    const track = e.target.closest("#axis .axis-track");
    if (
      track &&
      !e.target.closest(".block, button") &&
      !dragCtrl.isClickSuppressed() &&
      s &&
      !busy &&
      !dialog.open
    ) {
      const rect = track.getBoundingClientRect();
      const first = Number(track.dataset.first);
      const last = Number(track.dataset.last);
      const relY = Math.max(0, Math.min(rect.height - 1, e.clientY - rect.top));
      const rawMin = first * 60 + (relY / HOUR_HEIGHT) * 60;
      const snapped = Math.max(
        0,
        Math.min(1425, Math.min(last * 60 - 15, Math.round(rawMin / 15) * 15)),
      );
      scheduleDialog(null, { start: snapped });
    }
  }),
);
$("#quick").onsubmit = guard(async (e) => {
  e.preventDefault();
  const direct = e.submitter?.value === "today";
  const input = $("#entry");
  const text = input.value;
  await change(
    (n) => {
      collect(n, text, direct, !direct);
      return () => {
        if (input.value === text) input.value = "";
        if (direct) main.dataset.tab = "today";
      };
    },
    direct ? "已加入今日，未排时" : "已收入收集箱",
  );
  input.focus();
});
main.onsubmit = guard((e) => {
  e.preventDefault();
  if (e.target.id === "next")
    return change((n) => {
      get(n.items, prompt).next = $("#next input").value.trim();
    });
  const f = Object.fromEntries(new FormData(e.target));
  return change((n) => {
    requireThat(f.title.trim(), "请输入完成内容");
    n.items.unshift({
      id: uid(),
      title: f.title.trim(),
      date,
      done: true,
      time: hh(new Date().getHours() * 60 + new Date().getMinutes()),
      actual: +f.actual || null,
      extra: true,
    });
    return () => e.target.reset();
  }, "已补记完成");
});
document.addEventListener("keydown", (e) => {
  if (e.isComposing || dialog.open) return;
  if (e.key === "Escape" && prompt) {
    action("skip");
    return;
  }
  if (e.key === "Enter" && e.shiftKey && e.target === $("#entry")) {
    e.preventDefault();
    $("#quick").requestSubmit($("#quick .primary"));
    return;
  }
  if (
    ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") ||
    (e.key === "/" && !e.target.matches("input,textarea"))
  ) {
    e.preventDefault();
    $("#entry").focus();
  }
});
dialog.addEventListener(
  "close",
  guard(() => {
    currentDialog = null;
    currentItemId = null;
    dialog.className = "";
    return refresh();
  }),
);
window.addEventListener(
  "focus",
  guard(() => refresh()),
);
setInterval(
  guard(() => {
    if (!document.hidden && s) {
      if (day() !== date) return refresh();
      const now = new Date();
      const m = now.getHours() * 60 + now.getMinutes();
      if (
        m !== lastNowMinute &&
        !busy &&
        !dialog.open &&
        !dragCtrl.isActive()
      ) {
        lastNowMinute = m;
        const track = document.querySelector("#axis .axis-track");
        if (track) {
          const first = Number(track.dataset.first);
          const last = Number(track.dataset.last);
          const nowMin = minutes(now);
          const totalH = (last - first) * HOUR_HEIGHT;
          const pastH =
            nowMin <= first * 60
              ? 0
              : nowMin >= last * 60
                ? totalH
                : Math.round(((nowMin - first * 60) / 60) * HOUR_HEIGHT * 100) /
                  100;
          const pastEl = track.querySelector(".axis-past");
          if (pastEl) pastEl.style.height = pastH + "px";
          const lineEl = track.querySelector(".now-line");
          if (lineEl && nowMin >= first * 60 && nowMin <= last * 60) {
            lineEl.style.top = pastH + "px";
          }
        }
      }
    }
  }),
  5000,
);
await guard(async () => {
  await refresh(true);
  if (!(await invoke("shortcut_ready")))
    error("系统快捷键注册失败，请从托盘打开速记。");
})();
