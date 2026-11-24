const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const DATA_SCRIPT = path.resolve(__dirname, "../public/js/data.js");
const PHOTO_SQL = path.resolve(__dirname, "../supabase/profile-photos.sql");
const USER_ID = "123e4567-e89b-12d3-a456-426614174000";

function createHarness(options = {}) {
  const calls = [];
  const initialPath = options.initialPath || `${USER_ID}/avatar.jpg`;
  const objects = new Set([initialPath]);
  let savedPath = initialPath;
  let signedUrlNumber = 0;
  let removeError = options.removeError || null;
  const storage = new Map();

  const client = {
    auth: {
      async getSession() {
        const session = options.noSession ? null : { user: { id: USER_ID, email: "test@example.invalid" } };
        return { data: { session }, error: null };
      }
    },
    from(table) {
      return {
        select(columns) {
          return {
            eq(column, value) {
              return {
                async maybeSingle() {
                  calls.push(["profile-read", table, columns, column, value]);
                  if (options.profileReadError) return { data: null, error: options.profileReadError };
                  if (options.missingSuspendedColumn && columns.includes("is_suspended")) {
                    return {
                      data: null,
                      error: { code: "42703", message: "column profiles.is_suspended does not exist" }
                    };
                  }
                  if (columns === "avatar_path") return { data: { avatar_path: savedPath }, error: null };
                  return {
                    data: {
                      full_name: "Disposable Test User",
                      role: "owner",
                      branch: "",
                      avatar_path: savedPath,
                      is_suspended: false
                    },
                    error: null
                  };
                }
              };
            }
          };
        }
      };
    },
    storage: {
      from(bucket) {
        assert.equal(bucket, "profile-photos");
        return {
          async upload(objectPath, file, uploadOptions) {
            calls.push(["upload", objectPath, uploadOptions]);
            if (options.uploadError) return { error: options.uploadError };
            objects.add(objectPath);
            return { data: { path: objectPath }, error: null };
          },
          async createSignedUrl(objectPath) {
            calls.push(["signed-url", objectPath]);
            if (options.signedUrlError) return { data: null, error: options.signedUrlError };
            if (!objects.has(objectPath)) return { data: null, error: new Error("Object not found") };
            signedUrlNumber += 1;
            return { data: { signedUrl: `https://signed.example.invalid/${objectPath}?v=${signedUrlNumber}` }, error: null };
          },
          async remove(paths) {
            calls.push(["remove", paths.slice()]);
            if (removeError) return { data: null, error: removeError };
            paths.forEach((objectPath) => objects.delete(objectPath));
            return { data: paths.map((name) => ({ name })), error: null };
          }
        };
      }
    },
    async rpc(name, args) {
      calls.push(["rpc", name, args]);
      if (options.rpcErrorAfterCommit) {
        savedPath = args.p_avatar_path;
        return { error: options.rpcErrorAfterCommit };
      }
      if (options.rpcError) return { error: options.rpcError };
      savedPath = args.p_avatar_path;
      return { error: null };
    }
  };

  const root = { hasAttribute: () => false, classList: { add() {}, remove() {}, contains: () => false } };
  const window = {
    APUYA_CONFIG: { SUPABASE_URL: "https://test-project.supabase.co", SUPABASE_ANON_KEY: "test-only-anon-key-for-unit-tests" },
    supabase: { createClient: () => options.noClient ? null : client },
    crypto: { randomUUID: () => "b7a6fd14-15ab-401c-8ed5-3bbf0c8e2d77" },
    localStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null; },
      setItem(key, value) { storage.set(key, String(value)); },
      removeItem(key) { storage.delete(key); }
    },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    addEventListener() {},
    fetch: options.fetch || (async (url, fetchOptions) => {
      calls.push(["verify-read", url, fetchOptions]);
      if (options.fetchError) throw options.fetchError;
      if (options.unreadable) {
        return { ok: false, status: 404, headers: { get: () => "text/plain" }, async arrayBuffer() { return new ArrayBuffer(0); } };
      }
      return { ok: true, status: 200, headers: { get: () => "image/jpeg" }, async arrayBuffer() { return new Uint8Array([255, 216]).buffer; } };
    })
  };
  const document = {
    documentElement: root,
    addEventListener() {},
    querySelector() { return null; },
    getElementById() { return null; }
  };

  const context = { window, document, console, fetch: window.fetch };
  vm.runInNewContext(fs.readFileSync(DATA_SCRIPT, "utf8"), context, { filename: DATA_SCRIPT });

  return {
    api: window.Data.auth,
    calls,
    objects,
    setRemoveError(error) { removeError = error; },
    get savedPath() { return savedPath; },
    get signedUrlNumber() { return signedUrlNumber; }
  };
}

