
document.addEventListener("DOMContentLoaded", async function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const roleLabels = {
    owner: "Business Owner",
    branch_manager: "Branch Manager",
    inventory_checker: "Inventory Checker"
  };

  const form = $("passwordForm");
  const passwordButton = $("changePasswordBtn");
  const passwordMessage = $("passwordMessage");
  const profileLogoutButton = $("profileLogoutButton");
  const profileLogoutDialog = $("profileLogoutDialog");
  const profileLogoutClose = $("profileLogoutClose");
  const profileLogoutCancel = $("profileLogoutCancel");
  const profileLogoutConfirm = $("profileLogoutConfirm");
  const profileLogoutError = $("profileLogoutError");
  const avatar = $("profileAvatar");
  const avatarUpload = $("avatarUpload");
  const uploadPhotoButton = $("uploadPhotoButton");
  const takePhotoButton = $("takePhotoButton");
  const profilePhotoMessage = $("profilePhotoMessage");

  let profileLoaded = false;
  let cameraStream = null;
  let cameraModal = null;
  let capturedBlob = null;
  let capturedPreviewUrl = null;
  let uploadInProgress = false;
  let logoutInProgress = false;
  let previousBodyOverflow = "";

  function showPasswordMessage(text, type = "") {
    passwordMessage.textContent = text;
    passwordMessage.className = type;
  }

  function showProfilePhotoMessage(text, type = "") {
    profilePhotoMessage.textContent = text;
    profilePhotoMessage.className = "profile-photo-message" +
      (type ? " " + type : "");
  }

  function setPhotoControlsEnabled(enabled) {
    const photosReady = window.Data.auth.profilePhotosReady !== false;
    const canUsePhotos = enabled && photosReady;
    avatarUpload.disabled = !canUsePhotos;
    uploadPhotoButton.disabled = !canUsePhotos;
    takePhotoButton.disabled = !canUsePhotos;
  }

  function getInitials(name) {
    const parts = String(name || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    if (!parts.length) return "--";

    return (
      parts[0][0] +
      (parts.length > 1 ? parts[1][0] : "")
    ).toUpperCase();
  }

  function showAvatar(url, name) {
    avatar.replaceChildren();

    if (!url) {
      avatar.textContent = getInitials(name);
      return;
    }

    const image = document.createElement("img");
    image.src = url;
    image.alt = "Profile picture";
    image.className = "profile-avatar-image";

    image.addEventListener("error", function () {
      avatar.textContent = getInitials(name);
    }, { once: true });

    avatar.appendChild(image);
  }

  async function loadProfile() {
    await window.Data.ready;

    if (window.Data.mode !== "supabase") {
      throw new Error(
        "Connect Supabase before using profile and password security features."
      );
    }

    const session = await window.Data.auth.session();

    if (!session) {
      window.location.replace("index.html");
      return;
    }

    const profile = await window.Data.auth.profile();

    if (!profile) {
      throw new Error(
        "Your profile could not be loaded. Contact the Business Owner."
      );
    }

    const name = profile.name || "Unnamed User";
    const role = roleLabels[profile.role] || profile.role || "Unassigned";

    $("profileNameHeading").textContent = name;
    $("profileRoleHeading").textContent = role;
    $("fullName").value = name;
    $("email").value = profile.email || "";
    $("role").value = role;
    $("branch").value = profile.branch || "All branches / Not assigned";

    showAvatar(profile.avatarUrl, name);
    profileLoaded = true;
    setPhotoControlsEnabled(true);
    if (window.Data.auth.profilePhotosReady === false) {
      showProfilePhotoMessage(
        "Photo uploads aren't set up yet. Ask the administrator to run supabase/profile-photos.sql."
      );
    }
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
      passwordButton.disabled = false;
      passwordButton.textContent = "Update Password";
    }
  }

  async function uploadProfilePhoto(file) {
    if (!file || uploadInProgress) return;

    const previousImage = avatar.querySelector("img");
    const previousSrc = previousImage ? previousImage.src : "";
    const previousText = avatar.textContent;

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

    if (file.size > 5 * 1024 * 1024) {
      showProfilePhotoMessage(
        "The image must be 5 MB or smaller.",
        "error"
      );
      avatarUpload.value = "";
      return;
    }

    uploadInProgress = true;
    setPhotoControlsEnabled(false);

    try {
      showProfilePhotoMessage("Uploading profile picture...");

      // Keep using the existing Supabase avatar-upload method.
      const avatarUrl = await window.Data.auth.uploadAvatar(file);

      if (!avatarUrl) {
        throw new Error("The upload did not return a profile image URL.");
      }

      showAvatar(avatarUrl, $("fullName").value);

      showProfilePhotoMessage(
        "Profile picture updated successfully.",
        "success"
      );
    } catch (error) {
      console.error("[APUYA Profile Photo]", error);

      showProfilePhotoMessage(
        error.message || "Could not upload the profile picture.",
        "error"
      );

      if (previousSrc) {
        showAvatar(previousSrc, $("fullName").value);
      } else if (previousText) {
        avatar.textContent = previousText;
      }
    } finally {
      uploadInProgress = false;
      setPhotoControlsEnabled(profileLoaded);
      avatarUpload.value = "";
    }
  }

  function stopCamera() {
    if (cameraStream) {
      cameraStream.getTracks().forEach((track) => track.stop());
      cameraStream = null;
    }
  }

  function removeCapturedPreview() {
    if (capturedPreviewUrl) {
      URL.revokeObjectURL(capturedPreviewUrl);
      capturedPreviewUrl = null;
    }
  }

  function closeCamera() {
    stopCamera();
    removeCapturedPreview();

    if (cameraModal) {
      cameraModal.remove();
      cameraModal = null;
    }

    capturedBlob = null;
    document.body.style.overflow = "";
    document.removeEventListener("keydown", handleCameraEscape);
  }

  function handleCameraEscape(event) {
    if (event.key === "Escape" && cameraModal) {
      closeCamera();
    }
  }

  function addCameraStyles() {
    if ($("apuya-camera-styles")) return;

    const style = document.createElement("style");
    style.id = "apuya-camera-styles";

    style.textContent = `
      #apuya-camera-modal {
        position: fixed;
        inset: 0;
        z-index: 999999;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 18px;
        background: rgba(12, 35, 35, .72);
        font-family: Inter, Arial, sans-serif;
      }

      #apuya-camera-modal * {
        box-sizing: border-box;
      }

      .apuya-camera-dialog {
        width: min(100%, 540px);
        overflow: hidden;
        border: 1px solid #c9e8e5;
        border-radius: 14px;
        background: #fff;
        box-shadow: 0 18px 60px rgba(0, 0, 0, .28);
      }

      .apuya-camera-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 15px 20px;
        color: #fff;
        background: #00877f;
      }

      .apuya-camera-header h2 {
        margin: 0;
        font-size: 18px;
      }

      .apuya-camera-close {
        border: 0;
        padding: 0 4px;
        background: transparent;
        color: #fff;
        font-size: 28px;
        cursor: pointer;
      }

      .apuya-camera-preview {
        padding: 14px;
        background: #102b2a;
      }

      #apuya-camera-video,
      #apuya-camera-result {
        display: block;
        width: 100%;
        max-height: 55vh;
        aspect-ratio: 4 / 3;
        object-fit: contain;
        border-radius: 8px;
        background: #102b2a;
      }

      .apuya-camera-status {
        min-height: 20px;
        margin: 14px 20px 4px;
        color: #476665;
        font-size: 13px;
        line-height: 1.5;
      }

      .apuya-camera-actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: 10px;
        padding: 12px 20px 20px;
      }

      .apuya-camera-actions button {
        min-height: 40px;
        padding: 10px 15px;
        border: 1px solid #00877f;
        border-radius: 7px;
        font: inherit;
        font-weight: 600;
        cursor: pointer;
      }

      .apuya-camera-primary {
        background: #00877f;
        color: #fff;
      }

      .apuya-camera-secondary {
        background: #fff;
        color: #00877f;
      }

      .apuya-camera-actions button:disabled {
        opacity: .55;
        cursor: not-allowed;
      }

      @media (max-width: 480px) {
        .apuya-camera-actions button {
          flex: 1 1 40%;
        }
      }
    `;

    document.head.appendChild(style);
  }

  function createCameraModal() {
    addCameraStyles();

    cameraModal = document.createElement("div");
    cameraModal.id = "apuya-camera-modal";

    cameraModal.innerHTML = `
      <section
        class="apuya-camera-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="apuya-camera-title"
      >
        <header class="apuya-camera-header">
          <h2 id="apuya-camera-title">Take Profile Photo</h2>

          <button
            type="button"
            class="apuya-camera-close"
            id="apuya-camera-close"
            aria-label="Close camera"
          >&times;</button>
        </header>

        <div class="apuya-camera-preview">
          <video
            id="apuya-camera-video"
            autoplay
            playsinline
            muted
          ></video>

          <canvas id="apuya-camera-canvas" hidden></canvas>

          <img
            id="apuya-camera-result"
            alt="Captured profile photo"
            hidden
          >
        </div>

        <p
          id="apuya-camera-status"
          class="apuya-camera-status"
          role="status"
          aria-live="polite"
        >Requesting camera access...</p>

        <footer class="apuya-camera-actions">
          <button
            type="button"
            id="apuya-camera-cancel"
            class="apuya-camera-secondary"
          >Cancel</button>

          <button
            type="button"
            id="apuya-camera-capture"
            class="apuya-camera-primary"
            disabled
          >Capture Photo</button>

          <button
            type="button"
            id="apuya-camera-retake"
            class="apuya-camera-secondary"
            hidden
          >Retake</button>

          <button
            type="button"
            id="apuya-camera-use"
            class="apuya-camera-primary"
            hidden
          >Use This Photo</button>
        </footer>
      </section>
    `;

    document.body.appendChild(cameraModal);
    document.body.style.overflow = "hidden";

    $("apuya-camera-close").addEventListener("click", closeCamera);
    $("apuya-camera-cancel").addEventListener("click", closeCamera);
    $("apuya-camera-capture").addEventListener("click", capturePhoto);
    $("apuya-camera-retake").addEventListener("click", retakePhoto);
    $("apuya-camera-use").addEventListener("click", useCapturedPhoto);

    cameraModal.addEventListener("click", function (event) {
      if (event.target === cameraModal) {
        closeCamera();
      }
    });

    document.addEventListener("keydown", handleCameraEscape);
  }

  async function openCamera() {
    if (!profileLoaded || cameraModal || uploadInProgress) return;

    if (!navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== "function") {
      alert(
        "Camera access is unavailable in this browser. " +
        "Open the website using localhost or HTTPS and allow camera access."
      );
      return;
    }

    createCameraModal();

    const video = $("apuya-camera-video");
    const status = $("apuya-camera-status");
    const captureButton = $("apuya-camera-capture");

    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "user" },
          width: { ideal: 1280 },
          height: { ideal: 960 }
        },
        audio: false
      });

      if (!cameraModal) {
        stopCamera();
        return;
      }

      video.srcObject = cameraStream;
      await video.play();

      captureButton.disabled = false;
      status.textContent =
        "Camera ready. Position yourself and select Capture Photo.";
    } catch (error) {
      console.error("[APUYA Camera]", error);

      const messages = {
        NotAllowedError:
          "Camera permission was denied. Allow camera access for localhost in your browser settings.",
        NotFoundError:
          "No camera was found on this device.",
        NotReadableError:
          "The camera may be in use by another application. Close that application and try again.",
        SecurityError:
          "The browser blocked camera access. Use localhost or HTTPS."
      };

      if (cameraModal) {
        status.textContent =
          messages[error.name] ||
          "Unable to open the camera. Check camera permissions and try again.";

        captureButton.disabled = true;
      }

      stopCamera();
    }
  }

  function capturePhoto() {
    if (!cameraModal || !cameraStream) return;

    const video = $("apuya-camera-video");
    const canvas = $("apuya-camera-canvas");
    const result = $("apuya-camera-result");

    if (!video.videoWidth || !video.videoHeight) {
      $("apuya-camera-status").textContent =
        "The camera is not ready yet. Please wait and try again.";
      return;
    }

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    const context = canvas.getContext("2d");

    if (!context) {
      $("apuya-camera-status").textContent =
        "Could not capture the photo. Please try again.";
      return;
    }

    // Mirror the captured selfie to match the front-camera preview.
    context.translate(canvas.width, 0);
    context.scale(-1, 1);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob(function (blob) {
      if (!blob || !cameraModal) {
        if (cameraModal) {
          $("apuya-camera-status").textContent =
            "Could not process the photo. Please try again.";
        }
        return;
      }

      capturedBlob = blob;
      removeCapturedPreview();

      capturedPreviewUrl = URL.createObjectURL(blob);
      result.src = capturedPreviewUrl;
      result.hidden = false;
      video.hidden = true;

      $("apuya-camera-capture").hidden = true;
      $("apuya-camera-retake").hidden = false;
      $("apuya-camera-use").hidden = false;

      $("apuya-camera-status").textContent =
        "Review your photo, then choose Use This Photo or Retake.";

      stopCamera();
    }, "image/jpeg", 0.9);
  }

  async function retakePhoto() {
    closeCamera();
    await openCamera();
  }

  async function useCapturedPhoto() {
    if (!capturedBlob || !cameraModal || uploadInProgress) return;

    const useButton = $("apuya-camera-use");
    useButton.disabled = true;
    useButton.textContent = "Preparing...";

    try {
      const file = new File(
        [capturedBlob],
        `apuya-profile-${Date.now()}.jpg`,
        { type: "image/jpeg" }
      );

      closeCamera();

      // Pass the captured image into the same input used by Upload Photo.
      const transfer = new DataTransfer();
      transfer.items.add(file);
      avatarUpload.files = transfer.files;

      // Triggers the existing upload handler below.
      avatarUpload.dispatchEvent(
        new Event("change", { bubbles: true })
      );
    } catch (error) {
      console.error("[APUYA Camera Upload]", error);

      if (cameraModal) {
        $("apuya-camera-status").textContent =
          "Could not prepare the captured photo. Please try again.";
        useButton.disabled = false;
        useButton.textContent = "Use This Photo";
      } else {
        showPasswordMessage(
          "Could not prepare the captured photo. Please try again.",
          "error"
        );
      }
    }
  }

  // Password form
  form.addEventListener("submit", changePassword);
  profileLogoutButton.addEventListener("click", openLogoutDialog);
  profileLogoutClose.addEventListener("click", closeLogoutDialog);
  profileLogoutCancel.addEventListener("click", closeLogoutDialog);
  profileLogoutConfirm.addEventListener("click", logOutFromProfile);
  profileLogoutDialog.addEventListener("click", (event) => {
    if (event.target === profileLogoutDialog) closeLogoutDialog();
  });

  // Existing upload input handles both selected and captured images.
  uploadPhotoButton.addEventListener("click", () => avatarUpload.click());
  avatarUpload.addEventListener("change", function () {
    const file = avatarUpload.files && avatarUpload.files[0];
    uploadProfilePhoto(file);
  });

  // Open a real live camera preview.
  takePhotoButton.addEventListener("click", openCamera);

  // Load profile details and initialize the page.
  try {
    await loadProfile();
  } catch (error) {
    console.error("[APUYA Profile]", error);

    $("profileNameHeading").textContent = "Profile unavailable";
    $("profileRoleHeading").textContent =
      "Unable to load account information";

    showPasswordMessage(
      error.message || "Could not load your profile.",
      "error"
    );

    passwordButton.disabled = true;
    setPhotoControlsEnabled(false);
  }
});
