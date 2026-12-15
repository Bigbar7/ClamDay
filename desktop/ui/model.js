export function day(d = new Date()) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export const uid = () => crypto.randomUUID();
export const today = (s, date = day()) =>
  s.items.filter((i) => i.date === date);
export const find = (list, id) => list.find((i) => i.id === id);
export const taskOf = (s, item) => find(s.tasks, item.task);
export const minutes = (d) =>
  d.getHours() * 60 +
  d.getMinutes() +
  d.getSeconds() / 60 +
  d.getMilliseconds() / 60000;
export const suggest = (d) => Math.ceil(minutes(d) / 15) * 15;
export function hasOverlap(s, date, excludeId, start, len) {
  return today(s, date).some(
    (b) =>
      (!excludeId || b.id !== excludeId) &&
      b.start != null &&
      start < b.start + b.len &&
      start + len > b.start,
  );
}
export function suggestSlots(
  s,
  len = 30,
  now = new Date(),
  count = 3,
  excludeId = null,
) {
  const duration = Number.isInteger(len) && len >= 15 ? len : 30;
  const ceil15 = (m) => Math.ceil(m / 15) * 15;
  const startMin = ceil15(minutes(now));
  if (count <= 0 || startMin + duration > 1440) return [];
  const busy = today(s, day(now))
    .filter(
      (b) => (!excludeId || b.id !== excludeId) && b.start != null && b.len > 0,
    )
    .map((b) => [b.start, b.start + b.len])
    .sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [a, b] of busy) {
    if (!merged.length || a > merged.at(-1)[1]) merged.push([a, b]);
    else merged.at(-1)[1] = Math.max(merged.at(-1)[1], b);
  }
  const windows = [];
  let cur = startMin;
  for (const [a, b] of merged) {
    if (b <= cur) continue;
    if (a > cur) {
      const s0 = ceil15(cur);
      if (s0 + duration <= a) windows.push([s0, a]);
    }
    cur = Math.max(cur, ceil15(b));
  }
  if (cur < 1440) {
    const s0 = ceil15(cur);
    if (s0 + duration <= 1440) windows.push([s0, 1440]);
  }
  const slots = [];
  const step = Math.max(30, ceil15(duration));
  for (const [wStart, wEnd] of windows) {
    for (
      let t = wStart;
      t + duration <= wEnd && slots.length < count;
      t += step
    ) {
      slots.push(t);
    }
    if (slots.length >= count) break;
  }
  if (slots.length < count) {
    const tightStep = ceil15(duration);
    if (tightStep < step) {
      for (const [wStart, wEnd] of windows) {
        for (
          let t = wStart;
          t + duration <= wEnd && slots.length < count;
          t += tightStep
        ) {
          if (
            !slots.some(
              (existing) => t < existing + duration && t + duration > existing,
            )
          ) {
            slots.push(t);
          }
        }
        if (slots.length >= count) break;
      }
      slots.sort((a, b) => a - b);
    }
  }
  return slots;
}
export const suggestSlot = (s, len = 30, now = new Date(), excludeId = null) =>
  suggestSlots(s, len, now, 1, excludeId)[0] ?? null;
