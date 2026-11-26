(() => {
  const template = `
    <header class="manual-sync-header">
      <h2 id="manualSyncTitle">IMS Sync</h2>
      <button class="manual-sync-close" type="button" aria-label="Close">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
      </button>
    </header>
    <section class="manual-sync-available">
      <p class="manual-sync-label">Available System</p>
      <button type="button" class="manual-sync-system">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2m2 6a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2"/></svg>
        <strong></strong><span class="manual-sync-state"></span>
      </button>
      <p class="manual-sync-message" role="status" aria-live="polite"></p>
    </section>
    <section class="manual-sync-confirm" hidden>
      <p>Send the pending updates from iWeb Apuya - IMS to DSS-APUYA SYSTEM?</p>
      <p class="manual-sync-count"></p>
      <div class="manual-sync-actions">
        <button class="manual-sync-cancel" type="button">Cancel</button>
        <button class="manual-sync-send" type="button">Yes, sync</button>
      </div>
    </section>`;

  window.attachImsManualSync = function ({ trigger, systemName, getClient }) {
    if (!trigger) return;
    const dialog = document.createElement("dialog");
    dialog.className = "manual-sync-dialog";
    dialog.setAttribute("aria-labelledby", "manualSyncTitle");
    dialog.innerHTML = template;
    document.body.append(dialog);
    const node = (selector) => dialog.querySelector(selector);
    const title = node("h2");
    const available = node(".manual-sync-available");
    const confirmation = node(".manual-sync-confirm");
    const close = node(".manual-sync-close");
    const system = node(".manual-sync-system");
    const state = node(".manual-sync-state");
    const message = node(".manual-sync-message");
    const cancel = node(".manual-sync-cancel");
    const send = node(".manual-sync-send");
    system.querySelector("strong").textContent = systemName;
    trigger.setAttribute("aria-haspopup", "dialog");

    let view;
    let timer;
    let generation = 0;
    let starting = false;

    function status(kind, label, detail, enabled = false) {
      state.dataset.kind = kind;
      state.textContent = label;
      message.dataset.kind = kind;
      if (message.textContent !== detail) message.textContent = detail;
      system.disabled = !enabled;
    }

    async function request(body) {
      const client = await getClient();
      if (!client) throw new Error("Sign in to check for pending updates.");
      const { data, error } = await client.functions.invoke("ims-manual-sync", { body });
      if (error) {
        const detail = await error.context?.json?.().catch(() => null);
        throw new Error(detail?.error || "Could not check the connection. Try again shortly.");
      }
      return data;
    }

    function render(result) {
      view = result;
      const pending = result.pending || 0;
      const batch = result.batch;
      const suffix = pending ? ` ${pending} update(s) waiting for confirmation.` : "";
      if (result.busy || batch?.state === "running") {
        const progress = batch?.state === "running" ? ` ${batch.delivered} of ${batch.total} updates received by DSS.` : "";
        status("running", "Syncing…", `A confirmed sync is in progress.${progress}${suffix}`);
      } else if (batch?.state === "failed") {
        status("failed", pending ? "Tap to connect" : "Failed",
          `Sync incomplete. DSS received ${batch.delivered} of ${batch.total} updates.${suffix}`, pending > 0);
      } else if (batch?.state === "success") {
        status("success", pending ? "Tap to connect" : "Success",
          `Sync successful. DSS received ${batch.delivered} update(s).${suffix}`, pending > 0);
      } else if (pending) {
        status("ready", "Tap to connect", `${pending} update(s) waiting for confirmation.`, true);
      } else {
        status("idle", "Up to date", "No IMS updates are waiting to be synced.");
      }
    }

    function schedule() {
      clearTimeout(timer);
      if (dialog.open && confirmation.hidden && !starting) timer = setTimeout(check, 4000);
    }

    async function check() {
      const current = ++generation;
      try {
        const next = await request({ action: "status" });
        if (current === generation && dialog.open) render(next);
      } catch (error) {
        if (current === generation && dialog.open) status("failed", "Unavailable", error.message);
      } finally {
        if (current === generation) schedule();
      }
    }

    function showAvailable() {
      title.textContent = "IMS Sync";
      available.hidden = false;
      confirmation.hidden = true;
    }

    trigger.addEventListener("click", () => {
      if (dialog.open) return;
      showAvailable();
      dialog.showModal();
      status("running", "Checking…", "Checking for pending IMS updates.");
      close.focus();
      void check();
    });
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) {
        const bounds = dialog.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right ||
            event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
      }
    });
    dialog.addEventListener("close", () => {
      generation++;
      clearTimeout(timer);
      trigger.focus();
    });
    system.addEventListener("click", () => {
      if (!view?.pending || view.busy) return;
      generation++;
      clearTimeout(timer);
      title.textContent = "Confirm sync";
      available.hidden = true;
      confirmation.hidden = false;
      node(".manual-sync-count").textContent = `${view.pending} update(s) in this batch.`;
      cancel.focus();
    });
    cancel.addEventListener("click", () => {
      showAvailable();
      system.focus();
      void check();
    });
    send.addEventListener("click", async () => {
      if (starting) return;
      starting = true;
      const current = ++generation;
      const reviewedThrough = view.reviewedThrough;
      showAvailable();
      status("running", "Syncing…", "Starting the confirmed sync.");
      close.focus();
      try {
        const result = await request({ action: "start", requestId: crypto.randomUUID(), reviewedThrough });
        if (current === generation && dialog.open) render(result);
      } catch (error) {
        if (current === generation && dialog.open) status("failed", "Failed", error.message);
      } finally {
        starting = false;
        schedule();
      }
    });
  };
})();
