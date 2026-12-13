import { collect } from "./model.js";
import { invoke, read, write, message } from "./bridge.js";
const input = document.querySelector("input");
const hint = document.querySelector("[role=alert]");
let busy = false;
window.addEventListener("focus", () => input.focus());
async function close() {
  input.value = "";
  hint.textContent = "回车收入收集箱";
  await invoke("dismiss");
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !busy && !e.isComposing) close();
});
document.querySelector("form").onsubmit = async (e) => {
  e.preventDefault();
  if (!input.value.trim() || busy) return;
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
