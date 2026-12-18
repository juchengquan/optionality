/** The instruments `settle()` reads (`settle.ts`), installed before any test file's code runs, so
 *  every fake fetch and every timer the page sets is counted from the start. */
import { installSettle } from "./settle";

installSettle();
