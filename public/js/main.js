// APUYA website entry script (UI-only: data-holder mode for now)

// Global safety net: an unexpected script error shouldn't leave the user
// staring at a half-broken page. We log details for debugging and quietly
// surface a small message instead of the browser's default behavior.
(function setupGlobalErrorHandling() {
  function showFatalNotice(detail) {
    if (document.getElementById("globalErrorNotice")) return;

    const notice = document.createElement("div");
    notice.id = "globalErrorNotice";
    notice.className = "global-error-notice";
    notice.setAttribute("role", "alert");
    notice.textContent = "Something went wrong loading this page. Please refresh and try again.";
    document.body.appendChild(notice);

    if (detail) {
      console.error("[APUYA] Unhandled error:", detail);
    }
  }

  window.addEventListener("error", (event) => {
    // Ignore resource load errors (images, fonts, etc.) so the notice only
    // appears for genuine script failures.
    if (event.error) {
      showFatalNotice(event.error);
    }
  });

  window.addEventListener("unhandledrejection", (event) => {
    showFatalNotice(event.reason);
  });
})();

function startSplashLogoHandoff(splashLogo, loginLogo, showLogin) {
  if (typeof document.startViewTransition !== "function" ||
      !splashLogo?.naturalWidth || !loginLogo?.naturalWidth) {
    return false;
  }

  const root = document.documentElement;
  const clearHandoff = () => root.classList.remove("splash-logo-handoff");
  root.classList.add("splash-logo-handoff");
  const transition = document.startViewTransition(showLogin);
  // The browser may skip the animation while still showing the login page.
  transition.ready.catch(() => {});
  transition.finished.then(clearHandoff, clearHandoff);
  return true;
}

