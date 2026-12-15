import { minutes } from "./model.js";
export const HOUR_HEIGHT = 80;
export const escape = (v = "") =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const symbols = {
  plus: "M12 5v14M5 12h14",
  review: "M5 4h14v16H5zM9 9h6M9 14h4",
  history: "M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2",
  database:
    "M4 6a8 3 0 1 1 16 0a8 3 0 1 1-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0",
  inbox: "M3 13l4-9h10l4 9v6H3zM3 13h5l2 3h4l2-3h5",
  pool: "M2 8l10-5 10 5-10 5zM3 13l9 4.5 9-4.5M3 17l9 4.5 9-4.5",
  waiting: "M6 3h12M6 21h12M7 3v4l10 10v4M17 3v4L7 17v4",
  calendar: "M4 6h16v15H4zM8 3v5M16 3v5M4 11h16M9 16l2 2 4-4",
  clock: "M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0M12 7v5l3 2",
  star: "M12 2l3 6.5 7 1-5 5 1 7-6-3.5-6 3.5 1-7-5-5 7-1Z",
  check: "M4 12l5 5L20 6",
  arrow: "M5 12h14m-5-5 5 5-5 5",
  close: "M6 6l12 12M6 18L18 6",
  more: "M5 12h1m5.5 0h1m5.5 0h1",
  sun: "M17 12a5 5 0 1 1-10 0a5 5 0 1 1 10 0M12 1v3M12 20v3M1 12h3M20 12h3M4 4l2 2M18 18l2 2M4 20l2-2M18 6l2-2",
};
export function icon(name) {
  return (
    '<svg aria-hidden="true" class="icon ' +
    name +
    '" viewBox="0 0 24 24"><path d="' +
    symbols[name] +
    '"/></svg>'
  );
}
export function button(
  action,
  text,
  id = "",
  cls = "",
  symbol = "",
  label = text,
) {
  return `<button type="button" class="${cls}" data-act="${action}" data-id="${escape(id)}" title="${escape(label)}" aria-label="${escape(label)}">${symbol ? icon(symbol) : ""}${escape(text)}</button>`;
}
export const small = (act, id, sym, label, cls = "") =>
  button(act, "", id, "ico " + cls, sym, label);
export const fmt = (n) =>
  n
    ? n >= 60
      ? Math.floor(n / 60) + "小时" + (n % 60 ? (n % 60) + "分" : "")
      : n + "分钟"
    : "";
export const hh = (m) =>
  String(Math.floor(m / 60)).padStart(2, "0") +
  ":" +
  String(m % 60).padStart(2, "0");
const count = (n) => `<span class="count">${n}</span>`;
const empty = (text) => `<p class="empty">${text}</p>`;
const head = (sym, title, n, tools = "") =>
  `<h2>${icon(sym)}${title}${n == null ? "" : count(n)}<span class="push"></span>${tools}</h2>`;
export const check = (i) =>
  button(
    i.extra ? "item" : "check",
    "",
    i.id,
    "tick " + (i.done ? "checked" : ""),
    i.done ? "check" : "",
    i.extra ? "编辑补记" : i.done ? "撤销完成" : "标记完成",
  );
export const star = (i) =>
  small(
    "star",
    i.id,
    "star",
    i.star ? "取消星标" : "加入焦点",
    i.star ? "gold" : "",
  );
