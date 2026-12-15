import { HOUR_HEIGHT, escape as esc, fmt, hh } from "./view.js";
import { hasOverlap, today } from "./model.js";

const DRAG_THRESHOLD = 6;

export function initTimelineDrag({
  getState,
  getDate,
  isBusy,
  isDialogOpen,
  onSchedule,
  onToast,
}) {
  let drag = null;
  let suppressNextClick = false;
  const armClickSuppress = () => {
    suppressNextClick = true;
    setTimeout(() => {
      suppressNextClick = false;
    }, 0);
  };

  const canDrag = () =>
    window.matchMedia("(min-width: 1040px) and (pointer: fine)").matches;

  function hideGhost() {
    const ghost = document.querySelector("#axis .axis-ghost");
    if (!ghost) return;
    ghost.hidden = true;
    ghost.className = "axis-ghost";
    ghost.innerHTML = "";
  }

  function showGhost(track, first, start, len, valid, reason = "") {
    const ghost = track.querySelector(".axis-ghost");
    if (!ghost) return;
    const top =
      Math.round(((start - first * 60) / 60) * HOUR_HEIGHT * 100) / 100;
    const visualEnd = Math.min(1440, start + len);
    const visualLen = Math.max(15, visualEnd - start);
    const height = Math.max(16, Math.round((visualLen / 60) * HOUR_HEIGHT) - 2);
    ghost.hidden = false;
    ghost.style.top = top + "px";
    ghost.style.height = height + "px";
    ghost.className =
      "axis-ghost " +
      (valid ? "valid" : "invalid") +
      (top < 26 ? " ghost-top-in" : "");
    const range = `${hh(start)}–${hh(visualEnd)}`;
    const text = valid ? `${range} · ${fmt(len)}` : `${range} · ${reason}`;
    ghost.innerHTML = `<span class="ghost-label">${esc(text)}</span>`;
  }

  function cleanup() {
    if (!drag) return;
    if (drag.chip) drag.chip.remove();
    if (drag.originEl) {
      drag.originEl.classList.remove("dragging-origin", "resizing");
    }
    hideGhost();
    document.body.classList.remove("is-dragging", "is-resizing");
    drag = null;
  }

  function updateEntryDrag(e) {
    if (drag.chip) {
      drag.chip.style.left = e.clientX + 14 + "px";
      drag.chip.style.top = e.clientY + 12 + "px";
    }
    const track = document.querySelector("#axis .axis-track");
    const axisPanel = document.querySelector("#axis .panel");
    if (!track || !axisPanel) {
      drag.target = null;
      hideGhost();
      return;
    }
    const panelRect = axisPanel.getBoundingClientRect();
    const trackRect = track.getBoundingClientRect();
    const insideX =
      e.clientX >= panelRect.left - 8 && e.clientX <= panelRect.right + 8;
    const insideY =
      e.clientY >= trackRect.top - 24 && e.clientY <= trackRect.bottom + 24;
    if (!insideX || !insideY) {
      drag.target = null;
      hideGhost();
      return;
    }
    const first = Number(track.dataset.first);
    const last = Number(track.dataset.last);
    const rawMin =
      first * 60 + ((e.clientY - trackRect.top) / HOUR_HEIGHT) * 60;
    const maxStart = Math.min(1425, last * 60 - 15);
    const snapped = Math.max(
      first * 60,
      Math.min(maxStart, Math.round(rawMin / 15) * 15),
    );
    const s = getState();
    const date = getDate();
    const overDay = snapped + drag.len > 1440;
    const overlap = !overDay && hasOverlap(s, date, drag.id, snapped, drag.len);
    const valid = !overDay && !overlap;
    const reason = overDay ? "超出当天" : overlap ? "时段重叠" : "";
    drag.target = { start: snapped, len: drag.len, valid, overDay, overlap };
    showGhost(track, first, snapped, drag.len, valid, reason);
  }

  function updateMoveDrag(e) {
    const track = document.querySelector("#axis .axis-track");
    if (!track) return;
    const trackRect = track.getBoundingClientRect();
    const first = Number(track.dataset.first);
    const last = Number(track.dataset.last);
    const blockTopY = e.clientY - drag.grabOffsetY - trackRect.top;
    const rawMin = first * 60 + (blockTopY / HOUR_HEIGHT) * 60;
    const maxStart = Math.min(1425, last * 60 - 15);
    const snapped = Math.max(
      first * 60,
      Math.min(maxStart, Math.round(rawMin / 15) * 15),
    );
    const s = getState();
    const date = getDate();
    const overDay = snapped + drag.len > 1440;
    const overlap = !overDay && hasOverlap(s, date, drag.id, snapped, drag.len);
    const valid = !overDay && !overlap;
    const reason = overDay ? "超出当天" : overlap ? "时段重叠" : "";
    drag.target = { start: snapped, len: drag.len, valid, overDay, overlap };
    showGhost(track, first, snapped, drag.len, valid, reason);
  }

  function updateResizeDrag(e) {
    const track = document.querySelector("#axis .axis-track");
    if (!track) return;
    const trackRect = track.getBoundingClientRect();
    const first = Number(track.dataset.first);
    const bottomMin =
      first * 60 + ((e.clientY - trackRect.top) / HOUR_HEIGHT) * 60;
    const snappedEnd = Math.round(bottomMin / 15) * 15;
    const clampedEnd = Math.max(
      drag.origStart + 15,
      Math.min(drag.maxEnd, snappedEnd),
    );
    const newLen = clampedEnd - drag.origStart;
    const s = getState();
    const date = getDate();
    const overlap = hasOverlap(s, date, drag.id, drag.origStart, newLen);
    const valid = !overlap && drag.origStart + newLen <= 1440;
    drag.target = {
      start: drag.origStart,
      len: newLen,
      valid,
      overDay: false,
      overlap,
    };
    showGhost(
      track,
      first,
      drag.origStart,
      newLen,
      valid,
      overlap ? "时段重叠" : "",
    );
  }

  document.addEventListener(
    "pointerdown",
    () => {
      suppressNextClick = false;
    },
    true,
  );

  document.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !canDrag() || isBusy() || isDialogOpen()) return;
    const s = getState();
    if (!s) return;

    const resizeHandle = e.target.closest("#axis .resize-handle");
    if (resizeHandle) {
      const id = resizeHandle.dataset.resizeId;
      const item = s.items.find((x) => x.id === id);
      if (!item || item.done || item.start == null) return;
      e.preventDefault();
      e.stopPropagation();
      const originEl = resizeHandle.closest(".block");
      const nextStarts = today(s, getDate())
        .filter(
          (b) =>
            b.id !== id && b.start != null && b.start >= item.start + item.len,
        )
        .map((b) => b.start);
      const maxEnd = Math.min(1440, ...nextStarts);
      drag = {
        mode: "resize",
        id,
        origStart: item.start,
        origLen: item.len,
        maxEnd,
        startX: e.clientX,
        startY: e.clientY,
        active: true,
        originEl,
        target: {
          start: item.start,
          len: item.len,
          valid: true,
          overDay: false,
          overlap: false,
        },
      };
      originEl?.classList.add("resizing");
      document.body.classList.add("is-dragging", "is-resizing");
      updateResizeDrag(e);
      return;
    }

    const block = e.target.closest("#axis .block:not(.done)");
    if (block) {
      if (e.target.closest(".tick, .resize-handle")) return;
      const id = block.dataset.id;
      const item = s.items.find((x) => x.id === id);
      if (!item || item.done || item.start == null) return;
      const rect = block.getBoundingClientRect();
      drag = {
        mode: "move",
        id,
        origStart: item.start,
        len: item.len,
        startX: e.clientX,
        startY: e.clientY,
        grabOffsetY: e.clientY - rect.top,
        active: false,
        originEl: block,
        target: null,
      };
      return;
    }

    const entry = e.target.closest("#today .entry:not(.done)");
    if (entry) {
      if (
        e.target.closest(
          ".tick, .schedule, [data-act='star'], [data-act='check'], [data-act='schedule'], button:not(.title), input, textarea, select, a, form",
        )
      ) {
        return;
      }
      const id = entry.dataset.id;
      const item = s.items.find((x) => x.id === id);
      if (!item || item.done) return;
      const len = Math.max(15, item.len || item.est || 30);
      drag = {
        mode: "entry",
        id,
        title: item.title,
        len,
        startX: e.clientX,
        startY: e.clientY,
        active: false,
        originEl: entry,
        chip: null,
        target: null,
      };
    }
  });

  document.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!drag.active) {
      if (
        Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) <
        DRAG_THRESHOLD
      ) {
        return;
      }
      drag.active = true;
      document.body.classList.add("is-dragging");
      if (drag.mode === "entry") {
        const chip = document.createElement("div");
        chip.className = "drag-chip";
        chip.innerHTML = `<b>${esc(drag.title)}</b><small>${esc(fmt(drag.len))}</small>`;
        document.body.appendChild(chip);
        drag.chip = chip;
      } else if (drag.mode === "move") {
        drag.originEl?.classList.add("dragging-origin");
      }
    }
    e.preventDefault();
    if (drag.mode === "entry") updateEntryDrag(e);
    else if (drag.mode === "move") updateMoveDrag(e);
    else if (drag.mode === "resize") updateResizeDrag(e);
  });

  document.addEventListener("pointerup", () => {
    if (!drag) return;
    const current = drag;
    const wasActive = current.active;
    cleanup();
    if (!wasActive) return;
    armClickSuppress();
    const target = current.target;
    if (!target) return;
    if (current.mode === "entry") {
      if (target.valid) onSchedule(current.id, target.start, target.len);
      else
        onToast(
          target.overDay
            ? "超出当天 24:00，未调整"
            : "该时段与其他安排重叠，未调整",
        );
    } else if (current.mode === "move") {
      if (!target.valid) {
        onToast(
          target.overDay
            ? "超出当天 24:00，已复位"
            : "该时段与其他安排重叠，已复位",
        );
      } else if (target.start !== current.origStart) {
        onSchedule(current.id, target.start, target.len);
      }
    } else if (current.mode === "resize") {
      if (!target.valid) {
        onToast("该时段与其他安排重叠，已复位");
      } else if (target.len !== current.origLen) {
        onSchedule(current.id, target.start, target.len);
      }
    }
  });

  document.addEventListener("pointercancel", () => {
    if (drag) cleanup();
  });

  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && drag) {
        e.preventDefault();
        e.stopPropagation();
        if (drag.active) armClickSuppress();
        cleanup();
      }
    },
    true,
  );

  document.addEventListener(
    "click",
    (e) => {
      if (suppressNextClick) {
        suppressNextClick = false;
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );

  return {
    isActive: () => Boolean(drag?.active),
    isClickSuppressed: () => suppressNextClick,
  };
}