document.addEventListener("DOMContentLoaded", () => {
  const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const MIN_PASSWORD_LENGTH = 6;

  const splashScreen = document.getElementById("splashScreen");
  const loginPage = document.getElementById("loginPage");

  try {
    if (splashScreen && loginPage) {
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const SPLASH_DURATION_MS = reduceMotion ? 1800 : 4000;

      window.setTimeout(() => {
        const showLogin = () => {
          loginPage.hidden = false;
          loginPage.classList.add("is-visible");
          splashScreen.remove();
        };
        if (reduceMotion) {
          showLogin();
          return;
        }

        if (startSplashLogoHandoff(
          splashScreen.querySelector(".splash-intro-logo"),
          loginPage.querySelector(".brand-logo"),
          showLogin
        )) {
          return;
        }

        loginPage.hidden = false;

        // Force layout so the opacity transition actually runs.
        // eslint-disable-next-line no-unused-expressions
        loginPage.offsetHeight;

        loginPage.classList.add("is-visible");
        splashScreen.classList.add("is-hidden");

        splashScreen.addEventListener(
          "transitionend",
          () => splashScreen.remove(),
          { once: true }
        );
      }, SPLASH_DURATION_MS);
    }
  } catch (err) {
    // If the splash transition fails for any reason, don't block access to the form.
    if (loginPage) {
      loginPage.hidden = false;
      loginPage.classList.add("is-visible");
    }
    if (splashScreen) splashScreen.remove();
    console.error("[APUYA] Splash transition failed:", err);
  }

  const form = document.getElementById("loginForm");
  const statusEl = document.getElementById("formStatus");
  const emailEl = document.getElementById("email");
  const passwordEl = document.getElementById("password");
  const emailErrorEl = document.getElementById("emailError");
  const passwordErrorEl = document.getElementById("passwordError");
  const forgotLink = document.getElementById("forgotLink");

  function setStatus(message, isError = false) {
    if (!statusEl) return;
    statusEl.textContent = message || "";
    statusEl.style.color = isError ? "#b23a3a" : "#1f7a56";
  }

  function setFieldError(inputEl, errorEl, message) {
    if (errorEl) {
      errorEl.textContent = message || "";
      errorEl.classList.toggle("is-visible", Boolean(message));
    }
    if (inputEl) {
      inputEl.classList.toggle("has-error", Boolean(message));
      inputEl.setAttribute("aria-invalid", message ? "true" : "false");
    }
  }

  function clearFieldError(inputEl, errorEl) {
    setFieldError(inputEl, errorEl, "");
  }

  function setButtonLoading(btn, loading, loadingText) {
    if (!btn) return;
    if (loading) {
      if (!btn.dataset.originalText) btn.dataset.originalText = btn.textContent;
      btn.textContent = loadingText || "Please wait...";
      btn.disabled = true;
    } else {
      if (btn.dataset.originalText) btn.textContent = btn.dataset.originalText;
      btn.disabled = false;
    }
  }

  function validateEmail() {
    const value = (emailEl?.value || "").trim();

    if (!value) {
      setFieldError(emailEl, emailErrorEl, "Email address is required.");
      return false;
    }

    if (!EMAIL_PATTERN.test(value)) {
      setFieldError(emailEl, emailErrorEl, "Please enter a valid email address.");
      return false;
    }

    clearFieldError(emailEl, emailErrorEl);
    return true;
  }

  function validatePassword() {
    const value = passwordEl?.value || "";

    if (!value) {
      setFieldError(passwordEl, passwordErrorEl, "Password is required.");
      return false;
    }

    if (value.length < MIN_PASSWORD_LENGTH) {
      setFieldError(
        passwordEl,
        passwordErrorEl,
        `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`
      );
      return false;
    }

    clearFieldError(passwordEl, passwordErrorEl);
    return true;
  }

  if (emailEl) {
    emailEl.addEventListener("input", () => clearFieldError(emailEl, emailErrorEl));
    emailEl.addEventListener("blur", validateEmail);
  }

  if (passwordEl) {
    passwordEl.addEventListener("input", () => clearFieldError(passwordEl, passwordErrorEl));
    passwordEl.addEventListener("blur", validatePassword);
  }

  document.querySelectorAll("[data-toggle-password]").forEach((btn) => {
    const targetId = btn.getAttribute("data-toggle-password");
    const input = document.getElementById(targetId);
    if (!input) return;

    btn.addEventListener("click", () => {
      const currentlyHidden = input.type === "password";
      input.type = currentlyHidden ? "text" : "password";

      const use = btn.querySelector("use");
      if (use) {
        const icon = currentlyHidden ? "icon-eye-off" : "icon-eye";
        use.setAttribute("href", "#" + icon);
      }

      btn.setAttribute("aria-pressed", currentlyHidden ? "true" : "false");
    });
  });

  // Sent back here when a signed-in account has no staff profile yet.
  if (new URLSearchParams(window.location.search).get("denied") === "1") {
    setStatus("This account doesn't have access yet. Please ask the administrator to add your profile.", true);
  }

  if (new URLSearchParams(window.location.search).get("suspended") === "1") {
    setStatus("This account is suspended. Please contact the administrator to restore access.", true);
  }

  if (new URLSearchParams(window.location.search).get("auth") === "retry") {
    setStatus("We couldn't verify your access. Please sign in and try again.", true);
  }

  if (form) {
    const submitBtn = form.querySelector('button[type="submit"]');

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      setStatus("");

      const isEmailValid = validateEmail();
      const isPasswordValid = validatePassword();

      if (!isEmailValid || !isPasswordValid) {
        // Per-field inline errors already show; just move focus to the first one.
        const firstInvalid = !isEmailValid ? emailEl : passwordEl;
        firstInvalid && firstInvalid.focus();
        return;
      }
let signedInProfile = null;
      // Real sign-in through Supabase Auth.
if (window.Data && Data.mode === "supabase") {
  setButtonLoading(submitBtn, true, "Signing in...");

  try {
    await Data.auth.signIn(emailEl.value.trim(), passwordEl.value);

    signedInProfile = await Data.auth.profile();

    if (!signedInProfile) {
      await Data.auth.signOut();
      setStatus(
        "This account doesn't have access yet. Please ask the administrator to add your profile.",
        true
      );
      return;
    }
  } catch (err) {
    const bad = err && /invalid|credentials/i.test(err.message || "");

    setStatus(
      bad
        ? "Incorrect email or password."
        : (err && err.message) || "Couldn't sign in. Please try again.",
      true
    );
    return;
  } finally {
    setButtonLoading(submitBtn, false);
  }
}

      // Signed in: record it, show the success popup, then go to the dashboard.
      setStatus("");
      if (window.Data) Data.log("Signed in");
      const popup = document.getElementById("loginSuccess");
      if (popup) {
        popup.hidden = false;
        // Force reflow so the fade/scale transition runs.
        // eslint-disable-next-line no-unused-expressions
        popup.offsetHeight;
        popup.classList.add("is-visible");
      }
      window.setTimeout(() => {
  let destination = "dashboard.html";

  if (signedInProfile) {
    switch (signedInProfile.role) {
      case "branch_manager":
        destination = "dashboard.html";
        break;

      case "inventory_checker":
        destination = "inventory-tanks.html";
        break;

      case "owner":
        destination = "dashboard.html";
        break;

      default:
        if (window.Data?.auth?.signOut) {
          window.Data.auth.signOut();
        }
        window.location.replace("index.html?denied=1");
        return;
    }
  }

  window.location.replace(destination);
}, 1400);
    });
  }

  // ---------- View switching (login <-> forgot-password flow) ----------
  const views = {
    loginView: document.getElementById("loginView"),
    forgotRequestView: document.getElementById("forgotRequestView"),
    forgotResetView: document.getElementById("forgotResetView"),
    forgotSuccessView: document.getElementById("forgotSuccessView"),
  };

  function showView(id) {
    Object.values(views).forEach((v) => {
      if (v) v.hidden = true;
    });
    const target = views[id];
    if (!target) return;
    target.hidden = false;

    const firstInput = target.querySelector("input");
    if (firstInput) {
      window.setTimeout(() => firstInput.focus(), 30);
    }
  }

  document.querySelectorAll("[data-goto]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      const targetId = el.getAttribute("data-goto");

      // Returning to login clears any in-progress reset so it starts fresh.
      if (targetId === "loginView") {
        invalidateResetFlow();
        if (forgotRequestForm) forgotRequestForm.reset();
        if (forgotResetForm) forgotResetForm.reset();
        clearFieldError(forgotEmailEl, forgotEmailErrorEl);
        clearFieldError(resetCodeEl, resetCodeErrorEl);
        clearFieldError(newPasswordEl, newPasswordErrorEl);
        clearFieldError(confirmPasswordEl, confirmPasswordErrorEl);
        if (codePreviewEl) {
          codePreviewEl.hidden = true;
          codePreviewEl.innerHTML = "";
        }
        if (resetInstructionEl) {
          resetInstructionEl.textContent = "Enter the 6-digit verification code and set your new password.";
        }
      }

      showView(targetId);
    });
  });

  if (forgotLink) {
    forgotLink.addEventListener("click", (e) => {
      e.preventDefault();
      invalidateResetFlow();
      showView("forgotRequestView");
    });
  }

  // ---------- Forgot password element references ----------
  const forgotRequestForm = document.getElementById("forgotRequestForm");
  const forgotEmailEl = document.getElementById("forgotEmail");
  const forgotEmailErrorEl = document.getElementById("forgotEmailError");
  const resetInstructionEl = document.getElementById("resetInstruction");
  const codePreviewEl = document.getElementById("codePreview");

  const forgotResetForm = document.getElementById("forgotResetForm");
  const resetCodeEl = document.getElementById("resetCode");
  const resetCodeErrorEl = document.getElementById("resetCodeError");
  const newPasswordEl = document.getElementById("newPassword");
  const newPasswordErrorEl = document.getElementById("newPasswordError");
  const confirmPasswordEl = document.getElementById("confirmPassword");
  const confirmPasswordErrorEl = document.getElementById("confirmPasswordError");

  // The email being reset is kept client-side; the code is verified by the server.
  const resetState = { email: "" };
  let resetFlowVersion = 0;
  let resendRequestVersion = 0;
  const resetStatusEl = document.getElementById("forgotResetStatus");

  function normalizeResetEmail(email) {
    return String(email || "").trim().toLowerCase();
  }

  function clearResetStatus() {
    if (!resetStatusEl) return;
    resetStatusEl.textContent = "";
    resetStatusEl.style.color = "";
  }

  function invalidateResetFlow() {
    resetFlowVersion += 1;
    resendRequestVersion += 1;
    resetState.email = "";
    clearResetStatus();
    const requestBtn = forgotRequestForm && forgotRequestForm.querySelector('button[type="submit"]');
    if (requestBtn) setButtonLoading(requestBtn, false);
  }

  function setResetTarget(email) {
    resetState.email = normalizeResetEmail(email);
    if (resetInstructionEl) {
      resetInstructionEl.textContent =
        "Enter the 6-digit verification code sent to " +
        resetState.email +
        " and set your new password.";
    }
    if (codePreviewEl) {
      codePreviewEl.hidden = false;
      codePreviewEl.textContent =
        "A 6-digit code was sent to " + resetState.email + ". It expires in 10 minutes.";
    }
  }

  // ---------- Reset API helper ----------
  // Talks to the Node server. If the page was opened without the server running
  // (for example with a "Live Server" preview), say so instead of failing silently.
  async function callResetApi(path, payload) {
    let res;
    try {
      res = await fetch("/api/forgot-password/" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      return { ok: false, message: "Can't reach the server. Start it with \"npm start\" and open http://localhost:3000." };
    }
    const data = await res.json().catch(() => null);
    if (!data) {
      return { ok: false, message: "The reset service isn't running. Start the server with \"npm start\" and open http://localhost:3000." };
    }
    return { ok: res.ok && data.ok, message: data.message || "Something went wrong. Please try again." };
  }

  // ---------- Resend code (with a short countdown) ----------
  const RESEND_SECONDS = 30;
  let resendTimer = null;

  function startResendCountdown() {
    const link = document.getElementById("resendCode");
    if (!link) return;
    let left = RESEND_SECONDS;
    window.clearInterval(resendTimer);
    link.classList.add("is-disabled");
    link.textContent = "Resend code in " + left + "s";
    resendTimer = window.setInterval(() => {
      left -= 1;
      if (left <= 0) {
        window.clearInterval(resendTimer);
        link.classList.remove("is-disabled");
        link.textContent = "Resend code";
      } else {
        link.textContent = "Resend code in " + left + "s";
      }
    }, 1000);
  }

  // ---------- Step 1: request a reset code ----------
  if (forgotEmailEl) {
    forgotEmailEl.addEventListener("input", () =>
      clearFieldError(forgotEmailEl, forgotEmailErrorEl)
    );
  }

  if (forgotRequestForm) {
    const requestBtn = forgotRequestForm.querySelector('button[type="submit"]');

    forgotRequestForm.addEventListener("submit", async (e) => {
      e.preventDefault();

      const value = normalizeResetEmail(forgotEmailEl.value);
      if (!value) {
        setFieldError(forgotEmailEl, forgotEmailErrorEl, "Email address is required.");
        forgotEmailEl.focus();
        return;
      }
      if (!EMAIL_PATTERN.test(value)) {
        setFieldError(forgotEmailEl, forgotEmailErrorEl, "Please enter a valid email address.");
        forgotEmailEl.focus();
        return;
      }
      clearFieldError(forgotEmailEl, forgotEmailErrorEl);
      const requestVersion = ++resetFlowVersion;
      resendRequestVersion += 1;
      resetState.email = "";
      clearResetStatus();
      forgotEmailEl.value = value;

      setButtonLoading(requestBtn, true, "Sending...");

      try {
        const result = await callResetApi("request", { email: value });
        if (requestVersion !== resetFlowVersion) return;

        if (!result.ok) {
          setFieldError(forgotEmailEl, forgotEmailErrorEl, result.message);
          return;
        }

        setResetTarget(value);
        startResendCountdown();

        if (forgotResetForm) forgotResetForm.reset();
        clearFieldError(resetCodeEl, resetCodeErrorEl);
        clearFieldError(newPasswordEl, newPasswordErrorEl);
        clearFieldError(confirmPasswordEl, confirmPasswordErrorEl);

        showView("forgotResetView");
      } finally {
        if (requestVersion === resetFlowVersion) setButtonLoading(requestBtn, false);
      }
    });
  }

  // ---------- Step 2: verify code + set new password ----------
  if (resetCodeEl) {
    resetCodeEl.addEventListener("input", () => {
      resetCodeEl.value = resetCodeEl.value.replace(/\D/g, "").slice(0, 6);
      clearFieldError(resetCodeEl, resetCodeErrorEl);
    });
  }
  if (newPasswordEl) {
    newPasswordEl.addEventListener("input", () =>
      clearFieldError(newPasswordEl, newPasswordErrorEl)
    );
  }
  if (confirmPasswordEl) {
    confirmPasswordEl.addEventListener("input", () =>
      clearFieldError(confirmPasswordEl, confirmPasswordErrorEl)
    );
  }

  if (forgotResetForm) {
    const resetBtn = forgotResetForm.querySelector('button[type="submit"]');

    forgotResetForm.addEventListener("submit", async (e) => {
      e.preventDefault();

      let valid = true;

      const code = (resetCodeEl.value || "").trim();
      if (!code) {
        setFieldError(resetCodeEl, resetCodeErrorEl, "Verification code is required.");
        valid = false;
      } else if (code.length !== 6) {
        setFieldError(resetCodeEl, resetCodeErrorEl, "Code must be 6 digits.");
        valid = false;
      } else {
        clearFieldError(resetCodeEl, resetCodeErrorEl);
      }

      const newPass = newPasswordEl.value || "";
      if (!newPass) {
        setFieldError(newPasswordEl, newPasswordErrorEl, "New password is required.");
        valid = false;
      } else if (newPass.length < MIN_PASSWORD_LENGTH) {
        setFieldError(
          newPasswordEl,
          newPasswordErrorEl,
          `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`
        );
        valid = false;
      } else {
        clearFieldError(newPasswordEl, newPasswordErrorEl);
      }

      const confirmPass = confirmPasswordEl.value || "";
      if (!confirmPass) {
        setFieldError(confirmPasswordEl, confirmPasswordErrorEl, "Please confirm your new password.");
        valid = false;
      } else if (confirmPass !== newPass) {
        setFieldError(confirmPasswordEl, confirmPasswordErrorEl, "Passwords do not match.");
        valid = false;
      } else {
        clearFieldError(confirmPasswordEl, confirmPasswordErrorEl);
      }

      if (!valid) return;

      setButtonLoading(resetBtn, true, "Resetting...");

      try {
        const result = await callResetApi("verify", {
          email: resetState.email,
          code,
          newPassword: newPass,
        });

        if (!result.ok) {
          setFieldError(resetCodeEl, resetCodeErrorEl, result.message);
          return;
        }

        // Make signing in with the new password a one-step thing.
        if (emailEl) emailEl.value = resetState.email;
        window.clearInterval(resendTimer);
        resetState.email = "";
        if (codePreviewEl) {
          codePreviewEl.hidden = true;
          codePreviewEl.textContent = "";
        }
        showView("forgotSuccessView");
      } finally {
        setButtonLoading(resetBtn, false);
      }
    });
  }

  // ---------- Resend the code ----------
  const resendLink = document.getElementById("resendCode");
  if (resendLink) {
    resendLink.addEventListener("click", async (e) => {
      e.preventDefault();
      const email = resetState.email;
      if (resendLink.classList.contains("is-disabled") || !email) return;

      const say = (msg, bad) => {
        if (!resetStatusEl) return;
        resetStatusEl.textContent = msg;
        resetStatusEl.style.color = bad ? "#b23a3a" : "#1f7a56";
      };

      const flowVersion = resetFlowVersion;
      const requestVersion = ++resendRequestVersion;
      setResetTarget(email);
      clearResetStatus();
      say("Sending a new code...", false);
      const result = await callResetApi("request", { email });
      if (
        flowVersion !== resetFlowVersion ||
        requestVersion !== resendRequestVersion ||
        email !== resetState.email
      ) return;
      if (result.ok) {
        say("A new code has been sent to " + email + ".", false);
        startResendCountdown();
      } else {
        say(result.message, true);
      }
    });
  }
});