test("replaces a profile photo with a verified unique object before cleaning up the old one", async () => {
  const harness = createHarness();
  const result = await harness.api.uploadAvatar({ type: "image/jpeg", size: 10 * 1024 * 1024, name: "cropped.jpg" });

  const upload = harness.calls.find(([kind]) => kind === "upload");
  const signedUrl = harness.calls.findIndex(([kind]) => kind === "signed-url");
  const readCheck = harness.calls.findIndex(([kind]) => kind === "verify-read");
  const update = harness.calls.findIndex(([kind]) => kind === "rpc");
  const cleanup = harness.calls.findIndex(([kind]) => kind === "remove");

  assert.notEqual(upload[1], `${USER_ID}/avatar.jpg`);
  assert.equal(upload[1], `${USER_ID}/avatar-b7a6fd14-15ab-401c-8ed5-3bbf0c8e2d77.jpg`);
  assert.equal(upload[2].upsert, false);
  assert.ok(signedUrl < readCheck && readCheck < update && update < cleanup);
  assert.equal(harness.savedPath, upload[1]);
  assert.ok(harness.objects.has(upload[1]));
  assert.equal(result.cleanupPending, false);
  assert.match(result.url, /^https:\/\/signed\.example\.invalid\//);
});

test("keeps the previous photo and removes only the new upload when signed-URL verification fails", async () => {
  const harness = createHarness({ unreadable: true });

  await assert.rejects(
    harness.api.uploadAvatar({ type: "image/jpeg", size: 128, name: "cropped.jpg" }),
    /couldn't read|could not be verified|could not be opened|could not be read/i
  );

  assert.equal(harness.savedPath, `${USER_ID}/avatar.jpg`);
  assert.ok(harness.objects.has(`${USER_ID}/avatar.jpg`));
  assert.equal(harness.calls.some(([kind]) => kind === "rpc"), false);
  const removed = harness.calls.find(([kind]) => kind === "remove");
  assert.equal(removed[1][0], `${USER_ID}/avatar-b7a6fd14-15ab-401c-8ed5-3bbf0c8e2d77.jpg`);
});

test("keeps the old object and cleans up the new upload when the profile update fails", async () => {
  const harness = createHarness({ rpcError: new Error("temporary network error") });

  await assert.rejects(
    harness.api.uploadAvatar({ type: "image/jpeg", size: 128, name: "cropped.jpg" }),
    /connection was interrupted/i
  );

  const upload = harness.calls.find(([kind]) => kind === "upload");
  assert.notEqual(upload[1], `${USER_ID}/avatar.jpg`);
  assert.equal(harness.savedPath, `${USER_ID}/avatar.jpg`);
  assert.ok(harness.objects.has(`${USER_ID}/avatar.jpg`));
  assert.equal(harness.objects.has(upload[1]), false);
  const removed = harness.calls.find(([kind]) => kind === "remove");
  assert.equal(removed[1][0], upload[1]);
});

test("rejects unsupported and oversized files before any Storage or profile request", async () => {
  for (const file of [
    { type: "image/gif", size: 128 },
    { type: "image/jpeg", size: 10 * 1024 * 1024 + 1 }
  ]) {
    const harness = createHarness();
    await assert.rejects(harness.api.uploadAvatar(file));
    assert.equal(harness.calls.length, 0);
  }
});

test("reports a clear setup error when the Supabase client is unavailable", async () => {
  const harness = createHarness({ noClient: true });

  await assert.rejects(
    harness.api.uploadAvatar({ type: "image/jpeg", size: 128 }),
    /Supabase is unavailable.*connection.*settings/i
  );

  assert.equal(harness.calls.length, 0);
});

test("asks the user to sign in again when the session has expired", async () => {
  const harness = createHarness({ noSession: true });

  await assert.rejects(
    harness.api.uploadAvatar({ type: "image/jpeg", size: 128 }),
    /session expired.*sign in again/i
  );

  assert.equal(harness.calls.some(([kind]) => kind === "upload"), false);
});

test("preserves the saved photo and reports Storage permission denial", async () => {
  const harness = createHarness({
    signedUrlError: { code: "42501", status: 403, message: "row-level security policy denied signed URL" }
  });

  await assert.rejects(
    harness.api.uploadAvatar({ type: "image/jpeg", size: 128 }),
    /Supabase denied this photo operation/i
  );

  assert.equal(harness.savedPath, `${USER_ID}/avatar.jpg`);
  assert.ok(harness.objects.has(`${USER_ID}/avatar.jpg`));
  assert.equal(harness.calls.some(([kind]) => kind === "rpc"), false);
});

test("maps interrupted uploads to a retryable connection message", async () => {
  const harness = createHarness({ uploadError: new TypeError("Failed to fetch") });

  await assert.rejects(
    harness.api.uploadAvatar({ type: "image/jpeg", size: 128 }),
    /connection was interrupted/i
  );

  assert.equal(harness.savedPath, `${USER_ID}/avatar.jpg`);
  assert.ok(harness.objects.has(`${USER_ID}/avatar.jpg`));
});

test("creates a fresh signed URL when the profile is loaded again", async () => {
  const harness = createHarness();
  const saved = await harness.api.uploadAvatar({ type: "image/jpeg", size: 128, name: "cropped.jpg" });
  const profile = await harness.api.profile({ user: { id: USER_ID, email: "test@example.invalid" } });

  assert.equal(harness.savedPath, `${USER_ID}/avatar-b7a6fd14-15ab-401c-8ed5-3bbf0c8e2d77.jpg`);
  assert.notEqual(profile.avatarUrl, saved.url);
  assert.equal(harness.calls.filter(([kind]) => kind === "signed-url").length, 2);
  assert.notEqual(profile.avatarUrl, "");
});

test("still signs the saved photo when profile loading falls back around a missing suspension column", async () => {
  const harness = createHarness({ missingSuspendedColumn: true });
  const profile = await harness.api.profile({ user: { id: USER_ID, email: "test@example.invalid" } });

  assert.equal(harness.api.profilePhotosReady, true);
  assert.notEqual(profile.avatarUrl, "");
  assert.equal(harness.calls.filter(([kind]) => kind === "signed-url").length, 1);
});

test("reconciles a lost RPC response when Supabase already committed the new path", async () => {
  const harness = createHarness({ rpcErrorAfterCommit: new Error("network response lost") });
  const result = await harness.api.uploadAvatar({ type: "image/jpeg", size: 128, name: "cropped.jpg" });

  assert.equal(harness.savedPath, `${USER_ID}/avatar-b7a6fd14-15ab-401c-8ed5-3bbf0c8e2d77.jpg`);
  assert.equal(result.cleanupPending, false);
  assert.equal(harness.objects.has(`${USER_ID}/avatar.jpg`), false);
  assert.ok(harness.objects.has(harness.savedPath));
});

test("keeps cleanup failures retryable without deleting the currently saved photo", async () => {
  const harness = createHarness({
    removeError: { code: "42501", message: "row-level security policy denied delete" }
  });
  const result = await harness.api.uploadAvatar({ type: "image/jpeg", size: 128, name: "cropped.jpg" });

  assert.equal(result.cleanupPending, true);
  assert.equal(harness.savedPath, `${USER_ID}/avatar-b7a6fd14-15ab-401c-8ed5-3bbf0c8e2d77.jpg`);
  assert.ok(harness.objects.has(harness.savedPath));
  assert.ok(harness.objects.has(`${USER_ID}/avatar.jpg`));

  harness.setRemoveError(null);
  const cleanup = await harness.api.retryAvatarCleanup();
  assert.equal(cleanup.pendingCount, 0);
  assert.ok(harness.objects.has(harness.savedPath));
  assert.equal(harness.objects.has(`${USER_ID}/avatar.jpg`), false);
});

test("the SQL protects deletion and only saves an uploaded own-folder avatar", () => {
  const sql = fs.readFileSync(PHOTO_SQL, "utf8");
  assert.match(sql, /create policy "profile photos delete own"[\s\S]*?for delete[\s\S]*?bucket_id = 'profile-photos'[\s\S]*?auth\.uid\(\)::text/);
  assert.match(sql, /if v_path !~[\s\S]*?v_user_id::text[\s\S]*?avatar\(-/);
  assert.match(sql, /if not exists[\s\S]*?from storage\.objects[\s\S]*?o\.name = v_path/);
  assert.match(sql, /revoke all on function public\.set_my_avatar_path\(text\) from public, anon/i);
});
