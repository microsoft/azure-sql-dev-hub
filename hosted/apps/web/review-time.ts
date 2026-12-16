// Only the last visible inspection of the exact reviewable revision counts.
// The stopwatch never needs to retain a pull number, account or source.
export function reviewTime(visible: boolean, now = () => performance.now()) {
  let elapsed = 0;
  let start = visible ? now() : undefined;
  function read() {
    return elapsed + (start === undefined ? 0 : Math.max(0, now() - start));
  }
  return {
    read,
    setVisible(next: boolean) {
      if (next === (start !== undefined)) return;
      elapsed = read();
      start = next ? now() : undefined;
    },
  };
}
