import { note } from "./diagnostics.ts";

const limit = 512 * 1024;
type Toast = (message: string) => void;

export function acceptsSource(text: string, toast: Toast) {
  const large =
    text.length > limit ||
    (text.length > Math.floor(limit / 3) && new TextEncoder().encode(text).length > limit);
  if (!large && text.isWellFormed() && !text.includes("\0")) return true;
  toast(
    large
      ? "Edit rejected. Keep the file at or below 512 KiB."
      : "Edit rejected. Use valid text without null characters.",
  );
  note("edit", "fail", large ? "capacity" : "validation");
  return false;
}

// Reject an impossible single insertion before wrapping or tokenizing it.
// The final document check still covers multi-cursor edits, composition,
// undo, indentation changes and programmatic updates.
export type ReadSelection = () =>
  { start: number; end: number; value: string; multiple: boolean } | undefined;
export function guardInsertions(host: HTMLElement, toast: Toast, read: ReadSelection) {
  function check(event: Event) {
    if (
      !event.cancelable ||
      !(event.target instanceof Element) ||
      !event.target.closest(".monaco-host, .text-editor")
    )
      return;
    const text =
      event.type === "paste"
        ? (event as ClipboardEvent).clipboardData?.getData("text/plain")
        : (event as InputEvent).data;
    if (!text) return;
    let candidate = text;
    if (text.length <= limit * 2) {
      candidate = text.replace(/\r\n?/g, "\n");
      // Monaco can split a paste into separate model changes. Check the
      // entire single-selection replacement before accepting its first part.
      const paste = event.type === "paste" || (event as InputEvent).inputType === "insertFromPaste";
      if (paste || ((event as InputEvent).inputType === "insertText" && text.length > 1)) {
        const el = event.target;
        const range =
          el instanceof HTMLTextAreaElement && el.matches(".text-editor")
            ? { start: el.selectionStart, end: el.selectionEnd, value: el.value, multiple: false }
            : read();
        if (range && !range.multiple)
          candidate = range.value.slice(0, range.start) + candidate + range.value.slice(range.end);
      }
    }
    if (acceptsSource(candidate, toast)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  host.addEventListener("paste", check, true);
  host.addEventListener("beforeinput", check, true);
  return () => {
    host.removeEventListener("paste", check, true);
    host.removeEventListener("beforeinput", check, true);
  };
}
