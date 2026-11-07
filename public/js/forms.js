// APUYA: DSS - small form dialog used by the admin pages.
// Forms.open({ title, note, fields, values, confirmText, validate, onSave })

window.Forms = (function () {
  "use strict";

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  /* ---------------- generic form dialog ---------------- */
  // fields: [{ key, label, type: "text"|"number"|"select"|"time", options, list, required, min, placeholder, wide }]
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
    opts.fields.forEach((f, i) => {
      const wrap = el("label", "fm-field");
      wrap.appendChild(el("span", null, f.label));
      let input;
      if (f.type === "select") {
        input = el("select");
        f.options.forEach((o) => {
          const value = typeof o === "string" ? o : o.value;
          const label = typeof o === "string" ? o : o.label;
          input.appendChild(new Option(label, value));
        });
      } else {
        input = el("input");
        input.type = f.type || "text";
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
      wrap.appendChild(input);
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

    const first = opts.fields.findIndex((f) => !f.readonly);
    if (first >= 0) inputs[opts.fields[first].key].focus();

    function close() {
      document.removeEventListener("keydown", onKey, true);
      backdrop.remove();
      if (prev && prev.focus) prev.focus();
    }
    function onKey(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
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
        let v = inputs[f.key].value;
        if (f.type !== "password") v = v.trim();
        if (f.type === "number") {
          if (v === "") {
            if (f.required === false) {
              out[f.key] = null;
              continue;
            }
            err.textContent = f.label + " is required.";
            err.hidden = false;
            inputs[f.key].focus();
            return;
          }
          const n = Number(v);
          if (!Number.isFinite(n) || n < (f.min != null ? f.min : 0) || !Number.isInteger(n)) {
            err.textContent = f.label + " must be a whole number" + (f.min ? " of " + f.min + " or more." : " (0 or more).");
            err.hidden = false;
            inputs[f.key].focus();
            return;
          }
          out[f.key] = n;
        } else {
          if (f.required !== false && v === "" && f.type !== "time") {
            err.textContent = f.label + " is required.";
            err.hidden = false;
            inputs[f.key].focus();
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


  return { open: openForm };
})();