export function row(i, focus = false) {
  const meta = [
    i.source || i.parent,
    i.extra ? "计划外" : null,
    i.done
      ? i.actual
        ? "实耗 " + fmt(i.actual)
        : "完成 " + (i.time || "")
      : fmt(i.est),
  ].filter(Boolean);
  const slot =
    i.start != null
      ? '<span class="range">' +
        hh(i.start) +
        "–" +
        hh(i.start + i.len) +
        "</span>"
      : !i.done
        ? "未排时"
        : "";
  return `<article class="entry ${i.done ? "done" : ""}" data-id="${escape(i.id)}">${!i.done ? '<span class="drag-grip" aria-hidden="true"></span>' : ""}${check(i)}<button type="button" data-act="item" data-id="${escape(i.id)}" class="title"><b>${escape(i.title)}</b>${i.next ? "<em>→ " + escape(i.next) + "</em>" : ""}${meta.length || slot ? "<small>" + escape(meta.join(" · ")) + (slot && meta.length ? " · " : "") + slot + "</small>" : ""}</button>
${!i.done ? small("schedule", i.id, "clock", i.start != null ? "修改排期" : "安排时间", "schedule " + (i.start != null ? "green" : "")) : !focus && !i.actual ? button("item", "填实耗", i.id, "green") : ""}
${i.extra ? "" : star(i)}</article>`;
}
export function waiting(s) {
  return s.tasks
    .filter((t) => !t.closed)
    .flatMap((t) => [
      ...t.steps
        .filter((x) => x.waiting && !x.done)
        .map((x) => ({ ...x, parent: t.title })),
      ...(t.plan.resources || [])
        .filter((x) => !x.ready)
        .map((x) => ({ ...x, parent: t.title, text: x.name })),
    ]);
}
export function renderPool(s, date) {
  const tasks = s.tasks.filter((t) => !t.closed);

  const fresh = s.inbox.filter((i) => i.fresh).length;
  return `<details class="panel" open id="inbox"><summary>${head("inbox", "收集箱", s.inbox.length, fresh ? button("seen", "新增 " + fresh + " 条待整理", "", "badge") : "")}</summary>
${s.inbox.map((i) => `<article>${button("sort", i.text, i.id, "title")}${small("take", i.id, "arrow", "加入今日")}</article>`).join("") || empty("灵感和琐事，先放在这里。")}</details>
${[true, false]
  .map((multi) => {
    const group = tasks.filter((t) => !!t.multi === multi);
    return `<details open class="panel" id="${multi ? "projects" : "singles"}"><summary>${head("pool", multi ? "跨天事项" : "单日任务池", group.length, small("new", multi ? "multi" : "single", "plus", multi ? "新增跨天事项" : "新增单日任务"))}</summary>
${
  group
    .map((t) => {
      const n = t.steps.filter((x) => x.done).length,
        next = t.steps.find((x) => !x.done && !x.waiting),
        assigned = s.items.find(
          (i) => i.task === t.id && i.step === next?.id && i.date === date,
        );
      return `<article><button class="title" data-act="task" data-id="${escape(t.id)}"><b>${escape(t.title)}</b><small>${[t.steps.length ? n + " / " + t.steps.length + " 步" : fmt(t.est), t.deadline].filter(Boolean).map(escape).join(" · ")}</small>${t.steps.length ? `<progress max="${t.steps.length}" value="${n}"></progress>` : ""}${next ? "<em>" + (assigned ? "已入今日 · " : "下一步 · ") + escape(next.text) + "</em>" : n && n === t.steps.length ? "<em>全部步骤已完成 · 确认完结</em>" : ""}</button>${assigned ? small("task", t.id, "check", "已入今日，查看步骤", "green") : small("choose", t.id, "plus", next ? "加入今日 · " + next.text : t.multi || t.steps.length ? "查看步骤" : "加入今日")}</article>`;
    })
    .join("") ||
  empty(multi ? "点 + 新建事项，按步骤推进。" : "点 + 收好暂时不做的事。")
}</details>`;
  })
  .join("")}`;
}
export function renderToday(items, s, date, prompt) {
  const carry = s.items.filter((i) => i.date < date && !i.done),
    waits = waiting(s);
  const leftover = carry.length
    ? `<details open class="panel carry" id="carry"><summary>${head("history", "往日未完待整理", carry.length, button("all", "全部移入今日", "", "green"))}</summary>
${carry.map((i) => `<div class="leftover"><b>${escape(i.title)}</b><small> · ${i.date}</small><div class="bar">${button("carry", "移入今日", i.id, "light")}${button("back", "退回任务池", i.id)}${button("check", "标记完成", i.id)}${button("later", "暂不处理", i.id)}</div></div>`).join("")}</details>`
    : "";
  items = items.map((i) => {
    const t = s.tasks.find((t) => t.id === i.task);
    if (i.step && t)
      return {
        ...i,
        source:
          t.title +
          " · " +
          t.steps.filter((x) => x.done).length +
          "/" +
          t.steps.length +
          " 步",
      };
    return i;
  });

  const stars = items.filter((i) => i.star),
    open = items.filter((i) => !i.done),
    done = items.filter((i) => i.done);
  return `${leftover}<div class="focus panel">${head("sun", "今日核心焦点", null, "<small>" + stars.length + " / 3</small>")}${stars.map((i) => row(i, true) + (i.id === prompt ? `<form class="bar" id="next"><input placeholder="下一步做什么？（选填）" aria-label="下一步"><button class="primary">保存</button>${button("skip", "跳过")}</form>` : "")).join("") || empty("给今日待办加星，选出最重要的三件事。")}</div>
<div class="panel">${head("calendar", "今日待办", open.length)}
${open.map((i) => row(i)).join("") || empty(items.length ? "今日待办已清空。" : "在上方输入一件事，点「加入今日」。")}
<details open id="done"><summary><h3>今日已完成 ${count(done.length)}</h3></summary>${done.map((i) => row(i)).join("")}</details>
<form class="bar" id="extra"><input name="title" required placeholder="补记计划外完成…" aria-label="补记计划外完成"><input type="number" name="actual" min="1" max="1440" placeholder="分钟" aria-label="实耗分钟"><button class="light">补记</button></form></div>
<details open class="panel" id="waiting"><summary>${head("waiting", "等待跟进", waits.length)}</summary>
${waits.map((i) => `<article><div class="title">${escape(i.text)}<small>${escape(i.owner || i.parent)}</small></div>${button("resolve", "已就绪", i.id, "green")}</article>`).join("") || empty("没有需要跟进的事项。")}</details>`;
}
export function layoutBlocks(blocks) {
  const sorted = [...blocks].sort(
    (a, b) =>
      a.start - b.start ||
      b.len - a.len ||
      String(a.id).localeCompare(String(b.id)),
  );
  const clusters = [];
  let cluster = [];
  let clusterEnd = -1;
  for (const b of sorted) {
    if (!cluster.length || b.start < clusterEnd) {
      cluster.push(b);
      clusterEnd = Math.max(clusterEnd, b.start + b.len);
    } else {
      clusters.push(cluster);
      cluster = [b];
      clusterEnd = b.start + b.len;
    }
  }
  if (cluster.length) clusters.push(cluster);
  const positioned = [];
  for (const group of clusters) {
    const laneEnds = [];
    const entries = [];
    for (const item of group) {
      let col = laneEnds.findIndex((end) => end <= item.start);
      if (col < 0) {
        col = laneEnds.length;
        laneEnds.push(item.start + item.len);
      } else {
        laneEnds[col] = item.start + item.len;
      }
      entries.push({ item, col });
    }
    const cols = laneEnds.length;
    for (const entry of entries) {
      positioned.push({
        item: entry.item,
        col: entry.col,
        cols,
        overlapped: cols > 1,
      });
    }
  }
  return positioned;
}
export function renderAxis(items, s, now = new Date()) {
  const blocks = items
    .filter((i) => i.start != null)
    .sort((a, b) => a.start - b.start);
  const sum = blocks.reduce((a, i) => a + i.len, 0);
  const first = Math.min(9, ...blocks.map((i) => Math.floor(i.start / 60)));
  const last = Math.min(
    24,
    Math.max(18, ...blocks.map((i) => Math.ceil((i.start + i.len) / 60))),
  );
  const totalHeight = (last - first) * HOUR_HEIGHT;
  const nowMin = minutes(now);
  const inRange = nowMin >= first * 60 && nowMin <= last * 60;
  const nowTop = inRange
    ? Math.round(((nowMin - first * 60) / 60) * HOUR_HEIGHT * 100) / 100
    : null;
  const pastHeight =
    nowMin <= first * 60 ? 0 : nowMin >= last * 60 ? totalHeight : nowTop;

  let times = "";
  let slots = "";
  for (let h = first; h <= last; h++) {
    times += `<time style="top:${(h - first) * HOUR_HEIGHT}px">${hh(h * 60)}</time>`;
    if (h < last) {
      slots += `<div class="hour-slot" data-hour="${h}"></div>`;
    }
  }

  const laidOut = layoutBlocks(blocks);
  const blocksHtml = laidOut
    .map(({ item: i, col, cols, overlapped }) => {
      const top =
        Math.round(((i.start - first * 60) / 60) * HOUR_HEIGHT * 100) / 100;
      const height = Math.max(16, Math.round((i.len / 60) * HOUR_HEIGHT) - 2);
      const tier =
        i.len < 25
          ? "block-xs"
          : i.len < 30
            ? "block-sm-row"
            : i.len < 45
              ? "block-sm"
              : i.len < 60
                ? "block-md"
                : i.len < 90
                  ? "block-md block-lg"
                  : "block-md block-lg block-xl";
      const timeRange = `${hh(i.start)}–${hh(i.start + i.len)}`;
      const fullTooltip = [
        i.title,
        `${timeRange}（${fmt(i.len)}）`,
        i.parent || null,
        overlapped ? "与其他安排时段重叠" : null,
      ]
        .filter(Boolean)
        .join(" · ");
      const posStyle =
        cols > 1
          ? `top:${top}px;height:${height}px;width:calc((100% - ${(cols - 1) * 4}px) / ${cols});left:calc(${col} * ((100% - ${(cols - 1) * 4}px) / ${cols} + 4px));`
          : `top:${top}px;height:${height}px;left:0;width:100%;`;
      const starBadge = i.star
        ? `<span class="block-star" aria-hidden="true">${icon("star")}</span>`
        : "";
      const isSingleRow = i.len < 30;
      const isRegular = i.len >= 45;
      const showParent = i.len >= 90 && i.parent;
      const timeHtml = isRegular
        ? `<small class="block-time"><span class="range">${timeRange}</span><span class="block-dur"> · ${fmt(i.len)}</span></small>`
        : `<small class="range block-time">${timeRange}</small>`;
      const classes = [
        "block",
        tier,
        i.done ? "done" : "",
        i.star ? "starred" : "",
        overlapped ? "overlap" : "",
        cols > 1 ? "multi-col" : "",
      ]
        .filter(Boolean)
        .join(" ");
      return `<article class="${classes}" data-id="${escape(i.id)}" data-start="${i.start}" data-len="${i.len}" style="${posStyle}" title="${escape(fullTooltip)}">${check(i)}<button type="button" class="title" data-act="${i.done ? "item" : "schedule"}" data-id="${escape(i.id)}" title="${escape(fullTooltip)}"><b>${escape(i.title)}</b>${timeHtml}${showParent ? `<small class="block-parent">${escape(i.parent)}</small>` : ""}${isSingleRow ? starBadge : ""}</button>${!isSingleRow ? starBadge : ""}${!i.done ? `<div class="resize-handle" data-resize-id="${escape(i.id)}" aria-hidden="true"></div>` : ""}</article>`;
    })
    .join("");

  const over = sum > s.capacity;
  const statusText = over
    ? "超出 " + fmt(sum - s.capacity)
    : sum === s.capacity
      ? "已排满"
      : "余 " + (fmt(s.capacity - sum) || "0分钟");

  return `<div class="panel">${head("clock", "今日时间轴", null, button("capacity", "容量", "", "green"))}
<div class="capacity-meta"><span>已排 ${fmt(sum) || "0分钟"} / 建议 ${fmt(s.capacity)}</span><span class="range capacity-status ${over ? "over" : ""}">${statusText}</span></div>
<progress class="${over ? "over" : ""}" max="${s.capacity}" value="${sum}"></progress>
${over ? empty("超过建议容量，记得留点空白。") : ""}
${!sum ? empty("点空白时段，或把待办拖到这里") : ""}
<div>${button("pick", "从未排时待办挑选", "", "green", "plus")}</div>
<div class="hours timeline" data-first="${first}" data-last="${last}" data-hour-height="${HOUR_HEIGHT}">
<div class="axis-times" aria-hidden="true">${times}</div>
<div class="axis-track" style="height:${totalHeight}px" data-first="${first}" data-last="${last}">
<div class="axis-grid">${slots}</div>
${pastHeight > 0 ? `<div class="axis-past" style="height:${pastHeight}px" aria-hidden="true"></div>` : ""}
${nowTop != null ? `<div class="now-line" style="top:${nowTop}px" aria-hidden="true"></div>` : ""}
<div class="axis-blocks">${blocksHtml}</div>
<div class="axis-ghost" hidden></div>
</div></div></div>`;
}
