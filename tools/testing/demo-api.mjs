/** The DEMO page's API (`.claude/rules/deploy.md`, **The demo deployment**): the tests' own made-up
 *  book and account, stamped with the time of each read so the page reads as live, and every write
 *  refused because nothing here is stored.
 *
 *      node tools/testing/demo-api.mjs        DEMO_API_PORT (31418) unless set
 *
 *  NEVER the service: it reads no database, `.env`, account or Provider, and its port guard keeps it
 *  off the live API's, where it would be mistaken for the real thing (and could not even start).
 */
import { stubApi } from "./stubApi.mjs";

const port = Number(process.env.DEMO_API_PORT ?? 31418);
const TAKEN = { 31415: "the live API's", 31416: "the live page's", 31417: "`make serve`'s" };
if (TAKEN[port]) {
  console.error(`demo-api: ${port} is ${TAKEN[port]}; set DEMO_API_PORT`);
  process.exit(1);
}
const api = await stubApi({ now: () => new Date(), port });
console.log(`the demo API on 127.0.0.1:${api.port}, made-up data, no writes`);
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => { api.close(); process.exit(0); });
