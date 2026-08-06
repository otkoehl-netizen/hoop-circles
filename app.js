/* ---------------------------------------------------------------
   HOOP CIRCLES — v2
   Real Chicago Park District basketball courts across the North
   Side (Lakeview, Lincoln Park, North Center, Rogers Park, Wicker
   Park, Lincoln Square/Albany Park, Uptown). Parks are shown as a
   grid of cards; each links out to Google Maps for real directions
   rather than embedding a map on the main screen.

   Run/roster/chat data is real and shared — stored in Supabase and
   synced live to every visitor via Realtime. There's no login, so
   anyone can claim a spot or start a run under whatever name they
   picked on this device.

   Each park can host up to MAX_CONCURRENT_RUNS runs at once; once
   a run's time window passes, its slot frees up automatically.
   ---------------------------------------------------------------- */

const SUPABASE_URL = "https://detcbmbrzncfhmwoaoam.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_MHTpKfX5RUWEoDXzn9aa4g_tPgMDS6O";
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const MAX_CONCURRENT_RUNS = 2;

const PARKS = [
  { id: "gill",           name: "Gill Park",          neighborhood: "Lakeview",      address: "825 W Sheridan Rd",     lat: 41.9523267, lon: -87.6506057 },
  { id: "south-lakeview", name: "South Lakeview Park", neighborhood: "Lakeview",      address: "1300 W Wolfram St",     lat: 41.9335010, lon: -87.6615620 },
  { id: "clover",         name: "Clover Park",         neighborhood: "Lincoln Park",  address: "2210 N Southport Ave",  lat: 41.9218350, lon: -87.6633145 },
  { id: "trebes",         name: "Trebes Park",         neighborhood: "Lincoln Park",  address: "2250 N Clifton Ave",    lat: 41.9228387, lon: -87.6577659 },
  { id: "wrightwood",     name: "Wrightwood Park",     neighborhood: "Lincoln Park",  address: "2534 N Greenview Ave",  lat: 41.9282118, lon: -87.6667515 },
  { id: "lincoln-park-w", name: "Lincoln Park West",   neighborhood: "Lincoln Park",  address: "2045 N Lincoln Park W", lat: 41.9196793, lon: -87.6358717 },
  { id: "hamlin",         name: "Hamlin Park",         neighborhood: "North Center",  address: "3035 N Hoyne Ave",      lat: 41.9373154, lon: -87.6798935 },
  { id: "rogers-park",    name: "Rogers Park",         neighborhood: "Rogers Park",   address: "7345 N Washtenaw Ave",  lat: 42.0150835, lon: -87.6961314 },
  { id: "wicker-park",    name: "Wicker Park",         neighborhood: "Wicker Park",   address: "1425 N Damen Ave",      lat: 41.9080368, lon: -87.6767399 },
  { id: "gross-park",     name: "Gross Park",          neighborhood: "Lincoln Square", address: "2708 W Lawrence Ave",  lat: 41.9686871, lon: -87.6966682 },
  { id: "clarendon-park", name: "Clarendon Park",      neighborhood: "Uptown",        address: "4501 N Clarendon Ave",  lat: 41.9637295, lon: -87.6493057 },
];

/* ---------------------------------------------------------------
   Player identity (per-device, not an account — just a display name)
   ---------------------------------------------------------------- */

const PLAYER_NAME_KEY = "hoopCircles.playerName";
let CURRENT_USER = localStorage.getItem(PLAYER_NAME_KEY) || null;

const nameOverlay = document.getElementById("nameOverlay");
const nameForm = document.getElementById("nameForm");
const playerNameInput = document.getElementById("playerNameInput");

nameForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = playerNameInput.value.trim().slice(0, 24);
  if (!name) return;
  CURRENT_USER = name;
  localStorage.setItem(PLAYER_NAME_KEY, name);
  nameOverlay.classList.add("hidden");
  renderGrid();
  if (currentOpenParkId) openParkPanel(currentOpenParkId);
});

