import type { Execution, Phase } from "./release.ts";

export interface PhaseTime {
  phase: Phase;
  result: "pass" | "fail";
  durationMs: number;
}

// The end of one operation is the next progress boundary. Do not count
// the time spent recording that update or pacing the simulated UI.
export async function withPhaseTimes<T>(
  work: (progress: Execution["progress"]) => Promise<T>,
  begin: Execution["progress"],
  completed: (value: PhaseTime) => void,
  now = () => performance.now(),
): Promise<T> {
  let active: { phase: Phase; start: number } | undefined;
  function end(result: PhaseTime["result"]) {
    if (!active) return;
    const { phase, start } = active;
    active = undefined;
    const elapsed = now() - start;
    if (!Number.isFinite(elapsed)) return;
    try {
      completed({ phase, result, durationMs: Math.max(0, Math.min(3600000, Math.round(elapsed))) });
    } catch {
      // An unavailable diagnostic sink must not decide a release.
    }
  }
  try {
    const output = await work(async (phase) => {
      end("pass");
      await begin(phase);
      active = { phase, start: now() };
    });
    end("pass");
    return output;
  } catch (error) {
    end("fail");
    throw error;
  }
}