export const blank = () => ({
  version: 3,
  capacity: 330,
  items: [],
  tasks: [],
  inbox: [],
  history: [],
});
export function requireThat(ok, why = "文件格式不匹配或数据不完整") {
  if (!ok) throw Error(why);
}
export function collect(s, text, direct, fresh = false) {
  text = text.trim();
  requireThat(text, "请先输入内容");
  const id = uid();
  if (direct) s.items.unshift({ id, title: text, date: day() });
  else s.inbox.unshift({ id, text, fresh });
  return id;
}
export function addTask(s, title, multi = false) {
  const task = { id: uid(), title, multi, steps: [], plan: { resources: [] } };
  s.tasks.unshift(task);
  return task;
}
export function parseStep(raw) {
  const line = raw.trim().replace(/^([-*•·]|\d+[.)、])\s*/, "");
  const m = line.match(/\s+(\d+(?:\.\d+)?)\s*(h|小时|m|min|分钟)$/i);
  const text = (m ? line.slice(0, m.index) : line).trim();
  requireThat(text, "步骤名称不能为空");
  const est = m
    ? Math.round(Number(m[1]) * (/h|小时/i.test(m[2]) ? 60 : 1))
    : null;
  requireThat(
    !m || (est > 0 && est <= 1440),
    "步骤预计时长应在 1 至 1440 分钟之间",
  );
  return {
    id: uid(),
    text,
    est,
    owner: text.match(/@([^\s，,。]+)/)?.[1] || "",
  };
}
export function assign(s, task, step) {
  requireThat(
    !task.closed &&
      ((!task.multi && !task.steps.length) ||
        (step && task.steps.includes(step) && !step.done && !step.waiting)),
    "请选择可执行的步骤",
  );
  const old = s.items.find(
    (i) => i.task === task.id && i.step === step?.id && !i.done,
  );
  if (old) {
    requireThat(old.date < day(), "已在今日待办中");
    carry(old);
    return old;
  }
  const item = {
    id: uid(),
    task: task.id,
    step: step?.id,
    parent: step ? task.title : null,
    title: step?.text || task.title,
    date: day(),
    est: step ? step.est : task.est,
  };
  s.items.unshift(item);
  return item;
}
export function carry(i) {
  requireThat(i.date < day() && !i.done, "日期已变化，请重新选择");
  i.date = day();
  i.start = i.len = null;
  i.star = false;
}
export function toggle(s, i, now = new Date()) {
  if (i.date < day(now) && !i.done) carry(i);
  requireThat(i.date === day(now) && !i.extra, "只能修改今日任务");
  i.done = !i.done;
  i.time = i.done ? now.toTimeString().slice(0, 5) : null;
  if (!i.done) i.actual = null;
  const task = taskOf(s, i);
  if (task) {
    if (i.step) {
      const step = find(task.steps, i.step);
      requireThat(step, "关联步骤缺失");
      step.done = i.done;
      step.waiting = false;
      if (!i.done) task.closed = false;
    } else {
      requireThat(!task.multi && !task.steps.length, "请按步骤完成");
      task.closed = i.done;
    }
  }
}
export function toggleStar(s, i) {
  requireThat(i.date === day() && !i.extra, "请先加入今日");
  requireThat(
    i.star || today(s).filter((x) => x.star).length < 3,
    "今日焦点已满 3 项，可先取消一项再添加",
  );
  i.star = !i.star;
  return i.star && !i.step && !i.next && !i.done;
}
export function schedule(s, i, start, len, now = new Date()) {
  requireThat(
    i.date === day(now) && !i.done,
    "日期或完成状态已变化，请重新选择",
  );
  requireThat(
    Number.isInteger(start) && start >= 0 && start < 1440,
    "请选择当天的有效开始时间。",
  );
  requireThat(Number.isInteger(len) && len >= 15, "计划时长至少为 15 分钟。");
  requireThat(
    start + len <= 1440,
    "超出当天 24:00，请调整开始时间或缩短时长。",
  );
  requireThat(
    !today(s, i.date).some(
      (b) =>
        b !== i &&
        b.start != null &&
        start < b.start + b.len &&
        start + len > b.start,
    ),
    "与其他安排重叠，请改选时段。",
  );
  Object.assign(i, { start, len });
}
export function unschedule(i) {
  if (!i.est && i.len) i.est = i.len;
  i.start = i.len = null;
}
export function remove(s, i, back = false) {
  requireThat(!i.done || i.extra, "请先撤销完成");
  s.items = s.items.filter((x) => x !== i);
  if (back && !i.task) {
    const t = addTask(s, i.title);
    t.est = i.est;
    if (i.next) t.steps.push({ id: uid(), text: i.next, est: i.est });
  }
}
export function resolve(s, id) {
  for (const t of s.tasks) {
    const step = find(t.steps, id);
    if (step) step.waiting = false;
    const resource = find(t.plan.resources || [], id);
    if (resource) resource.ready = true;
  }
}