/* ---------------------------------------------------------------
   Shared state (Supabase-backed)
   ---------------------------------------------------------------- */

// { [parkId]: [ { id, time, maxPlayers, players, messages } ] }
let state = { runs: {} };
let currentOpenParkId = null;
const myCreatedRunIds = new Set();

function rowToRun(row) {
  return {
    id: row.id,
    time: row.time,
    maxPlayers: row.max_players,
    players: row.players || [],
    messages: row.messages || [],
  };
}

async function fetchAllRuns() {
  const { data, error } = await sb.from("runs").select("*");
  if (error) {
    console.error("Could not load runs:", error);
    return;
  }
  const runs = {};
  data.forEach((row) => {
    if (!runs[row.park_id]) runs[row.park_id] = [];
    runs[row.park_id].push(rowToRun(row));
  });
  state.runs = runs;
  renderGrid();
  if (currentOpenParkId) reopenPanelPreservingChatDraft(currentOpenParkId);
}

// Re-rendering the panel (from a poll or realtime update) would otherwise
// wipe out a chat message someone's mid-typing — save and restore it.
function reopenPanelPreservingChatDraft(parkId) {
  const active = document.activeElement;
  const wasChatInput = active && active.classList && active.classList.contains("chat-input");
  const draftRunId = wasChatInput ? active.closest("[data-chat-form]").dataset.chatForm : null;
  const draftValue = wasChatInput ? active.value : "";

  openParkPanel(parkId);

  if (draftRunId) {
    const restored = panelContent.querySelector(`[data-chat-form="${draftRunId}"] .chat-input`);
    if (restored) {
      restored.value = draftValue;
      restored.focus();
      restored.setSelectionRange(draftValue.length, draftValue.length);
    }
  }
}

function upsertLocalRun(parkId, run) {
  if (!state.runs[parkId]) state.runs[parkId] = [];
  const idx = state.runs[parkId].findIndex((r) => r.id === run.id);
  if (idx >= 0) state.runs[parkId][idx] = run;
  else state.runs[parkId].push(run);
}

function removeLocalRun(parkId, runId) {
  if (!state.runs[parkId]) return;
  state.runs[parkId] = state.runs[parkId].filter((r) => r.id !== runId);
}

function handleRealtimeChange(payload) {
  if (payload.eventType === "DELETE") {
    const oldRow = payload.old;
    if (oldRow && oldRow.park_id) removeLocalRun(oldRow.park_id, oldRow.id);
  } else {
    const row = payload.new;
    const run = rowToRun(row);
    upsertLocalRun(row.park_id, run);

    if (payload.eventType === "INSERT" && !myCreatedRunIds.has(row.id)) {
      const park = getPark(row.park_id);
      if (park) fireNotification("HOOP CIRCLES", `GET TO ${park.name.toUpperCase()} — RUNS ARE GOING`, park);
    }
  }

  renderGrid();
  if (currentOpenParkId) reopenPanelPreservingChatDraft(currentOpenParkId);
}

sb.channel("runs-changes")
  .on("postgres_changes", { event: "*", schema: "public", table: "runs" }, handleRealtimeChange)
  .subscribe();

// Realtime push is a nice-to-have, not something to depend on — this
// periodic re-check is what actually guarantees everyone stays in sync,
// live push or not.
setInterval(fetchAllRuns, 5000);

/* ---------------------------------------------------------------
   Helpers
   ---------------------------------------------------------------- */

function getPark(id) {
  return PARKS.find((p) => p.id === id);
}

function getActiveRuns(parkId) {
  const runs = state.runs[parkId] || [];
  const now = Date.now();
  return runs
    .filter((r) => now < new Date(r.time).getTime() + 3 * 60 * 60 * 1000) // frees up ~3hrs after start
    .sort((a, b) => new Date(a.time) - new Date(b.time));
}

function runStatus(run) {
  if (!run) return "empty";
  const ratio = run.players.length / run.maxPlayers;
  if (run.players.length >= run.maxPlayers) return "full";
  if (ratio >= 0.5) return "filling";
  return "open";
}

