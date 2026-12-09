// APUYA: DSS - Inventory & Tank Monitoring page.
// Data-holder mode: sample records are shown and every add / edit is kept in this
// browser (localStorage) until the IMS integration is live.

(function () {
  "use strict";

  const TANK_SIZES = ["5kg", "11kg", "22kg", "50kg"];
  const STOCK_PRODUCTS = window.ApuyaImsCatalog.stockProducts.map(([code, label]) => ({
    value: TANK_SIZES.find((size) => size.toUpperCase() === code) || code,
    label,
  }));
  STOCK_PRODUCTS.push({ value: "22kg", label: "22kg" });
  const BRANCHES = window.ApuyaImsCatalog.branches.map(([, label]) => label);
  const STOCK_BRANCHES = [
    { value: "", label: "Select branch", disabled: true },
    ...BRANCHES.map((value) => ({ value, label: window.ApuyaImsCatalog.branchOptionLabel(value) })),
  ];
  const TANK_STATUS = {
    full: { label: "Full", badge: "badge-green", color: "#05d77f" },
    empty: { label: "Empty", badge: "badge-gray", color: "#e28003" },
    defective: { label: "Defective", badge: "badge-red", color: "#e30404" },
  };
  const ICON = (name, size) =>
    '<svg class="icon" width="' + size + '" height="' + size + '" aria-hidden="true"><use href="#icon-' + name + '"></use></svg>';

  /* ---------------- data (Supabase, or this browser in demo mode) ---------------- */
  let inventory = [];
  let tanks = [];
  let trips = [];
  let imsInventoryEntries = [];
  let imsTankTransactions = [];
  let imsInventoryError = null;
  let imsInventoryLoading = false;
  let imsInventoryRealtime = "Connecting";
  let filterState = { branch: "", date: "", search: "" };
  let customDateRange = null;

  const EXPAND_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5" /></svg>';
  const EXIT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h5V3M21 8h-5V3M8 21v-5H3M16 21v-5h5" /></svg>';

  function normalizedBranchKey(value) {
    if (window.ApuyaImsCatalog && typeof window.ApuyaImsCatalog.branchKey === "function") {
      return window.ApuyaImsCatalog.branchKey(value);
    }
    return String(value || "").trim().toLowerCase();
  }

  function localDateKey(date) {
    if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return "";
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    ].join("-");
  }

  function parseFilterDate(value) {
    if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null;
    if (typeof value === "number" && Number.isFinite(value)) {
      const parsed = new Date(value);
      return Number.isFinite(parsed.getTime()) ? parsed : null;
    }
    const raw = String(value || "").trim();
    if (!raw) return null;
    const ymd = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (ymd) {
      return new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]));
    }
    const parsed = new Date(raw);
    return Number.isFinite(parsed.getTime()) ? parsed : null;
  }

  function dateRangeBounds(key, customRange, nowRef) {
    const active = String(key || "").trim();
    if (!active) return null;
    if (active === "custom-applied" && customRange && customRange.start instanceof Date && customRange.end instanceof Date) {
      const start = new Date(customRange.start.getFullYear(), customRange.start.getMonth(), customRange.start.getDate(), 0, 0, 0, 0);
      const end = new Date(customRange.end.getFullYear(), customRange.end.getMonth(), customRange.end.getDate(), 23, 59, 59, 999);
      return { start, end };
    }
    const now = nowRef instanceof Date && Number.isFinite(nowRef.getTime()) ? nowRef : new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    if (active === "today") return { start, end };
    if (active === "week") {
      const day = (start.getDay() + 6) % 7;
      start.setDate(start.getDate() - day);
      return { start, end };
    }
    if (active === "7d") {
      start.setDate(start.getDate() - 6);
      return { start, end };
    }
    if (active === "30d") {
      start.setDate(start.getDate() - 29);
      return { start, end };
    }
    if (active === "month") {
      start.setDate(1);
      return { start, end };
    }
    return null;
  }

  function calculateImsEmpties(entry) {
    return imsQuantity(entry && entry.sold) - imsQuantity(entry && entry.borrowed) + imsQuantity(entry && entry.returned);
  }

  function bindInventoryFullscreenToggle(config) {
    const target = config && config.target;
    const button = config && config.button;
    if (!target || !button) return { handleClick: async () => {}, destroy: () => {} };

    const openLabel = config.openLabel || "Open in full screen";
    const exitLabel = config.exitLabel || "Exit full screen";
    const bodyClass = config.bodyClass || "inventory-fullscreen-open";
    button.removeAttribute("title");

    const isFullscreen = () => document.fullscreenElement === target || target.classList.contains("is-fullscreen");

    const sync = () => {
      const active = isFullscreen();
      button.innerHTML = active ? EXIT_ICON : EXPAND_ICON;
      button.setAttribute("aria-label", active ? exitLabel : openLabel);
      button.setAttribute("aria-pressed", String(active));
      button.dataset.tooltip = active ? "Exit full screen" : "View full screen";
      button.removeAttribute("title");
      const anyFallback = Boolean(document.querySelector(".inv-fullscreen-card.is-fullscreen, .inv-fullscreen-section.is-fullscreen, .tank-table-card.is-fullscreen"));
      document.body.classList.toggle(bodyClass, anyFallback);
    };

    const enterFallback = () => {
      target.classList.add("is-fullscreen");
      sync();
    };

    const exitFallback = () => {
      target.classList.remove("is-fullscreen");
      sync();
    };

    const handleClick = async () => {
      if (document.fullscreenElement === target) {
        try {
          if (document.exitFullscreen) await document.exitFullscreen();
        } catch (err) {
          /* ignore */
        }
        exitFallback();
        return;
      }
      if (target.classList.contains("is-fullscreen")) {
        exitFallback();
        return;
      }
      if (typeof target.requestFullscreen === "function") {
        let timer = null;
        try {
          await Promise.race([
            target.requestFullscreen(),
            new Promise((_, reject) => {
              timer = window.setTimeout(() => reject(new Error("Fullscreen request timed out")), 250);
            }),
          ]);
          if (document.fullscreenElement !== target) enterFallback();
          else sync();
        } catch (err) {
          enterFallback();
        } finally {
          if (timer !== null) window.clearTimeout(timer);
        }
      } else {
        enterFallback();
      }
    };

    const onKeyDown = (event) => {
      if (event && event.key === "Escape" && target.classList.contains("is-fullscreen")) {
        exitFallback();
      }
    };

    button.addEventListener("click", handleClick);
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("keydown", onKeyDown);
    sync();

    return {
      handleClick,
      sync,
      destroy: () => {
        button.removeEventListener("click", handleClick);
        document.removeEventListener("fullscreenchange", sync);
        document.removeEventListener("keydown", onKeyDown);
        if (target.classList.contains("is-fullscreen")) exitFallback();
      },
    };
  }

  function fail(err, what) {
    console.error("[APUYA] " + what + ":", err);
    const msg = err && err.message ? err.message : "please try again";
    Portal.toast("Couldn't " + what + ": " + msg, 5200);
  }

  /* ---------------- helpers ---------------- */
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function td(content, cls) {
    const c = el("td", cls || "");
    if (content instanceof Node) c.appendChild(content);
    else c.textContent = content;
    return c;
  }

  function badge(text, cls) {
    return el("span", "badge " + cls, text);
  }

  function num(n) {
    return Number(n).toLocaleString("en-US");
  }

  // Critical: under half the safety level. Watch: under the safety level.
  function stockStatus(r) {
    if (r.remaining < r.safety * 0.5) return { key: "critical", label: "Critical", badge: "badge-red", tone: "tone-red", bar: "red" };
    if (r.remaining < r.safety) return { key: "watch", label: "Watch", badge: "badge-orange", tone: "tone-orange", bar: "orange" };
    return { key: "good", label: "Good", badge: "badge-green", tone: "tone-green", bar: "green" };
  }

  function stockVariance(r) {
    if (r.physicalCount == null || r.physicalCount === "") return { key: "unrecorded", label: "Not counted" };
    const amount = Number(r.physicalCount) - Number(r.remaining);
    if (amount < 0) return { key: "shortage", label: "Shortage −" + num(Math.abs(amount)) };
    if (amount > 0) return { key: "overage", label: "Overage +" + num(amount) };
    return { key: "matched", label: "Matched 0" };
  }

  function fmtUpdated(ts) {
    const d = new Date(ts);
    const now = new Date();
    const hm = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
    const dayStart = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diffDays = Math.round((dayStart(now) - dayStart(d)) / 86400000);
    if (diffDays <= 0) return "Today " + hm;
    if (diffDays === 1) return "Yesterday";
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }

  function iconBtn(name, label, cls, onClick) {
    const b = el("button", "icon-mini" + (cls ? " " + cls : ""));
    b.type = "button";
    b.setAttribute("aria-label", label);
    b.title = label;
    b.innerHTML = ICON(name, 15);
    b.addEventListener("click", onClick);
    return b;
  }

  /* ---------------- generic form dialog ---------------- */
  const OPTIONS_PER_PAGE = 6;

  function createPagedPicker(select, label) {
    const picker = el("div", "dss-picker-picker");
    const trigger = el("button", "dss-picker-trigger");
    trigger.type = "button";
    trigger.setAttribute("aria-expanded", "false");

    const panel = el("div", "dss-picker-panel");
    panel.id = "picker-options-" + select.id;
    panel.hidden = true;
    trigger.setAttribute("aria-controls", panel.id);
    const list = el("div", "dss-picker-options");
    const footer = el("div", "dss-picker-pagination");
    const back = el("button", "dss-picker-page-button", "Back");
    const next = el("button", "dss-picker-page-button", "Next");
    back.type = next.type = "button";
    const counter = el("span", "dss-picker-page-count");
    counter.setAttribute("aria-live", "polite");
    footer.append(back, counter, next);
    panel.append(list, footer);
    select.hidden = true;
    picker.append(trigger, select, panel);

    const options = [...select.options].filter((option) => !option.disabled);
    const total = Math.ceil(options.length / OPTIONS_PER_PAGE);
    let page = 0;
    let openEvents;
    let form;

    function updateTrigger() {
      const selected = select.selectedOptions[0]?.textContent || "Select " + label.toLowerCase();
      trigger.textContent = selected;
      trigger.setAttribute("aria-label", label + ": " + selected);
    }

    function close(restoreFocus = false) {
      if (panel.hidden) return false;
      openEvents.abort();
      form?.classList.remove("is-choosing-stock-field");
      trigger.setAttribute("aria-expanded", "false");
      if (restoreFocus) trigger.focus({ preventScroll: true });
      panel.hidden = true;
      return true;
    }

    function ensureVisible() {
      if (form) {
        const bottom = Math.min(form.getBoundingClientRect().bottom, window.innerHeight);
        const availableHeight = Math.floor(bottom - panel.getBoundingClientRect().top - 8);
        panel.style.setProperty("--picker-panel-room", Math.max(0, availableHeight) + "px");
      } else if (panel.getBoundingClientRect().bottom > window.innerHeight - 8) {
        panel.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    }

    function render() {
      const start = page * OPTIONS_PER_PAGE;
      list.replaceChildren(...options.slice(start, start + OPTIONS_PER_PAGE).map((option) => {
        const button = el("button", "dss-picker-option", option.textContent);
        button.type = "button";
        button.setAttribute("aria-pressed", String(option.value === select.value));
        button.addEventListener("click", () => {
          select.value = option.value;
          select.dispatchEvent(new Event("change", { bubbles: true }));
          close(true);
        });
        return button;
      }));
      back.setAttribute("aria-disabled", String(page === 0));
      next.setAttribute("aria-disabled", String(page === total - 1));
      counter.textContent = "Page " + (page + 1) + " of " + total;
    }

    function movePage(direction) {
      const target = page + direction;
      if (target < 0 || target >= total) return;
      page = target;
      render();
      ensureVisible();
    }

    function open() {
      openEvents = new AbortController();
      form = picker.closest(".modal-form");
      if (form) {
        form.classList.add("is-choosing-stock-field");
        form.addEventListener("scroll", ensureVisible, { passive: true, signal: openEvents.signal });
        window.addEventListener("resize", ensureVisible, { passive: true, signal: openEvents.signal });
      }
      document.addEventListener("pointerdown", (event) => {
        if (!picker.contains(event.target)) close();
      }, { signal: openEvents.signal });
      document.addEventListener("focusin", (event) => {
        if (!picker.contains(event.target)) close();
      }, { signal: openEvents.signal });
      render();
      panel.hidden = false;
      trigger.setAttribute("aria-expanded", "true");
      ensureVisible();
    }

    updateTrigger();
    select.addEventListener("change", updateTrigger);
    back.addEventListener("click", () => movePage(-1));
    next.addEventListener("click", () => movePage(1));
    trigger.addEventListener("click", () => {
      if (!close()) open();
    });
    picker.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && close(true)) {
        event.preventDefault();
        event.stopPropagation();
      }
      if (event.key === "ArrowDown" && event.target === trigger) {
        event.preventDefault();
        if (panel.hidden) open();
        list.querySelector("button")?.focus();
      }
    });
    return { element: picker, close, trigger };
  }

  // fields: [{ key, label, type: "text"|"number"|"quantity"|"select"|"time", options, list, required, min, placeholder, wide }]
  function openForm(opts) {
    const prev = document.activeElement;
    const backdrop = el("div", "modal-backdrop");
    const modal = el("form", "modal modal-form");
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "fmTitle");
    modal.noValidate = true;

    const h = el("h2", null, opts.title);
    h.id = "fmTitle";
    modal.appendChild(h);
    if (opts.note) modal.appendChild(el("p", null, opts.note));

    const grid = el("div", "fm-grid");
    const inputs = {};
    const pickers = new Map();
    opts.fields.forEach((f, i) => {
      const usePicker = f.paged && !f.readonly;
      const wrap = el(usePicker ? "div" : "label", "fm-field");
      wrap.appendChild(el("span", null, f.label));
      let input;
      if (f.type === "select") {
        input = el("select");
        f.options.forEach((o) => {
          const value = typeof o === "string" ? o : o.value;
          const label = typeof o === "string" ? o : o.label;
          const option = new Option(label, value);
          option.disabled = typeof o !== "string" && Boolean(o.disabled);
          input.appendChild(option);
        });
      } else {
        input = el("input");
        input.type = f.type === "quantity" ? "text" : f.type || "text";
        if (f.type === "quantity") input.inputMode = "numeric";
        if (f.type === "number") {
          input.min = f.min != null ? String(f.min) : "0";
          input.step = "1";
        }
        if (f.placeholder) input.placeholder = f.placeholder;
        if (f.maxlength) input.maxLength = f.maxlength;
        if (f.list) {
          const dl = el("datalist");
          dl.id = "fmList" + i;
          f.list.forEach((v) => dl.appendChild(new Option(v, v)));
          wrap.appendChild(dl);
          input.setAttribute("list", dl.id);
        }
        input.autocomplete = "off";
      }
      const v = opts.values ? opts.values[f.key] : "";
      input.value = v == null ? "" : String(v);
      if (f.readonly) input.disabled = true;
      inputs[f.key] = input;
      if (usePicker) {
        input.id = "stock-field-" + f.key;
        const picker = createPagedPicker(input, f.label);
        pickers.set(f.key, picker);
        wrap.appendChild(picker.element);
      } else wrap.appendChild(input);
      grid.appendChild(wrap);
    });
    const err = el("p", "fm-error");
    err.setAttribute("role", "alert");
    err.hidden = true;
    grid.appendChild(err);
    modal.appendChild(grid);

    const actions = el("div", "modal-actions");
    const cancel = el("button", "btn-ghost", "Cancel");
    cancel.type = "button";
    const ok = el("button", "btn", opts.confirmText || "Save");
    ok.type = "submit";
    actions.append(cancel, ok);
    modal.appendChild(actions);
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);

    function focusField(key) {
      (pickers.get(key)?.trigger || inputs[key]).focus();
    }
    const first = opts.fields.find((f) => !f.readonly);
    if (first) focusField(first.key);

    function close() {
      document.removeEventListener("keydown", onKey, true);
      pickers.forEach((picker) => picker.close());
      backdrop.remove();
      if (prev && prev.focus) prev.focus();
    }
    function onKey(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if ([...pickers.values()].some((picker) => picker.close(true))) return;
        close();
      }
    }
    document.addEventListener("keydown", onKey, true);
    cancel.addEventListener("click", close);
    backdrop.addEventListener("mousedown", (e) => {
      if (e.target === backdrop) close();
    });

    modal.addEventListener("submit", (e) => {
      e.preventDefault();
      const out = {};
      for (const f of opts.fields) {
        let v = inputs[f.key].value.trim();
        const quantity = f.type === "quantity";
        if (f.type === "number" || quantity) {
          if (v === "") {
            if (f.required === false) {
              out[f.key] = null;
              continue;
            }
            err.textContent = f.label + " is required.";
            err.hidden = false;
            focusField(f.key);
            return;
          }
          const n = Number(v);
          const validInteger = quantity ? /^\d+$/.test(v) && Number.isSafeInteger(n) : Number.isInteger(n);
          if (!validInteger || n < (f.min ?? 0)) {
            err.textContent = f.label + " must be a whole number" + (f.min ? " of " + f.min + " or more." : " (0 or more).");
            err.hidden = false;
            focusField(f.key);
            return;
          }
          out[f.key] = n;
        } else {
          if (f.required !== false && v === "" && f.type !== "time") {
            err.textContent = f.label + " is required.";
            err.hidden = false;
            focusField(f.key);
            return;
          }
          out[f.key] = v;
        }
      }
      const problem = opts.validate ? opts.validate(out) : "";
      if (problem) {
        err.textContent = problem;
        err.hidden = false;
        return;
      }
      opts.onSave(out);
      close();
    });
  }

  function emptyRow(colspan, text) {
    const tr = el("tr");
    const c = el("td", "muted ta-center", text);
    c.colSpan = colspan;
    tr.appendChild(c);
    return tr;
  }

  /* ---------------- live, read-only IMS inventory feed ---------------- */
  function installImsInventorySection() {
    const existing = document.getElementById("imsInventorySection");
    if (existing) return existing;

    const section = el("section", "section mt ims-inventory-section inv-fullscreen-section");
    section.id = "imsInventorySection";
    section.setAttribute("aria-labelledby", "imsInventoryTitle");

    const heading = el("div", "section-head");
    const title = el("h2", "section-title", "IMS Inventory Entries");
    title.id = "imsInventoryTitle";
    const actions = el("div", "head-actions");
    const catalog = window.ApuyaImsCatalog;
    const productFilter = el("select", "select ims-inventory-product");
    productFilter.id = "imsInventoryProduct";
    productFilter.setAttribute("aria-label", "Filter IMS inventory by product");
    productFilter.add(new Option("All products", ""));
    for (const [value, label] of catalog.stockProducts) productFilter.add(new Option(label, value));
    productFilter.addEventListener("change", renderImsInventory);
    const productPicker = createPagedPicker(productFilter, "Filter IMS inventory by product");
    productPicker.element.classList.add("ims-product-picker");
    actions.append(productPicker.element, badge("Synced IMS · Read only", "badge-teal"));
    const colsBtn = el("button", "ims-cols-toggle", "All columns (16)");
    colsBtn.type = "button";
    colsBtn.id = "imsInventoryColsBtn";
    colsBtn.setAttribute("aria-pressed", "false");
    colsBtn.setAttribute("aria-controls", "imsInventoryWrap");
    const refresh = el("button", "btn-add ims-inventory-refresh");
    refresh.type = "button";
    refresh.id = "imsInventoryRefreshBtn";
    refresh.innerHTML = ICON("refresh", 14) + " Refresh IMS Entries";
    refresh.addEventListener("click", () => { void refreshImsInventory(true); });
    const fsBtn = el("button", "inv-view-btn");
    fsBtn.type = "button";
    fsBtn.id = "imsInventoryFullscreenBtn";
    fsBtn.setAttribute("aria-controls", "imsInventorySection");
    fsBtn.setAttribute("aria-label", "Open IMS inventory entries in full screen");
    fsBtn.dataset.tooltip = "View full screen";
    fsBtn.innerHTML = EXPAND_ICON;
    actions.append(colsBtn, refresh, fsBtn);
    heading.append(title, actions);

    const card = el("section", "card");
    card.id = "imsInventoryCard";
    const status = el("p", "ims-inventory-status sr-only");
    status.id = "imsInventoryStatus";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    const wrap = el("div", "table-wrap ims-inventory-table-wrap");
    wrap.id = "imsInventoryWrap";
    wrap.setAttribute("data-filter-managed", "inventory-ims");
    colsBtn.addEventListener("click", () => {
      const expanded = wrap.classList.toggle("is-expanded-cols");
      colsBtn.setAttribute("aria-pressed", String(expanded));
      colsBtn.textContent = expanded ? "Compact view (8)" : "All columns (16)";
      if (!expanded) wrap.scrollLeft = 0;
    });
    const table = el("table", "data-table");
    const caption = el("caption", "sr-only", "Read-only IMS inventory summary. Calculated empties are sold minus borrowed tanks plus returned tanks; TOWNPO and FIESTA are grouped together.");
    const thead = el("thead");
    const headerRow = el("tr");
    ["Product", "Branch", "Entry date", "Beginning", "Added", "Refill", "Full in", "Full out", "Recorded empties", "Sold", "BT borrowed", "RT returned", "Calculated empties", "Defective", "Actual count", "Last updated"].forEach((label) => {
      const th = el("th", null, label);
      th.scope = "col";
      headerRow.appendChild(th);
    });
    thead.appendChild(headerRow);
    const body = el("tbody");
    body.id = "imsInventoryBody";
    body.setAttribute("aria-busy", "true");
    if (window.Portal && typeof window.Portal.beginTableLoad === "function") {
      window.Portal.beginTableLoad(body, 16, "Loading IMS inventory entries…", { rows: 6 });
    } else {
      body.appendChild(emptyRow(16, "Loading IMS inventory entries…"));
    }
    table.append(caption, thead, body);
    const emptyNote = el("p", "empty-note", "No IMS inventory entries match the selected filters.");
    emptyNote.id = "imsInventoryEmpty";
    emptyNote.setAttribute("data-search-empty", "");
    emptyNote.hidden = true;
    wrap.append(table, emptyNote);
    card.append(status, wrap);
    section.append(heading, card);

    const mainInventory = document.querySelector('main.content > section[aria-labelledby="invTitle"]');
    if (mainInventory) mainInventory.insertAdjacentElement("afterend", section);
    return section;
  }

  function formatImsEntryDate(value) {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return value || "—";
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
      .toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }

  function formatImsTimestamp(value) {
    const date = value ? new Date(value) : null;
    return date && Number.isFinite(date.getTime())
      ? date.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })
      : "—";
  }

  function canonicalImsProduct(value) {
    const product = String(value || "").trim().replace(/\s+/g, " ").toUpperCase();
    return product === "TOWNPO" || product === "FIESTA" ? "FIESTA/TOWNPO" : product;
  }

  function imsQuantity(value) {
    const quantity = Number(value);
    return Number.isFinite(quantity) ? quantity : 0;
  }

  function groupSyncedImsInventory(inventoryRows, tankRows) {
    const groups = new Map();
    const ensureGroup = (entry) => {
      const branch = String(entry.branch || "").trim();
      const date = String(entry.entry_date || "").slice(0, 10);
      const productKey = canonicalImsProduct(entry.product);
      if (!branch || !date || !productKey) return null;
      const key = [branch.replace(/\s+/g, " ").toUpperCase(), date, productKey].join("\u0000");
      if (!groups.has(key)) {
        groups.set(key, {
          productKey, branch, entry_date: date, source_event_at: "",
          beginning_stock: 0, added_stock: 0, refill_stock: 0, full_in: 0, full_out: 0,
          recorded_empties: 0, sold: 0, borrowed: 0, returned: 0, defective: 0, actual_count: 0,
        });
      }
      const group = groups.get(key);
      if (String(entry.source_event_at || "") > String(group.source_event_at || "")) group.source_event_at = entry.source_event_at;
      return group;
    };
    inventoryRows.forEach((entry) => {
      const group = ensureGroup(entry);
      if (!group) return;
      ["beginning_stock", "added_stock", "refill_stock", "full_in", "full_out", "sold", "defective", "actual_count"]
        .forEach((field) => { group[field] += imsQuantity(entry[field]); });
      group.recorded_empties += imsQuantity(entry.empties);
    });
    tankRows.forEach((entry) => {
      const group = ensureGroup(entry);
      if (!group) return;
      group.borrowed += imsQuantity(entry.empties_released);
      group.returned += imsQuantity(entry.empties_returned);
    });
    return [...groups.values()].sort((left, right) =>
      right.entry_date.localeCompare(left.entry_date)
      || left.branch.localeCompare(right.branch)
      || left.productKey.localeCompare(right.productKey)
    );
  }
  function renderImsInventory() {
    const body = document.getElementById("imsInventoryBody");
    const status = document.getElementById("imsInventoryStatus");
    const refresh = document.getElementById("imsInventoryRefreshBtn");
    if (!body || !status) return;

    if (imsInventoryLoading && imsInventoryEntries.length === 0) {
      status.textContent = "Loading the latest inventory entries from IMS…";
      if (window.Portal && typeof window.Portal.beginTableLoad === "function") {
        window.Portal.beginTableLoad(body, 16, "Loading IMS inventory entries…", { rows: 6 });
      } else {
        body.replaceChildren(emptyRow(16, "Loading IMS inventory entries…"));
      }
      return;
    }

    body.replaceChildren();
    body.setAttribute("aria-busy", String(imsInventoryLoading));
    if (refresh) refresh.disabled = imsInventoryLoading;

    if (imsInventoryError) {
      if (window.Portal && typeof window.Portal.finishTableLoad === "function") window.Portal.finishTableLoad(body);
      const accessError = [401, 403].includes(Number(imsInventoryError.status)) || imsInventoryError.code === "42501";
      status.textContent = accessError
        ? "This account does not have permission to read the IMS inventory feed. Ask the DSS owner to enable IMS Sync access."
        : "Unable to load the live IMS inventory feed. Use Refresh IMS Entries to retry.";
      body.appendChild(emptyRow(16, accessError ? "IMS inventory access is not enabled for this account." : "IMS inventory could not be loaded."));
      return;
    }

    const connection = imsInventoryRealtime === "SUBSCRIBED"
      ? "Realtime connected"
      : imsInventoryRealtime === "CHANNEL_ERROR" || imsInventoryRealtime === "TIMED_OUT" || imsInventoryRealtime === "CLOSED"
        ? "Realtime unavailable · checking every 30 seconds"
        : "Checking live connection";
    status.textContent = imsInventoryEntries.length + " IMS inventory entr" + (imsInventoryEntries.length === 1 ? "y" : "ies")
      + " and " + imsTankTransactions.length + " tank movement" + (imsTankTransactions.length === 1 ? "" : "s")
      + " loaded · " + connection + ".";

    if (imsInventoryEntries.length === 0 && imsTankTransactions.length === 0) {
      body.appendChild(emptyRow(16, "No inventory or tank movement entries have been received from IMS yet."));
      return;
    }

    const catalog = window.ApuyaImsCatalog;
    const productFilter = document.getElementById("imsInventoryProduct");
    const selectedRaw = productFilter?.value || "";
    const selectedProduct = catalog.productKey(selectedRaw);
    const selectedCanonical = canonicalImsProduct(selectedRaw);
    const grouped = groupSyncedImsInventory(imsInventoryEntries, imsTankTransactions);
    const entries = selectedProduct
      ? grouped.filter((entry) => entry.productKey === selectedCanonical || catalog.productKey(entry.productKey) === selectedProduct)
      : grouped;
    if (!entries.length) {
      body.appendChild(emptyRow(16, "No synced inventory entries match this product."));
      const imsEmpty = document.getElementById("imsInventoryEmpty");
      if (imsEmpty) imsEmpty.hidden = true;
      return;
    }
    entries.forEach((entry) => {
      const tr = el("tr");
      tr.dataset.filterItem = "";
      tr.dataset.branch = normalizedBranchKey(entry.branch);
      tr.dataset.date = entry.entry_date || "";
      const productText = entry.productKey === "FIESTA/TOWNPO"
        ? "FIESTA / TOWNPO"
        : (catalog.productLabel(entry.productKey) || entry.productKey || "—");
      const counts = [
        entry.beginning_stock,
        entry.added_stock,
        entry.refill_stock,
        entry.full_in,
        entry.full_out,
        entry.recorded_empties,
        entry.sold,
        entry.borrowed,
        entry.returned,
        calculateImsEmpties(entry),
        entry.defective,
        entry.actual_count,
      ];
      tr.append(
        td(productText, "strong"),
        td(entry.branch || "—"),
        td(formatImsEntryDate(entry.entry_date)),
        ...counts.map((value) => td(value == null ? "0" : num(value))),
        td(formatImsTimestamp(entry.source_event_at), "muted")
      );
      body.appendChild(tr);
    });

    if (window.Portal && typeof window.Portal.finishTableLoad === "function") window.Portal.finishTableLoad(body);
    if (inventory.length === 0) renderInventory();
    else renderBulletGraph();
    applyInventoryPageFilters();
  }

  async function refreshImsInventory(showFailureToast) {
    imsInventoryLoading = true;
    imsInventoryError = null;
    renderImsInventory();
    try {
      const [inventoryRows, tankRows] = await Promise.all([
        Data.ims.loadInventoryEntries(),
        Data.ims.loadTankTransactions(),
      ]);
      imsInventoryEntries = Array.isArray(inventoryRows) ? inventoryRows : [];
      imsTankTransactions = Array.isArray(tankRows) ? tankRows : [];
      imsInventoryError = null;
    } catch (error) {
      imsInventoryError = error;
      console.warn("[APUYA] Could not load live IMS inventory:", error);
      if (showFailureToast) {
        Portal.toast("Couldn't refresh IMS inventory. Check the connection or account permission and try again.", 5200);
      }
    } finally {
      imsInventoryLoading = false;
      renderImsInventory();
    }
  }

  /* ---------------- inventory ---------------- */
  function canWriteStockRecords() {
    return Boolean(window.Access && typeof Access.canWriteInventoryRecords === "function" && Access.canWriteInventoryRecords());
  }

  function setRoleControlVisible(element, visible) {
    if (!element) return;
    element.hidden = !visible;
    element.style.display = visible ? "" : "none";
  }

  function syncStockWriteControls(canWrite) {
    const allowed = canWrite == null ? canWriteStockRecords() : Boolean(canWrite);
    setRoleControlVisible(document.getElementById("addStockBtn"), allowed);
    setRoleControlVisible(document.getElementById("stockReadOnlyNote"), !allowed);
    setRoleControlVisible(document.getElementById("inventoryActionsHead"), allowed);
    setRoleControlVisible(document.getElementById("addTankBtn"), allowed);
    setRoleControlVisible(document.getElementById("tankReadOnlyNote"), !allowed);
    setRoleControlVisible(document.getElementById("tankActionsHead"), allowed);
    setRoleControlVisible(document.getElementById("addTripBtn"), allowed);


    const tripActionsHead = document.getElementById("tripActionsHead");
    if (tripActionsHead) tripActionsHead.textContent = allowed ? "Actions" : "View";
    return allowed;
  }

  function requireStockWriteAccess() {
    if (canWriteStockRecords()) return true;
    Portal.toast("Only the Inventory Checker can add or change inventory, tank, or trip records.", 4800);
    return false;
  }
  function buildBulletGroups(manualInventory, imsEntries) {
    if (Array.isArray(manualInventory) && manualInventory.length > 0) {
      const groups = new Map();
      manualInventory.forEach((r) => {
        const branch = String(r.branch || "").trim();
        const product = String(r.product || "").trim();
        if (!branch || !product) return;
        const key = branch.toLowerCase() + "\u0000" + product;
        const group = groups.get(key) || { branch, product, remaining: 0, safety: 0, isDefaultSafety: false, source: "manual" };
        group.remaining += Number(r.remaining) || 0;
        group.safety = Math.max(group.safety, Number(r.safety) || 0);
        groups.set(key, group);
      });
      return Array.from(groups.values());
    }

    if (!Array.isArray(imsEntries) || imsEntries.length === 0) return [];
    const catalog = window.ApuyaImsCatalog;
    const latest = new Map();
    imsEntries.forEach((entry) => {
      const branch = String(entry && entry.branch || "").trim();
      const rawProduct = String(entry && entry.product || "").trim();
      const stock = Number(entry && entry.actual_count);
      if (!branch || !rawProduct || !Number.isFinite(stock) || stock < 0) return;
      const product = catalog?.productLabel ? (catalog.productLabel(rawProduct) || rawProduct) : rawProduct;
      const key = normalizedBranchKey(branch) + "\u0000" + product.toUpperCase();
      const day = String(entry.entry_date || "").slice(0, 10);
      const eventAt = String(entry.source_event_at || "");
      const prev = latest.get(key);
      if (!prev || day > prev.day || (day === prev.day && eventAt >= prev.eventAt)) {
        const threshold = Number(entry.safety_threshold);
        const hasThreshold = Number.isFinite(threshold) && threshold > 0;
        latest.set(key, {
          branch,
          product,
          remaining: stock,
          safety: hasThreshold ? threshold : 50,
          isDefaultSafety: !hasThreshold,
          source: "ims",
          day,
          eventAt,
        });
      }
    });
    return Array.from(latest.values()).sort((a, b) => a.branch.localeCompare(b.branch) || a.product.localeCompare(b.product));
  }

  function renderBulletGraph() {
    const bullets = document.getElementById("bulletList");
    if (!bullets) return;
    bullets.querySelectorAll(".bullet-row").forEach((n) => n.remove());
    const groups = buildBulletGroups(inventory, imsInventoryEntries);
    const emptyNote = bullets.querySelector(".empty-note");
    groups.forEach((group) => {
      const st = stockStatus(group);
      const scale = Math.max(group.remaining, group.safety) * 1.25 || 1;
      const row = el("div", "bullet-row");
      row.setAttribute("data-filter-item", "");
      row.dataset.branch = normalizedBranchKey(group.branch);
      const head = el("div", "bullet-head");
      const safetySuffix = group.isDefaultSafety ? " default safety" : " safety";
      head.append(el("span", null, group.branch + " \u00B7 " + group.product), el("span", null, num(group.remaining) + " / " + num(group.safety) + safetySuffix));
      const track = el("div", "bullet-track");
      const fill = el("span", "bullet-fill " + st.bar);
      fill.style.width = Math.min(100, (group.remaining / scale) * 100) + "%";
      const tick = el("span", "bullet-tick");
      tick.style.left = "calc(" + Math.min(100, (group.safety / scale) * 100) + "% - 1px)";
      tick.title = (group.isDefaultSafety ? "Default safety level: " : "Safety level: ") + num(group.safety);
      track.append(fill, tick);
      row.append(head, track);
      bullets.insertBefore(row, emptyNote);
    });
  }

  let displayedInventoryCount = 0;

  function buildInventoryDisplayRows(manualInventory, imsEntries) {
    if (Array.isArray(manualInventory) && manualInventory.length > 0) {
      return { source: "manual", rows: manualInventory };
    }
    if (!Array.isArray(imsEntries) || imsEntries.length === 0) {
      return { source: "manual", rows: [] };
    }
    const catalog = window.ApuyaImsCatalog;
    const latest = new Map();
    imsEntries.forEach((entry) => {
      const branch = String(entry && entry.branch || "").trim();
      const rawProduct = String(entry && entry.product || "").trim();
      const physical = Number(entry && entry.actual_count);
      if (!branch || !rawProduct || !Number.isFinite(physical) || physical < 0) return;
      const product = catalog?.productLabel ? (catalog.productLabel(rawProduct) || rawProduct) : rawProduct;
      const key = normalizedBranchKey(branch) + "\u0000" + product.toUpperCase();
      const day = String(entry.entry_date || "").slice(0, 10);
      const eventAt = String(entry.source_event_at || "");
      const prev = latest.get(key);
      if (!prev || day > prev.day || (day === prev.day && eventAt >= prev.eventAt)) {
        const threshold = Number(entry.safety_threshold);
        const safety = Number.isFinite(threshold) && threshold > 0 ? threshold : 50;
        const beginning = Number(entry.beginning_stock);
        const added = Number(entry.added_stock);
        const refill = Number(entry.refill_stock);
        const fullIn = Number(entry.full_in);
        const fullOut = Number(entry.full_out);
        const sold = Number(entry.sold);
        const defective = Number(entry.defective);
        const hasMovements = [entry.full_in, entry.full_out, entry.sold, entry.defective]
          .some((v) => v != null && v !== "" && Number.isFinite(Number(v)));
        const beginSafe = Number.isFinite(beginning) && beginning >= 0 ? beginning : 0;
        const addedSafe = Number.isFinite(added) && added >= 0 ? added : 0;
        const refillSafe = Number.isFinite(refill) && refill >= 0 ? refill : 0;
        const remaining = hasMovements
          ? Math.max(0, Math.round((
            beginSafe + addedSafe + refillSafe
            + (Number.isFinite(fullIn) && fullIn >= 0 ? fullIn : 0)
            - (Number.isFinite(fullOut) && fullOut >= 0 ? fullOut : 0)
            - (Number.isFinite(sold) && sold >= 0 ? sold : 0)
            - (Number.isFinite(defective) && defective >= 0 ? defective : 0)
          ) * 100) / 100)
          : physical;
        const rawBatch = String(entry.batch_number || "").trim();
        latest.set(key, {
          id: "ims:" + key,
          source: "ims",
          product,
          branch,
          batchNumber: rawBatch || (day ? "IMS-" + day.replace(/-/g, "") : ""),
          beginning: beginSafe,
          additional: addedSafe + refillSafe,
          remaining,
          physicalCount: physical,
          safety,
          day,
          eventAt,
        });
      }
    });
    const rows = Array.from(latest.values()).sort((a, b) => a.branch.localeCompare(b.branch) || a.product.localeCompare(b.product));
    return { source: "ims", rows };
  }

  function renderInventory() {
    const canWrite = canWriteStockRecords();
    syncStockWriteControls(canWrite);
    const body = document.getElementById("invBody");
    Portal.finishTableLoad(body);
    body.replaceChildren();

    const display = buildInventoryDisplayRows(inventory, imsInventoryEntries);
    const rows = display.rows;
    displayedInventoryCount = rows.length;

    if (rows.length === 0) body.appendChild(emptyRow(canWrite ? 11 : 10, canWrite ? "No stock records yet. Use 'Add Stock Record'." : "No stock records yet. Inventory Checker can enter stock records."));

    rows.forEach((r) => {
      const st = stockStatus(r);
      const variance = stockVariance(r);

      const tr = el("tr");
      tr.setAttribute("data-filter-item", "");
      tr.dataset.stockRecord = "true";
      tr.dataset.stockSource = r.source || "manual";
      tr.dataset.branch = normalizedBranchKey(r.branch);
      tr.dataset.statusKey = st.key;
      tr.dataset.batchNumber = r.batchNumber || "";
      tr.dataset.variance = variance.key;
      tr.append(
        td(r.product, "strong"),
        td(r.branch),
        td(r.batchNumber || "\u2014", r.batchNumber ? "" : "muted"),
        td(num(r.beginning)),
        td(num(r.additional)),
        td(num(r.remaining), st.tone),
        td(r.physicalCount == null ? "\u2014" : num(r.physicalCount), r.physicalCount == null ? "muted" : ""),
        td(variance.label, "stock-variance " + variance.key),
        td(num(r.safety)),
        td(badge(st.label, st.badge), "ta-center")
      );
      if (canWrite) {
        if (r.source === "ims") {
          tr.appendChild(td("Synced IMS", "muted ta-center"));
        } else {
          const actions = el("div", "row-btns");
          actions.append(
            iconBtn("edit", "Edit " + r.product + " stock at " + r.branch, "", () => editStock(r)),
            iconBtn("trash", "Remove " + r.product + " stock at " + r.branch, "danger", () => removeStock(r))
          );
          tr.appendChild(td(actions, "ta-center"));
        }
      }
      body.appendChild(tr);

    });

    renderBulletGraph();

    const empty = document.getElementById("invEmpty");
    empty.textContent = rows.length ? "No stock records match the selected filters." : (canWrite ? "No stock records yet. Use 'Add Stock Record'." : "No stock records yet. Inventory Checker can enter stock records.");
    applyInventoryPageFilters();
    body.setAttribute("aria-busy", "false");
  }

  function readCurrentFilterState(override) {
    const branchEl = document.getElementById("apuyaBranch");
    const panelDateEl = document.getElementById("apuyaDateRange");
    const dateEl = document.getElementById("dateRange");
    const searchEl = document.getElementById("pageSearch");
    const source = override || {};
    const branch = source.branch !== undefined
      ? String(source.branch || "").trim()
      : (branchEl ? String(branchEl.value || "").trim() : filterState.branch);
    const dateVal = source.date !== undefined
      ? String(source.date || "").trim()
      : (dateEl && dateEl.value ? String(dateEl.value).trim() : (panelDateEl ? String(panelDateEl.value || "").trim() : filterState.date));
    const search = source.search !== undefined
      ? String(source.search || "").trim().toLowerCase()
      : (searchEl ? String(searchEl.value || "").trim().toLowerCase() : filterState.search);
    return { branch, date: dateVal, search };
  }

  function applyInventoryPageFilters(override) {
    const active = readCurrentFilterState(override);
    filterState = active;
    const branchKey = normalizedBranchKey(active.branch);
    const q = active.search;
    const bounds = dateRangeBounds(active.date, customDateRange);

    const branchLabel = active.branch ? (window.ApuyaImsCatalog?.branchLabel(active.branch) || active.branch) : "All Branches";
    const invTitle = document.getElementById("invTitle");
    if (invTitle) invTitle.textContent = "Inventory Status — " + branchLabel;

    // 1. Inventory Status (batch + variance + branch + search)
    const batchQuery = (document.getElementById("stockBatchFilter")?.value || "").trim().toLowerCase();
    const varianceFilter = document.getElementById("stockVarianceFilter")?.value || "all";
    const invRows = Array.from(document.querySelectorAll("#invBody tr[data-stock-record]"));
    let invVisible = 0;
    let invCritical = 0;
    invRows.forEach((row) => {
      const branchMatch = !branchKey || row.dataset.branch === branchKey;
      const searchMatch = !q || row.textContent.toLowerCase().includes(q);
      const batchMatch = !batchQuery || (row.dataset.batchNumber || "").toLowerCase().includes(batchQuery);
      const varianceMatch = varianceFilter === "all" || row.dataset.variance === varianceFilter;
      const visible = branchMatch && searchMatch && batchMatch && varianceMatch;
      row.hidden = !visible;
      if (visible) {
        invVisible += 1;
        if (row.dataset.statusKey === "critical") invCritical += 1;
      }
    });
    const invEmpty = document.getElementById("invEmpty");
    if (invEmpty) invEmpty.hidden = !invRows.length || invVisible > 0;
    const traceCount = document.getElementById("stockTraceCount");
    if (traceCount) traceCount.textContent = "Showing " + invVisible + " of " + displayedInventoryCount + " records";
    const invChip = document.getElementById("invSummaryChip");
    if (invChip) {
      const base = invVisible + " record" + (invVisible === 1 ? "" : "s");
      invChip.textContent = invCritical > 0 ? base + " · " + invCritical + " critical" : base;
    }

    // 2. IMS Inventory Entries (branch + date + search)
    const imsRows = Array.from(document.querySelectorAll("#imsInventoryBody tr[data-filter-item]"));
    let imsVisible = 0;
    imsRows.forEach((row) => {
      const branchMatch = !branchKey || row.dataset.branch === branchKey;
      const searchMatch = !q || row.textContent.toLowerCase().includes(q);
      let dateMatch = true;
      if (bounds) {
        const d = parseFilterDate(row.dataset.date);
        dateMatch = Boolean(d && d >= bounds.start && d <= bounds.end);
      }
      const visible = branchMatch && searchMatch && dateMatch;
      row.hidden = !visible;
      if (visible) imsVisible += 1;
    });
    const imsEmpty = document.getElementById("imsInventoryEmpty");
    if (imsEmpty) imsEmpty.hidden = !imsRows.length || imsVisible > 0;

    // 3. Stock vs Safety Level (Bullet Graph: branch + search)
    const bulletRows = Array.from(document.querySelectorAll("#bulletList .bullet-row[data-filter-item]"));
    let bulletVisible = 0;
    bulletRows.forEach((row) => {
      const branchMatch = !branchKey || row.dataset.branch === branchKey;
      const searchMatch = !q || row.textContent.toLowerCase().includes(q);
      const visible = branchMatch && searchMatch;
      row.hidden = !visible;
      if (visible) bulletVisible += 1;
    });
    const bulletEmpty = document.getElementById("bulletEmpty");
    if (bulletEmpty) bulletEmpty.hidden = !bulletRows.length || bulletVisible > 0;

    // 4. Tank Asset Tracking (branch + date + search -> also sync Fleet Overview donut)
    const tankRows = Array.from(document.querySelectorAll("#tankBody tr[data-filter-item]"));
    const visibleTankIds = new Set();
    tankRows.forEach((row) => {
      const branchMatch = !branchKey || row.dataset.branch === branchKey;
      const searchMatch = !q || row.textContent.toLowerCase().includes(q);
      let dateMatch = true;
      if (bounds) {
        const d = parseFilterDate(row.dataset.date);
        dateMatch = Boolean(d && d >= bounds.start && d <= bounds.end);
      }
      const visible = branchMatch && searchMatch && dateMatch;
      row.hidden = !visible;
      if (visible && row.dataset.tankId) visibleTankIds.add(row.dataset.tankId);
    });
    const tankEmpty = document.getElementById("tankEmpty");
    if (tankEmpty) tankEmpty.hidden = !tankRows.length || visibleTankIds.size > 0;
    if (document.getElementById("fleetDonut")) {
      const filteredTanks = tankRows.length ? tanks.filter((t) => visibleTankIds.has(t.id)) : tanks;
      renderDonut(filteredTanks);
    }

    // 5. Trip & Logistics Accountability (branch matches from or to + search)
    const tripRows = Array.from(document.querySelectorAll("#tripBody tr[data-filter-item]"));
    let tripVisible = 0;
    let tripApproved = 0;
    tripRows.forEach((row) => {
      const routeBranches = String(row.dataset.branch || "").split("|").filter(Boolean);
      const branchMatch = !branchKey || routeBranches.includes(branchKey);
      const searchMatch = !q || row.textContent.toLowerCase().includes(q);
      const visible = branchMatch && searchMatch;
      row.hidden = !visible;
      if (visible) {
        tripVisible += 1;
        if (row.dataset.approved === "true") tripApproved += 1;
      }
    });
    const tripEmpty = document.getElementById("tripEmpty");
    if (tripEmpty) tripEmpty.hidden = !tripRows.length || tripVisible > 0;
    const tripChip = document.getElementById("tripSummaryChip");
    if (tripChip) {
      const base = tripVisible + " trip" + (tripVisible === 1 ? "" : "s");
      tripChip.textContent = tripVisible > 0 ? base + " · " + tripApproved + " approved" : base;
    }
  }

  async function refreshInventory() {
    const body = document.getElementById("invBody");
    const loading = Portal.beginTableLoad(body, 11, "Loading stock records");
    try {
      const rows = await Data.inventory.list();
      if (!loading.isCurrent()) return;
      inventory = rows;
      loading.finish();
      renderInventory();
    } catch (err) {
      if (loading.fail("Could not load stock records.", () => { void refreshInventory(); })) {
        console.warn("[APUYA] Could not load stock records:", err);
      }
    }
  }

  function stockFields(lockKeys) {
    return [
      { key: "product", label: "Product", type: "select", options: STOCK_PRODUCTS, readonly: lockKeys, paged: true },
      lockKeys
        ? { key: "branch", label: "Branch", type: "text", readonly: true }
        : { key: "branch", label: "Branch", type: "select", options: STOCK_BRANCHES, paged: true },
      { key: "batchNumber", label: "Batch number", type: "text", placeholder: "e.g. BATCH-2026-001", maxlength: 40 },
      { key: "beginning", label: "Beginning stock", type: "number" },
      { key: "additional", label: "Additional stock", type: "quantity" },
      { key: "remaining", label: "Remaining quantity (IMS)", type: "quantity" },
      { key: "physicalCount", label: "Physical tank count", type: "quantity" },
      { key: "safety", label: "Safety level", type: "quantity", min: 1 },
    ];
  }

  function validateBatchNumber(value, current, allowExistingBatch) {
    value.batchNumber = value.batchNumber.trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9._/-]{0,39}$/.test(value.batchNumber)) {
      return "Batch number must use letters, numbers, dots, slashes or dashes.";
    }
    const duplicate = allowExistingBatch ? null : inventory.find((r) => r !== current &&
      r.product === value.product &&
      r.branch.toLowerCase() === value.branch.toLowerCase() &&
      (r.batchNumber || "").toLowerCase() === value.batchNumber.toLowerCase());
    return duplicate ? "That batch number already has a record for this product and branch." : "";
  }

  function addStock() {
    if (!requireStockWriteAccess()) return;
    openForm({
      title: "Add Stock Record",
      note: "Save one record per product, branch and batch. Variance compares the physical tank count with the remaining quantity recorded by IMS; saving an existing batch updates its counts.",
      fields: stockFields(false),
      values: { product: "11kg", branch: (Data.user && Data.user.branch) || "", batchNumber: "", beginning: "", additional: "0", remaining: "", physicalCount: "", safety: "" },
      confirmText: "Save Record",
      validate: (v) => validateBatchNumber(v, null, true),
      onSave: async (v) => {
        if (!requireStockWriteAccess()) return;
        try {
          const existing = inventory.find(
            (r) => r.product === v.product && r.branch.toLowerCase() === v.branch.toLowerCase() &&
              (r.batchNumber || "").toLowerCase() === v.batchNumber.toLowerCase()
          );
          if (existing) {
            Object.assign(existing, v, { branch: existing.branch });
            await Data.inventory.save(existing);
            Data.log("Updated stock batch " + v.batchNumber + " \u2014 " + v.product + " at " + existing.branch + " (IMS " + v.remaining + ", physical " + v.physicalCount + ")");
            Portal.toast("Updated batch " + v.batchNumber + " for " + v.product + " at " + existing.branch + ".");
          } else {
            const saved = await Data.inventory.save(v);
            inventory.push(saved);
            Data.log("Added stock batch " + v.batchNumber + " \u2014 " + v.product + " at " + v.branch + " (IMS " + v.remaining + ", physical " + v.physicalCount + ")");
            Portal.toast("Added batch " + v.batchNumber + " for " + v.product + " at " + v.branch + ".");
          }
          renderInventory();
        } catch (err) {
          fail(err, "save the stock record");
          refreshInventory();
        }
      },
    });
  }

  function editStock(r) {
    if (!requireStockWriteAccess()) return;
    openForm({
      title: "Edit Batch \u2014 " + (r.batchNumber || r.product + " \u00B7 " + r.branch),
      fields: stockFields(true),
      values: r,
      validate: (v) => validateBatchNumber(v, r),
      onSave: async (v) => {
        if (!requireStockWriteAccess()) return;
        try {
          r.beginning = v.beginning;
          r.additional = v.additional;
          r.remaining = v.remaining;
          r.batchNumber = v.batchNumber;
          r.physicalCount = v.physicalCount;
          r.safety = v.safety;
          await Data.inventory.save(r);
          Data.log("Updated stock batch " + r.batchNumber + " \u2014 " + r.product + " at " + r.branch + " (IMS " + r.remaining + ", physical " + r.physicalCount + ")");
          renderInventory();
          Portal.toast("Stock updated.");
        } catch (err) {
          fail(err, "update the stock record");
          refreshInventory();
        }
      },
    });
  }

  async function removeStock(r) {
    if (!requireStockWriteAccess()) return;
    const yes = await Portal.confirm({
      title: "Remove this stock record?",
      body: r.product + " stock at " + r.branch + " will be removed from the list.",
      confirmText: "Remove",
    });
    if (!yes) return;
    try {
      await Data.inventory.remove(r.id);
      Data.log("Removed stock record \u2014 " + r.product + " at " + r.branch);
      inventory = inventory.filter((x) => x.id !== r.id);
      renderInventory();
      Portal.toast("Stock record removed.");
    } catch (err) {
      fail(err, "remove the stock record");
    }
  }

  /* ---------------- tanks ---------------- */
  function renderDonut(list) {
    const host = document.getElementById("fleetDonut");
    const legend = document.getElementById("fleetLegend");
    if (!host || !legend) return;
    const activeTanks = Array.isArray(list) ? list : tanks;
    const total = activeTanks.length;
    const counts = { full: 0, empty: 0, defective: 0 };
    activeTanks.forEach((tank) => {
      if (counts[tank.status] !== undefined) counts[tank.status] += 1;
    });

    const NS = "http://www.w3.org/2000/svg";
    const radius = 78;
    const circumference = 2 * Math.PI * radius;
    let svg = host.querySelector("svg");

    if (!svg) {
      svg = document.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", "0 0 200 200");

      const track = document.createElementNS(NS, "circle");
      track.setAttribute("class", "donut-track");
      track.setAttribute("cx", "100");
      track.setAttribute("cy", "100");
      track.setAttribute("r", String(radius));
      track.setAttribute("fill", "none");
      track.setAttribute("stroke", "#e3e6e6");
      track.setAttribute("stroke-width", "30");
      track.setAttribute("stroke-dasharray", circumference + " 0");
      track.setAttribute("transform", "rotate(-90 100 100)");
      svg.appendChild(track);

      ["full", "empty", "defective"].forEach((status) => {
        const segment = document.createElementNS(NS, "circle");
        segment.setAttribute("class", "donut-ring");
        segment.setAttribute("data-status", status);
        segment.setAttribute("cx", "100");
        segment.setAttribute("cy", "100");
        segment.setAttribute("r", String(radius));
        segment.setAttribute("fill", "none");
        segment.setAttribute("stroke", TANK_STATUS[status].color);
        segment.setAttribute("stroke-width", "30");
        segment.setAttribute("stroke-dasharray", "0 " + circumference);
        segment.setAttribute("stroke-dashoffset", "0");
        segment.setAttribute("transform", "rotate(-90 100 100)");
        svg.appendChild(segment);
      });

      const big = document.createElementNS(NS, "text");
      big.setAttribute("class", "donut-total");
      big.setAttribute("x", "100");
      big.setAttribute("y", "102");

      const sub = document.createElementNS(NS, "text");
      sub.setAttribute("class", "donut-sub");
      sub.setAttribute("x", "100");
      sub.setAttribute("y", "120");
      svg.append(big, sub);
      host.replaceChildren(svg);
      // Establish the zero-length segments before setting their first values.
      void svg.getBoundingClientRect();
    }

    let offset = 0;
    ["full", "empty", "defective"].forEach((status) => {
      const length = total ? (counts[status] / total) * circumference : 0;
      const dash = length ? Math.max(0, length - 1.5) : 0;
      const segment = svg.querySelector('[data-status="' + status + '"]');
      segment.style.strokeDasharray = dash + " " + (circumference - dash);
      segment.style.strokeDashoffset = String(-offset);
      offset += length;
    });

    svg.querySelector(".donut-total").textContent = String(total);
    svg.querySelector(".donut-sub").textContent = total === 1 ? "TANK" : "TANKS";

    legend.replaceChildren();
    const summary = [];
    ["full", "empty", "defective"].forEach((status) => {
      const pct = total ? Math.round((counts[status] / total) * 100) : 0;
      const item = el("li");
      const dot = el("span", "dot");
      dot.style.background = TANK_STATUS[status].color;
      item.append(dot, document.createTextNode(TANK_STATUS[status].label + " \u2014 " + pct + "% (" + counts[status] + ")"));
      legend.appendChild(item);
      summary.push(TANK_STATUS[status].label + " " + pct + " percent");
    });
    host.setAttribute("aria-label", "Tank fleet status: " + summary.join(", "));
  }

  function renderTanks() {
    const canWrite = canWriteStockRecords();
    syncStockWriteControls(canWrite);
    const body = document.getElementById("tankBody");
    Portal.finishTableLoad(body);
    body.replaceChildren();
    if (tanks.length === 0) {
      body.appendChild(emptyRow(canWrite ? 6 : 5, canWrite ? "No tanks yet. Use 'Add Tank'." : "No tank records to show."));
    }

    tanks.forEach((t) => {
      const tr = el("tr");
      tr.setAttribute("data-filter-item", "");
      tr.dataset.tankId = t.id || "";
      tr.dataset.branch = normalizedBranchKey(t.location);
      tr.dataset.date = t.updated ? localDateKey(new Date(t.updated)) : "";
      const statusCell = td(badge(TANK_STATUS[t.status].label, TANK_STATUS[t.status].badge), "ta-center");
      const updatedCell = td(fmtUpdated(t.updated));

      if (canWrite) {
        const sel = el("select", "tank-select");
        sel.setAttribute("aria-label", "Change status of " + t.id);
        Object.keys(TANK_STATUS).forEach((k) => sel.appendChild(new Option(TANK_STATUS[k].label, k)));
        sel.value = t.status;
        sel.addEventListener("change", async () => {
          if (!requireStockWriteAccess()) {
            sel.value = t.status;
            return;
          }
          const previousStatus = t.status;
          const previousUpdated = t.updated;
          t.status = sel.value;
          t.updated = Date.now();
          statusCell.replaceChildren(badge(TANK_STATUS[t.status].label, TANK_STATUS[t.status].badge));
          updatedCell.textContent = fmtUpdated(t.updated);
          renderDonut();
          sel.disabled = true;

          try {
            await Data.tanks.save(t);
            Data.log("Marked tank " + t.id + " as " + TANK_STATUS[t.status].label + " (" + t.location + ")");
            Portal.toast(t.id + " marked " + TANK_STATUS[t.status].label + ".");
          } catch (err) {
            t.status = previousStatus;
            t.updated = previousUpdated;
            sel.value = previousStatus;
            statusCell.replaceChildren(badge(TANK_STATUS[t.status].label, TANK_STATUS[t.status].badge));
            updatedCell.textContent = fmtUpdated(t.updated);
            renderDonut();
            fail(err, "update the tank");
          } finally {
            sel.disabled = false;
          }
        });

        const actions = el("div", "row-btns");
        actions.append(sel, iconBtn("trash", "Remove " + t.id, "danger", () => removeTank(t)));
        tr.append(
          td(t.id, "strong"),
          td(t.size),
          statusCell,
          td(t.location),
          updatedCell,
          td(actions, "ta-center")
        );
      } else {
        tr.append(td(t.id, "strong"), td(t.size), statusCell, td(t.location), updatedCell);
      }
      body.appendChild(tr);
    });
    applyInventoryPageFilters();
    body.setAttribute("aria-busy", "false");
  }

  async function refreshTanks() {
    const body = document.getElementById("tankBody");
    const loading = Portal.beginTableLoad(body, canWriteStockRecords() ? 6 : 5, "Loading tank assets");
    try {
      const rows = await Data.tanks.list();
      if (!loading.isCurrent()) return;
      tanks = rows;
      loading.finish();
      renderTanks();
    } catch (err) {
      if (loading.fail("Could not load tank assets.", () => { void refreshTanks(); })) {
        console.warn("[APUYA] Could not load tank assets:", err);
      }
    }
  }

  function addTank() {
    if (!requireStockWriteAccess()) return;
    openForm({
      title: "Add Tank",
      fields: [
        { key: "id", label: "Tank ID", type: "text", placeholder: "e.g. TK-0090", maxlength: 12 },
        { key: "size", label: "Size", type: "select", options: TANK_SIZES },
        { key: "status", label: "Status", type: "select", options: Object.keys(TANK_STATUS).map((k) => ({ value: k, label: TANK_STATUS[k].label })) },
        { key: "location", label: "Location", type: "select", options: STOCK_BRANCHES, paged: true },
      ],
      values: { id: "", size: "11kg", status: "full", location: (Data.user && Data.user.branch) || "" },
      confirmText: "Add Tank",
      validate: (v) => {
        if (!/^[A-Za-z0-9-]{3,12}$/.test(v.id)) return "Tank ID must be 3 to 12 letters, numbers or dashes.";
        if (tanks.some((t) => t.id.toUpperCase() === v.id.toUpperCase())) return "Tank " + v.id.toUpperCase() + " is already on the list.";
        if (!BRANCHES.some((b) => normalizedBranchKey(b) === normalizedBranchKey(v.location))) return "Select a valid Apuya branch location.";
        return "";
      },
      onSave: async (v) => {
        if (!requireStockWriteAccess()) return;
        try {
          const saved = await Data.tanks.save({ id: v.id.toUpperCase(), size: v.size, status: v.status, location: v.location, updated: Date.now() });
          tanks.unshift(saved);
          Data.log("Added tank " + saved.id + " (" + saved.size + ", " + saved.location + ")");
          renderTanks();
          Portal.toast("Tank " + saved.id + " added.");
        } catch (err) {
          fail(err, "add the tank");
          refreshTanks();
        }
      },
    });
  }

  async function removeTank(t) {
    if (!requireStockWriteAccess()) return;
    const yes = await Portal.confirm({
      title: "Remove " + t.id + "?",
      body: "This tank will be removed from the asset list and the fleet chart.",
      confirmText: "Remove",
    });
    if (!yes || !requireStockWriteAccess()) return;
    try {
      await Data.tanks.remove(t.id);
      Data.log("Removed tank " + t.id);
      tanks = tanks.filter((x) => x.id !== t.id);
      renderTanks();
      Portal.toast("Tank removed.");
    } catch (err) {
      fail(err, "remove the tank");
    }
  }

  /* ---------------- trips (shared with the map) ---------------- */
  const PLACE_NAMES = Object.keys(Fleet.PLACES);
  const TRIP_STATUS = Fleet.TRIP_STATUS;

  function renderTrips() {
    const canWrite = canWriteStockRecords();
    syncStockWriteControls(canWrite);
    const body = document.getElementById("tripBody");
    Portal.finishTableLoad(body);
    body.replaceChildren();
    if (trips.length === 0) body.appendChild(emptyRow(9, "No trips to show."));

    trips.forEach((t) => {
      const st = TRIP_STATUS[t.status];
      const tr = el("tr");
      tr.setAttribute("data-filter-item", "");
      tr.dataset.branch = [normalizedBranchKey(t.from), normalizedBranchKey(t.to)].filter(Boolean).join("|");
      tr.dataset.approved = String(Boolean(t.approved));

      const vehicle = el("div");
      vehicle.appendChild(el("div", null, Fleet.vehicleLabel(t)));
      vehicle.appendChild(el("div", "sub", t.plate));

      let emptiesCell;
      if (t.empties == null) emptiesCell = td("--", "muted");
      else emptiesCell = td(String(t.empties), t.empties < t.full ? "tone-orange" : "tone-green");

      const actions = el("div", "row-btns");
      const mapLink = el("a", "icon-mini");
      mapLink.href = "strategic-analytics.html?trip=" + encodeURIComponent(t.id);
      mapLink.title = "View " + t.id + " on the map";
      mapLink.setAttribute("aria-label", "View " + t.id + " on the map");
      mapLink.innerHTML = ICON("map", 15);

      if (canWrite) {
        const approve = el("button", "btn-outline", t.approved ? "Approved" : "Approve");
        approve.type = "button";
        if (t.approved) {
          approve.disabled = true;
          approve.innerHTML = ICON("check", 13) + " Approved";
          approve.style.display = "inline-flex";
          approve.style.alignItems = "center";
          approve.style.gap = "4px";
        } else {
          approve.addEventListener("click", () => approveTrip(t));
        }
        actions.append(approve, iconBtn("edit", "Edit trip " + t.id, "", () => editTrip(t)));
      }
      actions.append(mapLink);

      tr.append(
        td(t.id, "strong"),
        td(t.driver),
        td(vehicle),
        td(t.from + " → " + t.to),
        td(String(t.full)),
        emptiesCell,
        td((t.timeIn || "--") + " | " + (t.timeOut || "--")),
        td(badge(st.label, st.badge), "ta-center"),
        td(actions, "ta-center")
      );
      body.appendChild(tr);
    });
    applyInventoryPageFilters();
    body.setAttribute("aria-busy", "false");
  }

  async function refreshTrips() {
    const body = document.getElementById("tripBody");
    const loading = Portal.beginTableLoad(body, 9, "Loading trips");
    try {
      const rows = await Data.trips.list();
      if (!loading.isCurrent()) return;
      trips = rows;
      loading.finish();
      renderTrips();
    } catch (err) {
      if (loading.fail("Could not load trips.", () => { void refreshTrips(); })) {
        console.warn("[APUYA] Could not load trips:", err);
      }
    }
  }

  async function approveTrip(t) {
    if (!requireStockWriteAccess()) return;
    if (t.empties == null) {
      Portal.toast("Enter the empties returned first (use the edit button), then approve.");
      editTrip(t);
      return;
    }
    let detail = t.from + " → " + t.to + " · " + Fleet.vehicleLabel(t) + " " + t.plate + " · " + t.full + " full goods · " + t.empties + " empties returned";
    if (t.empties < t.full) detail += " (" + (t.full - t.empties) + " not yet returned)";
    const note = t.status !== "closed" ? " This trip is still marked " + TRIP_STATUS[t.status].label + "." : "";
    const yes = await Portal.confirm({
      title: "Approve trip " + t.id + "?",
      body: "Approving confirms the trip accountability and shows the empty-tank pickup on the map." + note,
      detail: detail,
      confirmText: "Approve",
    });
    if (!yes || !requireStockWriteAccess()) return;
    try {
      t.approved = true;
      await Data.trips.save(t);
      Data.log("Approved trip " + t.id + " — " + t.from + " → " + t.to + " (" + t.empties + " empties)", "approved");
      renderTrips();
      Portal.toast("Trip " + t.id + " approved. Empty-tank pickup is now on the map.");
    } catch (err) {
      t.approved = false;
      renderTrips();
      fail(err, "approve the trip");
    }
  }

  function tripFields() {
    return [
      { key: "driver", label: "Driver", type: "text", placeholder: "e.g. J. Avila", maxlength: 40 },
      { key: "type", label: "Vehicle type", type: "select", options: Fleet.VEHICLE_TYPES },
      { key: "make", label: "Vehicle brand / model", type: "text", placeholder: "e.g. Isuzu", maxlength: 40 },
      { key: "plate", label: "Plate number", type: "text", placeholder: "e.g. NX3J79", maxlength: 10 },
      { key: "from", label: "From", type: "select", options: PLACE_NAMES },
      { key: "to", label: "To", type: "select", options: PLACE_NAMES },
      { key: "full", label: "Full goods", type: "number" },
      { key: "empties", label: "Empties returned", type: "number", required: false },
      { key: "timeIn", label: "Time in", type: "time" },
      { key: "timeOut", label: "Time out", type: "time" },
      {
        key: "status",
        label: "Status",
        type: "select",
        options: Object.keys(TRIP_STATUS).map((k) => ({ value: k, label: TRIP_STATUS[k].label })),
      },
    ];
  }

  function validateTrip(v, current) {
    v.plate = v.plate.replace(/[\s-]/g, "").toUpperCase();
    if (!/^[A-Z0-9]{5,8}$/.test(v.plate)) return "Plate number must be 5 to 8 letters/numbers (e.g. NX3J79).";
    if (v.from === v.to) return "From and To must be different places.";
    if (trips.some((x) => x !== current && x.plate === v.plate && x.status !== "closed" && v.status !== "closed")) {
      return "A trip with plate " + v.plate + " is already active.";
    }
    return "";
  }

  function addTrip() {
    if (!requireStockWriteAccess()) return;
    const userBranch = String(Data.user && Data.user.branch || "").trim();
    const matchedFrom = PLACE_NAMES.find((p) => normalizedBranchKey(p) === normalizedBranchKey(userBranch)) || "Daet";
    const defaultTo = matchedFrom === "Daet" ? "Magang" : "Daet";
    openForm({
      title: "Add Trip",
      note: "The trip also appears on the map. Leave Empties returned blank if the trip has not come back yet.",
      fields: tripFields(),
      values: { driver: "", type: "Truck", make: "", plate: "", from: matchedFrom, to: defaultTo, full: "", empties: "", timeIn: "", timeOut: "", status: "pending" },
      confirmText: "Add Trip",
      validate: (v) => validateTrip(v, null),
      onSave: async (v) => {
        if (!requireStockWriteAccess()) return;
        try {
          const trip = Object.assign({ id: null, approved: false, route: null }, v);
          trip.progress = Fleet.progressForStatus(trip.status, 0);
          const saved = await Data.trips.save(trip);
          trips.unshift(saved);
          Data.log("Added trip " + saved.id + " — " + saved.from + " → " + saved.to + " (" + Fleet.vehicleLabel(saved) + ", " + saved.plate + ")");
          renderTrips();
          Portal.toast("Trip " + saved.id + " added and shown on the map.");
        } catch (err) {
          fail(err, "add the trip");
          refreshTrips();
        }
      },
    });
  }

  function editTrip(t) {
    if (!requireStockWriteAccess()) return;
    openForm({
      title: "Edit Trip " + t.id,
      fields: tripFields(),
      values: t,
      validate: (v) => validateTrip(v, t),
      onSave: async (v) => {
        if (!requireStockWriteAccess()) return;
        try {
          if (v.from !== t.from || v.to !== t.to) t.route = null; // new road route is fetched on the map page
          Object.assign(t, v);
          t.progress = Fleet.progressForStatus(t.status, t.progress);
          await Data.trips.save(t);
          renderTrips();
          Portal.toast("Trip " + t.id + " updated.");
        } catch (err) {
          fail(err, "update the trip");
          refreshTrips();
        }
      },
    });
  }

  /* ---------------- boot ---------------- */
  document.addEventListener("DOMContentLoaded", async () => {
    document.getElementById("addStockBtn").addEventListener("click", addStock);
    document.getElementById("addTankBtn").addEventListener("click", addTank);
    document.getElementById("addTripBtn").addEventListener("click", addTrip);

    const onLocalFilterChange = () => applyInventoryPageFilters();
    document.getElementById("stockBatchFilter").addEventListener("input", onLocalFilterChange);
    document.getElementById("stockVarianceFilter").addEventListener("change", onLocalFilterChange);
    const searchEl = document.getElementById("pageSearch");
    if (searchEl) searchEl.addEventListener("input", onLocalFilterChange);
    const dateRangeEl = document.getElementById("dateRange");
    const onDateRangeChange = () => {
      if (!dateRangeEl || dateRangeEl.value === "custom" || dateRangeEl.value === "custom-applied") return;
      customDateRange = null;
      filterState.date = dateRangeEl.value || "";
      applyInventoryPageFilters();
    };
    if (dateRangeEl) dateRangeEl.addEventListener("change", onDateRangeChange);

    const onCustomDateRange = (event) => {
      const detail = event.detail || {};
      if (!(detail.start instanceof Date) || !(detail.end instanceof Date)) return;
      customDateRange = { start: detail.start, end: detail.end };
      applyInventoryPageFilters({ date: "custom-applied" });
    };
    document.addEventListener("daterange:change", onCustomDateRange);

    const onFiltersApplied = (event) => {
      const detail = event.detail || {};
      if (detail.date !== "custom-applied") customDateRange = null;
      applyInventoryPageFilters({
        branch: String(detail.branch || "").trim(),
        date: String(detail.date || "").trim(),
        search: String(detail.search || "").trim().toLowerCase(),
      });
    };
    document.addEventListener("apuya:filters-applied", onFiltersApplied);

    const fullscreenHandles = [
      bindInventoryFullscreenToggle({
        target: document.getElementById("invSection"),
        button: document.getElementById("invFullscreenBtn"),
        openLabel: "Open inventory status in full screen",
        exitLabel: "Exit inventory status full screen",
      }),
      bindInventoryFullscreenToggle({
        target: document.getElementById("bulletCard"),
        button: document.getElementById("bulletFullscreenBtn"),
        openLabel: "Open stock vs safety level in full screen",
        exitLabel: "Exit stock vs safety level full screen",
      }),
      bindInventoryFullscreenToggle({
        target: document.getElementById("tankTableCard") || document.querySelector(".tank-table-card"),
        button: document.getElementById("tankTableViewBtn"),
        openLabel: "Open tank asset table in full screen",
        exitLabel: "Exit tank asset table full screen",
      }),
      bindInventoryFullscreenToggle({
        target: document.getElementById("tripSection"),
        button: document.getElementById("tripFullscreenBtn"),
        openLabel: "Open trips table in full screen",
        exitLabel: "Exit trips table full screen",
      }),
    ];

    await Data.ready; // signed-in + role check (Supabase mode)

    // Only load what this role may use (the database enforces the same rule).
    const can = (f) => !window.Access || Access.can(f);
    const canReadImsInventory = can("ims_sync");
    if (canReadImsInventory) {
      installImsInventorySection();
      fullscreenHandles.push(bindInventoryFullscreenToggle({
        target: document.getElementById("imsInventorySection"),
        button: document.getElementById("imsInventoryFullscreenBtn"),
        openLabel: "Open IMS inventory entries in full screen",
        exitLabel: "Exit IMS inventory entries full screen",
      }));
    }

    const refreshAllFeeds = () => {
      const jobs = [refreshInventory()];
      if (canReadImsInventory) jobs.push(refreshImsInventory(false));
      if (can("tank_tracking")) jobs.push(refreshTanks());
      if (can("trip_accountability")) jobs.push(refreshTrips());
      return Promise.all(jobs);
    };
    await refreshAllFeeds();

    const onImsRefresh = () => { void refreshAllFeeds(); };
    window.addEventListener("apuya:ims-refresh", onImsRefresh);

    // Live updates from other devices / tabs.
    const unsubscribes = [];
    const registerUnsub = (fn) => { if (typeof fn === "function") unsubscribes.push(fn); };
    registerUnsub(Data.inventory.subscribe(refreshInventory));
    if (canReadImsInventory && typeof Data.ims.subscribeInventoryEntries === "function") {
      registerUnsub(Data.ims.subscribeInventoryEntries((rows, error, tankRows) => {
        if (error) {
          imsInventoryError = error;
        } else {
          imsInventoryEntries = Array.isArray(rows) ? rows : [];
          imsTankTransactions = Array.isArray(tankRows) ? tankRows : [];
          imsInventoryError = null;
        }
        renderImsInventory();
      }, (status) => {
        imsInventoryRealtime = status;
        renderImsInventory();
      }));
    }
    if (can("tank_tracking")) registerUnsub(Data.tanks.subscribe(refreshTanks));
    if (can("trip_accountability")) registerUnsub(Data.trips.subscribe(refreshTrips));

    window.addEventListener("pagehide", () => {
      unsubscribes.forEach((unsub) => {
        try { unsub(); } catch (err) { /* ignore */ }
      });
      fullscreenHandles.forEach((handle) => handle.destroy());
      if (searchEl) searchEl.removeEventListener("input", onLocalFilterChange);
      if (dateRangeEl) dateRangeEl.removeEventListener("change", onDateRangeChange);
      document.removeEventListener("daterange:change", onCustomDateRange);
      document.removeEventListener("apuya:filters-applied", onFiltersApplied);
      window.removeEventListener("apuya:ims-refresh", onImsRefresh);
    }, { once: true });
  });

  window.ApuyaInventory = {
    groupSyncedImsInventory,
    calculateImsEmpties,
    buildBulletGroups,
    buildInventoryDisplayRows,
    parseFilterDate,
    dateRangeBounds,
    bindInventoryFullscreenToggle,
  };
})();
