import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { api } from "./api";
import "./styles.css";

let lastErrAt = 0;
let errCount = 0;
function reportWindowError(source: string, message: string) {
  const now = Date.now();
  if (now - lastErrAt > 5000) {
    lastErrAt = now;
    errCount = 0;
  }
  if (errCount >= 10) return;
  errCount++;
  void api.logFrontendEvent("ERROR", source, message.slice(0, 600)).catch(() => {});
}

window.addEventListener("error", (ev) => {
  const loc = ev.filename ? `${ev.filename}:${ev.lineno}:${ev.colno}` : "window";
  reportWindowError(loc, ev.message || String(ev.error || "Unknown error"));
});

window.addEventListener("unhandledrejection", (ev) => {
  const reason = ev.reason;
  const msg = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
  reportWindowError("promise", msg);
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