function formatTime(iso) {
  const d = new Date(iso);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isTomorrow = d.toDateString() === tomorrow.toDateString();

  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (isToday) return `Today · ${time}`;
  if (isTomorrow) return `Tomorrow · ${time}`;
  return `${d.toLocaleDateString([], { month: "short", day: "numeric" })} · ${time}`;
}

/* ---------------------------------------------------------------
   Park grid
   ---------------------------------------------------------------- */

const RING_RADIUS = 32;
const RING_CIRC = 2 * Math.PI * RING_RADIUS;

function googleMapsUrl(park) {
  const query = `${park.name}, ${park.address}, Chicago, IL`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

function cardInnerHtml(park) {
  const runs = getActiveRuns(park.id);
  const nextRun = runs[0] || null;
  const status = runStatus(nextRun);
  const count = nextRun ? nextRun.players.length : 0;
  const max = nextRun ? nextRun.maxPlayers : 10;
  const ratio = nextRun ? count / max : 0;
  const offset = RING_CIRC - ratio * RING_CIRC;

  return `
    <div class="ring-wrap status-${status}">
      <svg viewBox="0 0 76 76">
        <circle class="ring-track" cx="38" cy="38" r="${RING_RADIUS}"></circle>
        <circle class="ring-progress" cx="38" cy="38" r="${RING_RADIUS}"
          stroke-dasharray="${RING_CIRC}" stroke-dashoffset="${status === "empty" ? RING_CIRC : offset}">
        </circle>
      </svg>
      <div class="ring-center">
        ${
          status === "empty"
            ? `<span class="ring-count">+</span>`
            : `<span class="ring-count">${count}</span><span class="ring-max">of ${max}</span>`
        }
      </div>
      ${runs.length > 1 ? `<span class="ring-multi-badge">${runs.length}</span>` : ""}
    </div>
    <span class="marker-label">${park.name}</span>
    <span class="marker-area">${park.neighborhood}</span>
  `;
}

const parkGrid = document.getElementById("parkGrid");

function renderGrid() {
  parkGrid.innerHTML = "";
  PARKS.forEach((park) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "court-marker";
    card.innerHTML = cardInnerHtml(park);
    card.addEventListener("click", () => openParkPanel(park.id));
    parkGrid.appendChild(card);
  });
}

/* ---------------------------------------------------------------
   Park detail panel
   ---------------------------------------------------------------- */

const panelOverlay = document.getElementById("panelOverlay");
const panelContent = document.getElementById("panelContent");

function openParkPanel(parkId) {
  currentOpenParkId = parkId;
  const park = getPark(parkId);
  const runs = getActiveRuns(parkId);
  const hasRoom = runs.length < MAX_CONCURRENT_RUNS;

  let html = `
    <div class="court-head">
      <h2 class="court-name">${park.name}</h2>
      <span class="court-area">${park.address} · ${park.neighborhood}</span>
      <br/>
      <a class="map-link" href="${googleMapsUrl(park)}" target="_blank" rel="noopener">📍 Open in Google Maps</a>
    </div>
  `;

  if (runs.length === 0) {
    html += `
      <div class="no-run-msg">
        <span class="big-ball">🏀</span>
        No run scheduled here yet.<br/>Be the first to call one.
      </div>
    `;
  } else {
    runs.forEach((run) => {
      html += renderRunCard(park, run);
    });
  }

  html += `<button class="btn btn-secondary btn-block" id="scheduleHereBtn"${hasRoom ? "" : " disabled"}>+ SCHEDULE A RUN HERE</button>`;
  if (!hasRoom) {
    html += `<div class="player-count-text" style="text-align:center;margin-top:8px;">This park already has ${MAX_CONCURRENT_RUNS} runs going — check back after one wraps.</div>`;
  }

  panelContent.innerHTML = html;
  panelContent.querySelectorAll("[data-claim]").forEach((btn) => {
    btn.addEventListener("click", () => claimSpot(parkId, btn.dataset.claim));
  });
  panelContent.querySelectorAll("[data-leave]").forEach((btn) => {
    btn.addEventListener("click", () => leaveRun(parkId, btn.dataset.leave));
  });
  panelContent.querySelectorAll("[data-chat-form]").forEach((form) => {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const input = form.querySelector(".chat-input");
      const text = input.value.trim();
      if (!text) return;
      input.value = "";
      postMessage(parkId, form.dataset.chatForm, text);
    });
  });
  if (hasRoom) {
    document.getElementById("scheduleHereBtn").addEventListener("click", () => {
      closeOverlay("panelOverlay");
      openCreateRunForm(parkId);
    });
  }

  panelOverlay.classList.remove("hidden");
}

