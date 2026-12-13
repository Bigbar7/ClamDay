import { day } from "./model.js";
import { validate } from "./transfer.js";
export const invoke = (name, args) => window.__TAURI__.core.invoke(name, args);
export async function read() {
  const snapshot = await invoke("load");
  validate(snapshot.data);
  return snapshot;
}
export const write = (expected, data, restore = false, date = day()) =>
  invoke("save", { expected, data: validate(data), restore, date });
export function message(e) {
  if (e === "CONFLICT")
    return "其他窗口已保存新内容，本次未写入。请刷新后重试。";
  if (e === "DATE_CHANGED") return "日期已变更，请刷新后重新操作。";
  return String(e.message || e);
}
