import assert from "node:assert/strict";
import { chromium } from "playwright";
import { readFile, mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
const out = process.env.E || "test-results";
await mkdir(out, { recursive: true });
const server = createServer(async (req, res) => {
  try {
    if (!/^\/[\w.-]+$/.test(req.url)) throw Error();
    const file = await readFile(new URL("../ui" + req.url, import.meta.url));
    res.setHeader(
      "Content-Type",
      {
        js: "text/javascript",
        svg: "image/svg+xml",
        css: "text/css",
        html: "text/html",
      }[req.url.split(".").pop()] + "; charset=utf-8",
    );
    res.end(file);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0, "127.0.0.1");
await once(server, "listening");
const url = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch({
  channel: process.env.CHANNEL || "chrome",
});
try {
  const page = await browser.newPage({
    timezoneId: "Asia/Shanghai",
    locale: "zh-CN",
    deviceScaleFactor: 1,
  });
  console.log("Headless Chromium", browser.version());
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(String(e));
    console.error(e);
  });
  page.setDefaultTimeout(2800);
  await page.clock.setFixedTime(new Date("2026-12-14T09:20:00+08:00"));
  await page.addInitScript(() => {
    const data = {
      version: 3,
      capacity: 330,
      history: [],
      inbox: ["查一下纸样寄送进度", "周五之前回复场地邮件"].map((text, k) => ({
        id: "n" + k,
        text,
        fresh: k === 0,
      })),
      tasks: [
        {
          id: "p",
          multi: true,
          title: "冬季刊 · 内容策划",
          deadline: "2026-12-21",
          plan: {},
          steps: [
            { id: "s0", text: "准备", done: true },
            { id: "s1", text: "写下开篇的三个问题", est: 45 },
            {
              id: "s2",
              text: "等插画初稿",
              waiting: true,
              owner: "插画工作室",
            },
            { id: "s3", text: "校对" },
          ],
        },
        { id: "p2", title: "整理采访授权书", est: 30, plan: {}, steps: [] },
      ],
      items: [
        {
          title: "写下开篇的三个问题",
          parent: "冬季刊 · 内容策划",
          task: "p",
          step: "s1",
          est: 45,
          start: 600,
          len: 45,
          star: true,
        },
        {
          title: "确认周末徒步路线",
          next: "先看看沿途的补水点",
          star: true,
          est: 20,
        },
        { title: "下午的编辑例会", start: 840, len: 60, est: 60 },
        { title: "取回冲洗好的胶卷" },
        { title: "给窗台的植物浇水", time: "09:10", done: true, actual: 10 },
      ].map((v, k) => ({ ...v, id: "i" + k, date: "2026-12-14" })),
    };
    window.db = { data, rev: 0 };
    window.originData = structuredClone(data);
    window.__TAURI__ = {
      core: {
        invoke: async (name, args) => {
          switch (name) {
            case "load":
              return structuredClone(window.db);
            case "shortcut_ready":
              return true;
            case "save":
              if (window.deferSave)
                await new Promise((resolve) => {
                  window.release = resolve;
                });
              if (window.fail) throw window.fail;
              if (args.expected !== window.db.rev) throw "CONFLICT";
              window.db.data = structuredClone(args.data);
              window.restored = args.restore;
              return ++window.db.rev;
            case "backups":
              return [
                {
                  kind: "daily",
                  key: "2026-12-12",
                  stamp: "2026-12-12T08:00:00Z",
                },
              ];
            case "preview":
              return structuredClone(window.originData);
            case "drag_capture":
              window.drags = (window.drags || 0) + 1;
              return;
            case "dismiss":
              window.dismissed = true;
              return;
            default:
              throw Error(name);
          }
        },
      },
    };
  });
  const shot = async (name, width, height) => {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: out + "/" + name + ".png" });
  };
  const loc = (s) => page.locator(s);
  const click = async (s) => loc(s).first().click();
  const act = (a) => click('[data-act="' + a + '"]');
  const tab = (id) => click('#tabs [data-id="' + id + '"]');
  const esc = () => page.keyboard.press("Escape");
  const db = () => page.evaluate(() => window.db.data);
  async function seed(fn) {
    await page.evaluate(fn);
    await page.evaluate(() => {
      window.db.rev++;
      document.activeElement.blur();
      window.dispatchEvent(new Event("focus"));
    });
  }
  const reset = () =>
    seed(() => (window.db.data = structuredClone(window.originData)));
  async function layout(width) {
    await page.setViewportSize({ width, height: 844 });
    const overflow = await page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          "main,main>*,header,form,article,.title,.range,.bar,#tabs",
        ),
      ]
        .filter((x) => x.clientWidth && x.scrollWidth > x.clientWidth + 1)
        .map((x) => x.tagName + " " + x.className),
    );
    assert.deepEqual(overflow, [], "overflow at " + width + " " + overflow);
    assert.equal(await loc("main>*:visible").count(), width < 1040 ? 1 : 3);
    assert(
      await loc(".range:visible").evaluateAll((list) =>
        list.every((x) => x.clientHeight < 25),
      ),
    );
  }
  await page.goto(url + "/index.html");
  await page.waitForSelector(".focus");
  await shot("wide", 1400, 900);
  assert.match(await loc("#axis").innerText(), /1小时45分.*5小时30分/);
  assert.match(
    await loc("#projects").innerText(),
    /已入今日 · 写下开篇的三个问题/,
  );
  await shot("narrow", 390, 844);
  assert.equal(await loc("#tabs .badge").innerText(), "1");
  await tab("axis");
  await shot("axis", 420, 844);
  await tab("pool");
  await shot("pool", 420, 844);
  await tab("today");
  assert.equal(await loc("#tabs .badge").count(), 0);
  await shot("seen", 390, 844);
  console.log("PASS same data, duration, three tabs, new badge before/after");
  await seed(() => {
    const long =
      "和印刷工作室逐页确认冬季专题版面里的照片授权范围与标注方式并汇总最终校对意见";
    const s = window.db.data;
    s.inbox[0].text = long;
    s.tasks[0].title = long;
    s.tasks[0].steps[1].text = long;
    Object.assign(s.items[0], { title: long, parent: long, len: 15 });
    Object.assign(s.items[2], { start: 615, len: 15, title: long });
  });
  for (const width of [390, 420, 1039, 1040, 1400]) {
    if (width < 1040) await tab("today");
    await layout(width);
    await shot("long-" + width, width, 900);
    if (width < 1040) {
      await tab("pool");
      await layout(width);
      if (width === 420) await shot("long-pool", width, 900);
      await tab("axis");
      await layout(width);
    }
    const blocks = await loc(".block").evaluateAll((nodes) =>
      nodes.map((x) => x.getBoundingClientRect()),
    );
    assert.equal(blocks.length, 2);
    assert(blocks[0].bottom <= blocks[1].top);
    if (width === 420) await shot("adjacent", 420, 900);
    await loc(".block .title").nth(1).click();
    await page.waitForSelector("dialog[open]");
    await esc();
    assert(
      await loc(".block .title")
        .nth(1)
        .evaluate((x) => x === document.activeElement),
    );
    console.log(
      "PASS no horizontal overflow, unbroken time, two clickable adjacent 15m blocks, Esc focus",
      width,
    );
  }
  await reset();
  await click(".focus .tick");
  assert.equal((await db()).tasks[0].steps[1].done, true);
  assert(!(await db()).tasks[0].closed);
  assert(!(await db()).items[0].actual);
  assert.match(await loc("#projects").innerText(), /下一步 · 校对/);
  assert.equal(
    await loc(
      ".focus .checked[data-id=i0],#axis .checked[data-id=i0],#done .checked[data-id=i0]",
    ).count(),
    3,
  );
  await click('[data-id="i2"][data-act="star"]');
  await esc();
  await shot("three", 1400, 960);
  await click('[data-id="i3"][data-act="star"]');
  await shot("full", 1400, 960);
  assert.match(await loc("#toast").innerText(), /已满/);
  await click("#projects [data-act=choose]");
  await click('#projects .ico[aria-label^="已入今日"]');
  await esc();
  assert.equal((await db()).items.filter((i) => i.step === "s3").length, 1);
  await shot("progress", 1400, 960);
  await loc("#done").scrollIntoViewIfNeeded();
  assert(await loc("#today").evaluate((x) => x.scrollTop > 0));
  await shot("completed", 1400, 960);
  await loc("#today").evaluate((x) => (x.scrollTop = 0));
  console.log(
    "PASS step progress, duplicate prevention, done focus and cap, actual empty",
  );
  await reset();
  await click('[data-id="i3"][data-act="star"]');
  await shot("optional", 420, 900);
  await loc("#next input").fill("带好取件码");
  await page.keyboard.press("Enter");
  assert.equal((await db()).items[3].next, "带好取件码");
  await click(".schedule[data-id=i3]");
  await loc("input[name=start]").fill("08:30");
  await page.waitForSelector(".past-tag");
  assert.match(await loc("#sched-preview").innerText(), /补排过去时段/);
  await click("dialog .primary");
  assert.equal((await db()).items[3].start, 510);
  await shot("past-backfill", 420, 844);
  // Overlap validation error has NO reload button
  await click(".schedule[data-id=i1]");
  await loc("input[name=start]").fill("10:00");
  await click("dialog .primary");
  assert.match(await loc("#error").innerText(), /重叠/);
  assert.equal(await loc('#error [data-act="reload"]').count(), 0);
  await esc();
  // Unschedule backfills missing est and shows Toast
  await click(".schedule[data-id=i3]");
  await click('[data-act="unschedule"]');
  assert.equal((await db()).items[3].start, null);
  assert.equal((await db()).items[3].est, 30);
  assert.match(await loc("#toast").innerText(), /已取消排期/);
  await page.clock.setFixedTime(new Date("2026-12-14T23:58:00+08:00"));
  await click(".schedule[data-id=i3]");
  await shot("late", 420, 844);
  assert.equal(await loc("input[name=start]").inputValue(), "");
  assert.match(await loc("#sched-slots").innerText(), /今日剩余空闲不足/);
  await esc();
  await page.clock.setFixedTime(new Date("2026-12-15T09:02:00+08:00"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForSelector("#carry");
  await shot("carry", 420, 900);
  await act("history");
  await act("report");
  await shot("history", 420, 844);
  await esc();
  await act("carry");
  assert.equal((await db()).items[0].start, null);
  await loc("#extra [name=title]").fill("额外整理书架");
  await page.keyboard.press("Enter");
  assert((await db()).items[0].extra);
  assert.equal((await db()).items[1].start, null);
  await act("review");
  await shot("review", 420, 844);
  await esc();
  console.log(
    "PASS optional next, past and midnight guard, rollover, history, review, unplanned",
  );
  await act("data");
  await loc("#import").setInputFiles("tests/legacy.json");
  await page.getByText("导入预览").waitFor();
  await shot("import", 420, 844);
  assert(!(await page.evaluate(() => window.restored)));
  await click("dialog .primary");
  assert(await page.evaluate(() => window.restored));
  assert.equal((await db()).tasks[0].title, "整理画册");
  await act("data");
  await act("preview");
  await shot("restore", 420, 844);
  await esc();
  assert.equal((await db()).tasks[0].title, "整理画册");
  console.log("PASS legacy preview/confirm, restore preview/cancel");
  await seed(
    () =>
      (window.db.data = {
        version: 3,
        capacity: 330,
        tasks: [],
        inbox: [],
        items: [],
        history: [],
      }),
  );
  await shot("blank", 1400, 900);
  await page.keyboard.press("/");
  await page.keyboard.type("capture");
  await page.keyboard.press("Enter");
  assert.equal((await db()).inbox.length, 1);
  const snapshot = () => page.evaluate(() => structuredClone(window.db));
  const before = await snapshot();
  await page.evaluate(() => {
    document.querySelector("#toast").textContent = "";
    window.deferSave = true;
    window.alerts = [];
    new MutationObserver(() => {
      const error = document.querySelector("#alert").textContent;
      if (error)
        window.alerts.push({
          error,
          toast: document.querySelector("#toast").textContent,
        });
    }).observe(document.querySelector("#alert"), { childList: true });
  });
  await page.keyboard.type("today");
  await page.keyboard.press("Shift+Enter");
  assert.deepEqual(await snapshot(), before);
  assert.equal(await loc("#toast").textContent(), "");
  console.log(
    "PASS deferred write pending, no success, unchanged revision",
    before.rev,
  );
  await page.evaluate(() => {
    window.deferSave = false;
    window.release();
  });
  assert.equal((await snapshot()).rev, before.rev + 1);
  assert.match(await loc("#toast").textContent(), /已加入今日/);
  assert.equal((await db()).items.length, 1);
  assert(!(await db()).items[0].start);
  await page.keyboard.press("Tab");
  assert(
    await page.evaluate(() =>
      document.activeElement.matches("button:focus-visible"),
    ),
  );
  await page.evaluate(async () => {
    const { data, rev } = await window.__TAURI__.core.invoke("load");
    data.inbox.unshift({
      id: "external",
      text: "另一窗口刚保存的记录",
      fresh: true,
    });
    await window.__TAURI__.core.invoke("save", { expected: rev, data });
  });
  const newer = await snapshot();
  assert.match(await loc("#toast").textContent(), /已加入今日/);
  console.log(
    "Other writer committed rev",
    newer.rev,
    "after success at",
    newer.rev - 1,
  );
  await click(".tick");
  assert(!(await db()).items[0].done);
  await shot("conflict", 1400, 900);
  assert.deepEqual(await snapshot(), newer);
  const conflict = await page.evaluate(() => window.alerts.at(-1));
  console.log("At conflict", conflict);
  assert.match(conflict.error, /其他窗口/);
  assert.equal(conflict.toast, "");
  await act("reload");
  assert.match(await loc("#inbox").innerText(), /另一窗口刚保存/);
  await shot("refreshed", 1400, 900);
  await loc("#entry").fill("后续写入");
  await page.keyboard.press("Enter");
  assert.match(await loc("#toast").textContent(), /已收入收集箱/);
  const good = await snapshot();
  await page.evaluate(() => (window.fail = "磁盘写入失败"));
  await click(".tick");
  assert.match(await loc("#alert").innerText(), /磁盘/);
  const failed = await page.evaluate(() => window.alerts.at(-1));
  console.log("At ordinary failure", failed);
  assert.equal(failed.toast, "");
  assert.deepEqual(await snapshot(), good);
  await shot("write-error", 1400, 900);
  console.log(
    "PASS keyboard Enter inbox, Shift+Enter unscheduled today, Tab, stale and failed write",
  );
  await page.evaluate(() => {
    window.fail = null;
  });
  await act("reload");
  await click("#projects [data-act=new]");
  await loc("dialog [name=title]").fill("专题策划");
  await loc("dialog [name=lines]").fill("策划 30m\n校稿 1.5h");
  await click("dialog .primary");
  assert.equal((await db()).tasks[0].steps.length, 2);
  await click("#projects [data-act=choose]");
  const project = (await db()).tasks[0];
  const picked = (await db()).items[0];
  assert.equal(picked.title, "策划");
  assert.equal(picked.est, 30);
  await click('.schedule[data-id="' + picked.id + '"]');
  await loc("input[name=start]").fill("10:30");
  await click("dialog .primary");
  assert.equal((await db()).items[0].start, 630);
  await click("#axis .tick");
  assert.equal((await db()).tasks[0].steps[0].done, true);
  await click('#done .title[data-id="' + picked.id + '"]');
  await loc("dialog [name=actual]").fill("12");
  await click("dialog .primary");
  assert.equal((await db()).items[0].actual, 12);
  await click("#projects .title");
  await act("step");
  await loc("[name=waiting]").check();
  await click("dialog .primary");
  assert.equal((await db()).tasks[0].steps[1].waiting, true);
  await act("resolve");
  assert.equal((await db()).tasks[0].steps[1].waiting, false);
  await click("#projects [data-act=choose]");
  await click("#today .entry .tick");
  assert(!(await db()).tasks[0].closed);
  await click("#projects .title");
  await act("finish");
  await click("dialog .primary");
  assert((await db()).tasks.find((t) => t.id === project.id).closed);
  console.log(
    "PASS new multi-day task, scheduling, optional actual, waiting, manual finish",
  );
  // New schedule upgrade, proportional timeline, drag & resize regression tests
  await page.clock.setFixedTime(new Date("2026-12-14T09:20:00+08:00"));
  await page.setViewportSize({ width: 1280, height: 820 });
  await reset();
  // 1. Always-visible clocks (regular + focus) without hover
  const clockOpacities = await loc("#today .entry .schedule").evaluateAll(
    (els) => els.map((el) => getComputedStyle(el).opacity),
  );
  assert(clockOpacities.length >= 4);
  assert(clockOpacities.every((op) => op === "1"));
  // 1b. At 1040x820 with fresh badge, "收集箱" heading stays single-line with no overflow
  await page.setViewportSize({ width: 1040, height: 820 });
  const inboxHeading = await page.evaluate(() => {
    const h2 = document.querySelector("#inbox h2");
    const textNode = [...h2.childNodes].find(
      (n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim() === "收集箱",
    );
    const range = document.createRange();
    range.selectNodeContents(textNode);
    const rects = [...range.getClientRects()];
    return {
      lineCount: rects.length,
      height: rects[0] ? Math.round(rects[0].height) : 0,
      overflow: h2.scrollWidth > h2.clientWidth + 1,
    };
  });
  assert.equal(inboxHeading.lineCount, 1);
  assert(inboxHeading.height > 0 && inboxHeading.height < 30);
  assert.equal(inboxHeading.overflow, false);
  await page.setViewportSize({ width: 1280, height: 820 });
  // 2. Inbox collapse/reopen clears fresh without TypeError (shadowing bug fix)
  assert.equal(await loc("#inbox .badge").count(), 1);
  await click("#inbox summary h2");
  await loc("#inbox:not([open])").waitFor();
  await click("#inbox summary h2");
  await loc("#inbox .badge").waitFor({ state: "detached" });
  // 3. Item dialog dirty -> click schedule silently saves and opens scheduleDialog
  await click('#today .entry[data-id="i3"] .title');
  await loc("dialog input[name=title]").fill("取回冲洗好的胶卷（加急）");
  await loc("dialog input[name=est]").fill("45");
  await click('dialog [data-act="schedule"]');
  assert.match(
    await loc(".sched-target").innerText(),
    /取回冲洗好的胶卷（加急）/,
  );
  assert.equal(await loc("dialog input[name=len]").inputValue(), "45");
  assert.equal((await db()).items[3].est, 45);
  // Free slot chips avoid 10:00-10:45 and stay in the future (>= 09:30)
  const slotTexts = await loc("#sched-slots .chip").allInnerTexts();
  assert(slotTexts.length >= 2);
  assert(slotTexts.every((t) => !t.startsWith("10:00")));
  // Duration chip click updates len and preview
  await click('#sched-durs [data-dur="60"]');
  assert.equal(await loc("dialog input[name=len]").inputValue(), "60");
  assert.match(await loc("#sched-preview").innerText(), /1小时/);
  await esc();
  // 4. Proportional timeline pixel metrics & lane layout
  await seed(() => {
    const s = window.db.data;
    s.capacity = 300;
    s.items = [
      { id: "m15a", date: "2026-12-14", title: "15分块A", start: 540, len: 15 },
      { id: "m15b", date: "2026-12-14", title: "15分块B", start: 555, len: 15 },
      {
        id: "m15c",
        date: "2026-12-14",
        title: "空隙后15分",
        start: 585,
        len: 15,
      },
      {
        id: "m30",
        date: "2026-12-14",
        title: "半小时焦点块",
        start: 600,
        len: 30,
        star: true,
      },
      {
        id: "m180",
        date: "2026-12-14",
        title: "三小时深度工作",
        parent: "冬季刊",
        start: 660,
        len: 180,
      },
      {
        id: "mdone",
        date: "2026-12-14",
        title: "已完成日程",
        start: 840,
        len: 60,
        done: true,
        time: "15:00",
      },
      { id: "u1", date: "2026-12-14", title: "待拖入的事项", est: 30 },
    ];
  });
  const metrics = await page.evaluate(() => {
    const track = document
      .querySelector("#axis .axis-track")
      .getBoundingClientRect();
    const byId = {};
    for (const el of document.querySelectorAll("#axis .block")) {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      byId[el.dataset.id] = {
        top: Math.round(r.top - track.top),
        height: Math.round(r.height),
        borderTopWidth: cs.borderTopWidth,
        bg: cs.backgroundColor,
        hasStar: Boolean(el.querySelector(".block-star svg")),
      };
    }
    return {
      byId,
      hasNowLine: Boolean(document.querySelector("#axis .now-line")),
      hasPast: Boolean(document.querySelector("#axis .axis-past")),
      capText: document.querySelector("#axis .capacity-meta").innerText,
      overProgress: document
        .querySelector("#axis progress")
        .classList.contains("over"),
    };
  });
  assert.equal(metrics.byId.m15a.top, 0);
  assert.equal(metrics.byId.m15a.height, 18);
  assert.equal(metrics.byId.m15b.top, 20);
  assert.equal(metrics.byId.m15b.height, 18);
  assert.equal(metrics.byId.m15c.top, 60); // 20px real blank gap for 09:30-09:45!
  assert.equal(metrics.byId.m30.top, 80);
  assert.equal(metrics.byId.m30.height, 38);
  assert.equal(metrics.byId.m30.hasStar, true);
  assert.equal(metrics.byId.m180.top, 160);
  assert.equal(metrics.byId.m180.height, 238);
  assert.equal(metrics.byId.mdone.bg, "rgb(242, 243, 239)");
  for (const m of Object.values(metrics.byId))
    assert.equal(m.borderTopWidth, "0px");
  assert.equal(metrics.hasNowLine, true);
  assert.equal(metrics.hasPast, true);
  assert.match(metrics.capText, /超出 15分钟/);
  assert.equal(metrics.overProgress, true);
  // 5. Drag unscheduled todo onto timeline (valid drop at 15:00 = 900)
  await loc("#axis").evaluate((el) => (el.scrollTop = 180));
  const entryBox = await loc(
    '#today .entry[data-id="u1"] .title',
  ).boundingBox();
  let trackBox = await loc("#axis .axis-track").boundingBox();
  await page.mouse.move(entryBox.x + 20, entryBox.y + entryBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(trackBox.x + 60, trackBox.y + 480, { steps: 10 }); // 15:00
  assert.equal(await loc(".drag-chip").count(), 1);
  assert.equal(await loc("#axis .axis-ghost.valid").count(), 1);
  await page.mouse.up();
  await loc('#axis .block[data-id="u1"]').waitFor();
  assert.equal((await db()).items.find((x) => x.id === "u1").start, 900);
  assert.equal((await db()).items.find((x) => x.id === "u1").len, 30);
  // 6. Drag scheduled block onto occupied slot (conflict -> red ghost -> reset + toast)
  await loc("#axis").evaluate((el) => (el.scrollTop = 180));
  trackBox = await loc("#axis .axis-track").boundingBox();
  const u1Block = await loc('#axis .block[data-id="u1"]').boundingBox();
  await page.mouse.move(u1Block.x + 30, u1Block.y + 12);
  await page.mouse.down();
  await page.mouse.move(u1Block.x + 30, trackBox.y + 200, { steps: 8 }); // overlaps m180 (11:00-14:00)
  assert.equal(await loc("#axis .axis-ghost.invalid").count(), 1);
  assert.match(await loc("#axis .axis-ghost.invalid").innerText(), /时段重叠/);
  await page.mouse.up();
  assert.equal((await db()).items.find((x) => x.id === "u1").start, 900);
  assert.match(await loc("#toast").innerText(), /重叠/);
  // 7. Drag scheduled block + Esc cancels cleanly
  await page.mouse.move(u1Block.x + 30, u1Block.y + 12);
  await page.mouse.down();
  await page.mouse.move(u1Block.x + 30, trackBox.y + 560, { steps: 6 }); // 16:00
  assert.equal(await loc("#axis .axis-ghost.valid").count(), 1);
  await esc();
  await page.mouse.up();
  assert.equal((await db()).items.find((x) => x.id === "u1").start, 900);
  // 8. Bottom-edge resize handle increases duration by 30m (30m -> 60m)
  const resizeBox = await loc(
    '#axis .block[data-id="u1"] .resize-handle',
  ).boundingBox();
  await page.mouse.move(
    resizeBox.x + resizeBox.width / 2,
    resizeBox.y + resizeBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    resizeBox.x + resizeBox.width / 2,
    trackBox.y + 560, // 16:00 -> 60m
    { steps: 8 },
  );
  assert.match(await loc("#axis .axis-ghost.valid").innerText(), /15:00–16:00/);
  await page.mouse.up();
  assert.equal((await db()).items.find((x) => x.id === "u1").len, 60);
  // 9. Click empty timeline track when no unscheduled todos -> inline new todo creation
  await loc("#axis").evaluate((el) => (el.scrollTop = 260));
  trackBox = await loc("#axis .axis-track").boundingBox();
  await page.mouse.click(trackBox.x + 60, trackBox.y + 600); // 16:30
  await page.waitForSelector("dialog[open]");
  await loc("dialog input[name=newTitle]").fill("临时补排复核");
  await click("dialog .primary");
  const created = (await db()).items.find((x) => x.title === "临时补排复核");
  assert(created && created.start === 990 && created.len === 30);
  // 10. Narrow screen (390x844): clocks visible, free slots shown, click empty track opens dialog, drag disabled
  await page.setViewportSize({ width: 390, height: 844 });
  await tab("axis");
  await loc("#axis").evaluate((el) => (el.scrollTop = 200));
  const narrowBlock = await loc('#axis .block[data-id="u1"]').boundingBox();
  await page.mouse.move(narrowBlock.x + 30, narrowBlock.y + 12);
  await page.mouse.down();
  await page.mouse.move(narrowBlock.x + 30, narrowBlock.y + 60, { steps: 6 });
  assert.equal(await loc("#axis .axis-ghost:not([hidden])").count(), 0);
  await page.mouse.up();
  if (await loc("dialog[open]").count()) await esc();
  await loc("#axis").evaluate((el) => (el.scrollTop = 380));
  const narrowTrack = await loc("#axis .axis-track").boundingBox();
  await page.mouse.click(narrowTrack.x + 60, narrowTrack.y + 680); // 17:30
  await page.waitForSelector("dialog[open]");
  assert.equal(await loc("dialog input[name=start]").inputValue(), "17:30");
  await esc();
  await page.setViewportSize({ width: 1280, height: 820 });
  // 11. Imported overlapping blocks render side-by-side in separate columns
  await seed(() => {
    window.db.data.items = [
      { id: "ov1", date: "2026-12-14", title: "重叠A", start: 600, len: 120 },
      { id: "ov2", date: "2026-12-14", title: "重叠B", start: 630, len: 60 },
      { id: "ov3", date: "2026-12-14", title: "重叠C", start: 660, len: 60 },
    ];
  });
  const ovRects = await loc("#axis .block.overlap").evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect()),
  );
  assert.equal(ovRects.length, 3);
  assert(ovRects[0].right <= ovRects[1].left + 1);
  assert(ovRects[1].right <= ovRects[2].left + 1);
  console.log(
    "PASS always-visible clocks, inbox reopen, dirty item->schedule, proportional axis, drag/conflict/Esc/resize, empty click create, overlap lanes",
  );
  await page.goto(url + "/capture.html");
  await loc("input").fill("明天带上手写的采访提纲");
  await shot("quick", 490, 108);
  const entry = loc("input");
  const selection = () =>
    entry.evaluate((e) => [
      e.value,
      e.selectionStart,
      e.selectionEnd,
      e.selectionDirection,
      e === document.activeElement,
    ]);
  const drags = () => page.evaluate(() => window.drags || 0);
  const move = async (x, y, dx, dy, button = "left") => {
    await page.mouse.move(x, y);
    await page.mouse.down({ button });
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    await page.mouse.up({ button });
  };
  await entry.fill("keep selection 划出选区");
  await move(70, 32, 218, 57);
  assert((await selection())[2] > 1);
  await page.mouse.dblclick(84, 32);
  const selected = await selection();
  assert.equal(selected[0].slice(selected[1], selected[2]).trim(), "keep");
  assert.equal(await drags(), 0);
  console.log("PASS select beyond input and double click", selected);
  for (const [x, y] of [
    [0, 0],
    [489, 0],
    [0, 107],
    [489, 107],
    [245, 107],
    [32, 35],
    [60, 35],
    [37, 84],
    [245, 84],
    [446, 84],
  ]) {
    const prior = await drags();
    await move(x, y, x > 300 ? -15 : 15, y > 50 ? -10 : 10);
    assert.equal(await drags(), prior + 1);
    assert.deepEqual(await selection(), selected);
    console.log("PASS grab, input focus and selection retained", x, y);
  }
  await entry.evaluate((e) => e.setSelectionRange(3, 3));
  const caret = await selection();
  await move(245, 84, 10, 4);
  assert.deepEqual(await selection(), caret);
  const count = await drags();
  await move(245, 85, 40, 10, "right");
  await page.keyboard.down("Control");
  await move(245, 85, 40, 10);
  await page.keyboard.up("Control");
  await page.keyboard.press("Tab");
  assert(await loc("button").evaluate((e) => document.activeElement === e));
  await page.keyboard.press("Shift+Tab");
  assert((await selection())[4]);
  await entry.evaluate((e) => {
    e.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true }),
    );
    for (const key of ["Escape", "Enter"])
      e.dispatchEvent(
        new KeyboardEvent("keydown", { key, isComposing: true, bubbles: true }),
      );
    e.form.requestSubmit();
  });
  await move(245, 82, 30, 2);
  await entry.evaluate((e) =>
    e.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })),
  );
  assert.equal(await drags(), count);
  assert(!(await page.evaluate(() => window.dismissed)));
  assert.equal((await db()).inbox.length, 2);
  console.log("PASS caret, right button, Control click, Tab, synthetic IME");
  const failure =
    "本地写入失败，请检查磁盘剩余空间和数据目录的写入权限。保留本次内容后请重试。".repeat(
      3,
    );
  await page.evaluate((e) => (window.fail = e), failure);
  await click("button");
  const alert = loc("[role=alert]");
  assert.equal(await alert.getAttribute("title"), failure);
  assert(
    await alert.evaluate(
      (e) =>
        e.scrollWidth > e.clientWidth &&
        getComputedStyle(e).overflow === "hidden",
    ),
  );
  assert.equal(await drags(), count);
  await shot("quick-error", 490, 108);
  await entry.focus();
  await move(39, 83, 50, 0);
  assert.equal(await drags(), count + 1);
  console.log("PASS button, full error title, drag on error text");
  await page.evaluate(() => (window.fail = null));
  await entry.fill("明天带上手写的采访提纲");
  await page.keyboard.press("Enter");
  assert(await page.evaluate(() => window.dismissed));
  assert.equal((await db()).inbox[0].text, "明天带上手写的采访提纲");
  await page.evaluate(() => (window.dismissed = false));
  await loc("input").fill("cancel");
  await esc();
  assert(await page.evaluate(() => window.dismissed));
  assert.equal((await db()).inbox.length, 3);
  console.log(
    "PASS Web capture Enter/Esc dismiss requests, system focus not simulated",
  );
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