function renderRunCard(park, run) {
  const status = runStatus(run);
  const ratio = Math.min(1, run.players.length / run.maxPlayers);
  const youIn = run.players.includes(CURRENT_USER);
  const openSlots = run.maxPlayers - run.players.length;

  const badgeClass = status === "full" ? "badge-full" : status === "filling" ? "badge-filling" : "badge-open";
  const badgeText = status === "full" ? "FULL" : status === "filling" ? "FILLING UP" : "OPEN RUN";

  const chips = run.players
    .map((p) => `<span class="chip ${p === CURRENT_USER ? "chip-you" : ""}">${p === CURRENT_USER ? "★ You" : escapeHtml(p)}</span>`)
    .join("");
  const openChips = Array.from({ length: Math.max(0, openSlots) })
    .map(() => `<span class="chip chip-slot-open">Open</span>`)
    .join("");

  let actionBtn;
  if (youIn) {
    actionBtn = `<button class="btn btn-secondary btn-block" data-leave="${run.id}">LEAVE RUN</button>`;
  } else if (status === "full") {
    actionBtn = `<button class="btn btn-secondary btn-block" disabled>RUN IS FULL</button>`;
  } else {
    actionBtn = `<button class="btn btn-primary btn-block" data-claim="${run.id}">CLAIM A SPOT</button>`;
  }

  return `
    <div class="run-card">
      <div class="run-card-top">
        <span class="run-time">${formatTime(run.time)}</span>
        <span class="run-status-badge ${badgeClass}">${badgeText}</span>
      </div>
      <div class="progress-bar-track">
        <div class="progress-bar-fill" style="width:${ratio * 100}%"></div>
      </div>
      <div class="player-count-text">${run.players.length} of ${run.maxPlayers} players committed${openSlots > 0 ? ` · ${openSlots} spot${openSlots === 1 ? "" : "s"} open` : ""}</div>
      <div class="player-chips">${chips}${openChips}</div>
      ${actionBtn}
      ${renderChat(run)}
    </div>
  `;
}

