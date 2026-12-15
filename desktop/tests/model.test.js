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
  suggestSlot,
  suggestSlots,
  today,
  toggle,
  toggleStar,
  unschedule,
} from "../ui/model.js";
import { validate, convert } from "../ui/transfer.js";
import {
  renderAxis,
  renderToday,
  layoutBlocks,
  fmt,
  waiting,
} from "../ui/view.js";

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
test("local date, exact quarter, seconds, past backfill and midnight boundary", () => {
  const d = new Date(2026, 11, 31, 23, 45, 0);
  assert.equal(day(d), "2026-12-31");
  assert.equal(suggest(d), 1425);
  const s = blank(),
    i = { id: "i1", date: day(d) };
  s.items.push(i);
  schedule(s, i, 1425, 15, d);
  d.setSeconds(1);
  assert.equal(suggest(d), 1440);
  // Manual backfill/edit of today's past slot is allowed
  schedule(s, i, 1425, 15, d);
  schedule(s, i, 540, 45, d);
  assert.equal(i.start, 540);
  assert.equal(i.len, 45);
  assert.throws(() => schedule(s, i, 1430, 15, d), /超出当天/);
  assert.throws(() => schedule(s, i, 600, 10, d), /至少为 15 分钟/);
  assert.throws(() => schedule(s, i, -15, 15, d), /有效开始时间/);
  d.setMinutes(60);
  assert.equal(day(d), "2027-01-01");
  assert.throws(() => schedule(s, i, 10, 15, d), /日期/);
  assert.equal(today(s, day(d)).length, 0);
});
test("adjacent time blocks and past backfill are legal, overlap and short len are blocked", () => {
  const s = blank(),
    now = new Date(2026, 5, 1, 9, 12);
  const a = { id: "a", date: day(now) },
    b = { id: "b", date: day(now) };
  s.items = [a, b];
  assert.equal(suggest(now), 555);
  schedule(s, a, 600, 15, now);
  schedule(s, b, 615, 15, now);
  assert.throws(() => schedule(s, b, 614, 20, now), /重叠/);
  assert.throws(() => schedule(s, a, 550, 10, now), /15 分钟/);
  // Past slot backfill and in-progress extension succeed
  schedule(s, a, 510, 30, now);
  assert.equal(a.start, 510);
  assert.equal(a.len, 30);
  assert.equal(b.start, 615);
  assert.deepEqual([60, 105, 330].map(fmt), [
    "1小时",
    "1小时45分",
    "5小时30分",
  ]);
});
test("suggestSlots skips occupied ranges, stays future-only, and handles late-night empty", () => {
  const s = blank();
  const now = new Date(2026, 11, 14, 9, 20, 0);
  const d = day(now);
  s.items = [
    { id: "b1", date: d, title: "早会", start: 570, len: 60 }, // 09:30-10:30
    { id: "b2", date: d, title: "评审", start: 630, len: 20 }, // 10:30-10:50
  ];
  // Rounded up from 10:50 -> 11:00 (660)
  const slots30 = suggestSlots(s, 30, now, 3);
  assert.deepEqual(slots30, [660, 690, 720]);
  assert.equal(suggestSlot(s, 30, now), 660);
  // Excluding b1 frees 09:30-10:30
  assert.deepEqual(suggestSlots(s, 30, now, 3, "b1"), [570, 600, 660]);
  // Late night: 23:40 with 30m has no future slot
  const late = new Date(2026, 11, 14, 23, 40, 0);
  assert.deepEqual(suggestSlots(s, 30, late, 3), []);
  // Late night: 23:30 with 15m gets 23:30 and 23:45
  const nearEnd = new Date(2026, 11, 14, 23, 30, 0);
  assert.deepEqual(suggestSlots(s, 15, nearEnd, 3), [1410, 1425]);
});
test("unschedule backfills missing est and preserves existing est", () => {
  const withoutEst = { id: "x", title: "A", start: 600, len: 45 };
  unschedule(withoutEst);
  assert.equal(withoutEst.start, null);
  assert.equal(withoutEst.len, null);
  assert.equal(withoutEst.est, 45);
  const withEst = { id: "y", title: "B", est: 30, start: 660, len: 60 };
  unschedule(withEst);
  assert.equal(withEst.start, null);
  assert.equal(withEst.len, null);
  assert.equal(withEst.est, 30);
});
test("layoutBlocks computes overlap lanes and renderAxis outputs proportional metrics", () => {
  const blocks = [
    { id: "a", title: "A", start: 600, len: 120 },
    { id: "b", title: "B", start: 630, len: 60 },
    { id: "c", title: "C", start: 660, len: 60 },
    { id: "d", title: "D", start: 780, len: 30 },
  ];
  const laid = layoutBlocks(blocks);
  const byId = Object.fromEntries(laid.map((x) => [x.item.id, x]));
  assert.equal(byId.a.cols, 3);
  assert.equal(byId.b.cols, 3);
  assert.equal(byId.c.cols, 3);
  assert.equal(byId.a.overlapped, true);
  assert.equal(byId.d.cols, 1);
  assert.equal(byId.d.overlapped, false);
  const s = { ...blank(), capacity: 120 };
  const html = renderAxis(blocks, s, new Date(2026, 11, 14, 10, 15, 0));
  assert.match(html, /now-line/);
  assert.match(html, /axis-past/);
  assert.match(html, /超出 2小时30分/);
  assert.match(html, /与其他安排时段重叠/);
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
