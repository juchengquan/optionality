/** The process's log: every entry starts with the time, to the second, in the zone the owner reads (#576).
 *
 *  Imported FIRST by `main.ts`, and by nothing else: it works by being loaded. Whatever the process writes
 *  afterwards goes through it, a vendor's own library included, since they all write with `console` — so
 *  no caller asks for the time, and none can forget it. launchd puts both streams in one file and adds
 *  nothing of its own: the bot's connection to Telegram failed 104 times in three days of December 2026,
 *  and the log could not say when one of them was.
 *
 *  An entry is one call, and has one time however many lines it runs to. The words after the time are the
 *  ones the caller gave, and are never a format: a message may hold a `%`, and `console.log("100%s", x)`
 *  would otherwise eat it.
 *
 *  `DISPLAY_TZ` is read from the environment and not from Settings, because the first entry may be the one
 *  saying that the Settings could not be read, or that the port is taken (`main.ts`).
 *
 *  What it cannot reach is what Node says before any of our code runs: a file `--env-file` names that is not
 *  there, or a module it cannot find.
 */
import { inspect } from "node:util";

import { displayTime } from "optionality/domain/timefmt";
import { knownZone } from "./env.ts";

const zone = knownZone(process.env.DISPLAY_TZ ?? "");

for (const level of ["debug", "info", "log", "warn", "error"] as const) {
  const write = console[level].bind(console);
  console[level] = (...said: unknown[]) => {
    const words = said.map((x) => (typeof x === "string" ? x : inspect(x))).join(" ");
    write(`${displayTime(new Date(), zone)} ${words}`); // one string, which console prints as it is
  };
}

/** Node prints a warning straight to stderr, so its printer is replaced by one that says the same through
 *  the console. */
process.removeAllListeners("warning");
process.on("warning", (warning: Error & { code?: string; detail?: string }) => {
  const code = warning.code ? `[${warning.code}] ` : "";
  const detail = warning.detail ? `\n${warning.detail}` : "";
  console.error(`(node:${process.pid}) ${code}${warning.name}: ${warning.message}${detail}`);
});

/** Every way out of this process says so on the way.
 *
 *  On 2026-10-16 the service restarted at 15:55:45 and nothing in its own log said why: no
 *  `SIGTERM: stopping`, no crash report for it, no launchd record.
 *
 *  Explained on 2026-10-17, and it was not this service: the MACHINE panicked. The report is
 *  /Library/Logs/DiagnosticReports/panic-full-2026-10-16-155443.0002.panic — "userspace watchdog
 *  timeout: no successful checkins from WindowServer in 120 seconds" — after half an hour of memory
 *  pressure (two JetsamEvents at 14:59, with a python3.12 outside this repo at ~38 GB and fseventsd
 *  at ~45 GB). `last` shows a reboot at 15:33 with no shutdown before it, which is what a panic
 *  looks like. A panic signals nothing, so no handler below could have logged it.
 *
 *  It did not heal itself either. LaunchAgents load at GUI login, not at boot, and FileVault is on,
 *  which disables automatic login: nothing ran — no API, no alarms, no bot — until the console
 *  login at 15:55, 22 minutes later. That login also loaded the retired Python agent's plist, which
 *  then crash-looped against this port from 15:56:12 until it was found and retired a day later.
 *  For the next unexplained restart, look first at `last` (a reboot with no shutdown) and at
 *  DiagnosticReports for a `.panic`.
 *
 *  These three turn a restart that IS this process's into something readable. `exit` fires for
 *  every path out — a clean stop, an uncaught throw, a drained event loop, an explicit exit — so
 *  the log always ends with a line saying which. The two before it exist because an unhandled
 *  rejection or an uncaught exception otherwise takes the process down with its reason on stderr and
 *  nothing tying it to this service, nor saying when. Both still exit non-zero: a server that keeps
 *  serving after an unhandled rejection is in a state nobody has reasoned about, which is worse than a
 *  restart launchd will perform anyway.
 */
process.on("uncaughtException", (err) => {
  console.error("FATAL uncaughtException — exiting:", err);
  process.exit(1);
});
process.on("unhandledRejection", (reason) => {
  console.error("FATAL unhandledRejection — exiting:", reason);
  process.exit(1);
});
process.on("exit", (code) => {
  console.error(`process exiting with code ${code} (pid ${process.pid})`);
});
