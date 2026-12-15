import { useState } from "react";

export function CopyAction({ text, label }: { text: string; label: string }) {
  const [manual, display] = useState(false);
  const [copied, setCopied] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      display(false);
    } catch {
      display(true);
    }
  }
  return (
    <>
      <button onClick={() => void copy()}>{label}</button>
      {text === copied && <span role="status">Copied</span>}
      {manual && (
        <label>
          Copy this text
          <textarea readOnly value={text} onFocus={(e) => e.target.select()} />
        </label>
      )}
    </>
  );
}
