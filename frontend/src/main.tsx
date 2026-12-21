import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { Page } from "./Page";
import { PageBoundary } from "./PageBoundary";

// Flock's dark mode is a class on <html>; the system's preference sets it, and keeps setting it
// (a test's jsdom has no matchMedia: there the class is simply never set)
const scheme = window.matchMedia?.("(prefers-color-scheme: dark)");
const syncScheme = () => document.documentElement.classList.toggle("dark", scheme?.matches ?? false);
syncScheme();
scheme?.addEventListener("change", syncScheme);

const root = document.getElementById("root");
if (!root) throw new Error("#root missing from index.html");

createRoot(root).render(
  <StrictMode>
    <PageBoundary>
      <Page />
    </PageBoundary>
  </StrictMode>,
);
