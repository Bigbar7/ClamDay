import { blank, find, uid, day, requireThat as valid } from "./model.js";
const isDate = (v) =>
  typeof v === "string" &&
  /^\d{4}-\d\d-\d\d$/.test(v) &&
  day(new Date(v + "T12:00:00")) === v;
const text = (v) => typeof v === "string" && v.trim().length;
const flag = (v) => v == null || typeof v === "boolean";
const duration = (v) => v == null || (Number.isSafeInteger(v) && v >= 0);
const object = (v) => v && typeof v === "object" && !Array.isArray(v);
function history(entry) {
  valid(isDate(entry.date) && Array.isArray(entry.doneList));
  for (const list of [
    entry.doneList,
    entry.focus ?? [],
    entry.timelineDone ?? [],
  ]) {
    valid(Array.isArray(list) && list.every((x) => text(x.text || x.title)));
  }
}
export function validate(s) {
  valid(
    object(s) &&
      !Object.hasOwn(s, "__proto__") &&
      s.version === 3 &&
      duration(s.capacity) &&
      s.capacity &&
      [s.tasks, s.inbox, s.history, s.items].every(Array.isArray),
  );
  const ids = new Set();
  function id(i) {
    valid(
      text(i.id) && /^[\w-]+$/.test(i.id) && !ids.has(i.id),
      "条目标识重复或不合法",
    );
    ids.add(i.id);
  }
  s.history.forEach(history);
  for (const n of s.inbox) {
    id(n);
    valid(text(n.text) && flag(n.fresh));
  }
  const tasks = new Map();
  for (const t of s.tasks) {
    id(t);
    tasks.set(t.id, t);
    valid(
      text(t.title) &&
        flag(t.multi) &&
        flag(t.closed) &&
        duration(t.est) &&
        (!t.deadline || isDate(t.deadline)) &&
        Array.isArray(t.steps) &&
        object(t.plan) &&
        Array.isArray(t.plan.resources ?? []),
    );
    for (const r of t.plan.resources ?? []) {
      id(r);
      valid(text(r.name) && flag(r.ready));
    }
    for (const x of t.steps) {
      id(x);
      valid(
        text(x.text) &&
          duration(x.est) &&
          flag(x.done) &&
          flag(x.waiting) &&
          !(x.waiting && x.done),
      );
    }
  }
  const stars = new Map(),
    links = new Set();
  for (const i of s.items) {
    id(i);
    valid(
      isDate(i.date) &&
        text(i.title) &&
        flag(i.done) &&
        flag(i.extra) &&
        flag(i.star) &&
        duration(i.est) &&
        duration(i.actual),
    );
    valid(
      [i.parent, i.next, i.time].every(
        (v) => v == null || typeof v === "string",
      ),
    );
    valid(!i.extra || (i.done && !i.star && i.start == null));
    valid(
      i.start == null ||
        (duration(i.start) &&
          Number.isInteger(i.len) &&
          i.len > 0 &&
          i.start + i.len <= 1440),
    );
    if (i.star) {
      const n = (stars.get(i.date) || 0) + 1;
      valid(n <= 3);
      stars.set(i.date, n);
    }
    if (i.task != null || i.step != null) {
      valid(text(i.task) && (!i.step || text(i.step)));
      const t = tasks.get(i.task);
      valid(t);
      const step = find(t.steps, i.step);
      valid(
        i.step
          ? step && !step.waiting && !!step.done === !!i.done
          : !t.multi && !t.steps.length && !!t.closed === !!i.done,
      );
      const link = i.step || i.task;
      valid(!links.has(link));
      links.add(link);
    }
  }
  return s;
}
function mins(h) {
  valid(h == null || (typeof h === "number" && h >= 0));
  return h ? Math.round(h * 60) : null;
}
export function convert(source) {
  valid(object(source));
  if ("version" in source) return validate(source);
  valid(
    isDate(source.activeDate) &&
      [
        "inbox",
        "multiday",
        "singleBacklog",
        "timeline",
        "focus",
        "doneList",
        "history",
      ].every((k) => Array.isArray(source[k])),
  );
  const s = blank();
  s.capacity = mins(source.capacityLimit) || 330;
  s.inbox = structuredClone(source.inbox);
  s.history = structuredClone(source.history);
  for (const multi of [true, false]) {
    for (const t of multi ? source.multiday : source.singleBacklog) {
      valid(Array.isArray(t.subtasks ?? []));
      s.tasks.push({
        id: t.id,
        title: t.title,
        plan: structuredClone(t.plan || {}),
        multi,
        deadline: t.targetDate,
        est: mins(multi ? t.totalHours : t.duration),
        legacyLoggedHours: t.loggedHours,
        steps: (t.subtasks || []).map((x) => ({
          ...x,
          est: mins(x.duration),
          waiting: x.done ? false : x.waiting,
        })),
      });
    }
  }
  const date = source.activeDate;
  const records = [...source.doneList];
  for (const b of source.timeline) {
    valid(
      Number.isInteger(b.startSlot) &&
        b.startSlot >= 0 &&
        Number.isInteger(b.durationSlots) &&
        b.durationSlots > 0,
    );
    valid(text(b.title) && flag(b.done));
    const t = find(s.tasks, b.parentId),
      step = t && find(t.steps, b.subtaskId);
    const i = {
      id: b.id,
      title: b.title,
      date,
      start: 540 + 30 * b.startSlot,
      len: 30 * b.durationSlots,
      done: b.done,
      parent: b.parentLabel,
      est: 30 * b.durationSlots,
    };
    if (
      t &&
      (step || (!b.subtaskId && !t.multi && !t.steps.length)) &&
      !s.items.some((x) => x.task === t.id && x.step === step?.id)
    ) {
      i.task = t.id;
      if (step) {
        i.step = step.id;
        i.title = step.text;
        i.parent = t.title;
        i.est = step.est || i.est;
        i.done = step.done = !!(step.done || b.done);
        step.waiting = false;
      } else t.closed = !!b.done;
    }
    if (b.done) {
      const k = records.findIndex(
        (r) =>
          !r.isUnplanned &&
          r.text ===
            (b.parentLabel ? b.title + " · " + b.parentLabel : b.title),
      );
      if (k >= 0) {
        const [record] = records.splice(k, 1);
        i.time = record.time;
        i.legacyDuration = record.duration;
      }
    }
    s.items.push(i);
  }
  for (const x of records)
    s.items.push({
      id: x.id,
      title: x.text,
      done: true,
      date,
      time: x.time,
      extra: x.isUnplanned,
      legacyDuration: x.duration,
    });
  for (const f of source.focus) {
    valid(text(f.text) && flag(f.done));
    let target = s.items.find(
      (i) => i.title === f.text && !i.star && !i.extra && !!i.done === !!f.done,
    );
    if (!target) {
      target = { id: f.id || uid(), title: f.text, date, done: f.done };
      s.items.push(target);
    }
    target.star = true;
  }
  return validate(s);
}
export function summary(s) {
  const today = day();
  const days = new Set([
    ...s.items.filter((i) => i.done && i.date !== today).map((i) => i.date),
    ...s.history.map((h) => h.date),
  ]);
  const dates = [...days].sort();
  return (
    "收集箱 " +
    s.inbox.length +
    " 条 · 任务池 " +
    s.tasks.length +
    " 项 · 日程 " +
    s.items.length +
    " 条（含已完成） · 历史 " +
    dates.length +
    " 天" +
    (dates.length ? "（" + dates[0] + " 至 " + dates.at(-1) + "）" : "")
  );
}
