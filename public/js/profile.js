
document.addEventListener("DOMContentLoaded", async function () {
  "use strict";

  const PROFILE_PHOTO_MAX_BYTES = 10 * 1024 * 1024;

  const $ = (id) => document.getElementById(id);

  const roleLabels = {
    owner: "Business Owner",
    branch_manager: "Branch Manager",
    inventory_checker: "Inventory Checker"
  };

  const form = $("passwordForm");
  const passwordButton = $("changePasswordBtn");
  const passwordMessage = $("passwordMessage");
  const passwordDialog = $("passwordDialog");
  const passwordDialogOpen = $("passwordDialogOpen");
  const passwordDialogClose = $("passwordDialogClose");
  const passwordDialogCancel = $("passwordDialogCancel");
  const passwordVisibilityButtons = Array.from(document.querySelectorAll(".password-visibility-toggle"));
  const profileLogoutButton = $("profileLogoutButton");
  const profileLogoutDialog = $("profileLogoutDialog");
  const profileLogoutClose = $("profileLogoutClose");
  const profileLogoutCancel = $("profileLogoutCancel");
  const profileLogoutConfirm = $("profileLogoutConfirm");
  const profileLogoutError = $("profileLogoutError");
  const avatar = $("profileAvatar");
  const avatarContent = $("profileAvatarContent");
  const avatarUpload = $("avatarUpload");
  const uploadPhotoButton = $("uploadPhotoButton");
  const profilePhotoMessage = $("profilePhotoMessage");
  const profilePhotoRetryButton = $("profilePhotoRetryButton");
  const accountInfoNote = $("accountInfoNote");
  const photoEditor = $("profilePhotoEditor");
  const photoCropStage = $("photoCropStage");
  const photoCropImage = $("photoCropImage");
  const photoCropZoom = $("photoCropZoom");
  const photoCropZoomValue = $("photoCropZoomValue");
  const photoCropReset = $("photoCropReset");
  const photoEditorSave = $("photoEditorSave");
  const photoEditorStatus = $("photoEditorStatus");

  let profileLoaded = false;
  let photoSourceUrl = "";
  let cropBaseScale = 1;
  let cropZoom = 1;
  let cropOffset = { x: 0, y: 0 };
  let cropDrag = null;
  let uploadInProgress = false;
  let logoutInProgress = false;
  let passwordUpdateInProgress = false;
  let passwordDialogPreviousOverflow = "";
  let previousBodyOverflow = "";
  let photoEditorPreviousOverflow = "";
  let photoEditorReturnFocus = null;
  let profilePhotoRetryAction = null;

  function showPasswordMessage(text, type = "") {
    passwordMessage.textContent = text;
    passwordMessage.className = type;
    passwordMessage.hidden = !text;
    passwordMessage.setAttribute("aria-live", type === "error" ? "assertive" : "polite");
  }

  function resetPasswordVisibility() {
    passwordVisibilityButtons.forEach((button) => {
      const input = document.getElementById(button.getAttribute("aria-controls"));
      if (input) input.type = "password";
      button.setAttribute("aria-pressed", "false");
      button.setAttribute("aria-label", button.dataset.showLabel || "Show password");
      button.classList.remove("is-visible");
    });
  }

  function setPasswordDialogBusy(busy) {
    passwordUpdateInProgress = busy;
    passwordDialog.setAttribute("aria-busy", String(busy));
    passwordDialogClose.disabled = busy;
    passwordDialogCancel.disabled = busy;
    form.querySelectorAll("input, .password-visibility-toggle").forEach((control) => {
      control.disabled = busy;
    });
  }

  function closePasswordDialog() {
    if (passwordUpdateInProgress) return;

    passwordDialog.hidden = true;
    document.body.style.overflow = passwordDialogPreviousOverflow;
    document.removeEventListener("keydown", handlePasswordDialogKeydown);
    form.reset();
    resetPasswordVisibility();
    showPasswordMessage("");
    passwordDialogOpen.focus();
  }

  function getPasswordDialogFocusables() {
    return Array.from(passwordDialog.querySelectorAll("button:not(:disabled), input:not(:disabled)"))
      .filter((element) => !element.hidden);
  }

  function handlePasswordDialogKeydown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      closePasswordDialog();
      return;
    }

    if (event.key !== "Tab") return;

    const focusables = getPasswordDialogFocusables();
    if (!focusables.length) {
      event.preventDefault();
      passwordDialog.querySelector(".password-dialog").focus();
      return;
    }

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === passwordDialog.querySelector(".password-dialog"))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === passwordDialog.querySelector(".password-dialog"))) {
      event.preventDefault();
      first.focus();
    }
  }

  function openPasswordDialog() {
    if (!profileLoaded || passwordUpdateInProgress) return;

    form.reset();
    resetPasswordVisibility();
    showPasswordMessage("");
    passwordDialogPreviousOverflow = document.body.style.overflow;
    passwordDialog.hidden = false;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", handlePasswordDialogKeydown);
    $("currentPassword").focus();
  }

  function togglePasswordVisibility(button) {
    const input = document.getElementById(button.getAttribute("aria-controls"));
    if (!input) return;

    const show = input.type === "password";
    input.type = show ? "text" : "password";
    button.setAttribute("aria-pressed", String(show));
    button.setAttribute("aria-label", (show ? "Hide " : "Show ") + button.dataset.fieldLabel);
    button.classList.toggle("is-visible", show);
  }

  function showProfilePhotoMessage(text, type = "") {
    profilePhotoMessage.textContent = text;
    profilePhotoMessage.className = "profile-photo-message" +
      (type ? " " + type : "");
    profilePhotoMessage.setAttribute("aria-busy", type === "loading" ? "true" : "false");
  }

  function showProfilePhotoRetry(label, action) {
    profilePhotoRetryAction = action;
    profilePhotoRetryButton.textContent = label;
    profilePhotoRetryButton.hidden = !action;
    profilePhotoRetryButton.disabled = !action || uploadInProgress;
  }

  function hideProfilePhotoRetry() {
    profilePhotoRetryAction = null;
    profilePhotoRetryButton.hidden = true;
    profilePhotoRetryButton.disabled = true;
  }

  function setPhotoControlsEnabled(enabled) {
    const photosReady = window.Data.auth.profilePhotosReady !== false;
    const canUsePhotos = enabled && photosReady;
    avatarUpload.disabled = !canUsePhotos;
    avatar.disabled = !canUsePhotos;
    uploadPhotoButton.disabled = !canUsePhotos;
    profilePhotoRetryButton.disabled = !enabled || !profilePhotoRetryAction;
  }

  let avatarRenderVersion = 0;

  function showDefaultAvatar(message = "") {
    avatarContent.replaceChildren(window.Data.auth.createAvatarPlaceholder());
    avatar.dataset.avatarState = message ? "error" : "empty";
    avatar.removeAttribute("aria-busy");
    avatar.setAttribute(
      "aria-label",
      message ? "Profile photo unavailable. " + message : "Choose or change profile photo"
    );
    avatar.title = message || "No profile photo is set. Choose or change profile photo.";
  }

  function showAvatar(url, name, allowRefresh = true) {
    const renderVersion = ++avatarRenderVersion;
    const isCurrentRender = () => renderVersion === avatarRenderVersion;
    const accessibleLabel = name
      ? "Choose or change profile photo for " + name
      : "Choose or change profile photo";

    if (!url) {
      showDefaultAvatar();
      return Promise.resolve(false);
    }

    const image = new Image();
    image.className = "profile-avatar-image";
    image.alt = "";
    image.decoding = "async";
    image.loading = "eager";
    if ("fetchPriority" in image) image.fetchPriority = "high";
    avatar.dataset.avatarState = "loading";
    avatar.setAttribute("aria-busy", "true");
    avatar.setAttribute("aria-label", "Loading profile photo");
    avatar.title = "Loading profile photo…";

    return new Promise((resolve) => {
      let settled = false;
      const finish = (loaded) => {
        if (settled) return;
        settled = true;
        resolve(loaded);
      };

      image.addEventListener("load", () => {
        if (!isCurrentRender()) {
          finish(false);
          return;
        }
        avatarContent.replaceChildren(image);
        avatar.dataset.avatarState = "loaded";
        avatar.removeAttribute("aria-busy");
        avatar.setAttribute("aria-label", accessibleLabel);
        avatar.title = accessibleLabel;
        finish(true);
      }, { once: true });

      image.addEventListener("error", async () => {
        if (!isCurrentRender()) {
          finish(false);
          return;
        }

        let refreshError = null;
        if (allowRefresh) {
          try {
            const refreshedUrl = await window.Data.auth.refreshAvatarUrl();
            if (refreshedUrl && isCurrentRender()) {
              finish(await showAvatar(refreshedUrl, name, false));
              return;
            }
          } catch (error) {
            refreshError = error;
          }
        }

        if (isCurrentRender()) {
          const message = refreshError && refreshError.profilePhotoError
            ? refreshError.message
            : "The saved profile photo couldn't be loaded. Check your connection and retry.";
          showDefaultAvatar(message);
          showProfilePhotoMessage(message, "error");
          showProfilePhotoRetry("Retry loading photo", retrySavedProfilePhoto);
        }
        finish(false);
      }, { once: true });

      image.src = url;
      if (image.complete && image.naturalWidth > 0) {
        image.dispatchEvent(new Event("load"));
      }
    });
  }

  async function loadProfile() {
    await window.Data.ready;

    if (window.Data.mode !== "supabase") {
      throw new Error(
        "Connect Supabase before using profile and password security features."
      );
    }

    // Fetch a fresh signed URL for each profile page load; private photo links expire.
    const session = await window.Data.auth.session();
    const profile = session ? await window.Data.auth.profile(session) : null;

    if (!profile) {
      throw new Error(
        "Your profile could not be loaded. Contact the Business Owner."
      );
    }

    let email = profile.email || "";
    if (!email) {
      const session = await window.Data.auth.session();
      email = session && session.user ? session.user.email || "" : "";
    }

    const name = profile.name || "Unnamed User";
    const role = roleLabels[profile.role] || profile.role || "Unassigned";

    $("profileNameHeading").textContent = name;
    $("profileRoleHeading").textContent = role;
    $("fullName").value = name;
    $("email").value = email;
    $("role").value = role;
    $("branch").value = profile.branch || "All branches / Not assigned";

    accountInfoNote.textContent = profile.role === "owner"
      ? "Your account details are read-only here. As Business Owner, you have full access to all modules, branches, staff accounts, and system settings."
      : "Your account information is read-only on this page. Contact the Business Owner if your name, role, or branch assignment needs to be corrected.";

    void showAvatar(profile.avatarUrl, name);
    profileLoaded = true;
    passwordDialogOpen.disabled = false;
    setPhotoControlsEnabled(true);
    if (profile.avatarError) {
      showProfilePhotoMessage(profile.avatarError, "error");
      showProfilePhotoRetry("Retry loading photo", retrySavedProfilePhoto);
    } else if (window.Data.auth.profilePhotosReady === false) {
      showProfilePhotoMessage(
        "Photo uploads aren't set up yet. Ask the administrator to check supabase/profile-photos.sql.",
        "error"
      );
    }

    if (window.Data.auth.pendingAvatarCleanupCount > 0) {
      try {
        const cleanup = await window.Data.auth.retryAvatarCleanup();
        if (cleanup.pendingCount > 0) {
          throw new Error("An old temporary photo still needs cleanup.");
        }
      } catch (error) {
        showProfilePhotoMessage(
          "Your current photo is safe, but an old temporary photo couldn't be removed. You can retry cleanup.",
          "warning"
        );
        showProfilePhotoRetry("Retry cleanup", retryPendingProfilePhotoCleanup);
      }
    }
  }

  async function retrySavedProfilePhoto() {
    const freshUrl = await window.Data.auth.refreshAvatarUrl();
    const loaded = await showAvatar(freshUrl, $("fullName").value, false);
    if (!loaded) {
      throw new Error("The saved profile photo is still unavailable. Check your connection and retry.");
    }
    hideProfilePhotoRetry();
    showProfilePhotoMessage("Profile photo loaded.", "success");
  }

  async function retryPendingProfilePhotoCleanup() {
    const result = await window.Data.auth.retryAvatarCleanup();
    if (result.pendingCount > 0) {
      throw new Error("The previous photo couldn't be removed yet. Retry when your connection is restored.");
    }
    hideProfilePhotoRetry();
    showProfilePhotoMessage("Previous photo cleanup completed.", "success");
  }

  function closeLogoutDialog() {
    if (logoutInProgress) return;

    profileLogoutDialog.hidden = true;
    document.body.style.overflow = previousBodyOverflow;
    document.removeEventListener("keydown", handleLogoutDialogKeydown);
    profileLogoutButton.focus();
  }

  function handleLogoutDialogKeydown(event) {
    if (event.key === "Escape") {
      closeLogoutDialog();
      return;
    }

    if (event.key !== "Tab") return;

    const focusableButtons = [
      profileLogoutClose,
      profileLogoutCancel,
      profileLogoutConfirm
    ].filter((button) => !button.disabled);

    if (!focusableButtons.length) {
      event.preventDefault();
      profileLogoutDialog.focus();
      return;
    }

    const firstButton = focusableButtons[0];
    const lastButton = focusableButtons[focusableButtons.length - 1];

    if (
      event.shiftKey &&
      (document.activeElement === firstButton ||
        document.activeElement === profileLogoutDialog)
    ) {
      event.preventDefault();
      lastButton.focus();
    } else if (
      !event.shiftKey &&
      (document.activeElement === lastButton ||
        document.activeElement === profileLogoutDialog)
    ) {
      event.preventDefault();
      firstButton.focus();
    }
  }

  function openLogoutDialog() {
    if (logoutInProgress) return;

    profileLogoutError.hidden = true;
    profileLogoutError.textContent = "";
    previousBodyOverflow = document.body.style.overflow;
    profileLogoutDialog.hidden = false;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", handleLogoutDialogKeydown);
    profileLogoutCancel.focus();
  }

  async function logOutFromProfile() {
    if (logoutInProgress) return;

    logoutInProgress = true;
    profileLogoutConfirm.disabled = true;
    profileLogoutCancel.disabled = true;
    profileLogoutClose.disabled = true;
    profileLogoutConfirm.textContent = "Logging out...";
    profileLogoutDialog.focus();

    try {
      await window.Data.ready;

      if (typeof window.Data.log === "function") {
        try {
          await window.Data.log("Signed out");
        } catch (error) {
          console.warn("[APUYA Logout Audit]", error);
        }
      }

      await window.Data.auth.signOut();

      const signInUrl = new URL("index.html", window.location.href).href;
      window.top.location.replace(signInUrl);
    } catch (error) {
      console.error("[APUYA Profile Logout]", error);
      profileLogoutError.textContent =
        error.message || "Could not log out. Please try again.";
      profileLogoutError.hidden = false;
      profileLogoutConfirm.disabled = false;
      profileLogoutCancel.disabled = false;
      profileLogoutClose.disabled = false;
      profileLogoutConfirm.textContent = "Log Out";
      logoutInProgress = false;
      profileLogoutConfirm.focus();
    }
  }

  async function changePassword(event) {
    event.preventDefault();
    showPasswordMessage("");

    if (!profileLoaded) {
      showPasswordMessage(
        "Your profile is not ready. Refresh the page and try again.",
        "error"
      );
      return;
    }

    const currentPassword = $("currentPassword").value;
    const newPassword = $("newPassword").value;
    const confirmPassword = $("confirmPassword").value;

    if (!currentPassword) {
      showPasswordMessage("Enter your current password.", "error");
      return;
    }

    if (newPassword.length < 8) {
      showPasswordMessage(
        "Your new password must contain at least 8 characters.",
        "error"
      );
      return;
    }

    if (newPassword !== confirmPassword) {
      showPasswordMessage("The new passwords do not match.", "error");
      return;
    }

    if (currentPassword === newPassword) {
      showPasswordMessage(
        "Your new password must be different from your current password.",
        "error"
      );
      return;
    }

    setPasswordDialogBusy(true);
    passwordButton.disabled = true;
    passwordButton.textContent = "Verifying...";

    try {
      await window.Data.auth.verifyCurrentPassword(currentPassword);

      passwordButton.textContent = "Updating password...";

      await window.Data.auth.updatePassword(newPassword);

      form.reset();

      showPasswordMessage(
        "Password updated successfully.",
        "success"
      );
    } catch (error) {
      console.error("[APUYA Password Update]", error);

      showPasswordMessage(
        error.message || "Password update failed. Please try again.",
        "error"
      );
    } finally {
      setPasswordDialogBusy(false);
      passwordButton.disabled = false;
      passwordButton.textContent = "Update Password";
    }
  }

  async function uploadProfilePhoto(file) {
    if (!file || uploadInProgress) return;

    const previousImage = avatarContent.querySelector("img");
    const previousSrc = previousImage ? previousImage.src : "";

    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp"
    ];

    if (!allowedTypes.includes(file.type)) {
      showProfilePhotoMessage(
        "Choose a JPG, PNG, or WebP image.",
        "error"
      );
      avatarUpload.value = "";
      return;
    }

    if (file.size > PROFILE_PHOTO_MAX_BYTES) {
      showProfilePhotoMessage(
        "The image must be 10 MB or smaller.",
        "error"
      );
      avatarUpload.value = "";
      return;
    }

    uploadInProgress = true;
    setPhotoControlsEnabled(false);

    try {
      hideProfilePhotoRetry();
      showProfilePhotoMessage("Uploading and verifying your new photo...", "loading");
      profilePhotoMessage.focus();

      const result = await window.Data.auth.uploadAvatar(file);
      const avatarUrl = result && result.url;

      if (!avatarUrl) {
        throw new Error("The upload did not return a profile image URL.");
      }

      showProfilePhotoMessage("Photo saved. Loading your profile image...", "loading");
      window.Data.auth.rememberAvatarUrl(avatarUrl);
      const avatarLoaded = await showAvatar(avatarUrl, $("fullName").value);
      if (!avatarLoaded) {
        showProfilePhotoMessage(
          "Your photo was saved, but it couldn't be displayed yet. Use Retry to load it again.",
          "error"
        );
        showProfilePhotoRetry("Retry loading photo", retrySavedProfilePhoto);
        return;
      }

      if (result.cleanupPending) {
        showProfilePhotoMessage(
          "Profile photo updated. The previous photo couldn't be removed yet; you can retry cleanup.",
          "warning"
        );
        showProfilePhotoRetry("Retry cleanup", retryPendingProfilePhotoCleanup);
      } else {
        hideProfilePhotoRetry();
        showProfilePhotoMessage("Profile photo updated successfully.", "success");
      }
    } catch (error) {
      console.error("[APUYA Profile Photo]", error);

      showProfilePhotoMessage(
        error.message || "Could not upload the profile picture.",
        "error"
      );
      if (error.cleanupPending) {
        showProfilePhotoRetry("Retry cleanup", retryPendingProfilePhotoCleanup);
      }

      if (previousSrc) {
        void showAvatar(previousSrc, $("fullName").value, false);
      } else {
        showDefaultAvatar();
      }
    } finally {
      uploadInProgress = false;
      setPhotoControlsEnabled(profileLoaded);
      profilePhotoRetryButton.disabled = !profilePhotoRetryAction;
      avatarUpload.value = "";
      if (profileLoaded && !avatar.disabled) avatar.focus();
    }
  }

  function clampCropOffset() {
    const stageWidth = photoCropStage.clientWidth;
    const stageHeight = photoCropStage.clientHeight;
    const scale = cropBaseScale * cropZoom;
    const imageWidth = photoCropImage.naturalWidth * scale;
    const imageHeight = photoCropImage.naturalHeight * scale;
    cropOffset.x = Math.max(stageWidth - imageWidth, Math.min(0, cropOffset.x));
    cropOffset.y = Math.max(stageHeight - imageHeight, Math.min(0, cropOffset.y));
  }

  function updateCropPreview() {
    if (!photoCropImage.naturalWidth || !photoCropImage.naturalHeight) return;
    const scale = cropBaseScale * cropZoom;
    photoCropImage.style.width = photoCropImage.naturalWidth * scale + "px";
    photoCropImage.style.height = photoCropImage.naturalHeight * scale + "px";
    clampCropOffset();
    photoCropImage.style.transform = "translate(" + cropOffset.x + "px, " + cropOffset.y + "px)";
    photoCropZoomValue.textContent = Math.round(cropZoom * 100) + "%";
  }

  function resetPhotoCrop() {
    if (!photoCropImage.naturalWidth || !photoCropImage.naturalHeight) return;
    const stageWidth = photoCropStage.clientWidth;
    const stageHeight = photoCropStage.clientHeight;
    cropBaseScale = Math.max(stageWidth / photoCropImage.naturalWidth, stageHeight / photoCropImage.naturalHeight);
    cropZoom = 1;
    cropOffset = {
      x: (stageWidth - photoCropImage.naturalWidth * cropBaseScale) / 2,
      y: (stageHeight - photoCropImage.naturalHeight * cropBaseScale) / 2
    };
    photoCropZoom.value = "1";
    updateCropPreview();
  }

  function closePhotoEditor(restoreFocus = true) {
    photoEditor.hidden = true;
    document.body.style.overflow = photoEditorPreviousOverflow;
    document.removeEventListener("keydown", handlePhotoEditorKeydown);
    photoCropImage.onload = null;
    photoCropImage.onerror = null;
    photoCropImage.removeAttribute("src");
    photoCropImage.style.width = "";
    photoCropImage.style.height = "";
    photoCropImage.style.transform = "";
    photoCropStage.classList.remove("is-dragging");
    photoCropZoom.value = "1";
    photoEditorStatus.textContent = "";
    photoEditorStatus.className = "photo-editor-status";
    photoEditorSave.disabled = false;
    photoEditorSave.textContent = "Save photo";
    avatarUpload.value = "";

    if (photoSourceUrl) {
      URL.revokeObjectURL(photoSourceUrl);
      photoSourceUrl = "";
    }

    if (restoreFocus && photoEditorReturnFocus instanceof HTMLElement) {
      photoEditorReturnFocus.focus();
    }
    photoEditorReturnFocus = null;
  }

  function handlePhotoEditorKeydown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      closePhotoEditor();
      return;
    }
    if (event.key !== "Tab") return;

    const dialog = photoEditor.querySelector(".photo-editor-dialog");
    const focusable = Array.from(dialog.querySelectorAll(
      "button:not([disabled]), input:not([disabled]), [tabindex='0']"
    ));
    if (!focusable.length) {
      event.preventDefault();
      dialog.focus();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function openPhotoEditor(file) {
    if (!file || uploadInProgress) return;

    const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
    if (!allowedTypes.includes(file.type)) {
      showProfilePhotoMessage("Choose a JPG, PNG, or WebP image.", "error");
      avatarUpload.value = "";
      avatar.focus();
      return;
    }
    if (file.size > PROFILE_PHOTO_MAX_BYTES) {
      showProfilePhotoMessage("The image must be 10 MB or smaller.", "error");
      avatarUpload.value = "";
      avatar.focus();
      return;
    }

    if (photoSourceUrl) URL.revokeObjectURL(photoSourceUrl);
    showProfilePhotoMessage("");
    photoEditorReturnFocus = avatar;
    photoEditorPreviousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    photoEditor.hidden = false;
    photoEditorSave.disabled = true;
    photoEditorStatus.textContent = "Preparing photo preview...";
    photoEditorStatus.className = "photo-editor-status";
    photoCropZoom.value = "1";
    document.addEventListener("keydown", handlePhotoEditorKeydown);
    $("photoEditorClose").focus();

    photoCropImage.onload = function () {
      if (photoEditor.hidden) return;
      resetPhotoCrop();
      photoEditorStatus.textContent = "";
      photoEditorSave.disabled = false;
    };
    photoCropImage.onerror = function () {
      photoEditorStatus.textContent = "This image could not be opened. Choose a different photo.";
      photoEditorStatus.className = "photo-editor-status error";
      photoEditorSave.disabled = true;
    };

    photoSourceUrl = URL.createObjectURL(file);
    photoCropImage.src = photoSourceUrl;
    requestAnimationFrame(function () {
      if (
        photoCropImage.complete &&
        photoCropImage.naturalWidth &&
        typeof photoCropImage.onload === "function"
      ) {
        photoCropImage.onload();
      }
    });
  }

  function setCropZoom(value) {
    if (!photoCropImage.naturalWidth) return;
    const nextZoom = Math.max(1, Math.min(3, value));
    const stageWidth = photoCropStage.clientWidth;
    const stageHeight = photoCropStage.clientHeight;
    const previousScale = cropBaseScale * cropZoom;
    const imageCenterX = (stageWidth / 2 - cropOffset.x) / previousScale;
    const imageCenterY = (stageHeight / 2 - cropOffset.y) / previousScale;

    cropZoom = nextZoom;
    const nextScale = cropBaseScale * cropZoom;
    cropOffset = {
      x: stageWidth / 2 - imageCenterX * nextScale,
      y: stageHeight / 2 - imageCenterY * nextScale
    };
    updateCropPreview();
  }

  function createCroppedPhoto() {
    const stageWidth = photoCropStage.clientWidth;
    const stageHeight = photoCropStage.clientHeight;
    const scale = cropBaseScale * cropZoom;
    const sourceWidth = stageWidth / scale;
    const sourceHeight = stageHeight / scale;
    const sourceX = Math.max(0, Math.min(photoCropImage.naturalWidth - sourceWidth, -cropOffset.x / scale));
    const sourceY = Math.max(0, Math.min(photoCropImage.naturalHeight - sourceHeight, -cropOffset.y / scale));
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;

    const context = canvas.getContext("2d");
    if (!context) return Promise.reject(new Error("Could not prepare the cropped photo."));

    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(photoCropImage, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, canvas.width, canvas.height);

    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (!blob) {
          reject(new Error("Could not create the cropped photo."));
          return;
        }
        resolve(new File([blob], "apuya-profile.jpg", {
          type: "image/jpeg",
          lastModified: Date.now()
        }));
      }, "image/jpeg", 0.9);
    });
  }

  async function saveCroppedPhoto() {
    if (!photoCropImage.naturalWidth || uploadInProgress) return;
    photoEditorSave.disabled = true;
    photoEditorSave.textContent = "Preparing...";
    photoEditorStatus.textContent = "Preparing your cropped photo...";
    photoEditorStatus.className = "photo-editor-status";

    try {
      const croppedFile = await createCroppedPhoto();
      closePhotoEditor(false);
      await uploadProfilePhoto(croppedFile);
    } catch (error) {
      console.error("[APUYA Photo Crop]", error);
      photoEditorStatus.textContent = error.message || "Could not prepare the cropped photo.";
      photoEditorStatus.className = "photo-editor-status error";
      photoEditorSave.disabled = false;
      photoEditorSave.textContent = "Save photo";
    }
  }

  window.addEventListener("resize", function () {
    if (!photoEditor.hidden && photoCropImage.naturalWidth) resetPhotoCrop();
  });

  // Password dialog and form
  passwordDialogOpen.addEventListener("click", openPasswordDialog);
  passwordDialogClose.addEventListener("click", closePasswordDialog);
  passwordDialogCancel.addEventListener("click", closePasswordDialog);
  passwordDialog.addEventListener("click", (event) => {
    if (event.target === passwordDialog) closePasswordDialog();
  });
  passwordVisibilityButtons.forEach((button) => {
    button.dataset.showLabel = button.getAttribute("aria-label").replace(/^Show /, "");
    button.dataset.fieldLabel = button.dataset.showLabel;
    button.addEventListener("click", () => togglePasswordVisibility(button));
  });
  form.addEventListener("submit", changePassword);
  profileLogoutButton.addEventListener("click", openLogoutDialog);
  profileLogoutClose.addEventListener("click", closeLogoutDialog);
  profileLogoutCancel.addEventListener("click", closeLogoutDialog);
  profileLogoutConfirm.addEventListener("click", logOutFromProfile);
  profileLogoutDialog.addEventListener("click", (event) => {
    if (event.target === profileLogoutDialog) closeLogoutDialog();
  });

  // The avatar and button share one file picker and crop-before-save flow.
  avatar.addEventListener("click", () => avatarUpload.click());
  uploadPhotoButton.addEventListener("click", () => avatarUpload.click());
  avatarUpload.addEventListener("change", function () {
    const file = avatarUpload.files && avatarUpload.files[0];
    openPhotoEditor(file);
  });

  $("photoEditorClose").addEventListener("click", () => closePhotoEditor());
  $("photoEditorCancel").addEventListener("click", () => closePhotoEditor());
  photoCropReset.addEventListener("click", resetPhotoCrop);
  photoEditorSave.addEventListener("click", saveCroppedPhoto);
  profilePhotoRetryButton.addEventListener("click", async function () {
    if (!profilePhotoRetryAction || uploadInProgress) return;

    const retry = profilePhotoRetryAction;
    uploadInProgress = true;
    setPhotoControlsEnabled(false);
    showProfilePhotoMessage("Retrying profile photo operation...", "loading");
    profilePhotoRetryButton.disabled = true;

    try {
      await retry();
    } catch (error) {
      showProfilePhotoMessage(error.message || "The retry failed. Check your connection and try again.", "error");
      profilePhotoRetryButton.disabled = false;
    } finally {
      uploadInProgress = false;
      setPhotoControlsEnabled(profileLoaded);
    }
  });
  photoCropZoom.addEventListener("input", () => {
    setCropZoom(Number(photoCropZoom.value));
  });
  photoEditor.addEventListener("click", (event) => {
    if (event.target === photoEditor) closePhotoEditor();
  });

  photoCropStage.addEventListener("pointerdown", (event) => {
    if (!photoCropImage.naturalWidth) return;
    event.preventDefault();
    cropDrag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: cropOffset.x,
      offsetY: cropOffset.y
    };
    photoCropStage.classList.add("is-dragging");
    photoCropStage.setPointerCapture(event.pointerId);
  });

  photoCropStage.addEventListener("pointermove", (event) => {
    if (!cropDrag || cropDrag.pointerId !== event.pointerId) return;
    cropOffset = {
      x: cropDrag.offsetX + event.clientX - cropDrag.startX,
      y: cropDrag.offsetY + event.clientY - cropDrag.startY
    };
    updateCropPreview();
  });

  function finishCropDrag(event) {
    if (!cropDrag || cropDrag.pointerId !== event.pointerId) return;
    cropDrag = null;
    photoCropStage.classList.remove("is-dragging");
  }

  photoCropStage.addEventListener("pointerup", finishCropDrag);
  photoCropStage.addEventListener("pointercancel", finishCropDrag);
  photoCropStage.addEventListener("keydown", (event) => {
    const step = event.shiftKey ? 12 : 4;
    const nextOffset = { ...cropOffset };

    if (event.key === "ArrowLeft") nextOffset.x -= step;
    else if (event.key === "ArrowRight") nextOffset.x += step;
    else if (event.key === "ArrowUp") nextOffset.y -= step;
    else if (event.key === "ArrowDown") nextOffset.y += step;
    else return;

    event.preventDefault();
    cropOffset = nextOffset;
    updateCropPreview();
  });

  // Load profile details and initialize the page.
  try {
    await loadProfile();
  } catch (error) {
    console.error("[APUYA Profile]", error);

    showDefaultAvatar("Your profile could not be loaded. Reload the page or sign in again.");
    showProfilePhotoMessage(
      "Your profile photo couldn't be checked. Reload the page or sign in again to retry.",
      "error"
    );
    showProfilePhotoRetry("Retry profile loading", () => window.location.reload());

    $("profileNameHeading").textContent = "Profile unavailable";
    $("profileRoleHeading").textContent =
      "Unable to load account information";

    showPasswordMessage(
      error.message || "Could not load your profile.",
      "error"
    );

    passwordButton.disabled = true;
    passwordDialogOpen.disabled = true;
    setPhotoControlsEnabled(false);
  }
});
