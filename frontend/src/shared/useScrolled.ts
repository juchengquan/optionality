import { useEffect } from "react";

/** Says on the document, as `data-nx-scrolled`, that the page is scrolled off its top. A browser's bounce
 *  past the end of a page lifts everything on it, the held header too (the owner, 2026-12-24), so
 *  next.css stops it; at the very top a finger keeps it, since pull-to-refresh is that same bounce. */
export function useScrolled(): void {
  useEffect(() => {
    const root = document.documentElement;
    const say = () => { root.toggleAttribute("data-nx-scrolled", window.scrollY > 0); };
    say();
    window.addEventListener("scroll", say, { passive: true });
    return () => { window.removeEventListener("scroll", say); root.removeAttribute("data-nx-scrolled"); };
  }, []);
}
