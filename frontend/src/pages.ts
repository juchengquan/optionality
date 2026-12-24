/** The dashboard's two pages and where each is (#471): the book at the bundle's base (`BASE_URL`,
 *  `/opt/`), the IBKR account at `account` under it. Pure, so the book's header and the account
 *  page link to each other without either importing the other. */

export type PageName = "account" | "book";

const rooted = (base: string) => (base.endsWith("/") ? base : `${base}/`);

/** The page at `path` under `base`: `account` for `/opt/account`, with or without its slash, and
 *  the book for anything else — an unknown path falls through to the book, as it always has.
 *
 *  Self-contained, naming nothing outside its own body, because it is also written into
 *  `index.html` as text (`preload.ts`, #483): the page's own code is asked for there, by this same
 *  rule, before any module has arrived. */
export function pageAt(path: string, base: string): PageName {
  const root = base.endsWith("/") ? base : `${base}/`;
  if (!path.startsWith(root)) return "book";
  return /^account\/?$/.test(path.slice(root.length)) ? "account" : "book";
}

/** Where the account page is, under `base`. */
export const accountHref = (base: string) => `${rooted(base)}account`;
/** Where the book is, under `base`. */
export const bookHref = (base: string) => rooted(base);
/** Where the SPX reports are (#554): a site of their own beside this one, at the root of the same
 *  address and never under `base` — `/opt/spx/` would fall through to the book. */
export const REPORTS_HREF = "/spx/";