function renderChat(run) {
  const messages = run.messages || [];
  const messageList = messages.length
    ? messages
        .map(
          (m) => `
        <div class="chat-msg${m.author === CURRENT_USER ? " chat-msg-you" : ""}">
          <span class="chat-msg-author">${m.author === CURRENT_USER ? "You" : escapeHtml(m.author)}</span>
          <span class="chat-msg-text">${escapeHtml(m.text)}</span>
        </div>`
        )
        .join("")
    : `<div class="chat-empty">No messages yet — say what's up.</div>`;

  return `
    <div class="chat-section">
      <div class="chat-header">💬 Run chat</div>
      <div class="chat-messages">${messageList}</div>
      <form class="chat-input-row" data-chat-form="${run.id}">
        <input type="text" class="chat-input" placeholder="Message the run..." maxlength="200" autocomplete="off" />
        <button type="submit" class="chat-send-btn">Send</button>
      </form>
    </div>
  `;
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

async function claimSpot(parkId, runId) {
  const run = (state.runs[parkId] || []).find((r) => r.id === runId);
  if (!run) return;
  if (run.players.includes(CURRENT_USER)) return;
  if (run.players.length >= run.maxPlayers) return;

  const newPlayers = [...run.players, CURRENT_USER];
  const { error } = await sb.from("runs").update({ players: newPlayers }).eq("id", runId);
  if (error) {
    alert("Couldn't claim that spot — try again.");
    console.error(error);
    return;
  }
  run.players = newPlayers;
  renderGrid();
  openParkPanel(parkId);
}

async function leaveRun(parkId, runId) {
  const run = (state.runs[parkId] || []).find((r) => r.id === runId);
  if (!run) return;

  const newPlayers = run.players.filter((p) => p !== CURRENT_USER);
  const { error } = await sb.from("runs").update({ players: newPlayers }).eq("id", runId);
  if (error) {
    alert("Couldn't leave that run — try again.");
    console.error(error);
    return;
  }
  run.players = newPlayers;
  renderGrid();
  openParkPanel(parkId);
}

async function postMessage(parkId, runId, text) {
  const run = (state.runs[parkId] || []).find((r) => r.id === runId);
  if (!run) return;

  const newMessages = [...(run.messages || []), { author: CURRENT_USER, text, time: new Date().toISOString() }];
  const { error } = await sb.from("runs").update({ messages: newMessages }).eq("id", runId);
  if (error) {
    alert("Couldn't send that — try again.");
    console.error(error);
    return;
  }
  run.messages = newMessages;
  openParkPanel(parkId);
}

/* ---------------------------------------------------------------
   Create run form
   ---------------------------------------------------------------- */

const formOverlay = document.getElementById("formOverlay");
const createRunForm = document.getElementById("createRunForm");
const courtSelect = document.getElementById("courtSelect");
const runDateInput = document.getElementById("runDate");
const runTimeInput = document.getElementById("runTime");
const maxPlayersInput = document.getElementById("maxPlayers");
const submitRunBtn = createRunForm.querySelector("button[type=submit]");

function populateCourtSelect(preselectId) {
  const available = PARKS.filter((p) => getActiveRuns(p.id).length < MAX_CONCURRENT_RUNS || p.id === preselectId);

  if (available.length === 0) {
    courtSelect.innerHTML = `<option value="">No open parks right now</option>`;
    courtSelect.disabled = true;
    submitRunBtn.disabled = true;
    return;
  }

  courtSelect.disabled = false;
  submitRunBtn.disabled = false;
  courtSelect.innerHTML = available
    .map((p) => `<option value="${p.id}">${p.name} — ${p.neighborhood}</option>`)
    .join("");
}

function openCreateRunForm(preselectParkId) {
  populateCourtSelect(preselectParkId);
  if (preselectParkId) courtSelect.value = preselectParkId;

  const now = new Date();
  runDateInput.value = now.toISOString().slice(0, 10);
  const roundedHour = new Date(now.getTime() + 60 * 60 * 1000);
  runTimeInput.value = `${String(roundedHour.getHours()).padStart(2, "0")}:00`;
  maxPlayersInput.value = 10;

  formOverlay.classList.remove("hidden");
}

createRunForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const parkId = courtSelect.value;
  if (!parkId) return;
  const dateStr = runDateInput.value;
  const timeStr = runTimeInput.value;
  const maxPlayers = Math.max(2, Math.min(15, parseInt(maxPlayersInput.value, 10) || 10));
  const isoTime = new Date(`${dateStr}T${timeStr}`).toISOString();

  submitRunBtn.disabled = true;
  const { data, error } = await sb
    .from("runs")
    .insert({ park_id: parkId, time: isoTime, max_players: maxPlayers, players: [CURRENT_USER], messages: [] })
    .select()
    .single();
  submitRunBtn.disabled = false;

  if (error) {
    alert("Couldn't schedule that run — try again.");
    console.error(error);
    return;
  }

  myCreatedRunIds.add(data.id);
  upsertLocalRun(parkId, rowToRun(data));
  renderGrid();
  closeOverlay("formOverlay");
  openParkPanel(parkId);
});

document.getElementById("newRunBtn").addEventListener("click", () => openCreateRunForm());

