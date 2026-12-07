// APUYA: DSS - data layer.
// One place that talks to the database. Every page uses window.Data:
//   Data.inventory / Data.tanks / Data.trips : list(), save(item), remove(id), subscribe(cb)
//   Data.auth                                : signIn, signOut, session, profile
//   Data.ready                               : resolves once the page may show (signed in)
// With Supabase configured (js/config.js) everything is stored in the cloud database.
// Without it, the same calls fall back to this browser's localStorage (offline demo).

window.Data = (function () {
  "use strict";

  const cfg = window.APUYA_CONFIG || {};
  const AUTH_CONTEXT_KEY = "apuya.auth.navigation.v1";
  const AUTH_CONTEXT_MAX_AGE = 60000;
  const AUTH_CONTEXT_HANDOFF_MAX_AGE = 10000;
  const AUTH_SESSION_HANDOFF_MAX_AGE = 10000;
  const configured =
    /^https:\/\/.+/.test(cfg.SUPABASE_URL || "") &&
    (cfg.SUPABASE_ANON_KEY || "").length > 20 &&
    !/YOUR_/i.test((cfg.SUPABASE_URL || "") + (cfg.SUPABASE_ANON_KEY || ""));

  const mode = configured ? "supabase" : "local";
  const sb =
    configured && window.supabase && window.supabase.createClient
      ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY)
      : null;

  function needClient() {
    if (!sb) throw new Error("Could not load Supabase. Check your internet connection and js/config.js.");
    return sb;
  }

  const PROFILE_PHOTO_BUCKET = "profile-photos";
  const PROFILE_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
  const PROFILE_PHOTO_URL_TTL_SECONDS = 3600;
  const PROFILE_PHOTO_CLEANUP_KEY = "apuya.profile-photo.cleanup.v1";
  const PROFILE_PHOTO_EXTENSIONS = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp"
  };
  const pendingAvatarCleanup = new Map();
  const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  function makeProfilePhotoError(message, cause) {
    const error = new Error(message);
    error.profilePhotoError = true;
    if (cause) error.cause = cause;
    return error;
  }

  function isMissingAvatarPathColumn(error) {
    const code = String(error && error.code || "");
    const message = [error && error.message, error && error.details, error && error.hint]
      .filter(Boolean)
      .join(" ");

    return /avatar_path/i.test(message) && (
      code === "42703" ||
      code === "PGRST204" ||
      /does not exist|could not find|not found|schema cache/i.test(message)
    );
  }

  function getProfilePhotoError(error, fallback) {
    if (error && error.profilePhotoError) return error;

    const code = String(error && error.code || "");
    const status = Number(error && (error.status || error.statusCode) || 0);
    const message = [error && error.message, error && error.details, error && error.hint]
      .filter(Boolean)
      .join(" ");

    let userMessage = fallback || "Couldn't save the profile photo. Your existing photo is still saved; please try again.";

    if (
      code === "PGRST202" ||
      isMissingAvatarPathColumn(error) ||
      /set_my_avatar_path.*(could not find|not found|does not exist|schema cache)/i.test(message) ||
      /bucket.{0,40}(not found|does not exist)/i.test(message)
    ) {
      userMessage = "Profile photo storage isn't configured correctly. Ask the administrator to check supabase/profile-photos.sql.";
    } else if (/could not load supabase|supabase.*(?:not configured|unavailable)|js\/config\.js/i.test(message)) {
      userMessage = "Supabase is unavailable. Check your connection and the Apuya DSS settings, then reload and retry.";
    } else if (status === 401 || code === "PGRST301" || /jwt expired|invalid jwt|session.*expired/i.test(message)) {
      userMessage = "Your session expired. Sign in again, then retry the photo change.";
    } else if (code === "42501" || status === 403 || /row-level security|permission denied/i.test(message)) {
      userMessage = "Supabase denied this photo operation. Ask the administrator to check the private profile-photo policies.";
    } else if (/failed to fetch|fetch failed|network(?:\s|error)|network request failed|load failed|offline|connection.*(lost|interrupted)/i.test(message)) {
      userMessage = "The connection was interrupted. Your saved photo wasn't removed; reconnect and retry.";
    }

    const normalized = makeProfilePhotoError(userMessage, error);
    if (error && error.cleanupPending) normalized.cleanupPending = true;
    return normalized;
  }

  function isOwnAvatarPath(userId, objectPath) {
    if (!UUID_PATTERN.test(String(userId || "")) || typeof objectPath !== "string") return false;
    const prefix = userId + "/";
    if (!objectPath.startsWith(prefix)) return false;

    return /^avatar(?:-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})?\.(?:jpg|png|webp)$/i
      .test(objectPath.slice(prefix.length));
  }

  function createAvatarVersion() {
    const crypto = window.crypto;
    if (crypto && typeof crypto.randomUUID === "function") return crypto.randomUUID();
    if (!crypto || typeof crypto.getRandomValues !== "function") {
      throw makeProfilePhotoError("This browser can't create a secure photo version. Update the browser and retry.");
    }

    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
    return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
  }

  function avatarCleanupKey(userId) {
    return PROFILE_PHOTO_CLEANUP_KEY + ":" + userId;
  }

  function getPendingAvatarCleanupPaths(userId) {
    const paths = pendingAvatarCleanup.get(userId) || [];
    try {
      const stored = JSON.parse(window.localStorage.getItem(avatarCleanupKey(userId)) || "[]");
      if (Array.isArray(stored)) paths.push(...stored);
    } catch (error) {
      // Cleanup still works for this page session when browser storage is unavailable.
    }

    return Array.from(new Set(paths.filter((path) => isOwnAvatarPath(userId, path))));
  }

  function savePendingAvatarCleanupPaths(userId, paths) {
    const safePaths = Array.from(new Set(paths.filter((path) => isOwnAvatarPath(userId, path))));
    if (safePaths.length) pendingAvatarCleanup.set(userId, safePaths);
    else pendingAvatarCleanup.delete(userId);

    try {
      const key = avatarCleanupKey(userId);
      if (safePaths.length) window.localStorage.setItem(key, JSON.stringify(safePaths));
      else window.localStorage.removeItem(key);
      return true;
    } catch (error) {
      return false;
    }
  }

  async function readCurrentAvatarPath(client, userId) {
    const { data, error } = await client
      .from("profiles")
      .select("avatar_path")
      .eq("id", userId)
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new Error("Your profile couldn't be found.");
    return data.avatar_path || "";
  }

  async function cleanAvatarPaths(client, userId, paths) {
    const candidates = Array.from(new Set(paths.filter((path) => isOwnAvatarPath(userId, path))));
    if (!candidates.length) {
      savePendingAvatarCleanupPaths(userId, []);
      return { cleanedCount: 0, pendingCount: 0, error: null };
    }

    let currentPath;
    try {
      currentPath = await readCurrentAvatarPath(client, userId);
    } catch (error) {
      savePendingAvatarCleanupPaths(userId, [...getPendingAvatarCleanupPaths(userId), ...candidates]);
      return { cleanedCount: 0, pendingCount: candidates.length, error: error };
    }

    let cleanedCount = 0;
    const failedPaths = [];
    let firstError = null;

    for (const objectPath of candidates) {
      if (objectPath === currentPath) continue;

      try {
        const { error } = await client.storage.from(PROFILE_PHOTO_BUCKET).remove([objectPath]);
        if (error) throw error;
        cleanedCount += 1;
      } catch (error) {
        failedPaths.push(objectPath);
        if (!firstError) firstError = error;
      }
    }

    savePendingAvatarCleanupPaths(userId, failedPaths);
    return { cleanedCount, pendingCount: failedPaths.length, error: firstError };
  }

  const PROFILE_SUSPENDED_COLUMN_KEY = "apuya.dss.profiles.hasIsSuspended";

  function readProfileSuspendedColumnAvailable() {
    try {
      return window.sessionStorage ? window.sessionStorage.getItem(PROFILE_SUSPENDED_COLUMN_KEY) !== "false" : true;
    } catch (err) {
      return true;
    }
  }

  let profileSuspendedColumnAvailable = readProfileSuspendedColumnAvailable();

  function markProfileSuspendedColumnMissing() {
    profileSuspendedColumnAvailable = false;
    try {
      if (window.sessionStorage) window.sessionStorage.setItem(PROFILE_SUSPENDED_COLUMN_KEY, "false");
    } catch (err) {
      /* sessionStorage unavailable */
    }
  }

  function isMissingSuspendedColumn(error) {
    const code = String(error && error.code || "");
    const message = [error && error.message, error && error.details, error && error.hint]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return code === "42703" || code === "PGRST204" || (message.includes("is_suspended") && /column|schema cache|not found/.test(message));
  }

  let lastWrite = 0; // ignore live-update echoes of our own writes
  const touch = () => (lastWrite = Date.now());

  /* ------------------------------------------------------------------
     Row <-> object mapping (database snake_case <-> page camelCase)
     ------------------------------------------------------------------ */
  const DEFS = {
    inventory: {
      table: "inventory_records",
      order: { col: "created_at", asc: true },
      fromRow: (r) => ({
        id: r.id,
        product: r.product,
        branch: r.branch,
        beginning: r.beginning,
        additional: r.additional,
        remaining: r.remaining,
        batchNumber: r.batch_number || "",
        physicalCount: r.physical_count == null ? null : r.physical_count,
        safety: r.safety_level,
      }),
      toRow: (o) => ({
        id: o.id || undefined,
        product: o.product,
        branch: o.branch,
        beginning: o.beginning,
        additional: o.additional,
        remaining: o.remaining,
        batch_number: o.batchNumber || null,
        physical_count: o.physicalCount == null ? null : o.physicalCount,
        safety_level: o.safety,
      }),
      local: { key: "apuya.dss.inventory.records.v2", insertAtEnd: true },
    },
    tanks: {
      table: "tanks",
      order: { col: "created_at", asc: false },
      fromRow: (r) => ({
        id: r.id,
        size: r.size,
        status: r.status,
        location: r.location,
        updated: Date.parse(r.updated_at) || Date.now(),
      }),
      toRow: (o) => ({
        id: o.id,
        size: o.size,
        status: o.status,
        location: o.location,
      }),
      local: { key: "apuya.dss.tanks.v2", insertAtEnd: false },
    },
    trips: {
      table: "trips",
      order: { col: "created_at", asc: false },
      fromRow: (r) => ({
        id: r.id,
        driver: r.driver,
        type: r.vehicle_type,
        make: r.make,
        plate: r.plate,
        from: r.from_place,
        to: r.to_place,
        full: r.full_goods,
        empties: r.empties,
        timeIn: r.time_in || "",
        timeOut: r.time_out || "",
        status: r.status,
        progress: r.progress,
        approved: r.approved,
        route: r.route || null,
      }),
      toRow: (o) => ({
        id: o.id || undefined,
        driver: o.driver,
        vehicle_type: o.type,
        make: o.make,
        plate: o.plate,
        from_place: o.from,
        to_place: o.to,
        full_goods: o.full,
        empties: o.empties == null ? null : o.empties,
        time_in: o.timeIn || null,
        time_out: o.timeOut || null,
        status: o.status,
        progress: Math.round(o.progress),
        approved: !!o.approved,
        route: o.route || null,
      }),
      local: { key: "apuya.dss.fleet.v1", insertAtEnd: false },
    },
  };

  /* ------------------------------------------------------------------
     Offline demo data (only used when Supabase is NOT configured)
     ------------------------------------------------------------------ */
  function readOldBlob() {
    try {
      const b = JSON.parse(window.localStorage.getItem("apuya.dss.inventory.v1"));
      return b && typeof b === "object" ? b : null;
    } catch (err) {
      return null;
    }
  }

  const SEEDS = {
    inventory: () => {
      const old = readOldBlob();
      if (old && Array.isArray(old.inventory) && old.inventory.length) return old.inventory;
      return [
        { id: "i1", product: "11kg", branch: "Daet", beginning: 480, additional: 0, remaining: 120, safety: 500 },
        { id: "i2", product: "5kg", branch: "San Lorenzo Ruiz", beginning: 600, additional: 0, remaining: 380, safety: 400 },
        { id: "i3", product: "11kg", branch: "Pambuhan", beginning: 800, additional: 200, remaining: 610, safety: 400 },
        { id: "i4", product: "50kg", branch: "Basud", beginning: 120, additional: 0, remaining: 95, safety: 80 },
        { id: "i5", product: "5kg", branch: "Magang", beginning: 700, additional: 100, remaining: 540, safety: 300 },
      ];
    },
    tanks: () => {
      const old = readOldBlob();
      if (old && Array.isArray(old.tanks) && old.tanks.length) return old.tanks;
      const now = Date.now();
      const min = 60 * 1000;
      return [
        { id: "TK-0042", size: "11kg", status: "full", location: "Daet", updated: now - 95 * min },
        { id: "TK-0081", size: "5kg", status: "empty", location: "Pambuhan", updated: now - 110 * min },
        { id: "TK-0019", size: "50kg", status: "defective", location: "Magang", updated: now - 26 * 60 * min },
        { id: "TK-0055", size: "11kg", status: "full", location: "Alawihao", updated: now - 45 * min },
        { id: "TK-0056", size: "11kg", status: "full", location: "San Roque", updated: now - 20 * min },
      ];
    },
    trips: () => {
      // Bring over deliveries typed into the very first map-only version, if any.
      try {
        const old = JSON.parse(window.localStorage.getItem("apuya.dss.deliveries.v1"));
        if (Array.isArray(old) && old.length) {
          const map = { loading: "pending", enroute: "enroute", delivered: "closed" };
          return old
            .slice()
            .reverse()
            .map((d, i) => ({
              id: "#TRP-" + (201 + i),
              driver: d.rider || "",
              type: d.type || "Truck",
              make: d.make || "",
              plate: d.plate || "",
              from: d.from,
              to: d.to,
              full: 0,
              empties: null,
              timeIn: "",
              timeOut: "",
              status: map[d.status] || "pending",
              progress: d.progress || 0,
              approved: false,
              route: d.route || null,
            }))
            .reverse();
        }
      } catch (err) {
        /* use sample trips */
      }
      return [
        { id: "#TRP-201", driver: "J. Avila", type: "Truck", make: "Isuzu", plate: "XPJ440", from: "Daet", to: "Jose Panganiban", full: 120, empties: 118, timeIn: "08:00", timeOut: "13:45", status: "closed", progress: 100, approved: false, route: null },
        { id: "#TRP-202", driver: "M. Dela Cruz", type: "L300", make: "Mitsubishi", plate: "XPJ332", from: "Daet", to: "Mercedes (Pambuhan)", full: 85, empties: 72, timeIn: "09:30", timeOut: "", status: "enroute", progress: 55, approved: false, route: null },
        { id: "#TRP-203", driver: "B. Santos", type: "Hauler", make: "Hino", plate: "XPJ219", from: "Daet", to: "Labo", full: 200, empties: null, timeIn: "11:00", timeOut: "", status: "pending", progress: 0, approved: false, route: null },
      ];
    },
  };

  /* ------------------------------------------------------------------
     Table access: Supabase backend
     ------------------------------------------------------------------ */
  function supabaseTable(name, def) {
    return {
      async list() {
        const { data, error } = await needClient()
          .from(def.table)
          .select("*")
          .order(def.order.col, { ascending: def.order.asc });
        if (error) throw error;
        return data.map(def.fromRow);
      },
      async save(obj) {
        touch();
        const row = def.toRow(obj);
        const q = needClient().from(def.table);
        const req = row.id === undefined ? q.insert(row) : q.upsert(row, { onConflict: "id" });
        const { data, error } = await req.select().single();
        if (error) throw error;
        touch();
        return def.fromRow(data);
      },
      async remove(id) {
        touch();
        const { error } = await needClient().from(def.table).delete().eq("id", id);
        if (error) throw error;
        touch();
      },
      subscribe(cb, onStatus) {
        if (!sb) return () => {};
        let timer = null;
        const channel = sb
          .channel("rt-" + name + "-" + Math.random().toString(36).slice(2, 8))
          .on("postgres_changes", { event: "*", schema: "public", table: def.table }, () => {
            window.clearTimeout(timer);
            timer = window.setTimeout(() => {
              if (Date.now() - lastWrite > 1500) cb();
            }, 300);
          })
          .subscribe((status) => {
            if (typeof onStatus === "function") {
              try { onStatus(status); } catch (error) { console.error("[APUYA] " + name + " realtime status callback failed:", error); }
            }
          });
        return () => sb.removeChannel(channel);
      },
    };
  }

  /* ------------------------------------------------------------------
     Table access: offline demo backend (localStorage)
     ------------------------------------------------------------------ */
  function localTable(name, def) {
    const key = def.local.key;

    function read() {
      try {
        const data = JSON.parse(window.localStorage.getItem(key));
        if (Array.isArray(data)) return data;
      } catch (err) {
        /* fall through to seed */
      }
      const seeded = SEEDS[name]();
      write(seeded);
      return seeded;
    }

    function write(arr) {
      try {
        window.localStorage.setItem(key, JSON.stringify(arr));
      } catch (err) {
        /* storage unavailable: changes just won't survive a reload */
      }
    }

    function newId(arr) {
      if (name === "trips") {
        const nums = arr
          .map((t) => parseInt(String(t.id).replace(/\D/g, ""), 10))
          .filter(Number.isFinite);
        return "#TRP-" + ((nums.length ? Math.max.apply(null, nums) : 200) + 1);
      }
      return "id" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    }

    return {
      async list() {
        return read();
      },
      async save(obj) {
        const arr = read();
        const item = Object.assign({}, obj);
        if (name === "tanks") item.updated = Date.now();
        if (item.id == null) item.id = newId(arr);
        const i = arr.findIndex((x) => x.id === item.id);
        if (i >= 0) arr[i] = item;
        else if (def.local.insertAtEnd) arr.push(item);
        else arr.unshift(item);
        write(arr);
        return item;
      },
      async remove(id) {
        write(read().filter((x) => x.id !== id));
      },
      subscribe(cb) {
        const handler = (e) => {
          if (e.key === key) cb();
        };
        window.addEventListener("storage", handler);
        return () => window.removeEventListener("storage", handler);
      },
    };
  }

  /* ------------------------------------------------------------------
     Access control + audit trail
     ------------------------------------------------------------------ */
  const ROLES = ["owner", "branch_manager", "inventory_checker"];
  const FEATURES = [
    "kpi_dashboard",
    "demand_forecast",
    "kmeans_clustering",
    "decision_recs",
    "tank_tracking",
    "trip_accountability",
    "ims_sync",
    
    "user_management",
    "reports",
  ];

  function defaultPermission(role, feature) {
    if (role === "owner") return true;
    if (role === "branch_manager") return !["user_management", "tank_tracking"].includes(feature);
    if (role === "inventory_checker") {
      return [
        "ims_sync",
        "tank_tracking",
        "trip_accountability",
      ].includes(feature);
    }
    return false;
  }

  function lsRead(key, seedFn) {
    try {
      const v = JSON.parse(window.localStorage.getItem(key));
      if (Array.isArray(v)) return v;
    } catch (err) {
      /* seed below */
    }
    const seeded = seedFn();
    lsWrite(key, seeded);
    return seeded;
  }

  function lsWrite(key, v) {
    try {
      window.localStorage.setItem(key, JSON.stringify(v));
    } catch (err) {
      /* storage unavailable */
    }
  }

  function sbSubscribe(tableName, cb) {
    if (!sb) return () => {};
    let timer = null;
    const channel = sb
      .channel("rt-" + tableName + "-" + Math.random().toString(36).slice(2, 8))
      .on("postgres_changes", { event: "*", schema: "public", table: tableName }, () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          if (Date.now() - lastWrite > 1500) cb();
        }, 300);
      })
      .subscribe();
    return () => sb.removeChannel(channel);
  }

  const FORECAST_HISTORY_DAYS = 30;
  const FORECAST_HORIZON_DAYS = 7;

  function localDayKey(date) {
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function addDays(dayKey, amount) {
    const date = new Date(dayKey + "T12:00:00");
    date.setDate(date.getDate() + amount);
    return localDayKey(date);
  }

  function isForecastDateKey(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
    const date = new Date(value + "T12:00:00");
    return Number.isFinite(date.getTime()) && localDayKey(date) === value;
  }

  function resolveDemandForecastRange(options) {
    const supplied = options && typeof options === "object" ? options : {};
    const today = isForecastDateKey(supplied.todayKey) ? String(supplied.todayKey) : localDayKey(new Date());
    const endDate = supplied.endDate == null ? today : String(supplied.endDate);
    const startDate = supplied.startDate == null
      ? addDays(endDate, -(FORECAST_HISTORY_DAYS - 1))
      : String(supplied.startDate);
    if (!isForecastDateKey(startDate) || !isForecastDateKey(endDate)) {
      throw new Error("Choose valid start and end dates for the demand forecast.");
    }
    if (endDate > today) throw new Error("Future dates cannot be used for demand forecasts.");
    if (startDate > endDate) throw new Error("The forecast start date must be on or before its end date.");
    const historyDays = Math.round((Date.parse(endDate + "T00:00:00Z") - Date.parse(startDate + "T00:00:00Z")) / 86400000) + 1;
    if (historyDays > 365) throw new Error("Choose a demand forecast period of 365 days or less.");
    return { startDate, endDate, historyDays };
  }

  function forecastDateLabel(dayKey) {
    return new Date(dayKey + "T12:00:00").toLocaleDateString("en-PH", { month: "short", day: "numeric" });
  }

  function parseForecastQuantity(value) {
    if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
    if (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value.trim())) return null;
    const quantity = Number(value);
    return Number.isFinite(quantity) && quantity >= 0 ? quantity : null;
  }

  function inventoryForecastRecord(row) {
    return row && row.record_data && typeof row.record_data === "object" ? row.record_data : row || {};
  }

  function calculateDemandForecast(records, range) {
    const periodEnd = range.endDate;
    const firstDay = range.startDate;
    const groups = new Map();
    let recordsUsed = 0;
    let latestSourceAt = "";

    records.forEach((row) => {
      const record = inventoryForecastRecord(row);
      const branch = (window.ApuyaImsCatalog?.branchLabel(record.branch_name || row.branch) || String(record.branch_name || row.branch || "").trim());
      const product = String(record.product || "").trim();
      const day = String(record.entry_date || row.entry_date || "").slice(0, 10);
      const sold = parseForecastQuantity(record.sold);
      if (!branch || !product || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < firstDay || day > periodEnd) return;

      const key = branch.toLocaleLowerCase() + "|" + product.toLocaleLowerCase();
      let group = groups.get(key);
      if (!group) {
        group = { branch, product, latestDay: "", latestAt: 0, currentStock: null };
        groups.set(key, group);
      }
      if (sold !== null) recordsUsed += 1;

      const sourceAt = String(row.source_event_at || record.updated_at || record.created_at || day);
      const sourceTime = Date.parse(sourceAt) || new Date(day + "T00:00:00").getTime();
      if (day > group.latestDay || (day === group.latestDay && sourceTime > group.latestAt)) {
        group.latestDay = day;
        group.latestAt = sourceTime;
        const rawStock = record.actual_count;
        const parsedStock = typeof rawStock === "number"
          ? (Number.isFinite(rawStock) && rawStock >= 0 ? rawStock : null)
          : (typeof rawStock === "string" && /^\d+(?:\.\d+)?$/.test(rawStock.trim()) ? Number(rawStock) : null);
        group.currentStock = parsedStock;
      }
      if (sourceAt > latestSourceAt) latestSourceAt = sourceAt;
    });

    const rows = Array.from(groups.values()).map((group) => {
      const model = forecastLiveDemand(records, {
        branch: group.branch,
        product: group.product,
        startDate: firstDay,
        endDate: periodEnd,
      });
      const forecastDaily = model.state === "ready" ? model.predictedDays.map((point) => point.value) : [];
      const forecastDemand7 = model.state === "ready" ? model.total : null;
      let remaining = group.currentStock;
      let depletionDate = remaining === null
        ? "Stock data unavailable"
        : model.state !== "ready" ? "Insufficient sold-quantity history" : "Beyond 7 days";
      let depletionInDays = null;
      if (remaining !== null && model.state === "ready") {
        forecastDaily.some((demand, index) => {
          remaining -= demand;
          if (demand > 0 && remaining <= 0) {
            depletionInDays = index + 1;
            depletionDate = forecastDateLabel(addDays(periodEnd, index + 1));
            return true;
          }
          return false;
        });
      }
      if (group.currentStock === 0) depletionDate = "Out of stock";

      let status;
      if (model.state === "invalid") status = { label: "Check source data", tone: "orange" };
      else if (group.currentStock !== null && group.currentStock <= 0) status = { label: "Critical", tone: "red" };
      else if (group.currentStock === null || model.state !== "ready") status = { label: "Collecting data", tone: "orange" };
      else if (depletionInDays !== null && depletionInDays <= 3) status = { label: "Critical", tone: "red" };
      else if (depletionInDays !== null || forecastDemand7 >= group.currentStock) status = { label: "Watch", tone: "orange" };
      else status = { label: "Good", tone: "green" };

      return {
        branch: group.branch,
        product: group.product,
        currentStock: group.currentStock,
        forecastDemand7,
        depletionDate,
        observedDays: model.observations.length,
        latestDate: group.latestDay,
        status,
        forecastDaily,
        forecastState: model.state,
      };
    }).sort((a, b) => a.branch.localeCompare(b.branch) || a.product.localeCompare(b.product));

    const chartDateKeys = Array.from({ length: 7 }, (_, index) => addDays(periodEnd, index - 6))
      .concat(Array.from({ length: FORECAST_HORIZON_DAYS }, (_, index) => addDays(periodEnd, index + 1)));
    const branchNames = Array.from(new Set(records.map((row) => {
      const record = inventoryForecastRecord(row);
      return (window.ApuyaImsCatalog?.branchLabel(record.branch_name || row.branch) || String(record.branch_name || row.branch || "").trim());
    }).filter(Boolean))).sort((a, b) => a.localeCompare(b));
    return {
      rows,
      recordsUsed,
      latestSourceAt,
      historyDays: range.historyDays,
      windowStart: firstDay,
      windowEnd: periodEnd,
      chartDateKeys,
      chartLabels: chartDateKeys.map((day, index) => index === 6 && periodEnd === localDayKey(new Date()) ? "Today" : forecastDateLabel(day)),
      chartSeries: {
        all: forecastLiveDemand(records, { startDate: firstDay, endDate: periodEnd }),
        branches: branchNames.map((branch) => ({ branch, forecast: forecastLiveDemand(records, { branch, startDate: firstDay, endDate: periodEnd }) })),
      },
      updatedAt: new Date().toISOString(),
    };
  }

  let demandForecastChannel = null;
  let demandForecastDebounce = null;
  let demandForecastPoll = null;
  let demandForecastRefreshPromise = null;
  let demandForecastRefreshQueued = false;
  let demandForecastSnapshot = null;
  let demandForecastSnapshotRangeKey = "";
  let activeDemandForecastRange = null;
  const demandForecastListPromises = new Map();
  const demandForecastSubscribers = new Set();

  function demandForecastRangeKey(range) {
    return range.startDate + ".." + range.endDate;
  }

  function notifyDemandForecastStatus(status) {
    demandForecastSubscribers.forEach((subscriber) => {
      if (typeof subscriber.onStatus !== "function") return;
      try { subscriber.onStatus(status); } catch (error) { console.error("[APUYA] demand forecast status callback failed:", error); }
    });
  }

  function notifyDemandForecastResult(forecast, error) {
    demandForecastSubscribers.forEach((subscriber) => {
      try { subscriber.callback(forecast, error); } catch (callbackError) { console.error("[APUYA] demand forecast callback failed:", callbackError); }
    });
  }

  async function refreshDemandForecastSubscribers() {
    if (!demandForecastSubscribers.size || mode !== "supabase") return;
    if (demandForecastRefreshPromise) {
      demandForecastRefreshQueued = true;
      return demandForecastRefreshPromise;
    }

    demandForecastRefreshPromise = (async () => {
      do {
        demandForecastRefreshQueued = false;
        const range = resolveDemandForecastRange(activeDemandForecastRange || {});
        const rangeKey = demandForecastRangeKey(range);
        try {
          const forecast = await demandForecast.list(range);
          if (demandForecastRangeKey(resolveDemandForecastRange(activeDemandForecastRange || {})) === rangeKey) {
            demandForecastSnapshot = forecast;
            demandForecastSnapshotRangeKey = rangeKey;
            notifyDemandForecastResult(forecast, null);
          } else {
            demandForecastRefreshQueued = true;
          }
        } catch (error) {
          if (demandForecastRangeKey(resolveDemandForecastRange(activeDemandForecastRange || {})) === rangeKey) {
            notifyDemandForecastResult(null, error);
          } else {
            demandForecastRefreshQueued = true;
          }
        }
      } while (demandForecastRefreshQueued && demandForecastSubscribers.size);
    })();

    try { await demandForecastRefreshPromise; }
    finally { demandForecastRefreshPromise = null; }
  }

  function startDemandForecastSubscription() {
    if (demandForecastChannel || mode !== "supabase" || !sb) return;
    demandForecastChannel = sb
      .channel("rt-demand-forecast")
      .on("postgres_changes", {
        event: "*", schema: "public", table: "ims_live_records", filter: "source_table=eq.inventory_entries",
      }, () => {
        window.clearTimeout(demandForecastDebounce);
        demandForecastDebounce = window.setTimeout(() => { void refreshDemandForecastSubscribers(); }, 250);
      })
      .subscribe((status) => {
        if (!demandForecastSubscribers.size) return;
        notifyDemandForecastStatus(status);
        if (status === "SUBSCRIBED") {
          window.clearInterval(demandForecastPoll);
          demandForecastPoll = null;
          // Refresh after each connection so events missed during a reconnect are recovered.
          void refreshDemandForecastSubscribers();
        } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status) && !demandForecastPoll) {
          // Poll while Realtime is disconnected; Realtime remains the immediate update path.
          void refreshDemandForecastSubscribers();
          demandForecastPoll = window.setInterval(() => { void refreshDemandForecastSubscribers(); }, 30000);
        }
      });
  }

  function stopDemandForecastSubscriptionIfIdle() {
    if (demandForecastSubscribers.size || !demandForecastChannel) return;
    window.clearTimeout(demandForecastDebounce);
    window.clearInterval(demandForecastPoll);
    demandForecastDebounce = null;
    demandForecastPoll = null;
    sb.removeChannel(demandForecastChannel);
    demandForecastChannel = null;
    demandForecastRefreshQueued = false;
  }

  const demandForecast = {
    async list(options) {
      const range = resolveDemandForecastRange(options || activeDemandForecastRange || {});
      const rangeKey = demandForecastRangeKey(range);
      activeDemandForecastRange = range;
      // The initial page load and the first Realtime SUBSCRIBED event can land
      // together. Share that request, while refreshDemandForecastSubscribers()
      // still queues one fresh query if a database event arrives mid-request.
      if (!demandForecastListPromises.has(rangeKey)) {
        const request = loadDemandForecastList(range);
        demandForecastListPromises.set(rangeKey, request);
      }
      const request = demandForecastListPromises.get(rangeKey);
      try {
        return await request;
      } finally {
        if (demandForecastListPromises.get(rangeKey) === request) demandForecastListPromises.delete(rangeKey);
      }
    },

    subscribe(callback, onStatus) {
      if (typeof callback !== "function" || mode !== "supabase" || !sb) {
        if (typeof onStatus === "function") onStatus("DISCONNECTED");
        return () => {};
      }
      const subscriber = { callback, onStatus };
      demandForecastSubscribers.add(subscriber);
      startDemandForecastSubscription();
      if (demandForecastSnapshot && demandForecastSnapshotRangeKey === demandForecastRangeKey(resolveDemandForecastRange(activeDemandForecastRange || {}))) {
        callback(demandForecastSnapshot, null);
      }
      return () => {
        demandForecastSubscribers.delete(subscriber);
        stopDemandForecastSubscriptionIfIdle();
      };
    },
  };

  async function loadDemandForecastList(range) {
      if (mode !== "supabase") throw new Error("Live IMS forecasts require a connected Apuya DSS database.");
      if (root.hasAttribute("data-protected")) {
        let accessTimer;
        try {
          await Promise.race([
            ready,
            new Promise((_, reject) => {
              accessTimer = window.setTimeout(() => reject(new Error("The sign-in and access check did not finish.")), 20000);
            }),
          ]);
        } finally {
          window.clearTimeout(accessTimer);
        }
        if (!currentUser) throw new Error("Your signed-in session has expired.");
      }
      const pageSize = 1000;
      const records = [];
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await needClient()
          .from("ims_live_records")
          .select("source_event_at,branch,record_data")
          .eq("source_table", "inventory_entries")
          .eq("is_deleted", false)
          .gte("record_data->>entry_date", range.startDate)
          .lte("record_data->>entry_date", range.endDate)
          .order("source_event_at", { ascending: false })
          .range(from, from + pageSize - 1);
        if (error) throw error;
        const page = Array.isArray(data) ? data : [];
        records.push(...page);
        if (page.length < pageSize) break;
      }
      return calculateDemandForecast(records, range);
  }

  const recommendationActions = {
    async list(keys) {
      if (mode !== "supabase") {
        throw new Error("Operational recommendations require a connected Apuya DSS database.");
      }

      const recommendationKeys = Array.from(new Set((keys || []).filter((key) => typeof key === "string" && key)));
      if (!recommendationKeys.length) return [];

      const rows = [];
      for (let offset = 0; offset < recommendationKeys.length; offset += 500) {
        const batch = recommendationKeys.slice(offset, offset + 500);
        const { data, error } = await needClient()
          .from("dss_recommendation_actions")
          .select("recommendation_key,status")
          .in("recommendation_key", batch);
        if (error) throw error;
        if (Array.isArray(data)) rows.push(...data);
      }
      return rows;
    },

    async setStatus(recommendation, status) {
      if (mode !== "supabase") {
        throw new Error("Saving recommendation decisions requires a connected Apuya DSS database.");
      }
      if (!recommendation || !["approved", "on_hold"].includes(status)) {
        throw new Error("Choose a valid recommendation decision and try again.");
      }

      const { data, error } = await needClient().rpc("set_dss_recommendation_status", {
        p_recommendation_key: recommendation.key,
        p_branch: recommendation.branch,
        p_product: recommendation.product,
        p_recommendation_type: recommendation.type,
        p_status: status,
      });
      if (error) throw error;
      if (!data || data.recommendation_key !== recommendation.key || data.status !== status) {
        throw new Error("The database did not confirm this recommendation decision. Retry the action.");
      }
      return data;
    },

    subscribe(callback, onStatus) {
      if (mode !== "supabase" || !sb) return () => {};

      let debounceTimer = null;
      let pollTimer = null;
      let stopped = false;
      const refresh = () => {
        if (stopped || document.hidden) return;
        Promise.resolve().then(callback).catch(() => {});
      };
      const scheduleRefresh = () => {
        window.clearTimeout(debounceTimer);
        debounceTimer = window.setTimeout(refresh, 250);
      };
      const channel = sb
        .channel("rt-recommendation-actions-" + Math.random().toString(36).slice(2, 8))
        .on("postgres_changes", { event: "*", schema: "public", table: "dss_recommendation_actions" }, scheduleRefresh)
        .subscribe((status) => {
          if (stopped) return;
          if (onStatus) onStatus(status);
          if (status === "SUBSCRIBED") {
            window.clearInterval(pollTimer);
            pollTimer = null;
          } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status) && !pollTimer) {
            pollTimer = window.setInterval(refresh, 30000);
          }
        });

      return () => {
        stopped = true;
        window.clearTimeout(debounceTimer);
        window.clearInterval(pollTimer);
        sb.removeChannel(channel);
      };
    },
  };

  const notificationReads = {
    async list(keys) {
      if (mode !== "supabase" || !currentUser) throw new Error("Sign in to load saved notification status.");
      const values = Array.from(new Set((keys || []).filter((key) => typeof key === "string" && key.length > 0 && key.length <= 512)));
      if (!values.length) return [];
      const rows = [];
      for (let offset = 0; offset < values.length; offset += 500) {
        const { data, error } = await needClient()
          .from("dss_notification_reads")
          .select("notification_key,read_at")
          .in("notification_key", values.slice(offset, offset + 500));
        if (error) throw error;
        if (Array.isArray(data)) rows.push(...data);
      }
      return rows;
    },

    async markRead(keys) {
      if (mode !== "supabase" || !currentUser) throw new Error("Your DSS session expired. Sign in again, then retry.");
      const values = Array.from(new Set((keys || []).filter((key) => typeof key === "string" && key.length > 0 && key.length <= 512)));
      if (!values.length) return;
      for (let offset = 0; offset < values.length; offset += 500) {
        const rows = values.slice(offset, offset + 500).map((notification_key) => ({ notification_key }));
        const { error } = await needClient()
          .from("dss_notification_reads")
          .upsert(rows, { onConflict: "user_id,notification_key", ignoreDuplicates: true });
        if (error) throw error;
      }
    },
  };

  const branchLocations = {
    async list() {
      await ready;
      if (mode !== "supabase" || !sb || !currentUser) {
        throw new Error("Sign in to load verified branch locations from the Apuya DSS database.");
      }
      const { data, error } = await needClient()
        .from("dss_branch_locations")
        .select("branch_name,latitude,longitude,verified_address,verification_source,verified_at,updated_at")
        .order("branch_name", { ascending: true });
      if (error) throw error;
      return (Array.isArray(data) ? data : []).filter((row) => {
        const lat = Number(row.latitude);
        const lng = Number(row.longitude);
        return row.verified_at && row.verified_address && row.verification_source &&
          Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
      }).map((row) => ({
        branch: String(row.branch_name).trim(),
        lat: Number(row.latitude),
        lng: Number(row.longitude),
        address: row.verified_address,
        source: row.verification_source,
        verifiedAt: row.verified_at,
        updatedAt: row.updated_at,
      }));
    },

    subscribe(onChange, onStatus) {
      if (mode !== "supabase" || !sb || !currentUser || typeof onChange !== "function") return () => {};
      const channel = needClient().channel("dss-branch-locations-" + currentUser.id)
        .on("postgres_changes", { event: "*", schema: "public", table: "dss_branch_locations" }, onChange)
        .subscribe((status) => { if (typeof onStatus === "function") onStatus(status); });
      return () => { void needClient().removeChannel(channel); };
    },
  };

  function lsSubscribe(key, cb) {
    const handler = (e) => {
      if (e.key === key) cb();
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }

  // ----- permissions: [{ role, feature, allowed }] -----
  const PERM_KEY = "apuya.dss.permissions.v1";

  const permissions = {
    async list() {
      if (mode === "supabase") {
        const { data, error } = await needClient()
          .from("role_permissions")
          .select("role, feature, allowed");
        if (error) throw error;
        return data;
      }

      return lsRead(PERM_KEY, () => {
        const out = [];
        ROLES.forEach((r) =>
          FEATURES.forEach((f) =>
            out.push({ role: r, feature: f, allowed: defaultPermission(r, f) })
          )
        );
        return out;
      });
    },

    async set(role, feature, allowed) {
      if (mode === "supabase") {
        touch();
        const { error } = await needClient()
          .from("role_permissions")
          .upsert(
            {
              role: role,
              feature: feature,
              allowed: allowed,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "role,feature" }
          );
        if (error) throw error;
        touch();
        return;
      }

      const all = await permissions.list();
      const row = all.find((p) => p.role === role && p.feature === feature);
      if (row) row.allowed = allowed;
      else all.push({ role: role, feature: feature, allowed: allowed });
      lsWrite(PERM_KEY, all);
    },

    subscribe(cb) {
      return mode === "supabase"
        ? sbSubscribe("role_permissions", cb)
        : lsSubscribe(PERM_KEY, cb);
    },
  };

  // ----- activity log: [{ id, at, user, action, result, ip }] -----
  const ACT_KEY = "apuya.dss.activity.v1";

  const activity = {
    async list(limit) {
      const n = limit || 100;

      if (mode === "supabase") {
        const { data, error } = await needClient()
          .from("activity_log")
          .select("id, created_at, user_name, action, result, ip")
          .order("created_at", { ascending: false })
          .limit(n);

        if (error) throw error;

        return data.map((r) => ({
          id: r.id,
          at: Date.parse(r.created_at),
          user: r.user_name || "System",
          action: r.action,
          result: r.result,
          ip: r.ip || "",
        }));
      }

      return lsRead(ACT_KEY, () => {
        const now = Date.now();
        const min = 60 * 1000;

        return [
          { id: 5, at: now - 12 * min, user: "R. Cruz", action: "Executed IMS Sync — Inventory Module", result: "ok", ip: "192.168.1.42" },
          { id: 4, at: now - 40 * min, user: "A. Lim", action: "Approved Reorder Suggestion — Novaliches 11kg +350 units", result: "approved", ip: "192.168.1.10" },
          { id: 3, at: now - 70 * min, user: "J. Santos", action: "Validated Transaction #T-8820 — Quezon City 11kg", result: "ok", ip: "192.168.1.55" },
          { id: 2, at: now - 85 * min, user: "System", action: "Failed IMS Sales Sync — Connection timeout (Retry scheduled)", result: "failed", ip: "" },
          { id: 1, at: now - 100 * min, user: "A. Lim", action: "Added new user: M. Dela Cruz (Branch Manager — Caloocan)", result: "ok", ip: "192.168.1.10" },
        ].slice(0, n);
      }).slice(0, n);
    },

    // Fire-and-forget: a failed log entry must never block what the person was doing.
    async log(action, result) {
      const res = result || "ok";

      try {
        if (mode === "supabase") {
          if (!sb) return;
          touch();
          await sb.from("activity_log").insert({ action: action, result: res });
          touch();
          return;
        }

        const all = lsRead(ACT_KEY, () => []);
        all.unshift({
          id: Date.now(),
          at: Date.now(),
          user: currentUser ? currentUser.name : "Juan Dela Cruz",
          action: action,
          result: res,
          ip: "",
        });
        lsWrite(ACT_KEY, all.slice(0, 200));
      } catch (err) {
        console.warn("[APUYA] activity log failed:", err);
      }
    },

    subscribe(cb) {
      return mode === "supabase"
        ? sbSubscribe("activity_log", cb)
        : lsSubscribe(ACT_KEY, cb);
    },
  };

  // ----- staff accounts: [{ id, name, email, role, branch }] -----
  const USERS_KEY = "apuya.dss.users.v1";

  async function adminApi(method, path, body) {
    const token = await auth.token();
    let res;

    try {
      res = await fetch(path, {
        method: method,
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      throw new Error("Can't reach the server. Start it with npm start and open http://localhost:3000.");
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error((data && data.message) || "Request failed (" + res.status + ").");
    }
    return data;
  }

  const users = {
    async list() {
      if (mode === "supabase") {
        const userSelect = profileSuspendedColumnAvailable
          ? "id, full_name, email, role, branch, is_suspended, created_at"
          : "id, full_name, email, role, branch, created_at";
        let { data, error } = await needClient()
          .from("profiles")
          .select(userSelect)
          .order("created_at", { ascending: true });

        if (error && isMissingSuspendedColumn(error)) {
          markProfileSuspendedColumnMissing();
          ({ data, error } = await needClient()
            .from("profiles")
            .select("id, full_name, email, role, branch, created_at")
            .order("created_at", { ascending: true }));
        }

        if (error) throw error;

        return data.map((r) => ({
          id: r.id,
          name: r.full_name,
          email: r.email || "",
          role: r.role,
          branch: r.branch || "",
          isSuspended: Boolean(r.is_suspended),
        }));
      }

      return lsRead(USERS_KEY, () => [
        { id: "u-owner", name: "Juan Dela Cruz", email: "owner@example.com", role: "owner", branch: "" },
        { id: "u-2", name: "A. Lim", email: "a.lim@example.com", role: "branch_manager", branch: "Daet" },
        { id: "u-3", name: "R. Cruz", email: "r.cruz@example.com", role: "inventory_checker", branch: "Basud" },
        { id: "u-4", name: "J. Santos", email: "j.santos@example.com", role: "inventory_checker", branch: "Magang" },
      ]);
    },

    async setRole(id, role) {
      if (mode === "supabase") {
        touch();
        const { error } = await needClient()
          .from("profiles")
          .update({ role: role })
          .eq("id", id);

        if (error) throw error;
        touch();
        return;
      }

      const all = await users.list();
      const u = all.find((x) => x.id === id);
      if (u) u.role = role;
      lsWrite(USERS_KEY, all);
    },

    async setSuspended(id, suspended) {
      if (mode === "supabase") {
        touch();
        await adminApi("PUT", "/api/admin/users/" + encodeURIComponent(id) + "/suspension", { suspended: Boolean(suspended) });
        touch();
        return;
      }

      const all = await users.list();
      const user = all.find((entry) => entry.id === id);
      if (user) user.isSuspended = Boolean(suspended);
      lsWrite(USERS_KEY, all);
    },

    async create(p) {
      if (mode === "supabase") {
        touch();
        await adminApi("POST", "/api/admin/users", p);
        touch();
        return;
      }

      const all = await users.list();
      all.push({
        id: "u" + Date.now().toString(36),
        name: p.name,
        email: p.email,
        role: p.role,
        branch: p.branch || "",
        isSuspended: false,
      });
      lsWrite(USERS_KEY, all);
    },

    async remove(id) {
      if (mode === "supabase") {
        touch();
        await adminApi("DELETE", "/api/admin/users/" + encodeURIComponent(id));
        touch();
        return;
      }

      lsWrite(USERS_KEY, (await users.list()).filter((u) => u.id !== id));
    },

    subscribe(cb) {
      return mode === "supabase"
        ? sbSubscribe("profiles", cb)
        : lsSubscribe(USERS_KEY, cb);
    },
  };

  const make = (name) =>
    mode === "supabase"
      ? supabaseTable(name, DEFS[name])
      : localTable(name, DEFS[name]);

  /* ------------------------------------------------------------------
     Auth
     ------------------------------------------------------------------ */
  let profilePhotoColumnAvailable = null;

  const auth = {
    async session() {
      if (!sb) return null;
      const { data, error } = await sb.auth.getSession();
      if (error) throw error;
      const session = data && data.session ? data.session : null;
      authSessionVerifiedAt = session ? Date.now() : 0;
      return session;
    },

    async prepareNavigation() {
      if (mode !== "supabase") return true;
      if (!currentUser || !window.Access || typeof window.Access.refresh !== "function") return false;

      const session = await auth.session();
      if (!session || !session.user || session.user.id !== currentUser.id) return false;

      const contextAge = Date.now() - authContextVerifiedAt;
      const contextIsFresh =
        contextAge >= 0 && contextAge < AUTH_CONTEXT_MAX_AGE - AUTH_CONTEXT_HANDOFF_MAX_AGE;
      let profile = currentUser;
      let access = window.Access.snapshot();

      if (!contextIsFresh) {
        profile = await auth.profile(session);
        if (!profile || profile.id !== session.user.id) return false;
        access = await window.Access.refresh(profile);
        authContextVerifiedAt = Date.now();
      }

      if (!access || access.role !== profile.role) return false;

      currentUser = profile;
      cachedPermissionSnapshot = access;
      refreshAuthContextInBackground = false;
      saveNavigationContext();
      return true;
    },

    async signIn(email, password) {
      clearNavigationContext();
      currentUser = null;
      authContextVerifiedAt = 0;
      authSessionVerifiedAt = 0;
      cachedPermissionSnapshot = null;
      const { error } = await needClient().auth.signInWithPassword({
        email: email,
        password: password,
      });
      if (error) throw error;
    },

    async signOut() {
      clearNavigationContext();
      currentUser = null;
      authContextVerifiedAt = 0;
      authSessionVerifiedAt = 0;
      cachedPermissionSnapshot = null;
      if (sb) await sb.auth.signOut();
    },
async verifyCurrentPassword(password) {
  const client = needClient();
  const session = await auth.session();

  if (!session || !session.user || !session.user.email) {
    throw new Error("Your session has expired. Please sign in again.");
  }

  const { error } = await client.auth.signInWithPassword({
    email: session.user.email,
    password: password
  });

  if (error) {
    throw new Error("Your current password is incorrect.");
  }

  return true;
},
    // Update the password of the currently signed-in Supabase user.
    async updatePassword(newPassword) {
      if (!sb) {
        throw new Error(
          "Password changes require a connected Supabase account. Configure js/config.js first."
        );
      }

      if (typeof newPassword !== "string" || newPassword.length < 6) {
        throw new Error("Password must be at least 6 characters long.");
      }

      const s = await auth.session();

      if (!s) {
        throw new Error("Your session has expired. Please sign in again.");
      }

      const { error } = await sb.auth.updateUser({
        password: newPassword,
      });

      if (error) throw error;
    },
    async uploadAvatar(file) {
      let client = null;
      let userId = "";
      let objectPath = "";
      let profileSaved = false;
      let updateStateUncertain = false;
      let rollbackAttempted = false;

      try {
        if (profilePhotoColumnAvailable === false) {
          throw makeProfilePhotoError(
            "Profile photo storage isn't configured correctly. Ask the administrator to check supabase/profile-photos.sql."
          );
        }

        if (!file || typeof file.type !== "string" || !file.type) {
          throw makeProfilePhotoError("Choose a JPG, PNG, or WebP image.");
        }

        const extension = PROFILE_PHOTO_EXTENSIONS[file.type];
        if (!extension) throw makeProfilePhotoError("Choose a JPG, PNG, or WebP image.");

        if (!Number.isFinite(Number(file.size)) || Number(file.size) <= 0) {
          throw makeProfilePhotoError("Choose an image with a valid file size.");
        }

        if (Number(file.size) > PROFILE_PHOTO_MAX_BYTES) {
          throw makeProfilePhotoError("The image must be 10 MB or smaller.");
        }

        client = needClient();
        const session = await auth.session();
        if (!session || !session.user || !UUID_PATTERN.test(String(session.user.id || ""))) {
          throw makeProfilePhotoError("Your session expired. Sign in again, then retry the photo change.");
        }

        userId = session.user.id;
        const previousPath = await readCurrentAvatarPath(client, userId);
        const previousOwnedPath = isOwnAvatarPath(userId, previousPath) ? previousPath : "";
        objectPath = userId + "/avatar-" + createAvatarVersion() + "." + extension;

        const { data: uploadedObject, error: uploadError } = await client.storage
          .from(PROFILE_PHOTO_BUCKET)
          .upload(objectPath, file, {
            upsert: false,
            contentType: file.type,
            cacheControl: "60"
          });

        if (uploadError) throw uploadError;
        if (uploadedObject && uploadedObject.path && uploadedObject.path !== objectPath) {
          throw new Error("Storage saved the photo under an unexpected path.");
        }

        const { data: signedAvatar, error: signedUrlError } = await client.storage
          .from(PROFILE_PHOTO_BUCKET)
          .createSignedUrl(objectPath, PROFILE_PHOTO_URL_TTL_SECONDS);

        if (signedUrlError) {
          throw getProfilePhotoError(
            signedUrlError,
            "Storage couldn't create a private photo link. Your existing photo was kept. Retry the upload."
          );
        }
        if (!signedAvatar || !signedAvatar.signedUrl) {
          throw makeProfilePhotoError("Storage didn't return a private photo link. Your existing photo was kept.");
        }

        let verificationResponse;
        try {
          verificationResponse = await window.fetch(signedAvatar.signedUrl, {
            method: "GET",
            cache: "no-store",
            credentials: "omit"
          });
        } catch (error) {
          throw getProfilePhotoError(
            error,
            "Storage uploaded the photo but the new file couldn't be verified. Your existing photo was kept. Retry when connected."
          );
        }

        if (!verificationResponse || !verificationResponse.ok) {
          throw makeProfilePhotoError(
            "Storage couldn't read the new photo yet. Your existing photo was kept. Retry the upload."
          );
        }

        const verifiedType = String(verificationResponse.headers && verificationResponse.headers.get("content-type") || "")
          .split(";")[0]
          .trim()
          .toLowerCase();
        if (verifiedType !== file.type) {
          throw makeProfilePhotoError(
            "Storage returned a different image format than expected. Your existing photo was kept. Retry the upload."
          );
        }

        const verifiedBody = await verificationResponse.arrayBuffer();
        if (!verifiedBody || verifiedBody.byteLength === 0) {
          throw makeProfilePhotoError("Storage returned an empty photo. Your existing photo was kept. Retry the upload.");
        }

        let profileError = null;
        try {
          const result = await client.rpc("set_my_avatar_path", { p_avatar_path: objectPath });
          profileError = result && result.error ? result.error : null;
        } catch (error) {
          profileError = error;
        }

        if (profileError) {
          let currentPath;
          try {
            currentPath = await readCurrentAvatarPath(client, userId);
          } catch (readError) {
            updateStateUncertain = true;
            savePendingAvatarCleanupPaths(userId, [
              ...getPendingAvatarCleanupPaths(userId),
              objectPath
            ]);
            const uncertainError = makeProfilePhotoError(
              "Couldn't confirm whether the photo save completed. Reload your profile before retrying; the old file won't be deleted automatically until the saved path is checked.",
              readError
            );
            uncertainError.cleanupPending = true;
            throw uncertainError;
          }

          if (currentPath !== objectPath) {
            rollbackAttempted = true;
            const cleanup = await cleanAvatarPaths(client, userId, [objectPath]);
            const saveError = getProfilePhotoError(
              profileError,
              "Couldn't save the profile photo. Your existing photo is still saved; please try again."
            );
            if (cleanup.pendingCount) {
              saveError.cleanupPending = true;
              saveError.message += " The temporary upload couldn't be removed yet; retry cleanup below.";
            }
            throw saveError;
          }
        }

        profileSaved = true;

        const cleanupPaths = [
          ...getPendingAvatarCleanupPaths(userId),
          ...(previousOwnedPath && previousOwnedPath !== objectPath ? [previousOwnedPath] : [])
        ];
        const cleanup = await cleanAvatarPaths(client, userId, cleanupPaths);

        return {
          url: signedAvatar.signedUrl,
          cleanupPending: cleanup.pendingCount > 0,
          cleanupError: cleanup.error
            ? getProfilePhotoError(cleanup.error, "The previous photo couldn't be removed yet.").message
            : ""
        };
      } catch (error) {
        const normalized = getProfilePhotoError(
          error,
          "Couldn't save the profile photo. Your existing photo is still saved; please try again."
        );

        if (objectPath && userId && !profileSaved && !updateStateUncertain && !rollbackAttempted) {
          const cleanup = await cleanAvatarPaths(client, userId, [objectPath]);
          if (cleanup.pendingCount) {
            normalized.cleanupPending = true;
            normalized.message += " The temporary upload couldn't be removed yet; retry cleanup below.";
          }
        }

        throw normalized;
      }
    },
    rememberAvatarUrl(url) {
      if (!currentUser) return;
      currentUser = {
        ...currentUser,
        avatarUrl: String(url || ""),
        avatarError: "",
        avatarResolved: true,
      };
      saveNavigationContext();
      const avatar = document.querySelector(".sidebar-user .avatar");
      if (avatar) renderSidebarAvatar(avatar, currentUser.name, currentUser.avatarUrl);
    },
    async token() {
      const s = await auth.session();
      return s ? s.access_token : null;
    },

    async profile(session) {
      const s = session || await auth.session();
      if (!s) return null;

      const initialColumns = ["full_name", "role", "branch", "avatar_path"];
      if (profileSuspendedColumnAvailable) initialColumns.push("is_suspended");
      let { data, error } = await sb
        .from("profiles")
        .select(initialColumns.join(", "))
        .eq("id", s.user.id)
        .maybeSingle();

      if (error && (isMissingAvatarPathColumn(error) || isMissingSuspendedColumn(error))) {
        const missingAvatar = isMissingAvatarPathColumn(error);
        const missingSuspension = isMissingSuspendedColumn(error);
        if (missingAvatar) profilePhotoColumnAvailable = false;
        if (missingSuspension) markProfileSuspendedColumnMissing();
        const columns = ["full_name", "role", "branch"];
        if (!missingAvatar) columns.push("avatar_path");
        if (!missingSuspension && profileSuspendedColumnAvailable) columns.push("is_suspended");
        ({ data, error } = await sb.from("profiles").select(columns.join(", ")).eq("id", s.user.id).maybeSingle());
        if (error && isMissingSuspendedColumn(error) && columns.includes("is_suspended")) {
          markProfileSuspendedColumnMissing();
          const fallbackColumns = columns.filter((column) => column !== "is_suspended");
          ({ data, error } = await sb.from("profiles").select(fallbackColumns.join(", ")).eq("id", s.user.id).maybeSingle());
        }
        if (!error) profilePhotoColumnAvailable = !missingAvatar;
      } else if (!error) {
        profilePhotoColumnAvailable = true;
      }

      if (error) throw error;
      if (!data) return null;

      let avatarUrl = "";
      let avatarError = "";
      if (data.avatar_path && profilePhotoColumnAvailable) {
        try {
          const { data: signedAvatar, error: signedUrlError } = await sb.storage
            .from(PROFILE_PHOTO_BUCKET)
            .createSignedUrl(data.avatar_path, PROFILE_PHOTO_URL_TTL_SECONDS);

          if (signedUrlError) throw signedUrlError;
          if (!signedAvatar || !signedAvatar.signedUrl) {
            throw new Error("Storage didn't return a private photo link.");
          }
          avatarUrl = signedAvatar.signedUrl;
        } catch (error) {
          avatarError = getProfilePhotoError(
            error,
            "The saved photo link couldn't be refreshed. Retry to load your profile photo."
          ).message;
        }
      }

      return {
        id: s.user.id,
        email: s.user.email,
        name: data.full_name,
        role: data.role,
        branch: data.branch || "",
        avatarUrl,
        avatarError,
        avatarResolved: true,
        isSuspended: Boolean(data.is_suspended),
      };
    },

    createAvatarPlaceholder() {
      return createAvatarPlaceholder();
    },

    async refreshAvatarUrl() {
      const session = await auth.session();
      if (!session || !session.user) {
        throw makeProfilePhotoError("Your session expired. Sign in again, then retry.");
      }

      const profile = await auth.profile(session);
      if (!profile) throw makeProfilePhotoError("Your profile couldn't be found. Reload the page and retry.");
      if (profile.avatarError) throw makeProfilePhotoError(profile.avatarError);
      if (!profile.avatarUrl) throw makeProfilePhotoError("No saved profile photo is available to load.");

      auth.rememberAvatarUrl(profile.avatarUrl);
      return profile.avatarUrl;
    },

    async retryAvatarCleanup() {
      const client = needClient();
      const session = await auth.session();
      if (!session || !session.user || !UUID_PATTERN.test(String(session.user.id || ""))) {
        throw makeProfilePhotoError("Your session expired. Sign in again, then retry.");
      }

      const paths = getPendingAvatarCleanupPaths(session.user.id);
      if (!paths.length) return { cleanedCount: 0, pendingCount: 0 };

      const result = await cleanAvatarPaths(client, session.user.id, paths);
      if (result.pendingCount) {
        throw getProfilePhotoError(
          result.error,
          "The saved photo is safe, but an old temporary file couldn't be removed. Retry cleanup when connected."
        );
      }
      return result;
    },

    get pendingAvatarCleanupCount() {
      return currentUser && currentUser.id
        ? getPendingAvatarCleanupPaths(currentUser.id).length
        : 0;
    },

    get profilePhotosReady() {
      return profilePhotoColumnAvailable !== false;
    },
  };

  /* ------------------------------------------------------------------
     Page guard: app pages (<html data-protected>) need a signed-in staff user.
     ------------------------------------------------------------------ */
  const ROLE_LABEL = {
    owner: "Business Owner",
    branch_manager: "Branch Manager",
    inventory_checker: "Inventory Checker",
  };

  let currentUser = null;
  let ready = Promise.resolve();

  const root = document.documentElement;
  let cachedPermissionSnapshot = null;
  let authContextVerifiedAt = 0;
  let authSessionVerifiedAt = 0;
  let refreshAuthContextInBackground = false;

  function clearNavigationContext() {
    try {
      window.sessionStorage.removeItem(AUTH_CONTEXT_KEY);
    } catch (err) {
      // Storage may be unavailable in private browsing.
    }
  }

  function readNavigationContext() {
    let serialized;
    try {
      serialized = window.sessionStorage.getItem(AUTH_CONTEXT_KEY);
      window.sessionStorage.removeItem(AUTH_CONTEXT_KEY);
    } catch (err) {
      return null;
    }
    if (!serialized) return null;

    try {
      const context = JSON.parse(serialized);
      const now = Date.now();
      const handoffAge = now - context.createdAt;
      if (!context.user || typeof context.user.id !== "string" || !context.user.id) return null;
      if (!ROLES.includes(context.user.role)) return null;
      if (!Number.isFinite(context.createdAt) || handoffAge < 0 || handoffAge > AUTH_CONTEXT_HANDOFF_MAX_AGE) return null;
      if (!Number.isFinite(context.verifiedAt) || context.verifiedAt > now) return null;
      if (!Number.isFinite(context.sessionVerifiedAt) || context.sessionVerifiedAt > now) return null;
      if (!context.access || context.access.role !== context.user.role) return null;
      return context;
    } catch (err) {
      return null;
    }
  }

  function saveNavigationContext() {
    if (mode !== "supabase" || !currentUser || !window.Access || !authContextVerifiedAt) return;
    const access = window.Access.snapshot();
    if (!access) return;

    try {
      // UI bootstrap only; the session and database permissions are still checked by Supabase.
      window.sessionStorage.setItem(AUTH_CONTEXT_KEY, JSON.stringify({
        user: {
          id: currentUser.id,
          name: currentUser.name,
          role: currentUser.role,
          branch: currentUser.branch,
          isSuspended: Boolean(currentUser.isSuspended),
        },
        access: access,
        verifiedAt: authContextVerifiedAt,
        sessionVerifiedAt: authSessionVerifiedAt,
        createdAt: Date.now(),
      }));
    } catch (err) {
      // The next page can perform the regular profile and permission checks.
    }
  }

  window.addEventListener("pagehide", saveNavigationContext);

  function withTimeout(promise, ms) {
    let timer;
    const timeout = new Promise((resolve) => {
      timer = window.setTimeout(() => resolve({ timedOut: true }), ms);
    });

    return Promise.race([
      Promise.resolve(promise).then((value) => ({ timedOut: false, value: value })),
      timeout,
    ]).finally(() => window.clearTimeout(timer));
  }

  if (mode === "supabase" && root.hasAttribute("data-protected")) {
    root.classList.add("auth-pending");

    const show = () => {
      root.classList.remove("auth-pending");
      document.getElementById("apuyaAuthCheckStatus")?.remove();
    };
    const never = new Promise(() => {});

    async function refreshNavigationContext() {
      try {
        const session = await auth.session();
        if (!session || !session.user || !currentUser || session.user.id !== currentUser.id) {
          // Keep the last verified UI state; a background check must never sign the user out.
          return;
        }

        const profile = await auth.profile(session);
        if (!profile || profile.id !== session.user.id) {
          // A failed profile lookup can be temporary, so keep the current verified context.
          return;
        }

        currentUser = profile;
        if (window.Access) {
          const accessAllowed = await window.Access.init(profile);
          if (accessAllowed !== true) return;
        }
        authContextVerifiedAt = Date.now();
      } catch (err) {
        // Keep the last verified UI state; Supabase still checks every data request.
        console.error("[APUYA] background access refresh failed:", err);
      }
    }

    function retrySignIn() {
      clearNavigationContext();
      currentUser = null;
      cachedPermissionSnapshot = null;
      authContextVerifiedAt = 0;
      window.location.replace("index.html?auth=retry");
      return never;
    }

    async function loadAuthContext() {
      if (!sb) return "retry";

      const cached = readNavigationContext();
      const sessionAge = cached ? Date.now() - cached.sessionVerifiedAt : Infinity;
      if (cached && sessionAge >= 0 && sessionAge <= AUTH_SESSION_HANDOFF_MAX_AGE) {
        if (cached.user.isSuspended) {
          await auth.signOut();
          return "suspended";
        }
        currentUser = cached.user;
        cachedPermissionSnapshot = cached.access;
        authContextVerifiedAt = cached.verifiedAt;
        authSessionVerifiedAt = cached.sessionVerifiedAt;
        refreshAuthContextInBackground = Date.now() - cached.verifiedAt > AUTH_CONTEXT_MAX_AGE;
        return { status: "ready" };
      }

      const session = await auth.session();
      if (!session || !session.user) return "signed-out";

      if (cached && cached.user.id === session.user.id) {
        if (cached.user.isSuspended) {
          await auth.signOut();
          return "suspended";
        }
        currentUser = cached.user;
        cachedPermissionSnapshot = cached.access;
        authContextVerifiedAt = cached.verifiedAt;
        refreshAuthContextInBackground = Date.now() - cached.verifiedAt > AUTH_CONTEXT_MAX_AGE;
        return { status: "ready" };
      }

      const profile = await auth.profile(session);
      if (!profile) return "denied";
      if (profile.isSuspended) {
        await auth.signOut();
        return "suspended";
      }

      currentUser = profile;
      cachedPermissionSnapshot = null;
      authContextVerifiedAt = 0;
      refreshAuthContextInBackground = false;
      return { status: "ready" };
    }

    ready = withTimeout(loadAuthContext(), 9000)
      .then(async (authResult) => {
        if (authResult.timedOut || authResult.value === "retry") return retrySignIn();
        if (authResult.value === "signed-out") {
          clearNavigationContext();
          window.location.replace("index.html");
          return never;
        }
        if (authResult.value === "denied") {
          window.location.replace("index.html?denied=1");
          return never;
        }
        if (authResult.value === "suspended") {
          window.location.replace("index.html?suspended=1");
          return never;
        }
        const authContext = authResult.value;
        if (!authContext || authContext.status !== "ready" || !currentUser) return retrySignIn();

        if (!window.Access && document.readyState === "loading") {
          await new Promise((resolve) => {
            document.addEventListener("DOMContentLoaded", resolve, { once: true });
          });
        }
        if (!window.Access) {
          console.error("[APUYA] Role access module did not load.");
          return retrySignIn();
        }

        const accessResult = await withTimeout(
          window.Access.init(currentUser, cachedPermissionSnapshot),
          9000
        );
        if (accessResult.timedOut) return retrySignIn();
        if (accessResult.value === false) return never;
        if (accessResult.value !== true) return retrySignIn();

        if (!authContextVerifiedAt) authContextVerifiedAt = Date.now();
        show();
        if (refreshAuthContextInBackground) window.setTimeout(refreshNavigationContext, 0);
        return true;
      })
      .catch((err) => {
        console.error("[APUYA] access check failed:", err);
        return retrySignIn();
      });
  }

  function initials(name) {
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

  function createAvatarPlaceholder() {
    const svgNamespace = "http://www.w3.org/2000/svg";
    const icon = document.createElementNS(svgNamespace, "svg");
    icon.classList.add("default-avatar-icon");
    icon.setAttribute("viewBox", "0 0 48 48");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");

    const background = document.createElementNS(svgNamespace, "circle");
    background.setAttribute("cx", "24");
    background.setAttribute("cy", "24");
    background.setAttribute("r", "24");
    background.setAttribute("fill", "#e2f7f5");

    const head = document.createElementNS(svgNamespace, "circle");
    head.setAttribute("cx", "24");
    head.setAttribute("cy", "17");
    head.setAttribute("r", "7");
    head.setAttribute("fill", "#168f88");

    const shoulders = document.createElementNS(svgNamespace, "path");
    shoulders.setAttribute("d", "M8 44c1-8.5 7.2-14 16-14s15 5.5 16 14");
    shoulders.setAttribute("fill", "#168f88");

    icon.append(background, head, shoulders);
    return icon;
  }

  const sidebarAvatarRequests = new WeakMap();

  function setSidebarAvatarStatus(avatar, message) {
    const sidebarUser = avatar.closest(".sidebar-user");
    if (!sidebarUser) return;

    let status = sidebarUser.querySelector(".sidebar-avatar-status");
    if (message && !status) {
      status = document.createElement("span");
      status.className = "sr-only sidebar-avatar-status";
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
      sidebarUser.appendChild(status);
    }
    if (status) status.textContent = message || "";
  }

  function setSidebarAvatarLoading(avatar) {
    if (!avatar) return;
    avatar.replaceChildren(createAvatarPlaceholder());
    avatar.dataset.avatarState = "loading";
    avatar.setAttribute("aria-busy", "true");
    avatar.title = "Loading profile photo…";
    if (avatar.classList.contains("profile-avatar-link")) {
      avatar.setAttribute("aria-label", "Open user profile. Loading profile photo.");
    }
    setSidebarAvatarStatus(avatar, "Loading profile photo.");
  }

  function renderSidebarAvatar(avatar, name, photoUrl, errorMessage, retryWithFreshUrl) {
    if (!avatar) return;

    const request = {};
    sidebarAvatarRequests.set(avatar, request);
    const isCurrentRequest = () =>
      avatar.isConnected && sidebarAvatarRequests.get(avatar) === request;

    const showDefaultAvatar = (message) => {
      if (!isCurrentRequest()) return;
      avatar.replaceChildren(createAvatarPlaceholder());
      avatar.dataset.avatarState = message ? "error" : "empty";
      if (avatar.classList.contains("profile-avatar-link")) {
        avatar.setAttribute(
          "aria-label",
          message ? "Open user profile. " + message : "Open user profile"
        );
      }
      avatar.title = message || "Open user profile";
      avatar.removeAttribute("aria-busy");
      setSidebarAvatarStatus(avatar, message);
    };

    if (!photoUrl) {
      showDefaultAvatar(errorMessage || "");
      return;
    }

    avatar.dataset.avatarState = "loading";
    avatar.setAttribute("aria-busy", "true");
    avatar.title = "Loading profile photo…";
    setSidebarAvatarStatus(avatar, "Loading profile photo.");

    const image = new Image();
    image.className = "sidebar-avatar-image";
    image.alt = "";
    image.decoding = "async";
    image.loading = "eager";
    if ("fetchPriority" in image) image.fetchPriority = "high";

    image.addEventListener("load", () => {
      if (!isCurrentRequest()) return;
      avatar.replaceChildren(image);
      avatar.dataset.avatarState = "loaded";
      avatar.setAttribute("aria-label", "Open user profile");
      avatar.title = "Open user profile";
      avatar.removeAttribute("aria-busy");
      setSidebarAvatarStatus(avatar, "");
    }, { once: true });

    image.addEventListener("error", () => {
      if (!isCurrentRequest()) return;
      if (retryWithFreshUrl) {
        avatar.setAttribute("aria-busy", "true");
        auth.refreshAvatarUrl().catch(() => {
          showDefaultAvatar(
            "Your saved profile photo could not be loaded. Open My Profile to retry."
          );
        });
        return;
      }
      showDefaultAvatar(
        errorMessage || "Your saved profile photo could not be loaded. Open My Profile to retry."
      );
    }, { once: true });

    image.src = photoUrl;
    if (image.complete && image.naturalWidth > 0) {
      image.dispatchEvent(new Event("load"));
    }
  }

  async function hydrateSidebarAvatar(avatar, userId, name) {
    if (!avatar || mode !== "supabase") return;

    setSidebarAvatarLoading(avatar);
    try {
      const session = await auth.session();
      if (!session || !session.user || session.user.id !== userId) {
        throw new Error("Your signed-in session could not be verified.");
      }

      const profile = await auth.profile(session);
      if (!profile || profile.id !== userId) {
        throw new Error("Your profile could not be verified.");
      }
      if (currentUser && currentUser.id !== userId) return;

      currentUser = {
        ...currentUser,
        avatarUrl: profile.avatarUrl,
        avatarError: profile.avatarError,
        avatarResolved: true,
      };

      if (profile.avatarError) {
        renderSidebarAvatar(avatar, name, "", profile.avatarError);
        return;
      }

      renderSidebarAvatar(avatar, name, profile.avatarUrl, "", Boolean(profile.avatarUrl));
    } catch (error) {
      if (currentUser && currentUser.id !== userId) return;
      renderSidebarAvatar(
        avatar,
        name,
        "",
        "Your saved profile photo could not be checked. Open My Profile to retry."
      );
    }
  }

  async function loadLiveInventoryEntries(options) {
    if (mode !== "supabase" || !sb) {
      throw new Error("Live IMS inventory is unavailable because the Apuya DSS Supabase connection is not configured.");
    }

    const opts = options || {};
    const pageSize = 1000;
    const records = [];
    for (let from = 0; ; from += pageSize) {
      let query = sb
        .from("ims_live_records")
        .select("source_record_id,branch,source_event_at,record_data")
        .eq("source_table", "inventory_entries")
        .eq("is_deleted", false)
        .order("source_record_id", { ascending: true })
        .range(from, from + pageSize - 1);
      if (opts.startDate) query = query.gte("record_data->>entry_date", opts.startDate);
      if (opts.endDate) query = query.lte("record_data->>entry_date", opts.endDate);
      const { data, error } = await query;

      if (error) throw error;
      const page = Array.isArray(data) ? data : [];
      records.push(...page.map((row) => {
        const source = row.record_data && typeof row.record_data === "object" ? row.record_data : {};
        return {
          source_record_id: row.source_record_id,
          branch: window.ApuyaImsCatalog?.branchLabel(row.branch) || row.branch,
          source_event_at: row.source_event_at,
          product: source.product,
          entry_date: source.entry_date,
          beginning_stock: source.beginning_stock,
          added_stock: source.added_stock,
          refill_stock: source.refill_stock,
          full_in: source.full_in,
          full_out: source.full_out,
          empties: source.empties,
          sold: source.sold,
          defective: source.defective,
          actual_count: source.actual_count,
          safety_threshold: source.safety_threshold,
          notes: source.notes,
          created_at: source.created_at,
          updated_at: source.updated_at,
        };
      }));
      if (page.length < pageSize) return records;
    }
  }

  async function loadLiveTankTransactions(options) {
    if (mode !== "supabase" || !sb) {
      throw new Error("Live IMS tank movements are unavailable because the Apuya DSS Supabase connection is not configured.");
    }

    const opts = options || {};
    const pageSize = 1000;
    const records = [];
    for (let from = 0; ; from += pageSize) {
      let query = sb
        .from("ims_live_records")
        .select("source_record_id,branch,source_event_at,record_data")
        .eq("source_table", "tank_transactions")
        .eq("is_deleted", false)
        .order("source_record_id", { ascending: true })
        .range(from, from + pageSize - 1);
      if (opts.startDate) query = query.gte("record_data->>entry_date", opts.startDate);
      if (opts.endDate) query = query.lte("record_data->>entry_date", opts.endDate);
      const { data, error } = await query;
      if (error) throw error;
      const page = Array.isArray(data) ? data : [];
      records.push(...page.map((row) => {
        const source = row.record_data && typeof row.record_data === "object" ? row.record_data : {};
        return {
          source_record_id: row.source_record_id,
          branch: window.ApuyaImsCatalog?.branchLabel(row.branch) || row.branch,
          source_event_at: row.source_event_at,
          product: source.product,
          entry_date: source.entry_date,
          empties_released: source.empties_released,
          empties_returned: source.empties_returned,
        };
      }));
      if (page.length < pageSize) return records;
    }
  }

  function subscribeLiveInventoryEntries(callback, onStatus) {
    if (mode !== "supabase" || !sb) return () => {};

    let stopped = false;
    let debounceTimer = null;
    let pollTimer = null;
    const refresh = async () => {
      try {
        const [inventoryRows, tankRows] = await Promise.all([
          loadLiveInventoryEntries(),
          loadLiveTankTransactions(),
        ]);
        callback(inventoryRows, null, tankRows);
      } catch (error) {
        callback(null, error, null);
      }
    };
    const startPolling = () => {
      if (!pollTimer && !stopped) pollTimer = window.setInterval(refresh, 30000);
    };
    const channel = sb
      .channel("rt-ims-inventory-" + Math.random().toString(36).slice(2, 9))
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "ims_live_records",
        filter: "source_table=eq.inventory_entries",
      }, () => {
        window.clearTimeout(debounceTimer);
        debounceTimer = window.setTimeout(refresh, 250);
      })
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "ims_live_records",
        filter: "source_table=eq.tank_transactions",
      }, () => {
        window.clearTimeout(debounceTimer);
        debounceTimer = window.setTimeout(refresh, 250);
      })
      .subscribe((status) => {
        if (stopped) return;
        if (onStatus) onStatus(status);
        if (status === "SUBSCRIBED") {
          window.clearInterval(pollTimer);
          pollTimer = null;
        } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
          startPolling();
        }
      });

    return () => {
      stopped = true;
      window.clearTimeout(debounceTimer);
      window.clearInterval(pollTimer);
      void sb.removeChannel(channel);
    };
  }

  function forecastLiveDemand(records, options) {
    const opts = options || {};
    const now = opts.now instanceof Date && Number.isFinite(opts.now.getTime()) ? opts.now : new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const currentDayKey = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, "0"), String(today.getDate()).padStart(2, "0")].join("-");
    let startKey;
    let endKey;
    try {
      const range = resolveDemandForecastRange({
        startDate: opts.startDate,
        endDate: opts.endDate == null ? currentDayKey : opts.endDate,
        todayKey: currentDayKey,
      });
      startKey = range.startDate;
      endKey = range.endDate;
    } catch (error) {
      return { state: "invalid", reason: error.message, observations: [], startDate: "", endDate: "" };
    }
    const selectedBranch = String(opts.branch || "").trim().toLocaleLowerCase();
    const selectedProduct = String(opts.product || "").trim().toLocaleLowerCase();
    const daily = new Map();
    let missingDate = false;
    let invalidQuantity = false;

    (Array.isArray(records) ? records : []).forEach((row) => {
      const record = inventoryForecastRecord(row);
      const branch = (window.ApuyaImsCatalog?.branchLabel(record.branch_name || row.branch) || String(record.branch_name || row.branch || "").trim());
      const product = String(record.product || row.product || "").trim();
      if (selectedBranch && branch.toLocaleLowerCase() !== selectedBranch) return;
      if (selectedProduct && product.toLocaleLowerCase() !== selectedProduct) return;
      const match = String(record.entry_date || row.entry_date || "").match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/);
      if (!match) {
        missingDate = true;
        return;
      }
      const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
      if (date.getFullYear() !== Number(match[1]) || date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) {
        missingDate = true;
        return;
      }
      const dayKey = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
      if (dayKey > endKey || dayKey < startKey) return;

      const raw = record.sold !== undefined ? record.sold : row.sold;
      const quantity = parseForecastQuantity(raw);
      if (quantity === null) {
        invalidQuantity = true;
        return;
      }
      daily.set(dayKey, (daily.get(dayKey) || 0) + quantity);
    });

    const observations = Array.from(daily, ([date, value]) => ({ date, value }))
      .sort((a, b) => a.date.localeCompare(b.date));
    if (missingDate || invalidQuantity) {
      return {
        state: "invalid",
        reason: missingDate ? "Some IMS sold-quantity entries have no valid date." : "Some IMS entries have an invalid sold quantity.",
        observations,
        startDate: startKey,
        endDate: endKey,
      };
    }
    if (observations.length < 3) {
      return {
        state: "insufficient",
        reason: "At least three distinct dated days with IMS sold quantities are needed to estimate demand.",
        observations,
        startDate: startKey,
        endDate: endKey,
      };
    }

    const startTime = Date.parse(startKey + "T00:00:00Z");
    const xValues = observations.map((point) => (Date.parse(point.date + "T00:00:00Z") - startTime) / 86400000);
    const yValues = observations.map((point) => point.value);
    const n = observations.length;
    const meanX = xValues.reduce((sum, value) => sum + value, 0) / n;
    const meanY = yValues.reduce((sum, value) => sum + value, 0) / n;
    const sumXX = xValues.reduce((sum, value) => sum + (value - meanX) ** 2, 0);
    if (!sumXX) {
      return { state: "insufficient", reason: "IMS sold-quantity history does not span enough dates to estimate a trend.", observations, startDate: startKey, endDate: endKey };
    }

    const slope = xValues.reduce((sum, value, index) => sum + (value - meanX) * (yValues[index] - meanY), 0) / sumXX;
    const intercept = meanY - slope * meanX;
    const periodEndX = (Date.parse(endKey + "T00:00:00Z") - startTime) / 86400000;
    const predictedDays = Array.from({ length: 7 }, (_, index) => {
      const x = periodEndX + index + 1;
      return {
        date: addDays(endKey, index + 1),
        value: Math.max(0, intercept + slope * x),
        x,
      };
    });
    const total = predictedDays.reduce((sum, point) => sum + point.value, 0);
    const residualSumSquares = xValues.reduce((sum, value, index) => sum + (yValues[index] - (intercept + slope * value)) ** 2, 0);
    let margin = null;
    if (n >= 4) {
      const residualVariance = residualSumSquares / (n - 2);
      const tCritical95 = [null, null, null, null, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086, 2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042];
      const t95 = tCritical95[n] || 2.04;
      const horizon = predictedDays.length;
      const futureXSum = predictedDays.reduce((sum, point) => sum + point.x, 0);
      const varianceOfSum = residualVariance * (
        horizon + (horizon * horizon / n) + ((futureXSum - horizon * meanX) ** 2 / sumXX)
      );
      margin = t95 * Math.sqrt(varianceOfSum);
    }

    return {
      state: "ready",
      total: Math.round(total * 100) / 100,
      predictedToday: Math.max(0, intercept + slope * periodEndX),
      margin: margin === null ? null : Math.round(margin * 100) / 100,
      marginPercent: margin !== null && total > 0 ? Math.round((margin / total) * 100) : null,
      historyDays: n,
      startDate: observations[0].date,
      endDate: observations[observations.length - 1].date,
      windowStart: startKey,
      windowEnd: endKey,
      observations,
      predictedDays: predictedDays.map(({ date, value }) => ({ date, value: Math.round(value * 100) / 100 })),
      trend: slope,
    };
  }

  document.addEventListener("DOMContentLoaded", () => {
    if (root.classList.contains("auth-pending")) {
      const status = document.createElement("div");
      status.id = "apuyaAuthCheckStatus";
      status.className = "apuya-auth-check-status";
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
      status.setAttribute("aria-atomic", "true");
      status.innerHTML = '<span class="apuya-auth-check-spinner" aria-hidden="true"></span><span>Checking your access…</span>';
      document.body.appendChild(status);
    }

    const initialAvatar = document.querySelector(".sidebar-user .avatar");
    if (initialAvatar && mode === "supabase") setSidebarAvatarLoading(initialAvatar);

    // Signed-in user shown in the sidebar.
    ready.then(() => {
      if (!currentUser) return;

      const nameEl = document.querySelector(".user-name");
      const roleEl = document.querySelector(".user-role");
      const avatar = document.querySelector(".sidebar-user .avatar");

      if (nameEl) nameEl.textContent = currentUser.name;

      if (roleEl) {
        roleEl.textContent =
          ROLE_LABEL[currentUser.role] || currentUser.role;
      }

      if (avatar) {
        if (mode === "supabase" && currentUser.avatarResolved) {
          renderSidebarAvatar(
            avatar,
            currentUser.name,
            currentUser.avatarUrl,
            currentUser.avatarError,
            Boolean(currentUser.avatarUrl)
          );
        } else if (mode === "supabase") {
          void hydrateSidebarAvatar(avatar, currentUser.id, currentUser.name);
        } else {
          renderSidebarAvatar(avatar, currentUser.name, "");
        }
      }
    });

    // Offline demo notice on app pages.
    const toolbar = document.querySelector(".content .toolbar");

    if (mode === "local" && toolbar) {
      const note = document.createElement("div");
      note.className = "mode-note";
      note.textContent =
        "Offline demo mode: Supabase is not connected yet, so data is saved in this browser only. See SETUP-SUPABASE.md.";

      toolbar.parentNode.insertBefore(note, toolbar);
    }
  });

  return {
    mode: mode,
    client: sb,
    ims: {
      loadInventoryEntries: loadLiveInventoryEntries,
      subscribeInventoryEntries: subscribeLiveInventoryEntries,
      loadTankTransactions: loadLiveTankTransactions,
      forecastDemand: forecastLiveDemand,
    },
    inventory: make("inventory"),
    tanks: make("tanks"),
    trips: make("trips"),
    permissions: permissions,
    activity: activity,
    users: users,
    demandForecast: demandForecast,
    recommendations: recommendationActions,
    notificationReads: notificationReads,
    branchLocations: branchLocations,
    ROLES: ROLES,
    FEATURES: FEATURES,
    log: activity.log,
    auth: auth,

    get ready() {
      return ready;
    },

    get user() {
      return currentUser;
    },

  };
})();
