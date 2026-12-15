// BananaGuard web app: live view over /ws/live, scan history and findings map from the REST API.
(() => {
  const $ = (id) => document.getElementById(id);
  const SEVERITIES = ["None", "Low", "Moderate", "High", "Severe"];
  const SEV_COLOR = { None: "#3f8a4b", Low: "#d9b21f", Moderate: "#e8892c", High: "#d9532c", Severe: "#9e1f2a" };
  const sevColor = (s) => SEV_COLOR[s] || "#9aa092";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtTime = (t) => new Date(t * 1000).toLocaleString();
  const fmtPct = (p) => (p == null ? "–" : p.toFixed(p < 10 ? 1 : 0) + "%");
  const snapUrl = (n) => "/snapshots/" + encodeURIComponent(n);

  async function api(path, opts = {}) {
    const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts });
    const body = await r.json().catch(() => ({}));
    if (r.status === 401 && !path.startsWith("/auth/")) showLogin("Your sign-in ended. Sign in again.");
    if (!r.ok) throw new Error(body.detail || "HTTP " + r.status);
    return body;
  }

  // ---------- sign-in (session cookie set by /auth/login) ----------
  let me = null, authOn = true;
  const ROLES = ["viewer", "farmer", "operator", "admin", "superadmin"];
  const LEVEL = { viewer: 0, farmer: 0, operator: 1, admin: 2, superadmin: 3 };
  const role = () => (me ? me.role : "viewer");
  const isOperator = () => LEVEL[role()] >= 1;
  // admins manage viewer/farmer/operator accounts; superadmins manage every account
  const assignable = () => ROLES.filter((r) => role() === "superadmin" || (role() === "admin" && LEVEL[r] < 2));

  function setUser(user, auth) {
    me = user; authOn = auth !== false;
    document.body.classList.toggle("watch-only", (LEVEL[user.role] ?? 0) < 1);
    document.body.classList.toggle("is-admin", (LEVEL[user.role] ?? 0) >= 2);
    $("userName").textContent = user.username;
    $("userRole").textContent = user.role;
    $("userMenu").hidden = !authOn;
  }

  function showLogin(msg) {
    if (!$("login").hidden) return;
    me = null;
    if (ws) { ws.onclose = null; ws.close(); ws = null; }
    $("userMenu").hidden = true;
    $("login").hidden = false;
    $("lError").textContent = msg || "";
    $("lPass").value = "";
    setTimeout(() => ($("lUser").value ? $("lPass") : $("lUser")).focus(), 50);
  }

  $("loginForm").onsubmit = async (e) => {
    e.preventDefault();
    $("lSubmit").disabled = true;
    $("lError").textContent = "";
    try {
      const r = await api("/auth/login", { method: "POST", body: JSON.stringify({ username: $("lUser").value.trim(), password: $("lPass").value }) });
      setUser(r.user, r.auth);
      $("login").hidden = true;
      $("lPass").value = "";
      connect();
    } catch (err) {
      $("lError").textContent = err.message;
      $("lPass").select();
    } finally { $("lSubmit").disabled = false; }
  };

  async function boot() {
    try {
      const r = await api("/auth/me");
      setUser(r.user, r.auth);
      connect();
    } catch (e) {
      showLogin(/sign in/i.test(e.message) ? "" : e.message);
    }
  }

  // user menu
  $("userBtn").onclick = (e) => {
    e.stopPropagation();
    const open = $("userDrop").hidden;
    $("userDrop").hidden = !open;
    $("userBtn").setAttribute("aria-expanded", open);
  };
  document.addEventListener("click", () => { $("userDrop").hidden = true; $("userBtn").setAttribute("aria-expanded", false); });
  document.querySelectorAll("dialog [data-close]").forEach((b) => (b.onclick = () => b.closest("dialog").close()));

  $("miLogout").onclick = async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    showLogin("You signed out.");
  };

  $("miPassword").onclick = () => {
    ["pwCur", "pwNew", "pwNew2"].forEach((id) => ($(id).value = ""));
    $("pwMsg").textContent = "";
    $("dlgPassword").showModal();
  };
  $("pwForm").onsubmit = async (e) => {
    e.preventDefault();
    const msg = $("pwMsg");
    if ($("pwNew").value !== $("pwNew2").value) { msg.textContent = "The new passwords differ."; msg.className = "result-msg err"; return; }
    try {
      await api("/auth/password", { method: "POST", body: JSON.stringify({ current: $("pwCur").value, new: $("pwNew").value }) });
      msg.textContent = "Password changed."; msg.className = "result-msg ok";
      setTimeout(() => $("dlgPassword").close(), 900);
    } catch (err) { msg.textContent = err.message; msg.className = "result-msg err"; }
  };

  // users (admin)
  function usersMsg(text, ok) { $("usersMsg").textContent = text; $("usersMsg").className = "result-msg " + (ok ? "ok" : "err"); }
  async function loadUsers() {
    let list;
    try { list = await api("/users"); } catch (e) { usersMsg(e.message, false); return; }
    const roles = assignable();
    $("userRows").innerHTML = list.map((u) => `<tr data-id="${u.id}">
      <td><b>${esc(u.username)}</b>${me && u.id === me.id ? ' <span class="muted">(you)</span>' : ""}</td>
      <td>${u.can_manage ? `<select data-role aria-label="Role of ${esc(u.username)}">${roles.map((r) => `<option ${r === u.role ? "selected" : ""}>${r}</option>`).join("")}</select>` : `<span class="role-tag">${esc(u.role)}</span>`}</td>
      <td class="muted">${u.last_login ? fmtTime(u.last_login) : "never"}</td>
      <td>${u.can_manage ? '<button data-reset>Reset password</button><button class="rm" data-rm>Remove</button>'
        : `<span class="muted">${me && u.id === me.id ? "change yours in the menu" : "superadmin only"}</span>`}</td></tr>`).join("");
    $("userRows").querySelectorAll("tr").forEach((tr) => {
      const id = +tr.dataset.id, name = tr.querySelector("b").textContent;
      if (!tr.querySelector("[data-role]")) return;
      tr.querySelector("[data-role]").onchange = async (e) => {
        try { await api("/users/" + id, { method: "PATCH", body: JSON.stringify({ role: e.target.value }) }); usersMsg(`${name} is now ${e.target.value}.`, true); }
        catch (err) { usersMsg(err.message, false); }
        loadUsers();
      };
      tr.querySelector("[data-reset]").onclick = async () => {
        const pw = prompt(`New password for ${name} (at least 8 characters). They are signed out everywhere.`);
        if (!pw) return;
        try { await api("/users/" + id, { method: "PATCH", body: JSON.stringify({ password: pw }) }); usersMsg(`Password of ${name} changed.`, true); }
        catch (err) { usersMsg(err.message, false); }
      };
      const rm = tr.querySelector("[data-rm]");
      if (rm) rm.onclick = async () => {
        if (!confirm(`Remove the account ${name}?`)) return;
        try { await api("/users/" + id, { method: "DELETE" }); usersMsg(`Removed ${name}.`, true); }
        catch (err) { usersMsg(err.message, false); }
        loadUsers();
      };
    });
  }
  $("miUsers").onclick = () => {
    $("usersMsg").textContent = "";
    $("nuRole").innerHTML = assignable().map((r) => `<option ${r === "operator" ? "selected" : ""}>${r}</option>`).join("");
    $("dlgUsers").showModal(); loadUsers();
  };
  $("addUserForm").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const u = await api("/users", { method: "POST", body: JSON.stringify({ username: $("nuName").value.trim(), password: $("nuPass").value, role: $("nuRole").value }) });
      usersMsg(`Added ${u.username} (${u.role}).`, true);
      $("nuName").value = ""; $("nuPass").value = "";
      loadUsers();
    } catch (err) { usersMsg(err.message, false); }
  };

  // ---------- tabs ----------
  const tabs = document.querySelectorAll("nav button");
  tabs.forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
  function showTab(name) {
    tabs.forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === name));
    document.querySelectorAll(".tab").forEach((s) => s.classList.toggle("active", s.id === "tab-" + name));
    if (name === "scans") loadScans();
    if (name === "map") { if ($("frame").src && $("novideo").hidden) $("sideFrame").src = $("frame").src; openMap(); }
  }

  // ---------- modal ----------
  const modal = $("modal");
  function showImage(src) { modal.querySelector("img").src = src; modal.hidden = false; }
  modal.addEventListener("click", () => (modal.hidden = true));
  document.addEventListener("keydown", (e) => e.key === "Escape" && (modal.hidden = true));

  // ---------- live ----------
  let ws, lastMsg = 0, activeScan = null;
  function connect() {
    ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws/live");
    ws.onmessage = (e) => { lastMsg = Date.now(); onMessage(JSON.parse(e.data)); };
    ws.onclose = (e) => {
      if (e.code === 4401) { showLogin("Your sign-in ended. Sign in again."); return; }
      setConn(false, "server offline"); setTimeout(() => me && connect(), 1500);
    };
    ws.onerror = () => ws.close();
  }
  setInterval(() => { if (lastMsg && Date.now() - lastMsg > 4000) setConn(false, "no data"); }, 1000);

  function setConn(ok, text) { const c = $("conn"); c.textContent = text; c.className = "pill " + (ok ? "ok" : "bad"); }

  function onMessage(m) {
    const st = m.status || {};
    setConn(!!st.video_live, st.video_live ? "drone camera live" : "no video");
    if (m.type === "frame" && m.frame) {
      $("frame").src = "data:image/jpeg;base64," + m.frame;
      $("novideo").hidden = true;
      if ($("tab-map").classList.contains("active")) $("sideFrame").src = $("frame").src;
      $("sideNoVideo").hidden = true;
      $("sideLive").hidden = false;
      const r = m.result || {};
      $("sideSev").textContent = r.severity || "–";
      $("sideSev").className = "badge sev-" + (r.severity || "na");
      $("sideInfo").textContent = [r.leaf_class, r.segmented && r.leaf_class != null ? fmtPct(r.lesion_pct) + " Black Sigatoka" : null].filter(Boolean).join(" · ");
      showResult(m.result, st);
    } else if (!st.video_live) {
      $("novideo").hidden = false;
      $("novideo").textContent = st.video_error || "Waiting for the drone camera…";
      $("sideNoVideo").hidden = false;
      $("sideNoVideo").textContent = $("novideo").textContent;
      $("sideLive").hidden = true;
      $("sideFrame").removeAttribute("src");
    }
    $("vstat").textContent = st.video_live
      ? `${m.width ? m.width + "×" + m.height + " · " : ""}camera ${st.camera_fps} fps · analysed ${st.fps} fps · ${st.infer_ms} ms${st.sender ? " · from " + st.sender : ""}`
      : "–";
    showTelemetry(m.telemetry || {});
    onTelemetry(m.telemetry || {});
    if (m.mission) onMission(m.mission);
    showScan(m.scan);
    if (m.new_finding) addFinding(m.new_finding);
    if (m.spray) showSpray(m.spray);
    showWarnings(st);
  }

  function showResult(r, st) {
    if (!r) return;
    if (r.leaf_class != null) {
      $("leafClass").textContent = r.leaf_class;
      $("leafClass").style.color = r.healthy ? "var(--leaf-2)" : "var(--high)";
      $("leafConf").textContent = r.segmented
        ? `${r.leaf_count} lea${r.leaf_count === 1 ? "f" : "ves"} · worst leaf ${(r.cls_conf * 100).toFixed(0)}% confidence · ` + (r.healthy ? "all healthy" : "not healthy")
        : (r.cls_conf * 100).toFixed(0) + "% confidence · " + (r.healthy ? "healthy" : "not healthy");
      $("topk").innerHTML = (r.top || []).map((t) =>
        `<div><span>${esc(t.label)}</span><span>${(t.conf * 100).toFixed(0)}%</span><i style="width:${(t.conf * 100).toFixed(0)}%"></i></div>`).join("");
    } else {
      $("leafClass").textContent = "–";
      $("leafConf").textContent = !st.cls_loaded ? "classifier not loaded"
        : r.segmented && !r.leaf_count ? "no banana leaf in view" : "";
      $("topk").innerHTML = "";
    }
    const sev = r.severity;
    $("sevBadge").textContent = sev || "–";
    $("sevBadge").className = "badge sev-" + (sev || "na");
    if (r.segmented && r.leaf_class != null) {
      $("lesionPct").textContent = fmtPct(r.lesion_pct);
      $("meterFill").style.width = Math.min(100, r.lesion_pct * 2) + "%";   // 50 % of leaf area = full bar
      $("lesionInfo").textContent = `${r.lesion_count} of ${r.leaf_count} lea${r.leaf_count === 1 ? "f" : "ves"} with Black Sigatoka · leaves cover ${r.leaf_pct}% of frame`;
    } else {
      $("lesionPct").textContent = "–";
      $("meterFill").style.width = "0";
      $("lesionInfo").textContent = !st.seg_loaded ? "leaf model (Tier 1) not loaded: severity needs it"
        : r.segmented && !r.leaf_count ? "no banana leaf in view" : "";
    }
  }

  function showTelemetry(t) {
    const reach = t.pi_reachable;
    $("tLink").textContent = reach ? (t.link ? "flight controller OK" : "Pi OK, no FC link") : "Pi telemetry off";
    $("tGps").textContent = t.fix != null ? `fix ${t.fix} · ${t.sats ?? 0} sats` : "–";
    $("tPos").textContent = t.lat != null ? `${t.lat.toFixed(6)}, ${t.lon.toFixed(6)}` : "–";
    $("tAlt").textContent = t.alt != null ? t.alt.toFixed(1) + " m" : "–";
    $("tMode").textContent = t.mode ? t.mode + (t.armed ? " · armed" : "") : "–";
    $("tBatt").textContent = t.voltage != null ? t.voltage.toFixed(1) + " V" + (t.battery_percent != null ? ` · ${t.battery_percent}%` : "") : "–";
  }

  function showScan(s) {
    const running = !!s;
    if (running && activeScan !== s.id) $("feed").innerHTML = '<p class="muted">No diseased leaves yet.</p>';
    activeScan = running ? s.id : null;
    $("scanIdle").hidden = running;
    $("scanRunning").hidden = !running;
    if (!running) return;
    $("scanId").textContent = s.id;
    $("sFrames").textContent = s.totals.frames;
    $("sDiseased").textContent = s.totals.diseased_frames;
    $("sFindings").textContent = s.totals.findings;
    $("sMax").textContent = fmtPct(s.totals.max_pct);
    $("sSprays").textContent = s.totals.sprays ?? 0;
  }

  // ---------- sprayer: the Pi runs the pump (GPIO relay) when Black Sigatoka is seen during a scan ----------
  let lastSprayId = null, sprayBusy = false;
  function showSpray(sp) {
    const pump = sp.pump;
    $("pumpState").textContent = !sp.available ? "no Pi key" : !pump ? "unknown" : pump.on ? `spraying · ${pump.left}s` : pump.mode === "simulated" ? "off (simulated)" : "off";
    $("pumpState").className = "pill-small" + (pump && pump.on ? " on" : "");
    if (!sprayBusy) $("autoSpray").checked = !!sp.auto;
    $("autoSprayRO").textContent = sp.auto ? `Automatic spraying is on (${sp.min_severity} or worse)` : "Automatic spraying is off";
    $("sprayReason").textContent = sp.reason;
    $("sprayReason").className = "sub" + (sp.ready ? " ready" : "");
    const l = sp.last;
    if (l) {
      $("sprayLast").innerHTML = `Last: ${l.ok ? '<span class="drop">💧 sprayed</span>' : "refused"} ${l.seconds}s at ${new Date(l.t * 1000).toLocaleTimeString()}` +
        ` · ${esc(l.reason)}${l.severity ? " · " + esc(l.severity) : ""}${l.ok ? "" : ` · <span class="muted">${esc(l.error || "")}</span>`}`;
      if (l.id !== lastSprayId) {
        if (lastSprayId !== null && l.ok && l.finding_id != null) $("feed").querySelector(`[data-id="${l.finding_id}"]`)?.classList.add("sprayed");
        lastSprayId = l.id;
      }
    }
  }
  async function sprayCall(path, body, label) {
    $("sprayMsg").textContent = label + "…";
    $("sprayMsg").className = "sub";
    try {
      const r = await api(path, { method: "POST", body: JSON.stringify(body || {}) });
      showSpray(r);
      $("sprayMsg").textContent = r.spray ? `Pump ran ${r.spray.seconds}s${r.pump && r.pump.mode === "simulated" ? " (simulated on the Pi)" : ""}.` : "Done.";
    } catch (e) {
      $("sprayMsg").textContent = e.message;
      $("sprayMsg").className = "sub err";
    }
  }
  $("autoSpray").onchange = async (e) => {
    sprayBusy = true;
    try { showSpray(await api("/spray/auto", { method: "POST", body: JSON.stringify({ on: e.target.checked }) })); $("sprayMsg").textContent = ""; }
    catch (err) { e.target.checked = !e.target.checked; $("sprayMsg").textContent = err.message; $("sprayMsg").className = "sub err"; }
    finally { sprayBusy = false; }
  };
  $("sprayNow").onclick = () => sprayCall("/spray", {}, "Spraying");
  $("sprayTest").onclick = () => sprayCall("/spray", { test: true }, "Testing the pump");
  $("sprayStop").onclick = () => sprayCall("/spray/stop", {}, "Stopping the pump");

  function addFinding(f) {
    const feed = $("feed");
    feed.querySelector("p")?.remove();
    if (f.replaces) feed.querySelector(`[data-id="${f.replaces}"]`)?.remove();
    const el = document.createElement("div");
    el.className = "finding";
    el.dataset.id = f.id;
    el.innerHTML = `<img src="${snapUrl(f.snapshot)}" alt="">
      <div><span class="badge sev-${esc(f.severity)}">${esc(f.severity)}</span> ${fmtPct(f.lesion_pct)}<br>
      <span class="muted">${f.lat != null ? f.lat.toFixed(5) + ", " + f.lon.toFixed(5) : "no GPS"}</span></div>`;
    el.onclick = () => showImage(snapUrl(f.snapshot));
    feed.prepend(el);
    while (feed.children.length > 30) feed.lastChild.remove();
  }

  function showWarnings(st) {
    const w = [st.cls_error, st.seg_error, st.runtime_error, st.video_live ? null : st.video_error, st.telemetry_error].filter(Boolean);
    $("warnings").innerHTML = w.map((x) => `<div>⚠ ${esc(x)}</div>`).join("");
  }

  $("startScan").onclick = async () => {
    try { await api("/scans", { method: "POST", body: JSON.stringify({ farm: $("farm").value }) }); }
    catch (e) { alert("Could not start the scan: " + e.message); }
  };
  $("stopScan").onclick = async () => {
    if (activeScan == null) return;
    try {
      const id = activeScan;
      await api(`/scans/${id}/stop`, { method: "POST" });
      showTab("scans"); openScan(id);
    } catch (e) { alert("Could not stop the scan: " + e.message); }
  };

  // ---------- scans ----------
  let selectedScan = null;
  $("refreshScans").onclick = loadScans;

  function scanTitle(s) { return (s.farm ? esc(s.farm) : "Scan #" + s.id) + (s.active ? " · recording" : ""); }

  async function loadScans() {
    let list;
    try { list = await api("/scans"); } catch (e) { $("scanList").innerHTML = `<li class="muted">${esc(e.message)}</li>`; return []; }
    $("scanList").innerHTML = list.length ? list.map((s) =>
      `<li data-id="${s.id}" class="${s.id === selectedScan ? "sel" : ""}">${scanTitle(s)}
        <small>#${s.id} · ${fmtTime(s.started)} · ${s.findings} finding${s.findings === 1 ? "" : "s"} · worst ${fmtPct(s.max_pct)}${s.sprays ? ` · 💧 ${s.sprays} sprayed` : ""}</small></li>`).join("")
      : '<li class="muted">No scans yet. Start one on the Live tab.</li>';
    $("scanList").querySelectorAll("li[data-id]").forEach((li) => (li.onclick = () => openScan(+li.dataset.id)));
    return list;
  }

  async function openScan(id) {
    selectedScan = id;
    $("scanList").querySelectorAll("li").forEach((li) => li.classList.toggle("sel", +li.dataset.id === id));
    let s;
    try { s = await api("/scans/" + id); } catch (e) { $("scanDetail").innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
    const t = s.totals;
    const dur = ((s.ended || Date.now() / 1000) - s.started) / 60;
    const sevs = Object.entries(t.by_severity).sort((a, b) => SEVERITIES.indexOf(b[0]) - SEVERITIES.indexOf(a[0]));
    $("scanDetail").innerHTML = `
      <div class="label">${scanTitle(s)}</div>
      <div class="muted">#${s.id} · ${fmtTime(s.started)} · ${dur.toFixed(1)} min${s.active ? " · still recording" : ""}</div>
      <div class="summary">
        <span class="badge sev-na">${t.findings} findings</span>
        ${sevs.map(([k, v]) => `<span class="badge sev-${esc(k)}">${esc(k)}: ${v}</span>`).join("")}
        <span class="badge sev-na">mean ${fmtPct(t.mean_pct)} · worst ${fmtPct(t.max_pct)}</span>
        <span class="badge sev-na">${t.geotagged} geotagged</span>
        <span class="badge" style="background:#1e78c8">💧 ${t.sprays} sprayed${t.sprays_failed ? ` · ${t.sprays_failed} refused` : ""}</span>
      </div>
      <div class="actions">
        <a href="/scans/${s.id}/report.csv" download>Download CSV report</a>
        <button id="showOnMap">Show on map</button>
      </div>
      ${s.findings.length ? `<table><thead><tr><th></th><th>Time</th><th>Class</th><th>Sigatoka leaves</th><th>Leaf area</th><th>Severity</th><th>Sprayed</th><th>Position</th></tr></thead><tbody>
        ${s.findings.slice().reverse().map((f) => `<tr>
          <td>${f.snapshot ? `<img src="${snapUrl(f.snapshot)}" data-src="${snapUrl(f.snapshot)}" alt="">` : ""}</td>
          <td>${new Date(f.t * 1000).toLocaleTimeString()}</td>
          <td>${esc(f.leaf_class || "–")}${f.cls_conf != null ? ` <span class="muted">${(f.cls_conf * 100).toFixed(0)}%</span>` : ""}</td>
          <td>${f.lesion_count}</td><td>${fmtPct(f.lesion_pct)}</td>
          <td><span class="badge sev-${esc(f.severity)}">${esc(f.severity)}</span></td>
          <td>${f.sprayed ? '<span class="drop">💧 yes</span>' : '<span class="muted">no</span>'}</td>
          <td>${f.lat != null ? `${f.lat.toFixed(6)}, ${f.lon.toFixed(6)}` : '<span class="muted">no GPS</span>'}</td></tr>`).join("")}
        </tbody></table>` : '<p class="muted">No diseased leaves were recorded in this scan.</p>'}`;
    $("scanDetail").querySelectorAll("img[data-src]").forEach((img) => (img.onclick = () => showImage(img.dataset.src)));
    $("showOnMap").onclick = () => { mapScanId = id; showTab("map"); };
  }

  // ---------- map: drone, findings overlay and waypoint mission planner ----------
  let map, findingsLayer, planLayer, onboardLayer, droneMarker, trail, rangeCircle, mapScanId = null;
  let lastTelem = {}, lastMission = {}, centeredOnce = false;
  const trailPts = [];
  const PLAN_KEY = "bananaguard.plan";
  let plan = loadPlan();
  $("legend").innerHTML = SEVERITIES.map((s) => `<span><i style="background:${sevColor(s)}"></i>${s}</span>`).join("");

  function loadPlan() {
    try {
      const p = JSON.parse(localStorage.getItem(PLAN_KEY));
      if (p && Array.isArray(p.waypoints)) {
        ["alt", "speed", "hold", "end"].forEach((k) => p[k] != null && ($("m" + k[0].toUpperCase() + k.slice(1)).value = p[k]));
        return p;
      }
    } catch (e) { /* ignore */ }
    return { waypoints: [] };
  }
  function savePlan() {
    plan.alt = +$("mAlt").value; plan.speed = +$("mSpeed").value; plan.hold = +$("mHold").value; plan.end = $("mEnd").value;
    localStorage.setItem(PLAN_KEY, JSON.stringify(plan));
  }
  // changing the default altitude/hold also changes every waypoint that still had the old default
  [["mAlt", "alt"], ["mHold", "hold"]].forEach(([id, k]) => {
    let prev = +$(id).value;
    $(id).addEventListener("focus", () => (prev = +$(id).value));
    $(id).addEventListener("change", () => {
      const v = +$(id).value;
      plan.waypoints.forEach((w) => { if (+w[k] === prev) w[k] = v; });
      prev = v;
    });
  });
  ["mAlt", "mSpeed", "mHold", "mEnd"].forEach((id) => $(id).addEventListener("change", () => { savePlan(); renderPlan(); }));

  // distance in metres between two lat/lon points
  function dist(a, b) {
    const R = 6371000, toR = Math.PI / 180;
    const dLat = (b.lat - a.lat) * toR, dLon = (b.lon - a.lon) * toR;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  const limits = () => lastMission.limits || {};
  const dronePos = () => (lastTelem.lat != null && lastTelem.lon != null ? { lat: lastTelem.lat, lon: lastTelem.lon } : null);
  const tooFar = (w) => { const d = dronePos(), m = limits().max_dist; return d && m ? dist(d, w) > m : false; };

  function openMap() {
    if (!window.L) { $("mapNote").textContent = "The map library could not load (no internet). Plan missions on the Pi's mission-control page instead."; return; }
    if (!map) {
      map = L.map("map", { zoomControl: true }).setView([8.48, 124.65], 15);
      const tiles = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 21, maxNativeZoom: 19, attribution: "Imagery © Esri" }).addTo(map);
      tiles.on("tileerror", () => ($("mapNote").textContent = "Map tiles need internet; waypoints and the drone are still shown."));
      findingsLayer = L.layerGroup().addTo(map);
      onboardLayer = L.layerGroup().addTo(map);
      planLayer = L.layerGroup().addTo(map);
      trail = L.polyline([], { color: "#f4c430", weight: 2, opacity: 0.8 }).addTo(map);
      map.on("click", (e) => addWaypoint(e.latlng.lat, e.latlng.lng));
      $("mapScan").onchange = () => { mapScanId = $("mapScan").value ? +$("mapScan").value : null; drawScan(mapScanId); };
      renderPlan();
      if (plan.waypoints.length) map.fitBounds(L.latLngBounds(plan.waypoints.map((w) => [w.lat, w.lon])).pad(0.4), { maxZoom: 19 });
    }
    setTimeout(() => map.invalidateSize(), 50);
    updateDrone();
    renderOnboard();
    refreshScanOptions();
  }

  async function refreshScanOptions() {
    let list = [];
    try { list = await api("/scans"); } catch (e) { return; }
    $("mapScan").innerHTML = '<option value="">none</option>' + list.map((s) =>
      `<option value="${s.id}">#${s.id} ${esc(s.farm || "")} · ${fmtTime(s.started)} · ${s.findings} findings</option>`).join("");
    if (mapScanId != null && list.some((s) => s.id === mapScanId)) { $("mapScan").value = mapScanId; drawScan(mapScanId); }
    else { mapScanId = null; findingsLayer.clearLayers(); }
  }

  async function drawScan(id) {
    findingsLayer.clearLayers();
    if (id == null) return;
    const s = await api("/scans/" + id);
    const pts = s.findings.filter((f) => f.lat != null);
    pts.forEach((f) => {
      L.circleMarker([f.lat, f.lon], { radius: 6 + Math.min(10, f.lesion_pct / 4), color: f.sprayed ? "#1e78c8" : "#fff", weight: f.sprayed ? 3.5 : 1.5,
        fillColor: sevColor(f.severity), fillOpacity: 0.9, bubblingMouseEvents: false })
        .bindPopup(`<div class="popup"><b>${esc(f.severity)}</b> · ${fmtPct(f.lesion_pct)} · ${f.lesion_count} Sigatoka leaves${f.sprayed ? ' · <span class="drop">💧 sprayed</span>' : ""}<br>
          ${esc(f.leaf_class || "")} · ${new Date(f.t * 1000).toLocaleTimeString()}${f.alt != null ? " · " + f.alt.toFixed(1) + " m" : ""}
          ${f.snapshot ? `<img src="${snapUrl(f.snapshot)}" alt="">` : ""}</div>`)
        .addTo(findingsLayer);
    });
    if (pts.length) map.fitBounds(L.latLngBounds(pts.map((f) => [f.lat, f.lon])).pad(0.3), { maxZoom: 19 });
    $("mapNote").textContent = `Scan #${id}: ${pts.length} of ${s.findings.length} findings have a GPS position; ${pts.filter((f) => f.sprayed).length} sprayed (blue ring).`;
  }

  // ----- plan -----
  function addWaypoint(lat, lon) {
    if (plan.waypoints.length >= 40) { setResult("At most 40 waypoints.", false); return; }
    plan.waypoints.push({ lat, lon, alt: +$("mAlt").value || 10, hold: +$("mHold").value || 0 });
    savePlan(); renderPlan();
  }
  $("wpClear").onclick = () => { if (!plan.waypoints.length || confirm("Remove all waypoints from the plan?")) { plan.waypoints = []; savePlan(); renderPlan(); } };

  function renderPlan() {
    const wps = plan.waypoints;
    if (planLayer) {
      planLayer.clearLayers();
      const line = [];
      const d = dronePos();
      if (d) line.push([d.lat, d.lon]);
      wps.forEach((w) => line.push([w.lat, w.lon]));
      if ($("mEnd").value === "RTL" && d && wps.length) line.push([d.lat, d.lon]);
      L.polyline(line, { color: "#3f8a4b", weight: 3, dashArray: d ? null : "4 6" }).addTo(planLayer);
      wps.forEach((w, i) => {
        const m = L.marker([w.lat, w.lon], { draggable: true, bubblingMouseEvents: false,
          icon: L.divIcon({ className: "", html: `<div class="wp-icon ${tooFar(w) ? "far" : ""}">${i + 1}</div>`, iconSize: [24, 24], iconAnchor: [12, 12] }) })
          .bindTooltip(`WP ${i + 1} · ${w.alt} m${w.hold ? " · hold " + w.hold + " s" : ""}`);
        m.on("dragend", () => { const p = m.getLatLng(); w.lat = p.lat; w.lon = p.lng; savePlan(); renderPlan(); });
        m.addTo(planLayer);
      });
    }
    const maxAlt = limits().max_alt;
    $("wpList").innerHTML = wps.length
      ? '<li class="head"><span>#</span><span>leg</span><span>alt m</span><span>hold s</span><span></span></li>' +
        wps.map((w, i) => {
          const prev = i ? wps[i - 1] : dronePos();
          return `<li class="${tooFar(w) ? "far" : ""}"><span class="num">${i + 1}</span>
            <span>${prev ? dist(prev, w).toFixed(0) + " m" : "–"}${tooFar(w) ? " · too far" : ""}</span>
            <input type="number" min="2" ${maxAlt ? `max="${maxAlt}"` : ""} step="1" value="${w.alt}" data-i="${i}" data-k="alt" aria-label="Waypoint ${i + 1} altitude">
            <input type="number" min="0" max="60" step="1" value="${w.hold}" data-i="${i}" data-k="hold" aria-label="Waypoint ${i + 1} hold">
            <button class="del" data-i="${i}" aria-label="Remove waypoint ${i + 1}">×</button></li>`;
        }).join("")
      : '<li class="muted">No waypoints yet.</li>';
    $("wpList").querySelectorAll("input").forEach((inp) => inp.onchange = () => {
      plan.waypoints[+inp.dataset.i][inp.dataset.k] = +inp.value; savePlan(); renderPlan();
    });
    $("wpList").querySelectorAll(".del").forEach((b) => b.onclick = () => { plan.waypoints.splice(+b.dataset.i, 1); savePlan(); renderPlan(); });

    // total route length and rough time
    let total = 0;
    const d = dronePos();
    const route = (d ? [d] : []).concat(wps, $("mEnd").value === "RTL" && d && wps.length ? [d] : []);
    for (let i = 1; i < route.length; i++) total += dist(route[i - 1], route[i]);
    const speed = +$("mSpeed").value || 1;
    const secs = total / speed + wps.reduce((a, w) => a + (+w.hold || 0), 0);
    $("wpSummary").textContent = wps.length
      ? `${wps.length} waypoint${wps.length === 1 ? "" : "s"} · ${total.toFixed(0)} m${d ? "" : " (without the leg from the drone)"} · about ${Math.ceil(secs / 60)} min` +
        (limits().max_dist ? ` · limit ${limits().max_dist} m from the drone, ${limits().max_alt} m high` : "")
      : "";
  }

  function setResult(text, ok) { const r = $("mResult"); r.textContent = text; r.className = "result-msg " + (ok ? "ok" : "err"); }

  $("mUpload").onclick = async () => {
    if (!plan.waypoints.length) { setResult("Add waypoints on the map first.", false); return; }
    savePlan();
    const body = { alt: plan.alt, speed: plan.speed, end: plan.end,
      waypoints: plan.waypoints.map((w) => ({ lat: w.lat, lon: w.lon, alt: +w.alt, hold: +w.hold || 0 })) };
    setResult("Sending to the drone… (the Pi verifies it by reading it back)", true);
    $("mUpload").disabled = true;
    try { onMission(await api("/mission", { method: "POST", body: JSON.stringify(body) })); setResult("Mission is on the drone and verified.", true); }
    catch (e) { setResult("Not sent: " + e.message, false); }
    finally { $("mUpload").disabled = false; }
  };

  $("mRead").onclick = async () => {
    setResult("Reading the mission from the drone…", true);
    try {
      const m = await api("/mission/read", { method: "POST" });
      onMission(m);
      const o = m.onboard;
      if (!o) { setResult("The drone has no mission from this app.", false); return; }
      if (plan.waypoints.length && !confirm("Replace your plan with the mission on the drone?")) { setResult("Kept your plan.", true); return; }
      plan.waypoints = o.waypoints.map((w) => ({ lat: w.lat, lon: w.lon, alt: Math.round(w.alt * 10) / 10, hold: w.hold }));
      $("mAlt").value = o.alt; $("mSpeed").value = o.speed; $("mEnd").value = o.end;
      savePlan(); renderPlan();
      setResult(`Loaded ${plan.waypoints.length} waypoints from the drone.`, true);
    } catch (e) { setResult("Could not read: " + e.message, false); }
  };

  // ----- flight commands -----
  const CONFIRM = { start: "Start the mission now? The drone will take off and fly the waypoints.",
    rtl: "Return to the take-off point and land?", land: "Land right where the drone is now?" };
  async function command(action, btn) {
    if (CONFIRM[action] && !confirm(CONFIRM[action])) return;
    btn.disabled = true;
    try { onMission(await api("/mission/command", { method: "POST", body: JSON.stringify({ action }) })); setResult(`Command sent: ${action}.`, true); }
    catch (e) { setResult(`${action} refused: ${e.message}`, false); }
    finally { btn.disabled = false; }
  }
  $("cStart").onclick = () => command("start", $("cStart"));
  document.querySelectorAll("[data-cmd]").forEach((b) => (b.onclick = () => command(b.dataset.cmd, b)));
  $("sideVideo").onclick = () => showTab("live");
  $("sideVideo").onkeydown = (e) => (e.key === "Enter" || e.key === " ") && showTab("live");
  $("centerDrone").onclick = () => { const d = dronePos(); if (map && d) map.setView([d.lat, d.lon], Math.max(map.getZoom(), 18)); else setResult("No drone position yet.", false); };

  // ----- live drone + mission state (from every WebSocket message) -----
  function onTelemetry(t) {
    lastTelem = t || {};
    const d = dronePos();
    if (d && (!trailPts.length || dist(trailPts[trailPts.length - 1], d) > 0.5)) {
      trailPts.push(d); if (trailPts.length > 600) trailPts.shift();
    }
    updateDrone();
    renderFlightState();
  }
  function updateDrone() {
    if (!map) return;
    const d = dronePos();
    if (!d) return;
    const icon = L.divIcon({ className: "", iconSize: [26, 26], iconAnchor: [13, 13],
      html: `<div class="drone-icon" style="transform:rotate(${lastTelem.heading || 0}deg)">▲</div>` });
    if (!droneMarker) droneMarker = L.marker([d.lat, d.lon], { icon, interactive: false, zIndexOffset: 1000 }).addTo(map);
    else { droneMarker.setLatLng([d.lat, d.lon]); droneMarker.setIcon(icon); }
    trail.setLatLngs(trailPts.map((p) => [p.lat, p.lon]));
    const m = limits().max_dist;
    if (m) {
      if (!rangeCircle) rangeCircle = L.circle([d.lat, d.lon], { radius: m, color: "#f4c430", weight: 1, fill: false, dashArray: "6 6", interactive: false }).addTo(map);
      else rangeCircle.setLatLng([d.lat, d.lon]).setRadius(m);
    }
    if (!centeredOnce && !plan.waypoints.length) { centeredOnce = true; map.setView([d.lat, d.lon], 18); }
  }

  let onboardKey = "";
  function onMission(m) {
    const prevLimits = JSON.stringify(lastMission.limits);
    lastMission = m || {};
    renderOnboard();
    renderChecks();
    renderFlightState();
    if (JSON.stringify(lastMission.limits) !== prevLimits) renderPlan();
  }
  function renderOnboard() {
    if (!map) return;
    const o = lastMission.onboard;
    const key = JSON.stringify(o) + "|" + lastTelem.wp_current;
    if (key === onboardKey) return;
    onboardKey = key;
    onboardLayer.clearLayers();
    if (!o) return;
    // mission items on the drone: 0 home, 1 takeoff, 2 speed, 3.. waypoints
    const cur = lastTelem.wp_current != null ? lastTelem.wp_current - 2 : -1;
    L.polyline(o.waypoints.map((w) => [w.lat, w.lon]), { color: "#2a6fdb", weight: 2, dashArray: "6 5", interactive: false }).addTo(onboardLayer);
    o.waypoints.forEach((w, i) => L.marker([w.lat, w.lon], { interactive: false,
      icon: L.divIcon({ className: "", html: `<div class="wp-icon onboard ${i + 1 === cur ? "cur" : ""}">${i + 1}</div>`, iconSize: [18, 18], iconAnchor: [9, 9] }) }).addTo(onboardLayer));
  }
  function renderChecks() {
    const checks = lastMission.checks || [];
    $("checks").innerHTML = lastMission.pi_reachable === false
      ? `<li>Pi mission control not reachable${lastMission.error ? ": " + esc(lastMission.error) : ""}</li>`
      : checks.map((c) => `<li class="${c.ok ? "ok" : ""} ${c.level === "warn" ? "warnlvl" : ""}">${esc(c.text)}</li>`).join("");
    $("piMessages").innerHTML = (lastMission.messages || []).slice(-5).reverse().map((x) => `<li>${esc(typeof x === "string" ? x : x.text || JSON.stringify(x))}</li>`).join("");
    const blocked = checks.some((c) => c.level === "block" && !c.ok) || !lastMission.pi_reachable;
    $("cStart").disabled = blocked || !isOperator();
    $("cStart").title = blocked ? "Waiting for the checks below" : "";
  }
  function renderFlightState() {
    const t = lastTelem, o = lastMission.onboard;
    if (!t.pi_reachable) { $("flightState").textContent = "Pi not reachable"; return; }
    const n = o ? o.waypoints.length : 0;
    const cur = t.wp_current != null ? t.wp_current - 2 : null;
    const wp = t.mode === "AUTO" && o && cur >= 1 && cur <= n ? ` · waypoint ${cur} of ${n}` : "";
    $("flightState").textContent = `${t.mode || "?"}${t.armed ? " · armed" : " · disarmed"}${t.alt != null ? " · " + t.alt.toFixed(1) + " m" : ""}${wp}` +
      (o ? ` · ${n}-waypoint mission on board` : " · no mission on board");
  }

  boot();
})();
