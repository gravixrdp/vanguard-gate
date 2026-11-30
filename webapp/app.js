let tg = window.Telegram?.WebApp;
const params = new URLSearchParams(window.location.search);

const state = {
  chatId: null,
  data: null,
  loading: false,
  demo: params.get("demo") === "1",
  busy: false,
};

const view = document.getElementById("view");
const loading = document.getElementById("loading");
const toast = document.getElementById("toast");
const refreshBtn = document.getElementById("refresh-btn");
const demoFlag = document.getElementById("demo-flag");
const footerChat = document.getElementById("footer-chat");

const TOGGLES = [
  { key: "ephemeralCards", title: "Ephemeral access cards", hint: "Deliver gate cards only to the member they concern." },
  { key: "directMessageFallback", title: "Private message fallback", hint: "Send the card in direct messages when ephemeral delivery is unavailable." },
  { key: "muteUntilVerified", title: "Mute until verified", hint: "New members cannot post until every gate is complete." },
  { key: "useJoinRequests", title: "Approval-first entry", hint: "Verify join requests before the member enters the group." },
  { key: "antiRaid", title: "Anti-raid protection", hint: "Detect join spikes and pause automatic approvals." },
  { key: "bypassAdmins", title: "Administrators bypass gates", hint: "Staff never pass through the access flow." },
];

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => {
    switch (char) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

function num(value) {
  return Number(value ?? 0).toLocaleString("en-US");
}

function percent(value) {
  return `${Math.round(Number(value ?? 0) * 100)}%`;
}

function dayLabel(day) {
  const [, month, date] = String(day).split("-");
  return `${Number(date)}/${Number(month)}`;
}

function authHeaders() {
  const headers = { "Content-Type": "application/json" };
  if (tg?.initData) headers["X-Telegram-Init-Data"] = tg.initData;
  return headers;
}

async function api(path, options = {}) {
  if (state.demo) return demoApi(path, options);
  const response = await fetch(path, {
    ...options,
    headers: { ...authHeaders(), ...(options.headers ?? {}) },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.ok === false) {
    const error = new Error(payload.error ?? `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return payload;
}

/* ------------------------------------------------------------------ demo */

function demoPayload() {
  const series = Array.from({ length: 14 }, (_, index) => {
    const date = new Date(Date.now() - (13 - index) * 86_400_000);
    return {
      day: date.toISOString().slice(0, 10),
      joins: 14 + Math.round(Math.sin(index / 2) * 6) + index,
      verified: 9 + Math.round(Math.cos(index / 3) * 4) + Math.round(index / 2),
      invites: 3 + (index % 4),
    };
  });
  return {
    ok: true,
    chat: { id: -1001234567890, title: "Vanguard Founders", username: "vanguard_founders" },
    settings: {
      gateMode: "combined",
      inviteRequirement: 2,
      inviteCreditDelayMinutes: 0,
      referralRetentionHours: 24,
      muteUntilVerified: true,
      useJoinRequests: false,
      autoApproveJoinRequests: true,
      ephemeralCards: true,
      directMessageFallback: true,
      onboardingText: null,
      verifiedText: null,
      challenge: "confirm",
      recheckMinutes: 60,
      bypassAdmins: true,
      bypassWhitelist: true,
      bypassLinkedChannel: false,
      antiRaid: true,
      raidJoinsPerWindow: 20,
      raidWindowSeconds: 60,
      minUserId: 0,
      strictInviteAudit: true,
      brandTitle: null,
      locale: "en",
    },
    stats: { total: 1284, pending: 63, verified: 1157, banned: 4, conversion: 0.901 },
    totals: { joins: 412, verified: 371, invites: 168, leaves: 29, declines: 12 },
    series,
    leaderboard: [
      { rank: 1, invites: 34 },
      { rank: 2, invites: 27 },
      { rank: 3, invites: 21 },
      { rank: 4, invites: 14 },
      { rank: 5, invites: 9 },
    ],
    channels: [
      { ref: "@vanguard_announcements", title: "Vanguard Announcements", active: true },
      { ref: "@vanguard_insider", title: "Vanguard Insider", active: true },
    ],
    consoleUrl: null,
  };
}

async function demoApi(path) {
  await new Promise((resolve) => setTimeout(resolve, 260));
  if (path.startsWith("/api/console/bootstrap")) return demoPayload();
  if (path.startsWith("/api/console/groups")) {
    return { ok: true, groups: [{ id: -1001234567890, title: "Vanguard Founders", username: "vanguard_founders" }] };
  }
  return { ok: true, settings: demoPayload().settings, removed: true, checked: 12, unlocked: 4 };
}

/* --------------------------------------------------------------- render */

function metric(label, value, foot, accent = false) {
  return `
    <div class="metric${accent ? " metric--accent" : ""}">
      <span class="metric__label">${esc(label)}</span>
      <span class="metric__value">${esc(value)}</span>
      <span class="metric__foot">${esc(foot)}</span>
    </div>`;
}

function chart(series) {
  if (!series.length) {
    return `<div class="card"><div class="chart__empty">No verification history yet.</div></div>`;
  }
  const max = Math.max(1, ...series.map((point) => Number(point.verified ?? 0)));
  const columns = series
    .map((point) => {
      const height = Math.max(4, Math.round((Number(point.verified ?? 0) / max) * 100));
      return `
        <div class="chart__col" title="${esc(point.day)} · ${esc(point.verified)} verified · ${esc(point.joins)} joins">
          <div class="chart__bar" style="height:${height}%"></div>
          <span class="chart__label">${esc(dayLabel(point.day))}</span>
        </div>`;
    })
    .join("");
  return `<div class="card"><div class="chart" role="img" aria-label="Verified members per day for the last ${series.length} days">${columns}</div></div>`;
}

function gateRows(channels) {
  if (!channels.length) {
    return `
      <div class="empty">
        <span class="empty__title">No gate channels yet</span>
        <span class="empty__body">Add a channel from the group with <strong>/addchannel @username</strong>. Members stay muted until they subscribe.</span>
      </div>`;
  }
  return `
    <div class="card card--flush">
      <div class="rows">
        ${channels
          .map(
            (channel) => `
          <div class="row">
            <span class="dot${channel.active ? "" : " dot--off"}" aria-hidden="true"></span>
            <div class="row__body">
              <span class="row__title">${esc(channel.title)}</span>
              <span class="row__meta">${esc(channel.ref)}</span>
            </div>
            <button class="ghost-btn" type="button" data-remove="${esc(channel.ref)}">Remove</button>
          </div>`,
          )
          .join("")}
      </div>
    </div>`;
}

function toggles(settings) {
  return `
    <div class="card card--flush">
      ${TOGGLES.map(
        (item) => `
        <div class="toggle-row">
          <div class="toggle-row__text">
            <span class="toggle-row__title">${esc(item.title)}</span>
            <span class="toggle-row__hint">${esc(item.hint)}</span>
          </div>
          <button class="switch" type="button" role="switch"
            aria-checked="${settings[item.key] ? "true" : "false"}"
            aria-label="${esc(item.title)}"
            data-toggle="${esc(item.key)}">
            <span class="switch__thumb"></span>
          </button>
        </div>`,
      ).join("")}
    </div>`;
}

function leaderboard(entries) {
  if (!entries.length) {
    return `
      <div class="empty">
        <span class="empty__title">No referrals recorded</span>
        <span class="empty__body">Share your invite link from the group card to start earning referral credit.</span>
      </div>`;
  }
  const max = Math.max(1, ...entries.map((entry) => entry.invites));
  return `
    <div class="card card--flush">
      <div class="rank">
        ${entries
          .map(
            (entry) => `
          <div class="rank__item">
            <span class="rank__index">${String(entry.rank).padStart(2, "0")}</span>
            <span class="rank__bar"><span class="rank__fill" style="width:${Math.round((entry.invites / max) * 100)}%"></span></span>
            <span class="rank__value">${num(entry.invites)}</span>
          </div>`,
          )
          .join("")}
      </div>
    </div>`;
}

function screen(data) {
  const modeLabel = {
    channels: "Channel subscription",
    invites: "Invite referrals",
    combined: "Channels + invites",
    none: "Open access",
  }[data.settings.gateMode] ?? data.settings.gateMode;

  const verified = data.stats.verified;
  return `
    <section class="section">
      <div class="section__head">
        <span class="section__title">Community</span>
        <span class="chip chip--ok">${esc(modeLabel)}</span>
      </div>
      <div class="card">
        <div class="row" style="padding:0">
          <div class="row__body">
            <span class="row__title" style="font-size:17px">${esc(data.chat.title)}</span>
            <span class="row__meta">${data.chat.username ? esc(`@${data.chat.username}`) : "private community"}</span>
          </div>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="section__head">
        <span class="section__title">Overview</span>
        <span class="section__hint">Last 30 days</span>
      </div>
      <div class="metrics">
        ${metric("Members", num(data.stats.total), `${num(data.stats.pending)} awaiting`)}
        ${metric("Verified", num(verified), percent(data.stats.conversion))}
        ${metric("Invites", num(data.totals.invites), "confirmed", true)}
      </div>
    </section>

    <section class="section">
      <div class="section__head">
        <span class="section__title">Verifications</span>
        <span class="section__hint">14 days</span>
      </div>
      ${chart(data.series)}
    </section>

    <section class="section">
      <div class="section__head">
        <span class="section__title">Gate channels</span>
        <span class="section__hint">${data.channels.length} configured</span>
      </div>
      ${gateRows(data.channels)}
    </section>

    <section class="section">
      <div class="section__head">
        <span class="section__title">Access policy</span>
        <span class="section__hint">Applies to new joins</span>
      </div>
      ${toggles(data.settings)}
    </section>

    <section class="section">
      <div class="section__head">
        <span class="section__title">Top inviters</span>
        <span class="section__hint">Active referrals</span>
      </div>
      ${leaderboard(data.leaderboard)}
    </section>

    <section class="section">
      <button class="primary-btn" type="button" id="sync-btn">Re-check pending members</button>
    </section>`;
}

function errorScreen(message) {
  return `
    <div class="error">
      <span class="error__title">Console unavailable</span>
      <span class="error__body">${esc(message)}</span>
      <button class="primary-btn" type="button" id="retry-btn">Retry</button>
    </div>`;
}

function pickerScreen(groups) {
  if (!groups.length) {
    return `
      <div class="empty">
        <span class="empty__title">No communities found</span>
        <span class="empty__body">Add Vanguard to a group, grant administrator rights, then open the console again.</span>
      </div>`;
  }
  return `
    <section class="section">
      <div class="section__head">
        <span class="section__title">Select community</span>
      </div>
      <div class="picker">
        ${groups
          .map(
            (group) => `
          <button class="picker__item" type="button" data-chat="${esc(group.id)}">
            <span>${esc(group.title ?? group.id)}</span>
            <span class="picker__arrow">&#8594;</span>
          </button>`,
          )
          .join("")}
      </div>
    </section>`;
}

function showToast(message, isError = false) {
  toast.textContent = message;
  toast.classList.toggle("is-error", isError);
  toast.classList.add("is-visible");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.remove("is-visible"), 2600);
}

/* ------------------------------------------------------------- behaviours */

async function bootstrap(chatId) {
  state.chatId = chatId;
  if (!state.demo && tg?.initData) {
    // nothing to prepare; initData travels with each request
  }
  setLoading(true);
  try {
    const data = await api(`/api/console/bootstrap?chat_id=${encodeURIComponent(chatId)}`);
    state.data = data;
    view.innerHTML = screen(data);
    footerChat.textContent = data.chat.title;
    document.title = `${data.chat.title} · Vanguard`;
  } catch (error) {
    view.innerHTML = errorScreen(
      error.status === 401
        ? "Open this console from inside Telegram so your session can be verified."
        : error.message || "Unexpected error.",
    );
    wireRetry();
  } finally {
    setLoading(false);
  }
}

function setLoading(isLoading) {
  state.loading = isLoading;
  loading.style.display = isLoading && !state.data ? "" : "none";
  refreshBtn.classList.toggle("is-busy", isLoading);
}

function wireRetry() {
  document.getElementById("retry-btn")?.addEventListener("click", () => {
    if (state.chatId) void bootstrap(state.chatId);
    else void start();
  });
}

async function start() {
  const queryChat = Number(params.get("chat_id"));
  const startParam = tg?.initDataUnsafe?.start_param ?? "";
  const paramChat = Number(String(startParam).replace(/^chat_/, ""));

  if (Number.isFinite(queryChat) && queryChat !== 0) return bootstrap(queryChat);
  if (Number.isFinite(paramChat) && paramChat !== 0) return bootstrap(paramChat);

  setLoading(true);
  try {
    const response = await api("/api/console/groups");
    const groups = response.groups ?? [];
    if (groups.length === 1) return bootstrap(groups[0].id);
    view.innerHTML = pickerScreen(groups);
    wirePicker();
  } catch (error) {
    view.innerHTML = errorScreen(error.message || "Unexpected error.");
    wireRetry();
  } finally {
    setLoading(false);
  }
}

function wirePicker() {
  view.querySelectorAll("[data-chat]").forEach((button) => {
    button.addEventListener("click", () => {
      const chatId = Number(button.getAttribute("data-chat"));
      if (Number.isFinite(chatId)) void bootstrap(chatId).then(wireScreen);
    });
  });
}

function wireScreen() {
  view.querySelectorAll("[data-toggle]").forEach((button) => {
    button.addEventListener("click", async () => {
      const key = button.getAttribute("data-toggle");
      const next = button.getAttribute("aria-checked") !== "true";
      button.setAttribute("aria-checked", String(next));
      button.disabled = true;
      try {
        const response = await api("/api/console/settings", {
          method: "POST",
          body: JSON.stringify({ chat_id: state.chatId, patch: { [key]: next } }),
        });
        if (state.data) state.data.settings = response.settings;
        showToast("Policy updated");
      } catch (error) {
        button.setAttribute("aria-checked", String(!next));
        showToast(error.message || "Update failed", true);
      } finally {
        button.disabled = false;
      }
    });
  });

  view.querySelectorAll("[data-remove]").forEach((button) => {
    button.addEventListener("click", async () => {
      const ref = button.getAttribute("data-remove");
      const confirmed = window.confirm(`Remove ${ref} from the gate?`);
      if (!confirmed) return;
      button.disabled = true;
      try {
        await api("/api/console/gates/remove", {
          method: "POST",
          body: JSON.stringify({ chat_id: state.chatId, ref }),
        });
        showToast("Channel removed");
        if (state.chatId) await bootstrap(state.chatId).then(wireScreen);
      } catch (error) {
        button.disabled = false;
        showToast(error.message || "Removal failed", true);
      }
    });
  });

  document.getElementById("sync-btn")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = "Checking…";
    try {
      const result = await api("/api/console/sync", {
        method: "POST",
        body: JSON.stringify({ chat_id: state.chatId }),
      });
      showToast(`Checked ${result.checked ?? 0} · unlocked ${result.unlocked ?? 0}`);
    } catch (error) {
      showToast(error.message || "Sync failed", true);
    } finally {
      button.disabled = false;
      button.textContent = "Re-check pending members";
    }
  });
}

refreshBtn.addEventListener("click", () => {
  if (state.chatId) void bootstrap(state.chatId).then(wireScreen);
  else void start();
});

function initTelegram() {
  if (!tg) return;
  tg.ready();
  tg.expand();
  try {
    tg.setHeaderColor?.("#0a0c0f");
    tg.setBackgroundColor?.("#0a0c0f");
  } catch {
    /* older clients */
  }
}

function waitForTelegramSdk(timeoutMs = 1500) {
  if (window.Telegram?.WebApp) return Promise.resolve(window.Telegram.WebApp);
  return new Promise((resolve) => {
    const started = Date.now();
    const timer = window.setInterval(() => {
      const sdk = window.Telegram?.WebApp;
      if (sdk || Date.now() - started >= timeoutMs) {
        window.clearInterval(timer);
        resolve(sdk);
      }
    }, 40);
  });
}

async function boot() {
  tg = (await waitForTelegramSdk()) ?? tg;
  demoFlag.hidden = !state.demo;
  initTelegram();
  await start();
  wireScreen();
}

void boot();
