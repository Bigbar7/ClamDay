import { collect } from "./model.js";
import { invoke, read, write, message } from "./bridge.js";
const input = document.querySelector("input");
const hint = document.querySelector("[role=alert]");
let busy = false;
let composing = false;
input.addEventListener("compositionstart", () => (composing = true));
input.addEventListener("compositionend", () => (composing = false));
document.body.addEventListener("mousedown", (e) => {
  if (e.target.closest("input, button")) return;
  // Keep the WebView from blurring the input or collapsing its selection.
  e.preventDefault();
  if (composing || e.button !== 0 || e.buttons !== 1 || e.ctrlKey) return;
  invoke("drag_capture").catch(() => {});
});
window.addEventListener("focus", () => input.focus());
async function close() {
  input.value = "";
  hint.textContent = "回车收入收集箱";
  hint.removeAttribute("title");
  await invoke("dismiss");
}
document.addEventListener("keydown", (e) => {
  if (composing || e.isComposing || e.keyCode === 229) return;
  if (e.key === "Escape" && !busy) close();
});
document.querySelector("form").onsubmit = async (e) => {
  e.preventDefault();
  if (!input.value.trim() || busy || composing) return;
  busy = true;
  input.readOnly = true;
  try {
    for (let attempt = 0; ; attempt++) {
      const { rev, data } = await read();
      collect(data, input.value, false, true);
      try {
        await write(rev, data);
        break;
      } catch (e) {
        if (e !== "CONFLICT" || attempt >= 2) throw e;
      }
    }
    await close();
  } catch (e) {
    hint.textContent = message(e);
    hint.title = message(e);
  } finally {
    busy = false;
    input.readOnly = false;
  }
};
input.focus();
