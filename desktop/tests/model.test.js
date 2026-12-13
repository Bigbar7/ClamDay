import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  addTask,
  assign,
  blank,
  carry,
  collect,
  day,
  parseStep,
  remove,
  resolve,
  schedule,
  suggest,
  today,
  toggle,
  toggleStar,
} from "../ui/model.js";
import { validate, convert } from "../ui/transfer.js";
import { renderToday, fmt, waiting } from "../ui/view.js";

const legacy = JSON.parse(
  readFileSync(new URL("legacy.json", import.meta.url)),
);
test("legacy task, step, resources, history, focus and block links survive JSON round trip", () => {
  const s = convert(legacy);
  assert.equal(s.tasks[0].steps[0].done, true);
  assert.equal(s.tasks[0].steps[0].est, 60);
  assert.equal(s.tasks[0].legacyLoggedHours, 1);
  assert.equal(s.items[0].start, 600);
  assert.equal(s.items[0].actual, undefined);
  assert.equal(s.items.filter((i) => i.done).length, 1);
  assert(s.items[1].star);
  assert.equal(s.history[0].date, "2026-12-12");
  assert.equal(waiting(s).length, 2);
  assert.equal(legacy.multiday[0].subtasks[0].done, false);
  const round = JSON.parse(JSON.stringify(s));
  assert.deepEqual(convert(round), round);
  resolve(s, "res1");
  resolve(s, "step2");
  assert.equal(waiting(s).length, 0);
});
test("reject malformed, unknown or inconsistent restore candidates", () => {
  for (const x of [
    {},
    null,
    { timeline: [] },
    { ...blank(), version: 4 },
    { ...legacy, activeDate: "2026-02-30" },
    { ...legacy, doneList: null },
    JSON.parse(
      '{"__proto__":{},"version":3,"items":[],"history":[],"tasks":[],"capacity":2,"inbox":[]}',
    ),
  ])
    assert.throws(() => convert(x));
  const s = convert(legacy);
  s.items.push(s.items[0]);
  assert.throws(() => validate(s));
  s.items.pop();
  s.tasks[0].steps[0].done = false;
  assert.throws(() => validate(s));
});
test("local date, exact quarter, seconds, last minute and midnight boundary", () => {
  const d = new Date(2026, 11, 31, 23, 45, 0);
  assert.equal(day(d), "2026-12-31");
  assert.equal(suggest(d), 1425);
  const s = blank(),
    i = { date: day(d) };
  s.items.push(i);
  schedule(s, i, 1425, 15, d);
  d.setSeconds(1);
  assert.equal(suggest(d), 1440);
  assert.throws(() => schedule(s, i, 1425, 15, d), /过去/);
  assert.throws(() => schedule(s, i, 1439, 2, d), /不足/);
  d.setMinutes(60);
  assert.equal(day(d), "2027-01-01");
  assert.throws(() => schedule(s, i, 10, 15, d), /日期/);
  assert.equal(today(s, day(d)).length, 0);
});
test("adjacent time blocks are legal, overlap and past are blocked", () => {
  const s = blank(),
    now = new Date(2026, 5, 1, 9, 12);
  const a = { date: day(now) },
    b = { date: day(now) };
  s.items = [a, b];
  assert.equal(suggest(now), 555);
  schedule(s, a, 600, 15, now);
  schedule(s, b, 615, 15, now);
  assert.throws(() => schedule(s, b, 614, 20, now), /重叠/);
  assert.throws(() => schedule(s, a, 550, 10, now), /过去/);
  assert.equal(b.start, 615);
  assert.equal(a.start, 600);
  assert.deepEqual([60, 105, 330].map(fmt), [
    "1小时",
    "1小时45分",
    "5小时30分",
  ]);
});
test("only chosen steps enter today, done and undo share progress but never finish project", () => {
  const s = blank(),
    t = addTask(s, "编辑", true);
  assert.throws(() => assign(s, t));
  const x = parseStep("准备材料 @编辑 1.5h");
  t.steps.push(x);
  const i = assign(s, t, x);
  assert.equal(i.est, 90);
  assert.equal(i.start, undefined);
  assert.throws(() => assign(s, t, x));
  assert.equal(toggleStar(s, i), false);
  toggle(s, i);
  assert(i.star && i.done && x.done && !t.closed && !i.actual);
  validate(s);
  i.actual = 15;
  t.closed = true;
  toggle(s, i);
  assert(!i.done && !x.done && !t.closed && !i.actual);
  remove(s, i, true);
  assert.equal(s.tasks.length, 1);
  assert.equal(s.items.length, 0);
});
test("completed focus retains one of three slots until explicit removal", () => {
  const s = blank();
  for (let i = 0; i < 4; i++) collect(s, "任务" + i, true);
  const [a, b, c, d] = s.items;
  for (const i of [a, b, c]) assert(toggleStar(s, i));
  toggle(s, a);
  assert.throws(() => toggleStar(s, d), /已满/);
  toggleStar(s, a);
  toggleStar(s, d);
  validate(s);
  assert(!a.star && a.done && d.star);
});
test("carry is unplanned and never changes completed history", () => {
  const s = convert(legacy);
  const old = structuredClone(s.items[0]);
  carry(s.items[1]);
  assert.equal(s.items[1].date, day());
  assert.equal(s.items[1].start, null);
  assert(!s.items[1].star);
  assert.deepEqual(s.items[0], old);
  validate(s);
});
test("inbox and direct capture are separate and render user text literally", () => {
  const s = blank();
  collect(s, "收集", false, true);
  collect(s, "<img src=x onerror=alert(1)>", true);
  assert.equal(s.inbox.length, 1);
  assert.equal(s.tasks.length, 0);
  assert.equal(s.items.length, 1);
  assert(!renderToday(s.items, s, day()).includes("<img"));
  assert.throws(() => collect(s, " ", true));
});
