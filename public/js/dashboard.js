// APUYA: DSS - Dashboard page behavior.
// Shared shell behavior (sidebar, toasts, search, topbar buttons) is in portal.js.

document.addEventListener("DOMContentLoaded", () => {
  // Arriving from the bell icon on another page (dashboard.html#alerts):
  // scroll to the alerts and give the panel a brief highlight.
  if (window.location.hash === "#alerts") {
    const section = document.getElementById("alerts");
    const panel = document.getElementById("alertsPanel");
    if (section) section.scrollIntoView({ block: "start" });
    if (panel) {
      panel.classList.add("is-flash");
      window.setTimeout(() => panel.classList.remove("is-flash"), 1800);
    }
  }
});