/* ---------------------------------------------------------------
   Overlay controls
   ---------------------------------------------------------------- */

function closeOverlay(id) {
  document.getElementById(id).classList.add("hidden");
  if (id === "panelOverlay") currentOpenParkId = null;
}

document.querySelectorAll("[data-close]").forEach((btn) => {
  btn.addEventListener("click", () => closeOverlay(btn.dataset.close));
});

[panelOverlay, formOverlay].forEach((overlay) => {
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) overlay.classList.add("hidden");
  });
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeOverlay("panelOverlay");
    closeOverlay("formOverlay");
  }
});

/* ---------------------------------------------------------------
   Run alerts (browser notifications)

   Fires a real notification whenever a genuinely new run is inserted
   by anyone (see handleRealtimeChange above) — no simulation needed
   now that the data is actually shared.
   ---------------------------------------------------------------- */

const NOTIF_KEY = "hoopCircles.notifs.v1";

function loadNotifPrefs() {
  try {
    const raw = localStorage.getItem(NOTIF_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    console.warn("Could not read notification prefs.", e);
  }
  return { enabled: false, promptSeen: false };
}

function saveNotifPrefs() {
  localStorage.setItem(NOTIF_KEY, JSON.stringify(notifPrefs));
}

let notifPrefs = loadNotifPrefs();

const notifBanner = document.getElementById("notifBanner");
const notifBellBtn = document.getElementById("notifBellBtn");
const notifSupported = "Notification" in window;

function notifIsOn() {
  return notifSupported && notifPrefs.enabled && Notification.permission === "granted";
}

function updateBellIcon() {
  const on = notifIsOn();
  notifBellBtn.textContent = on ? "🔔" : "🔕";
  notifBellBtn.classList.toggle("active", on);
}

function showNotifBanner() {
  notifBanner.classList.remove("hidden");
}

function hideNotifBanner() {
  notifBanner.classList.add("hidden");
}

function fireNotification(title, body, park) {
  if (!notifIsOn()) return;
  const n = new Notification(title, { body });
  if (park) {
    n.onclick = () => {
      window.focus();
      openParkPanel(park.id);
      n.close();
    };
  }
}

function enableNotifications() {
  if (!notifSupported) {
    hideNotifBanner();
    return;
  }
  Notification.requestPermission().then((permission) => {
    notifPrefs.enabled = permission === "granted";
    notifPrefs.promptSeen = true;
    saveNotifPrefs();
    updateBellIcon();
    hideNotifBanner();
    if (permission === "granted") {
      fireNotification("HOOP CIRCLES", "You're locked in — we'll ping you when a run goes live.");
    }
  });
}

document.getElementById("notifEnableBtn").addEventListener("click", enableNotifications);
document.getElementById("notifDismissBtn").addEventListener("click", () => {
  notifPrefs.promptSeen = true;
  saveNotifPrefs();
  hideNotifBanner();
});

notifBellBtn.addEventListener("click", () => {
  if (notifIsOn()) {
    notifPrefs.enabled = false;
    saveNotifPrefs();
    updateBellIcon();
  } else if (notifSupported && Notification.permission === "denied") {
    alert("Notifications are blocked for this site in your browser settings — re-enable them there to turn alerts back on.");
  } else {
    showNotifBanner();
  }
});

/* ---------------------------------------------------------------
   Init
   ---------------------------------------------------------------- */

fetchAllRuns();

if (!CURRENT_USER) {
  nameOverlay.classList.remove("hidden");
} else {
  playerNameInput.value = CURRENT_USER;
}

if (!notifSupported) {
  notifBellBtn.style.display = "none";
} else {
  if (Notification.permission === "denied") {
    notifPrefs.enabled = false;
    notifPrefs.promptSeen = true;
    saveNotifPrefs();
  }
  updateBellIcon();
  if (!notifIsOn() && !notifPrefs.promptSeen && Notification.permission === "default") {
    setTimeout(showNotifBanner, 1200);
  }
}
