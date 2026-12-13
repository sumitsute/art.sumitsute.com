import { after } from "next/server";

/** Runs a task later, without the caller waiting for it. */
export type ScheduleTask = (task: () => Promise<void>) => void;

/**
 * Runs a side task (an email, a Telegram message) without the caller waiting
 * for it. Never throws; a failure is logged under `label`.
 */
export type RunInBackground = (label: string, task: () => Promise<unknown>) => void;

/**
 * Builds a RunInBackground on top of a scheduler. Each task runs on its own,
 * so one failure doesn't stop the others. If the scheduler refuses (e.g.
 * `after()` outside a request), the task runs straight away instead.
 */
export function createBackgroundRunner(schedule: ScheduleTask): RunInBackground {
  return (label, task) => {
    const run = async () => {
      try {
        await task();
      } catch (err) {
        console.error(`[background] ${label} failed:`, err);
      }
    };
    try {
      schedule(run);
    } catch (err) {
      console.error(`[background] Could not schedule ${label}; running it now:`, err);
      void run();
    }
  };
}

/**
 * Runs the task after the response is sent. Unlike a promise nobody awaits,
 * the platform keeps the function alive until the task finishes, so the work
 * isn't dropped when the response goes out.
 */
export const runAfterResponse: RunInBackground = createBackgroundRunner((task) => after(task));
