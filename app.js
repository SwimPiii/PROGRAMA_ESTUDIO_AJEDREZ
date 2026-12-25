(() => {
  const $ = id => document.getElementById(id);
  const dbStatus = $("db-status");
  const syncStatus = $("sync-status");
  const boardStatus = $("board-status");
  const homeError = $("home-error");
  const board = $("chessboard");
  const arrows = $("arrows");
  const storagePrefix = "ajedrez.profile.";
  const candidateAnalysisMs = 15000;
  const moveAnalysisMs = 10000;
  const maxPositionAttempts = 8;
  let chess;
  let profile = null;
  let profileName = "";
  let session = null;
  let currentPosition = null;
  let lastReply = null;
  let selected = null;
  let solutions = [];
  let resultArrows = [];
  let timer = null;
  let deadline = 0;
  let remaining = 0;
  let phase = "home";
  let worker = null;
  let analysisWorker = null;
  let analysisGuard = null;
  let analysisMoves = [];
  let analysisIndex = 0;
  let analysisBest = null;
  let analysisSnapshot = null;
  let localPending = false;
  let resetting = false;
  let cloudUid = null;
  let coachAccess = false;
  let cloudId = null;
  let cloudInfo = null;
  let cloudPending = null;
  let cloudBusy = false;
  let rankingWriteId = 0;
  let rankingReadId = 0;
  let catalog = null;
  let prefetch = null;
  let livePosition = null;
  new MutationObserver(() => { $("training-sync").textContent = syncStatus.textContent; }).observe(syncStatus, { childList: true, characterData: true, subtree: true });
  $("training-sync").textContent = syncStatus.textContent;

  function errorText(error) {
    return error && (error.result?.error?.message || error.message) || String(error);
  }
  function validProfile(data, key) {
    if (!data || data.version !== 1 || data.userKey !== key || !Array.isArray(data.events) ||
        data.events.some(e => !e || typeof e.id !== "string" || typeof e.date !== "string" || Number.isNaN(Date.parse(e.date)) || !Number.isInteger(e.delta) ||
          (e.positionEvaluation !== undefined && (!e.positionEvaluation ||
            !Object.prototype.hasOwnProperty.call(ChessTraining.positionLabels, e.positionEvaluation.choice) ||
            !Object.prototype.hasOwnProperty.call(ChessTraining.positionLabels, e.positionEvaluation.actual) ||
            ![-1, 1, 2].includes(e.positionEvaluation.delta) ||
            !e.positionEvaluation.score || !["cp", "mate"].includes(e.positionEvaluation.score.type) ||
            !Number.isInteger(e.positionEvaluation.score.value) ||
            (e.positionEvaluation.score.type === "mate" && e.positionEvaluation.score.value === 0))))) {
      throw new Error("El historial guardado no tiene un formato válido; no se ha sobrescrito.");
    }
    if (data.sessions === undefined) data.sessions = [];
    if (!Array.isArray(data.sessions) || data.sessions.some(s => !s || typeof s.id !== "string" ||
        typeof s.date !== "string" || Number.isNaN(Date.parse(s.date)) ||
        !["total", "correct", "errors", "timeouts", "best", "points", "endScore"].every(field => Number.isInteger(s[field])) ||
        s.total < 1 || s.correct < 0 || s.errors < 0 || s.timeouts < 0 || s.best < 0 ||
        (s.side !== undefined && !["w", "b", "random"].includes(s.side)) ||
        (s.seconds !== undefined && (!Number.isInteger(s.seconds) || s.seconds < 5 || s.seconds > 3600)) ||
        (s.movesPerExercise !== undefined && (!Number.isInteger(s.movesPerExercise) || s.movesPerExercise < 1 || s.movesPerExercise > 50)) ||
        (s.decisions !== undefined && (!Number.isInteger(s.decisions) || s.decisions < s.total)) ||
        s.correct + s.errors + s.timeouts !== s.total || s.best > (s.decisions === undefined ? s.correct : s.decisions))) {
      throw new Error("El historial de entrenamientos no tiene un formato válido; no se ha sobrescrito.");
    }
    if (data.resetAt === undefined) data.resetAt = null;
    if (data.resetAt !== null && (typeof data.resetAt !== "string" || Number.isNaN(Date.parse(data.resetAt)))) {
      throw new Error("La fecha de reinicio no tiene un formato válido; no se ha sobrescrito el historial.");
    }
    return data;
  }
  function readLocal(key) {
    const raw = localStorage.getItem(storagePrefix + key);
    return raw ? ChessTraining.pruneHistory(validProfile(JSON.parse(raw), key)) : { version: 1, userKey: key, events: [], sessions: [], resetAt: null };
  }
  function score(data) { return 1000 + data.events.reduce((sum, event) => sum + event.delta, 0); }
  function cloudKey(uid, id) { return `cloud:${uid}:${id}`; }
  function draftKey(uid, id) { return `ajedrez.cloud.draft.${uid}.${id}`; }
  function lastMoveSettingKey(uid) { return `ajedrez.showLastMove.${uid}`; }
  function writeCloudDraft() {
    localStorage.setItem(draftKey(cloudUid, cloudId), JSON.stringify({
      info: cloudInfo, pending: cloudPending
    }));
  }
  function setCloudBusy(busy) {
    cloudBusy = busy;
    for (const id of ["cloud-sign-in", "cloud-sign-out", "cloud-create", "cloud-import", "cloud-profiles", "cloud-select", "cloud-retry"]) {
      $(id).disabled = busy;
    }
    if (busy) $("start").disabled = true;
    else $("start").disabled = resetting || localPending || !cloudUid || !cloudId || !profile;
    updateProfileSummary();
  }
  async function syncCloudPending() {
    if (!cloudPending) return;
    setCloudBusy(true);
    try {
      writeCloudDraft();
      const saved = cloudPending.kind === "decision"
        ? await ChessCloud.saveDecision(cloudUid, cloudId, cloudInfo, cloudPending.event, cloudPending.summary)
        : await ChessCloud.reset(cloudUid, cloudId, cloudInfo, cloudPending.resetAt, cloudPending.operationId);
      localStorage.removeItem(draftKey(cloudUid, cloudId));
      cloudInfo = saved;
      cloudPending = null;
      localPending = false;
      $("cloud-retry").hidden = true;
      $("retry-save").hidden = true;
      $("next").disabled = false;
      $("open-analysis").disabled = false;
      syncStatus.textContent = "";
      $("cloud-status").textContent = "";
      updateProfileSummary();
      setBusy(false);
      publishCurrentRanking();
    } finally {
      setCloudBusy(false);
    }
  }
  function cloudSaveError(error) {
    localPending = true;
    $("cloud-retry").hidden = false;
    $("retry-save").hidden = false;
    $("next").disabled = true;
    $("open-analysis").disabled = true;
    syncStatus.textContent = "No se ha sincronizado el progreso: " + errorText(error) + ". Reintenta antes de continuar.";
    $("cloud-status").textContent = syncStatus.textContent;
    setBusy(false);
  }
  function updateProfileSummary() {
    $("training-setup").hidden = !cloudUid || !cloudId || !profile;
    $("reset-profile").disabled = resetting || localPending || cloudBusy || !cloudUid || !cloudId || !profile;
    if (!profile || !cloudUid || !cloudId) {
      $("profile-summary").textContent = "";
      $("history").hidden = true;
      $("session-history").hidden = true;
      renderCoachHistory();
      return;
    }
    $("score").textContent = score(profile);
    $("position-score").textContent = ChessTraining.positionScore(profile.events);
    $("profile-summary").textContent = `${score(profile)} puntos de jugadas · ${ChessTraining.positionScore(profile.events)} puntos de evaluación · ${countLabel(profile.events.length, "decisión guardada", "decisiones guardadas")}`;
    const days = new Map();
    for (const event of profile.events) {
      const day = new Date(event.date).toLocaleDateString("es-ES");
      const summary = days.get(day) || { count: 0, delta: 0 };
      summary.count++; summary.delta += event.delta; days.set(day, summary);
    }
    $("history").hidden = !days.size;
    $("history-list").replaceChildren(...Array.from(days.entries()).reverse().map(([day, summary]) => {
      const row = document.createElement("div");
      const label = document.createElement("span"); label.textContent = `${day} · ${countLabel(summary.count, "decisión", "decisiones")}`;
      const points = document.createElement("strong"); points.textContent = `${summary.delta > 0 ? "+" : ""}${summary.delta} pts`;
      row.append(label, points); return row;
    }));
    renderSessionHistory(profile.sessions);
    renderCoachHistory();
  }
  function renderCoachHistory() {
    const panel = $("coach-export-history"), select = $("coach-session-select");
    const previous = select.value;
    if (!coachAccess || !cloudUid || !cloudId || !profile) {
      panel.hidden = true;
      select.replaceChildren();
      $("coach-home-status").textContent = "";
      return;
    }
    const groups = new Map();
    for (const event of profile.events) {
      if (!event.sessionId || !event.coach) continue;
      const group = groups.get(event.sessionId) || { count: 0, date: event.date };
      group.count++; group.date = event.date;
      groups.set(event.sessionId, group);
    }
    const ids = [...groups.keys()].reverse();
    select.replaceChildren(...ids.map(id => {
      const group = groups.get(id), complete = profile.sessions.some(item => item.id === id);
      return new Option(`${new Date(group.date).toLocaleString("es-ES")} · ${group.count} ejercicios${complete ? "" : " (parcial)"}`, id);
    }));
    if (ids.length) select.value = ids.includes(previous) ? previous : ids[0];
    panel.hidden = ids.length === 0;
  }
  async function downloadCoachSession(id, status) {
    if (!coachAccess || !cloudUid || !cloudId || !profile || !id) return;
    const uid = cloudUid, selectedProfile = cloudId;
    try {
      if (!(await ChessCloud.canExportSession(uid)) || uid !== cloudUid || selectedProfile !== cloudId || !coachAccess || !profile) {
        status.textContent = "La cuenta ha cambiado. Inicia sesión de nuevo para exportar.";
        return;
      }
      const live = session?.id === id ? session : null;
      const summary = profile.sessions.find(item => item.id === id);
      const data = ChessTraining.coachSession(profile.events, id, summary, live, new Date().toISOString());
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `ajedrez-${data.session.lastExerciseAt.slice(0, 10)}-${id.slice(0, 8)}.json`;
      document.body.appendChild(link);
      try { link.click(); } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
      status.textContent = "Archivo preparado. Puedes compartirlo con Mister Chess.";
    } catch (error) { status.textContent = "No se pudo exportar la sesión: " + errorText(error); }
  }
  $("coach-export-saved").addEventListener("click", () => downloadCoachSession($("coach-session-select").value, $("coach-home-status")));
  $("coach-export-current").addEventListener("click", () => {
    if (phase === "result" || phase === "analysis") downloadCoachSession(session?.id, $("coach-export-status"));
  });
  function coachDecisionTime() {
    if (!coachAccess || !currentPosition || currentPosition.decisionStartedAt == null) return;
    currentPosition.decisionMs = Math.min(session.seconds * 1000, (currentPosition.decisionMs || 0) + Math.max(0, Date.now() - currentPosition.decisionStartedAt));
    currentPosition.decisionStartedAt = null;
  }
  function coachEngineLine(line, side) {
    return { uci: line.uci, san: line.san || null, score: ChessTraining.whiteScore(line.score, side), depth: line.depth,
      pvUci: line.pv || [line.uci] };
  }
  function coachRecord(played, evaluation, playedSource) {
    const side = chess.turn();
    const uci = played ? played.from + played.to + (played.promotion || "") : null;
    return { session: { startedAt: session.startedAt, seconds: session.seconds, total: session.total, side: session.side,
          range: { start: session.range.start, end: Number.isFinite(session.range.end) ? session.range.end : null } },
      playerMove: played ? { san: played.san, uci } : null,
      notes: currentPosition.notes || null, evaluationMs: currentPosition.evaluationMs ?? null,
      decisionMs: currentPosition.decisionMs ?? null,
      engine: { name: solutions[0].engineName || null, build: "engine/stockfish-19-lite-single.js", sourceRef: "stockfish.js ddugovic-250718",
        scoreBefore: ChessTraining.whiteScore(solutions[0].score, side),
        alternatives: solutions.map(line => coachEngineLine(line, side)),
        scoreAfter: evaluation ? ChessTraining.whiteScore(evaluation, side) : null,
        playedDepth: playedSource?.depth ?? null, playedPvUci: playedSource?.pv ?? null,
        playedEvaluationSource: playedSource?.kind ?? null } };
  }
  function percent(session) { return Math.round(session.correct * 100 / session.total); }
  function signed(value) { return `${value > 0 ? "+" : ""}${value}`; }
  function countLabel(value, singular, plural) { return `${value} ${value === 1 ? singular : plural}`; }
  function renderRanking(entries, field, target) {
    const sorted = [...entries].sort((a, b) => b[field] - a[field] ||
      a.name.localeCompare(b.name, "es") || a.uid.localeCompare(b.uid));
    let place = 0;
    target.replaceChildren(...sorted.map((entry, index) => {
      if (!index || entry[field] !== sorted[index - 1][field]) place = index + 1;
      const row = document.createElement("li");
      const name = document.createElement("span"); name.textContent = `${place}. ${entry.name}`;
      const points = document.createElement("strong");
      const exercises = entry.exerciseCount === null ? "ejercicios: pendiente" : countLabel(entry.exerciseCount, "ejercicio", "ejercicios");
      points.textContent = `${entry[field]} pts · ${exercises}`;
      row.append(name, points);
      return row;
    }));
  }
  async function loadRanking() {
    if (!cloudUid || !cloudId || !profile) return;
    const uid = cloudUid;
    const request = ++rankingReadId;
    $("ranking-list-status").textContent = "Cargando ranking…";
    try {
      const entries = await ChessCloud.ranking(uid);
      if (request !== rankingReadId || cloudUid !== uid || !profile) return;
      renderRanking(entries, "moveScore", $("ranking-moves"));
      renderRanking(entries, "positionScore", $("ranking-evaluations"));
      $("ranking-list-status").textContent = entries.length ? "" : "Todavía no hay jugadores en el ranking.";
    } catch (error) {
      if (request === rankingReadId && cloudUid === uid) {
        $("ranking-list-status").textContent = "No se pudo cargar el ranking: " + errorText(error);
      }
    }
  }
  async function publishCurrentRanking() {
    if (!cloudUid || !cloudId || !cloudInfo || !profile || localPending) return false;
    const uid = cloudUid, id = cloudId, info = cloudInfo;
    const request = ++rankingWriteId;
    const current = () => request === rankingWriteId && cloudUid === uid && cloudId === id &&
      cloudInfo && cloudInfo.revision === info.revision && cloudInfo.generation === info.generation && !localPending;
    $("ranking-sync-status").textContent = "Actualizando tu puntuación en el ranking…";
    try {
      await ChessCloud.publishRanking(uid, id, info, score(profile), ChessTraining.positionScore(profile.events), ChessTraining.exerciseCount(profile.events));
      if (!current()) return false;
      $("ranking-sync-status").textContent = "";
      if ($("ranking-panel").open) await loadRanking();
      return true;
    } catch (error) {
      if (current()) $("ranking-sync-status").textContent = "No se ha actualizado tu puntuación en el ranking: " + errorText(error) + ". Puedes reintentarlo.";
      return false;
    }
  }
  $("ranking-panel").addEventListener("toggle", () => {
    if ($("ranking-panel").open) loadRanking();
  });
  $("ranking-refresh").addEventListener("click", async () => {
    if (localPending) $("ranking-sync-status").textContent = "Sincroniza primero tu progreso pendiente para actualizar tu puntuación.";
    const updated = !localPending && await publishCurrentRanking();
    if (!updated && $("ranking-panel").open) await loadRanking();
  });
  function renderSessionHistory(sessions) {
    $("session-history").hidden = !sessions.length;
    const list = [...sessions].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    $("session-list").replaceChildren(...list.slice().reverse().map(item => {
      const row = document.createElement("div"); row.className = "session-item";
      const title = document.createElement("strong");
      title.textContent = `${new Date(item.date).toLocaleString("es-ES")} · ${percent(item)} %`;
      const detail = document.createElement("span");
      const settings = item.seconds && item.side ? ` · ${item.seconds} s · ${{ w: "blancas", b: "negras", random: "ambos colores" }[item.side]}${item.movesPerExercise ? ` · ${item.movesPerExercise} decisiones por ejercicio` : ""}` : "";
      detail.textContent = `${item.correct}/${item.total} aciertos · ${countLabel(item.errors, "error", "errores")} · ${item.timeouts} sin tiempo · ${signed(item.points)} pts · total ${item.endScore}${settings}`;
      row.append(title, detail); return row;
    }));
    const svg = $("session-chart");
    svg.replaceChildren();
    const ns = "http://www.w3.org/2000/svg";
    function element(tag, attributes, text) {
      const node = document.createElementNS(ns, tag);
      for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
      if (text !== undefined) node.textContent = text;
      svg.appendChild(node);
      return node;
    }
    for (const value of [0, 50, 100]) {
      const y = 125 - value;
      element("line", { x1: 35, y1: y, x2: 345, y2: y, stroke: "#53665a", "stroke-width": 1 });
      element("text", { x: 2, y: y + 4 }, `${value}%`);
    }
    const points = list.slice(-20).map((item, index, entries) => ({
      x: entries.length === 1 ? 190 : 35 + index * 310 / (entries.length - 1),
      y: 125 - percent(item), item
    }));
    if (points.length > 1) element("polyline", { points: points.map(point => `${point.x},${point.y}`).join(" "), fill: "none", stroke: "#d5ea88", "stroke-width": 3 });
    points.forEach(point => {
      const circle = element("circle", { cx: point.x, cy: point.y, r: 4, fill: "#d5ea88" });
      const title = document.createElementNS(ns, "title");
      title.textContent = `${new Date(point.item.date).toLocaleString("es-ES")}: ${percent(point.item)} %`;
      circle.appendChild(title);
    });
    element("text", { x: 35, y: 145 }, "Más antigua");
    element("text", { x: 345, y: 145, "text-anchor": "end" }, "Más reciente");
  }
  function selectProfile() {
    if (!cloudUid) throw new Error("Inicia sesión con tu cuenta autorizada para entrenar.");
    if (!cloudId || !profile) throw new Error("Completa la configuración de tu perfil en la nube.");
    if (localPending || cloudBusy) throw new Error("Sincroniza el progreso pendiente antes de continuar.");
    updateProfileSummary();
  }
  $("reset-profile").addEventListener("click", async () => {
    if (!profileName || !window.confirm(`¿Reiniciar las estadísticas de «${profileName}» en Firebase?\n\nSe reiniciarán sus puntuaciones, historial y posiciones pendientes de repaso. Volverá a 1000 puntos de jugadas y 0 de evaluación.\n\nEl historial anterior dejará de mostrarse, pero permanecerá almacenado en Firebase.`)) return;
    resetting = true;
    $("reset-profile").disabled = true;
    $("start").disabled = true;
    try {
      homeError.textContent = "";
      selectProfile();
      const updated = ChessTraining.resetProfile(profile, Date.now());
      profile = updated;
      cloudPending = { kind: "reset", resetAt: updated.resetAt, operationId: crypto.randomUUID() };
      localPending = true;
      try { await syncCloudPending(); }
      catch (error) { cloudSaveError(error); }
    } catch (error) {
      homeError.textContent = "No se han reiniciado las estadísticas: " + errorText(error);
    } finally {
      resetting = false;
      $("start").disabled = localPending || !cloudUid || !cloudId || !profile;
      updateProfileSummary();
    }
  });

  function populateLocalImports() {
    const select = $("cloud-import-profile");
    const entries = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(storagePrefix) && !key.slice(storagePrefix.length).startsWith("cloud:")) entries.push(key.slice(storagePrefix.length));
    }
    entries.sort((a, b) => a.localeCompare(b, "es"));
    select.replaceChildren(new Option("Selecciona un perfil local", ""));
    entries.forEach(key => select.add(new Option(key, key)));
    $("cloud-import-section").hidden = !entries.length;
  }
  function showLegacyProfiles(entries) {
    const select = $("cloud-profiles");
    select.replaceChildren(new Option("Selecciona un perfil", ""));
    entries.forEach(item => select.add(new Option(`${item.name} · ${item.id.slice(0, 6)}`, item.id)));
    $("cloud-choose").hidden = false;
  }
  async function selectCloudProfile(id) {
    if (localPending) throw new Error("Sincroniza primero el progreso pendiente.");
    if (!id) {
      cloudId = null;
      cloudInfo = null;
      profile = null;
      profileName = "";
      updateProfileSummary();
      return;
    }
    const loaded = await ChessCloud.load(cloudUid, id);
    const key = cloudKey(cloudUid, id);
    const draftRaw = localStorage.getItem(draftKey(cloudUid, id));
    let restored = null;
    if (draftRaw) {
      restored = JSON.parse(draftRaw);
      if (!restored || !restored.pending || !restored.info ||
          !["decision", "reset"].includes(restored.pending.kind) ||
          !Number.isInteger(restored.info.revision) || !restored.info.generation) {
        throw new Error("La copia local pendiente tiene un formato inválido; no se ha sobrescrito.");
      }
      const operationId = restored.pending.kind === "decision" ? restored.pending.event?.id : restored.pending.operationId;
      const alreadySaved = loaded.info.lastOperation === operationId &&
        loaded.info.revision === restored.info.revision + 1;
      if (!alreadySaved && (loaded.info.revision !== restored.info.revision ||
          loaded.info.generation !== restored.info.generation)) {
        throw new Error("El perfil cambió en otro dispositivo. El progreso pendiente sigue guardado en este navegador y no se ha sobrescrito la nube.");
      }
      if (!alreadySaved && restored.pending.kind === "decision") {
        loaded.events.push(restored.pending.event);
        if (restored.pending.summary) loaded.sessions.push(restored.pending.summary);
      } else if (!alreadySaved && restored.pending.kind === "reset") {
        loaded.events = [];
        loaded.sessions = [];
        loaded.info.resetAt = restored.pending.resetAt;
      }
    }
    cloudId = id;
    cloudInfo = restored ? restored.info : loaded.info;
    cloudPending = restored ? restored.pending : null;
    profile = ChessTraining.pruneHistory(validProfile({
      version: 1, userKey: key, events: loaded.events, sessions: loaded.sessions, resetAt: loaded.info.resetAt || null
    }, key));
    profileName = loaded.info.name;
    $("show-last-move").checked = localStorage.getItem(lastMoveSettingKey(cloudUid)) === "true";
    $("cloud-profile-name").textContent = `Tu perfil: ${loaded.info.name}`;
    $("cloud-setup").hidden = true;
    $("cloud-choose").hidden = true;
    localPending = !!cloudPending;
    $("cloud-retry").hidden = !localPending;
    $("retry-save").hidden = !localPending;
    syncStatus.textContent = localPending
      ? "Hay progreso pendiente. Reintenta la sincronización antes de continuar."
      : "";
    $("cloud-status").textContent = syncStatus.textContent;
    updateProfileSummary();
    if (!localPending) publishCurrentRanking();
  }
  async function enterCloudAccount(uid) {
    cloudUid = uid;
    coachAccess = false;
    cloudId = null;
    cloudInfo = null;
    profile = null;
    profileName = "";
    $("cloud-profile-name").textContent = "";
    $("cloud-setup").hidden = true;
    $("cloud-choose").hidden = true;
    dbStatus.textContent = "La base compartida se cargará al comenzar el entrenamiento.";
    $("cloud-login").hidden = true;
    $("cloud-account").hidden = false;
    $("cloud-panel").open = true;
    try { coachAccess = !!(await ChessCloud.canExportSession(uid)); } catch (_) { coachAccess = false; }
    const assigned = await ChessCloud.accountProfile(uid);
    if (assigned) {
      await selectCloudProfile(assigned);
    } else {
      const entries = await ChessCloud.list(uid);
      if (entries.length === 1) {
        await ChessCloud.bindProfile(uid, entries[0].id);
        await selectCloudProfile(entries[0].id);
      } else if (entries.length > 1) {
        showLegacyProfiles(entries);
        $("cloud-status").textContent = "Elige una sola vez el perfil que utilizará esta cuenta.";
        syncStatus.textContent = "Elige tu perfil anterior para continuar.";
      } else {
        populateLocalImports();
        $("cloud-setup").hidden = false;
        $("cloud-status").textContent = "Escribe tu nombre para crear tu perfil.";
        syncStatus.textContent = "Configura tu perfil para guardar el progreso.";
      }
    }
    updateProfileSummary();
  }
  $("cloud-sign-in").addEventListener("click", async () => {
    setCloudBusy(true);
    try {
      const uid = await ChessCloud.signIn($("cloud-email").value.trim(), $("cloud-password").value);
      await enterCloudAccount(uid);
    } catch (error) {
      $("cloud-status").textContent = "No se pudo iniciar la sesión o cargar los perfiles: " + errorText(error);
    } finally {
      $("cloud-password").value = "";
      setCloudBusy(false);
    }
  });
  $("cloud-select").addEventListener("click", async () => {
    const id = $("cloud-profiles").value;
    if (!id) {
      $("cloud-status").textContent = "Selecciona el perfil anterior que quieres utilizar.";
      return;
    }
    if (!window.confirm("Este será el único perfil de esta cuenta. Los demás perfiles anteriores no se borrarán, pero no se podrán seleccionar desde la aplicación. ¿Continuar?")) return;
    setCloudBusy(true);
    try {
      await ChessCloud.bindProfile(cloudUid, id);
      await selectCloudProfile(id);
    }
    catch (error) {
      $("cloud-status").textContent = "No se pudo cargar el perfil: " + errorText(error);
    } finally { setCloudBusy(false); }
  });
  async function createCloudProfile(name, data) {
    if (localPending) throw new Error("Sincroniza primero el progreso pendiente.");
    if (!name.trim()) throw new Error("Escribe un nombre para el perfil.");
    const id = await ChessCloud.create(cloudUid, name.trim(), data);
    await selectCloudProfile(id);
  }
  $("cloud-create").addEventListener("click", async () => {
    setCloudBusy(true);
    try {
      await createCloudProfile($("cloud-new-name").value, { events: [], sessions: [], resetAt: null });
      $("cloud-new-name").value = "";
    } catch (error) { $("cloud-status").textContent = "No se pudo crear el perfil: " + errorText(error); }
    finally { setCloudBusy(false); }
  });
  $("cloud-import").addEventListener("click", async () => {
    setCloudBusy(true);
    try {
      const key = $("cloud-import-profile").value;
      if (!key) throw new Error("Selecciona el perfil local que quieres importar.");
      await createCloudProfile(key, readLocal(key));
      $("cloud-status").textContent = "Perfil importado como copia independiente; el original local se conserva.";
    } catch (error) { $("cloud-status").textContent = "No se pudo importar el perfil: " + errorText(error) + ". El original local se conserva."; }
    finally { setCloudBusy(false); }
  });
  $("cloud-retry").addEventListener("click", async () => {
    try { await syncCloudPending(); }
    catch (error) { cloudSaveError(error); }
  });
  $("cloud-sign-out").addEventListener("click", async () => {
    if (localPending) {
      $("cloud-status").textContent = "Sincroniza primero el progreso pendiente.";
      return;
    }
    setCloudBusy(true);
    try {
      await ChessCloud.signOut();
      cloudUid = null;
      coachAccess = false;
      session = null;
      $("coach-notes").value = "";
      $("coach-notes-panel").hidden = true;
      $("coach-export-current").hidden = true;
      $("coach-export-status").hidden = true;
      cloudId = null;
      cloudInfo = null;
      profile = null;
      profileName = "";
      catalog = null;
      rankingWriteId++;
      rankingReadId++;
      $("ranking-panel").open = false;
      $("ranking-moves").replaceChildren();
      $("ranking-evaluations").replaceChildren();
      $("ranking-sync-status").textContent = "";
      $("ranking-list-status").textContent = "";
      dbStatus.textContent = "Inicia sesión para usar la base compartida.";
      $("cloud-account").hidden = true;
      $("cloud-login").hidden = false;
      $("cloud-status").textContent = "Inicia sesión para continuar.";
      syncStatus.textContent = "Inicia sesión para guardar tu progreso en Firebase.";
      updateProfileSummary();
    } catch (error) { $("cloud-status").textContent = "No se pudo cerrar la sesión: " + errorText(error); }
    finally { setCloudBusy(false); }
  });

  function renderBoard() {
    if (!chess) return;
    const rotated = $("black-bottom").checked;
    const position = chess.board();
    board.replaceChildren();
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const r = rotated ? 7 - row : row;
        const c = rotated ? 7 - col : col;
        const coord = "abcdefgh"[c] + (8 - r);
        const piece = position[r][c];
        const square = document.createElement("button");
        square.type = "button";
        square.className = `square ${(r + c) % 2 ? "dark" : "light"}${lastReply && (phase === "analysis" || $("show-last-move").checked) && (lastReply.from === coord || lastReply.to === coord) ? " last-move" : ""}${selected === coord ? " selected" : ""}`;
        square.dataset.coord = coord;
        square.setAttribute("aria-label", coord + (piece ? ` ${piece.color === "w" ? "blanca" : "negra"} ${piece.type}` : " vacía"));
        if (piece) {
          const img = document.createElement("img");
          img.src = `assets/cburnett/${piece.color}${piece.type.toUpperCase()}.svg`;
          img.alt = "";
          square.appendChild(img);
        }
        board.appendChild(square);
      }
    }
    $("files").replaceChildren(...(rotated ? "hgfedcba" : "abcdefgh").split("").map(letter => {
      const item = document.createElement("span"); item.textContent = letter; return item;
    }));
    drawArrows();
  }
  function drawArrows() {
    arrows.replaceChildren();
    const ns = "http://www.w3.org/2000/svg";
    const rotated = $("black-bottom").checked;
    const point = coord => {
      let x = "abcdefgh".indexOf(coord[0]);
      let y = 8 - Number(coord[1]);
      if (rotated) { x = 7 - x; y = 7 - y; }
      return [x * 100 + 50, y * 100 + 50];
    };
    for (const item of [...resultArrows].reverse()) {
      const [x1, y1] = point(item.from), [x2, y2] = point(item.to);
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const endX = x2 - 20 * Math.cos(angle), endY = y2 - 20 * Math.sin(angle);
      const baseDistance = 36 * Math.cos(.55);
      const baseX = endX - baseDistance * Math.cos(angle), baseY = endY - baseDistance * Math.sin(angle);
      const line = document.createElementNS(ns, "line");
      for (const [key, value] of Object.entries({ x1, y1, x2: baseX, y2: baseY, stroke: item.color, "stroke-width": 14, "stroke-linecap": "round", opacity: .9 })) line.setAttribute(key, value);
      const head = document.createElementNS(ns, "polygon");
      const left = [endX - 36 * Math.cos(angle - .55), endY - 36 * Math.sin(angle - .55)];
      const right = [endX - 36 * Math.cos(angle + .55), endY - 36 * Math.sin(angle + .55)];
      head.setAttribute("points", `${endX},${endY} ${left.join(",")} ${right.join(",")}`);
      head.setAttribute("fill", item.color);
      arrows.append(line, head);
    }
  }
  $("black-bottom").addEventListener("change", renderBoard);
  $("show-last-move").addEventListener("change", () => {
    try {
      localStorage.setItem(lastMoveSettingKey(cloudUid), String($("show-last-move").checked));
      homeError.textContent = "";
      renderBoard();
    } catch (error) {
      $("show-last-move").checked = !$("show-last-move").checked;
      homeError.textContent = "No se pudo guardar la preferencia: " + errorText(error);
    }
  });

  function stopTimer() { clearInterval(timer); timer = null; }
  function showTime(seconds) { $("timer").textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`; }
  function startTimer() {
    stopTimer();
    deadline = Date.now() + remaining * 1000;
    if (coachAccess) currentPosition.decisionStartedAt = Date.now();
    const tick = () => {
      remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      showTime(remaining);
      if (!remaining) { stopTimer(); finishExercise(ChessTraining.timeout(), null, null); }
    };
    tick();
    if (remaining) timer = setInterval(tick, 250);
  }
  function setBusy(busy) { $("back-home").disabled = busy || localPending; }
  function formatEval(value) {
    if (!value) return "No disponible";
    return value.type === "mate" ? `Mate ${value.value > 0 ? "+" : ""}${value.value}` : `${value.value >= 0 ? "+" : ""}${(value.value / 100).toFixed(2)}`;
  }
  function resultLine(label, value, color) {
    const row = document.createElement("div");
    row.className = "result-line";
    const dot = document.createElement("span"); dot.className = "dot"; dot.style.setProperty("--dot", color);
    const text = document.createElement("span"); text.textContent = label;
    const evaluation = document.createElement("strong"); evaluation.textContent = value;
    row.append(dot, text, evaluation);
    return row;
  }
  function finishExercise(result, played, evaluation, playedSource = null) {
    if (phase !== "answering" && phase !== "evaluating") return;
    if (coachAccess) {
      coachDecisionTime();
      if (currentPosition.notes === undefined) currentPosition.notes = $("coach-notes").value.trim().slice(0, 2000);
    }
    stopTimer();
    phase = "result";
    session.completed++;
    const { outcome, delta, grade } = result;
    const event = { id: crypto.randomUUID(), date: ChessTraining.eventDate(profile, Date.now()), delta, outcome, grade, sessionId: session.id, exerciseId: currentPosition.exerciseId, exerciseEnd: true, fen: currentPosition.fen, seen: currentPosition.seen, captureSquare: currentPosition.captureSquare, lastMove: currentPosition.lastMove, positionEvaluation: currentPosition.positionEvaluation };
    if (coachAccess) event.coach = coachRecord(played, evaluation, playedSource);
    if (outcome !== "correct") event.pgn = currentPosition.raw;
    profile.events.push(event);
    let summary = null;
    if (session.completed === session.total) {
      summary = ChessTraining.summarizeSession(session, profile.events, score(profile), event.date);
      profile.sessions.push(summary);
      showSessionResult(summary);
    }
    let readyForCloud = false;
    cloudPending = { kind: "decision", event, summary };
    localPending = true;
    try {
      writeCloudDraft();
      readyForCloud = true;
    } catch (error) { cloudSaveError(error); }
    updateProfileSummary();
    $("result-title").textContent = outcome === "correct" ? "¡Correcto!" : outcome === "timeout" ? "Tiempo agotado" : "Error";
    $("result-description").textContent = `${result.label} · ${signed(delta)} puntos. Las valoraciones son desde el punto de vista de las blancas.`;
    boardStatus.textContent = "Revisa las alternativas en el tablero.";
    const colors = ["#73d891", "#f1d45b", "#f3a056"];
    resultArrows = solutions.map((move, i) => ({ from: move.uci.slice(0, 2), to: move.uci.slice(2, 4), color: colors[i] }));
    const rows = solutions.map((move, i) => resultLine(["Mejor opción", "Segunda opción", "Tercera opción"][i], `${move.san} · ${formatEval(ChessTraining.whiteScore(move.score, chess.turn()))}`, colors[i]));
    rows.push(resultLine(played ? `Tu jugada · ${played.san}` : "Tu jugada · sin respuesta", formatEval(ChessTraining.whiteScore(evaluation, chess.turn())), "#d8dfe0"));
    $("result-lines").replaceChildren(...rows);
    {
      const position = currentPosition.positionEvaluation;
      const heading = document.createElement("strong");
      heading.textContent = `Evaluación ${position.delta === 2 ? "correcta" : position.delta === 1 ? "parcialmente correcta" : "incorrecta"} · ${signed(position.delta)} ${position.delta === 2 ? "puntos" : "punto"}`;
      const detail = document.createElement("span");
      detail.textContent = `Tu respuesta: ${ChessTraining.positionLabels[position.choice]}. Stockfish: ${ChessTraining.positionLabels[position.actual]} (${formatEval(position.score)} para blancas). La puntuación mínima es 0.`;
      $("position-result").replaceChildren(heading, detail);
      $("position-result").hidden = false;
    }
    $("coach-notes-panel").hidden = true;
    $("coach-export-current").hidden = !coachAccess;
    $("coach-export-status").hidden = !coachAccess;
    $("next").textContent = session.completed >= session.total ? "Finalizar entrenamiento →" : "Siguiente ejercicio →";
    $("next").hidden = false;
    $("next").disabled = localPending;
    $("open-analysis").hidden = false;
    $("open-analysis").disabled = localPending;
    $("retry-save").hidden = !localPending;
    setBusy(false);
    renderBoard();
    if (readyForCloud) syncCloudPending().catch(cloudSaveError);
  }
  function showSessionResult(summary) {
    const box = $("session-result");
    const title = document.createElement("h3"); title.textContent = "Entrenamiento completado";
    const accuracy = document.createElement("p"); accuracy.className = "percentage"; accuracy.textContent = `${percent(summary)} % de aciertos`;
    const count = document.createElement("p"); count.textContent = `${countLabel(summary.correct, "acierto", "aciertos")} de ${summary.total} · ${countLabel(summary.best, "mejor jugada", "mejores jugadas")}`;
    const failures = document.createElement("p"); failures.textContent = `${countLabel(summary.errors, "error", "errores")} · ${summary.timeouts} sin tiempo`;
    const points = document.createElement("p"); points.textContent = `${signed(summary.points)} puntos en la sesión · ${summary.endScore} puntos totales`;
    box.replaceChildren(title, accuracy, count, failures, points);
    box.hidden = false;
  }
  $("retry-save").addEventListener("click", async () => {
    try {
      await syncCloudPending();
    } catch (error) { cloudSaveError(error); }
  });

  async function analyze(fen, count, milliseconds, background = null) {
    if (!background && !worker) worker = new Worker("engine/stockfish-19-lite-single.js");
    const engine = background ? background.engine : worker;
    const lineCount = Math.min(count, new Chess(fen).moves().length);
    return new Promise((resolve, reject) => {
      const lines = ChessTraining.engineLines(lineCount);
      let stage = "uci";
      let engineName = null;
      let finished = false;
      const guard = setTimeout(() => fail(new Error("Stockfish no respondió a tiempo.")), milliseconds + 15000);
      function cleanup() {
        clearTimeout(guard); engine.removeEventListener("message", onMessage); engine.removeEventListener("error", onError);
        if (background) background.signal.removeEventListener("abort", onAbort);
      }
      function fail(error) {
        if (finished) return;
        finished = true; cleanup(); engine.terminate(); if (worker === engine) worker = null; reject(error);
      }
      function onError() { fail(new Error("No se pudo ejecutar Stockfish en este navegador.")); }
      function onAbort() { fail(new Error("Preparación cancelada.")); }
      function onMessage(event) {
        const data = typeof event.data === "string" ? event.data : event.data && event.data.data;
        if (typeof data !== "string") return;
        for (const line of data.split(/\r?\n/)) {
          if (stage === "uci" && line.startsWith("id name ")) {
            engineName = line.slice(8).trim();
          } else if (stage === "uci" && line.startsWith("uciok")) {
            stage = "ready";
            engine.postMessage(`setoption name MultiPV value ${lineCount}`);
            engine.postMessage("ucinewgame");
            engine.postMessage("isready");
          } else if (stage === "ready" && line.startsWith("readyok")) {
            stage = "search";
            engine.postMessage("position fen " + fen);
            engine.postMessage("go movetime " + milliseconds);
          } else if (stage === "search" && line.startsWith("info ")) {
            lines.add(line);
          } else if (stage === "search" && line.startsWith("bestmove")) {
            finished = true; cleanup();
            const result = lines.result();
            if (!result) { reject(new Error("Stockfish no devolvió un análisis completo para esta posición.")); return; }
            try {
              for (const move of result) {
                const temp = new Chess(fen);
                const parsed = temp.move({ from: move.uci.slice(0, 2), to: move.uci.slice(2, 4), promotion: move.uci[4] });
                if (!parsed) throw new Error("Stockfish devolvió un movimiento inválido.");
                move.san = parsed.san;
                move.engineName = engineName;
              }
              resolve(result);
            } catch (error) { reject(error); }
          }
        }
      }
      engine.addEventListener("message", onMessage);
      engine.addEventListener("error", onError);
      if (background) {
        if (background.signal.aborted) { onAbort(); return; }
        background.signal.addEventListener("abort", onAbort, { once: true });
      }
      engine.postMessage("uci");
    });
  }
  function deepenPosition(prepared, signal, engine) {
    const fen = prepared.position.candidate.fen();
    const lines = ChessTraining.engineLines(prepared.found.length);
    let stage = "uci", stopped = false, engineName = null;
    let guard = setTimeout(() => fail("Stockfish no respondió al iniciar el análisis adicional."), 30000);
    const stop = () => {
      if (stopped) return;
      stopped = true;
      clearTimeout(guard);
      signal.removeEventListener("abort", stop);
      engine.terminate();
    };
    const fail = message => {
      stop();
      prepared.analysisError = message;
      if (livePosition === prepared) boardStatus.textContent = `${message} Se usará el análisis inicial.`;
    };
    prepared.stop = stop;
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) { stop(); return; }
    engine.addEventListener("error", () => fail("No se pudo continuar el análisis."));
    engine.addEventListener("message", event => {
      if (stopped) return;
      const data = typeof event.data === "string" ? event.data : event.data && event.data.data;
      if (typeof data !== "string") return;
      for (const line of data.split(/\r?\n/)) {
        if (stage === "uci" && line.startsWith("id name ")) {
          engineName = line.slice(8).trim();
        } else if (stage === "uci" && line.startsWith("uciok")) {
          stage = "ready";
          engine.postMessage(`setoption name MultiPV value ${prepared.found.length}`);
          engine.postMessage("isready");
        } else if (stage === "ready" && line.startsWith("readyok")) {
          stage = "search";
          engine.postMessage("position fen " + fen);
          engine.postMessage("go infinite");
        } else if (stage === "search" && line.startsWith("info ")) {
          lines.add(line);
          const result = lines.result();
          if (!result) continue;
          clearTimeout(guard);
          guard = null;
          if (result[0].depth <= prepared.found[0].depth ||
              ChessReview.isImmediateRecapture(prepared.position.captureSquare, result[0].uci)) continue;
          try {
            const parsed = result.map(move => {
              const temp = new Chess(fen);
              const played = temp.move({ from: move.uci.slice(0, 2), to: move.uci.slice(2, 4), promotion: move.uci[4] });
              if (!played) throw new Error("Stockfish devolvió un movimiento inválido.");
              return { ...move, san: played.san, engineName: engineName || prepared.found[0].engineName || null };
            });
            prepared.found = parsed;
          } catch (error) { fail("Stockfish devolvió un análisis inválido."); return; }
        } else if (stage === "search" && line.startsWith("bestmove")) {
          fail("Stockfish detuvo el análisis adicional.");
        }
      }
    });
    engine.postMessage("uci");
  }
  function getRange() {
    const range = $("interval").value.trim();
    const match = range.match(/^(\d+)\s*-\s*(\d+)$/);
    if (range && (!match || Number(match[1]) < 1 || Number(match[2]) < Number(match[1]))) throw new Error("El intervalo debe tener el formato 20-40.");
    return { start: match ? Number(match[1]) : 1, end: match ? Number(match[2]) : Infinity };
  }
  function pickPosition(tried, sourceGames, blockIndex, settings) {
    const { start, end } = settings.range;
    const sourceKey = `cloud:${blockIndex}`;
    const offset = Math.floor(Math.random() * sourceGames.length);
    for (let i = 0; i < sourceGames.length; i++) {
      const gameIndex = (offset + i) % sourceGames.length;
      const raw = sourceGames[gameIndex];
      const candidate = new Chess();
      let loaded;
      try { loaded = candidate.load_pgn(raw, { sloppy: true }); } catch (error) { continue; }
      if (!loaded) continue;
      const history = candidate.history({ verbose: true });
      const plies = ChessReview.matchingPlies(history, candidate.fen(), settings.side, start, end)
        .filter(ply => !tried.has(`${sourceKey}:${gameIndex}:${ply}`));
      if (!plies.length) continue;
      const ply = plies[Math.floor(Math.random() * plies.length)];
      tried.add(`${sourceKey}:${gameIndex}:${ply}`);
      for (let j = history.length; j > ply; j--) candidate.undo();
      if (candidate.game_over()) continue;
      const previous = history[ply - 1];
      return { candidate, raw, captureSquare: ChessReview.captureSquare(previous),
        lastMove: previous ? { from: previous.from, to: previous.to } : null };
    }
    return null;
  }
  async function loadCatalogBlock(info, uid) {
    const index = ChessCatalog.chooseBlock(info.counts);
    const text = await ChessCloud.catalogBlock(uid, info.version, index);
    const parsed = ChessCatalog.gamesIn(text);
    if (parsed.length !== info.counts[index]) throw new Error("Un bloque de la base compartida está incompleto.");
    return { index, games: parsed };
  }
  async function prepareRandomPosition(settings, info, uid, background) {
    const tried = new Set();
    let block = await loadCatalogBlock(info, uid);
    for (let attempt = 0; attempt < maxPositionAttempts; attempt++) {
      if (background && background.signal.aborted) throw new Error("Preparación cancelada.");
      const position = pickPosition(tried, block.games, block.index, settings);
      if (!position) {
        block = await loadCatalogBlock(info, uid);
        continue;
      }
      if (ChessReview.onlyPlayableMove(position.candidate)) continue;
      const found = await analyze(position.candidate.fen(), 3, candidateAnalysisMs, background);
      if (!ChessReview.isImmediateRecapture(position.captureSquare, found[0].uci)) {
        const prepared = { position, found };
        deepenPosition(prepared, background.signal, background.engine);
        background.retained = true;
        return prepared;
      }
    }
    throw new Error("No se encontró una posición válida sin jugada obligada ni recaptura inmediata entre las posiciones probadas. Amplía el intervalo y vuelve a intentarlo.");
  }
  function cancelPrefetch() {
    if (prefetch) prefetch.controller.abort();
    prefetch = null;
  }
  function startPrefetch() {
    if (prefetch || session.completed + 1 >= session.total) return;
    const controller = new AbortController();
    const promise = Promise.resolve().then(async () => {
      if (controller.signal.aborted) throw new Error("Preparación cancelada.");
      const background = { signal: controller.signal, engine: new Worker("engine/stockfish-19-lite-single.js") };
      const terminate = () => background.engine.terminate();
      controller.signal.addEventListener("abort", terminate, { once: true });
      try { return await prepareRandomPosition(session, catalog, cloudUid, background); }
      finally {
        controller.signal.removeEventListener("abort", terminate);
        if (!background.retained) background.engine.terminate();
      }
    }).then(value => ({ value }), error => ({ error }));
    prefetch = { controller, promise };
  }
  async function nextExercise() {
    phase = "preparing"; setBusy(true); stopTimer();
    $("coach-notes-panel").hidden = true;
    $("coach-notes").value = "";
    $("coach-notes").disabled = false;
    $("coach-export-current").hidden = true;
    $("coach-export-status").hidden = true;
    $("coach-export-status").textContent = "";
    $("open-analysis").hidden = true;
    $("next").hidden = true; $("result-lines").replaceChildren();
    $("position-choices").hidden = true;
    $("position-result").hidden = true;
    $("session-result").hidden = true;
    $("result-title").textContent = "Configurando entrenamiento";
    $("result-description").textContent = "Preparando la siguiente posición…";
    boardStatus.textContent = "Preparando la posición…";
    selected = null; resultArrows = []; lastReply = null;
    $("seen-before").hidden = true;
    try {
      const { start, end } = session.range;
      const review = ChessReview.chooseReview(profile.events, session.side, start, end, Math.random,
        event => event.captureSquare === null || /^[a-h][1-8]$/.test(event.captureSquare));
      let prepared = null;
      if (review) {
        const candidate = new Chess(review.fen);
        if (candidate.game_over()) throw new Error("La posición guardada para repasar ya no tiene movimientos disponibles.");
        if (!ChessReview.onlyPlayableMove(candidate)) {
          const controller = new AbortController();
          const background = { signal: controller.signal, engine: new Worker("engine/stockfish-19-lite-single.js") };
          try {
            const found = await analyze(candidate.fen(), 3, candidateAnalysisMs, background);
            if (!ChessReview.isImmediateRecapture(review.captureSquare, found[0].uci)) {
              const previous = review.lastMove;
              const lastMove = previous && /^[a-h][1-8]$/.test(previous.from) && /^[a-h][1-8]$/.test(previous.to)
                ? { from: previous.from, to: previous.to } : null;
              prepared = { position: { candidate, raw: review.pgn || "Partida original no disponible.", captureSquare: review.captureSquare, lastMove }, found };
              deepenPosition(prepared, controller.signal, background.engine);
              background.retained = true;
            }
          } finally { if (!background.retained) background.engine.terminate(); }
        }
      }
      if (!prepared) {
        if (prefetch) {
          const pending = prefetch;
          prefetch = null;
          const result = await pending.promise;
          if (result.error) throw result.error;
          prepared = result.value;
        } else {
          const controller = new AbortController();
          const background = { signal: controller.signal, engine: new Worker("engine/stockfish-19-lite-single.js") };
          try { prepared = await prepareRandomPosition(session, catalog, cloudUid, background); }
          finally { if (!background.retained) background.engine.terminate(); }
        }
      }
      const { position, found } = prepared;
      solutions = found;
      livePosition = prepared;
      if (session.completed + 1 >= session.total) cancelPrefetch();
      chess = position.candidate;
      currentPosition = { fen: chess.fen(), raw: position.raw, captureSquare: position.captureSquare, lastMove: position.lastMove, seen: ChessReview.seenBefore(profile.events, chess.fen()), exerciseId: crypto.randomUUID() };
      lastReply = position.lastMove;
      $("seen-before").hidden = !currentPosition.seen;
      $("game-log").textContent = position.raw;
      $("black-bottom").checked = chess.turn() === "b";
      updateExerciseLabel();
      renderBoard();
      phase = "position-evaluation";
      if (coachAccess) { currentPosition.evaluationStartedAt = Date.now(); $("coach-notes-panel").hidden = false; }
      remaining = session.seconds;
      showTime(remaining);
      $("result-title").textContent = "Evalúa la posición";
      $("result-description").textContent = "";
      $("position-choices").hidden = false;
      boardStatus.textContent = prepared.analysisError
        ? `${prepared.analysisError} Se usará el análisis inicial.`
        : `Juegan ${chess.turn() === "w" ? "blancas" : "negras"}.`;
      startPrefetch();
    } catch (error) {
      cancelPrefetch();
      phase = "error";
      $("result-title").textContent = "No se pudo preparar";
      $("result-description").textContent = errorText(error);
      boardStatus.textContent = "Vuelve a inicio para comprobar la base de datos o reintentar.";
    } finally { setBusy(false); }
  }
  for (const choice of Object.keys(ChessTraining.positionLabels)) {
    $(`position-${choice}`).addEventListener("click", () => {
      if (phase !== "position-evaluation") return;
      livePosition.stop();
      solutions = livePosition.found;
      livePosition = null;
      if (coachAccess) currentPosition.evaluationMs = Math.max(0, Date.now() - currentPosition.evaluationStartedAt);
      currentPosition.positionEvaluation = ChessTraining.gradePosition(solutions[0].score, chess.turn(), choice);
      $("position-choices").hidden = true;
      phase = "answering";
      $("result-title").textContent = "Tu turno";
      $("result-description").textContent = "Selecciona la pieza y después su casilla de destino. Verás el resultado de tu evaluación al terminar el ejercicio.";
      startTimer();
    });
  }
  function updateExerciseLabel() {
    $("exercise-label").textContent = `Ejercicio ${session.completed + 1} de ${session.total}`;
  }
  function stopAnalysis() {
    clearTimeout(analysisGuard);
    analysisGuard = null;
    if (analysisWorker) analysisWorker.terminate();
    analysisWorker = null;
  }
  function updateAnalysis() {
    stopAnalysis();
    selected = null;
    analysisBest = null;
    const last = analysisMoves[analysisIndex - 1];
    lastReply = last ? { from: last.from, to: last.to } : null;
    resultArrows = [];
    renderBoard();
    $("analysis-back").disabled = analysisIndex === 0;
    $("analysis-forward").disabled = analysisIndex >= analysisMoves.length;
    $("analysis-retry").hidden = true;
    $("analysis-line").textContent = "";
    boardStatus.textContent = `Análisis libre · juegan ${chess.turn() === "w" ? "blancas" : "negras"}.`;
    if (chess.game_over()) {
      $("analysis-status").textContent = chess.in_checkmate() ? "Jaque mate." : "Partida terminada en tablas.";
      return;
    }
    $("analysis-status").textContent = "Stockfish está analizando una línea…";
    try {
      const engine = new Worker("engine/stockfish-19-lite-single.js");
      analysisWorker = engine;
      const fen = chess.fen();
      const side = chess.turn();
      let stage = "uci";
      const fail = message => {
        if (analysisWorker !== engine) return;
        stopAnalysis();
        $("analysis-status").textContent = message;
        $("analysis-retry").hidden = false;
      };
      analysisGuard = setTimeout(() => fail("Stockfish no respondió. Reintenta el análisis."), 30000);
      engine.addEventListener("error", () => fail("No se pudo ejecutar Stockfish. Reintenta el análisis."));
      engine.addEventListener("message", event => {
        if (analysisWorker !== engine) return;
        const data = typeof event.data === "string" ? event.data : event.data && event.data.data;
        if (typeof data !== "string") return;
        for (const line of data.split(/\r?\n/)) {
          if (stage === "uci" && line.startsWith("uciok")) {
            stage = "ready";
            engine.postMessage("setoption name MultiPV value 1");
            engine.postMessage("isready");
          } else if (stage === "ready" && line.startsWith("readyok")) {
            stage = "search";
            engine.postMessage("position fen " + fen);
            engine.postMessage("go infinite");
          } else if (stage === "search" && line.startsWith("info ")) {
            const parts = line.split(/\s+/), scoreIndex = parts.indexOf("score"), pvIndex = parts.indexOf("pv");
            if (scoreIndex < 0 || pvIndex < 0 || !["cp", "mate"].includes(parts[scoreIndex + 1]) ||
                parts.includes("lowerbound") || parts.includes("upperbound")) continue;
            const value = Number(parts[scoreIndex + 2]);
            if (!Number.isFinite(value)) continue;
            const temp = new Chess(fen);
            const pv = [];
            for (const uci of parts.slice(pvIndex + 1)) {
              let move;
              try { move = temp.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); }
              catch (error) { fail("Stockfish devolvió una variante inválida. Reintenta el análisis."); return; }
              if (!move) { fail("Stockfish devolvió una variante inválida. Reintenta el análisis."); return; }
              pv.push(move.san);
            }
            if (!pv.length) continue;
            clearTimeout(analysisGuard);
            analysisBest = parts[pvIndex + 1];
            $("analysis-forward").disabled = false;
            const depthIndex = parts.indexOf("depth");
            const depth = depthIndex >= 0 ? ` · profundidad ${parts[depthIndex + 1]}` : "";
            const whiteScore = ChessTraining.whiteScore({ type: parts[scoreIndex + 1], value }, side);
            $("analysis-status").textContent = `Evaluación para blancas: ${formatEval(whiteScore)}${depth}`;
            $("analysis-line").textContent = `Línea: ${pv.join(" ")}`;
          } else if (stage === "search" && line.startsWith("bestmove")) {
            fail("Stockfish detuvo el análisis. Puedes reintentarlo.");
          }
        }
      });
      engine.postMessage("uci");
    } catch (error) {
      stopAnalysis();
      $("analysis-status").textContent = "No se pudo iniciar Stockfish: " + errorText(error);
      $("analysis-retry").hidden = false;
    }
  }
  $("open-analysis").addEventListener("click", () => {
    if (phase !== "result" || localPending) return;
    analysisSnapshot = { fen: chess.fen(), arrows: resultArrows, lastReply };
    analysisMoves = [];
    analysisIndex = 0;
    phase = "analysis";
    $("open-analysis").hidden = true;
    $("next").hidden = true;
    $("analysis-panel").hidden = false;
    updateAnalysis();
  });
  $("analysis-back").addEventListener("click", () => {
    if (phase !== "analysis" || analysisIndex === 0) return;
    chess.undo();
    analysisIndex--;
    updateAnalysis();
  });
  $("analysis-forward").addEventListener("click", () => {
    if (phase !== "analysis") return;
    const uci = analysisBest;
    const move = analysisIndex < analysisMoves.length ? analysisMoves[analysisIndex] :
      uci ? { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] } : null;
    if (!move) return;
    const played = chess.move(move);
    if (!played) {
      $("analysis-status").textContent = "No se pudo aplicar la jugada del análisis. Reintenta el motor.";
      $("analysis-retry").hidden = false;
      return;
    }
    if (analysisIndex === analysisMoves.length) analysisMoves.push({ from: played.from, to: played.to, promotion: played.promotion, san: played.san });
    analysisIndex++;
    updateAnalysis();
  });
  $("analysis-retry").addEventListener("click", updateAnalysis);
  $("close-analysis").addEventListener("click", () => {
    if (phase !== "analysis") return;
    stopAnalysis();
    chess = new Chess(analysisSnapshot.fen);
    resultArrows = analysisSnapshot.arrows;
    lastReply = analysisSnapshot.lastReply;
    selected = null;
    phase = "result";
    $("analysis-panel").hidden = true;
    $("open-analysis").hidden = false;
    $("next").hidden = false;
    boardStatus.textContent = "Revisa las alternativas en el tablero.";
    renderBoard();
  });
  board.addEventListener("click", async event => {
    const square = event.target.closest(".square");
    if (!square || !["answering", "analysis"].includes(phase)) return;
    if (phase === "analysis") {
      const coord = square.dataset.coord;
      const piece = chess.get(coord);
      if (!selected || (piece && piece.color === chess.turn())) {
        if (piece && piece.color === chess.turn()) selected = coord;
        renderBoard();
        return;
      }
      const from = selected;
      selected = null;
      let move;
      try { move = chess.move({ from, to: coord, promotion: "q" }); } catch (error) { move = null; }
      if (!move) { boardStatus.textContent = "Movimiento ilegal. Prueba otra casilla."; renderBoard(); return; }
      analysisMoves = analysisMoves.slice(0, analysisIndex);
      analysisMoves.push({ from: move.from, to: move.to, promotion: move.promotion, san: move.san });
      analysisIndex++;
      updateAnalysis();
      return;
    }
    if (Date.now() >= deadline) { finishExercise(ChessTraining.timeout(), null, null); return; }
    const coord = square.dataset.coord;
    const piece = chess.get(coord);
    if (!selected || (piece && piece.color === chess.turn())) {
      if (piece && piece.color === chess.turn()) selected = coord;
      renderBoard(); return;
    }
    let move;
    try { move = chess.move({ from: selected, to: coord, promotion: "q" }); } catch (error) { move = null; }
    selected = null;
    if (!move) { boardStatus.textContent = "Movimiento ilegal. Prueba otra casilla."; renderBoard(); return; }
    if (coachAccess) {
      coachDecisionTime();
      currentPosition.notes = $("coach-notes").value.trim().slice(0, 2000);
      $("coach-notes").disabled = true;
    }
    stopTimer();
    phase = "evaluating"; setBusy(true);
    const moveFen = chess.fen();
    const isMate = chess.in_checkmate();
    const isDraw = chess.in_draw();
    chess.undo();
    renderBoard();
    boardStatus.textContent = "Valorando tu jugada…";
    try {
      const found = solutions.find(solution => solution.uci === move.from + move.to + (move.promotion || ""));
      let evaluation, playedSource;
      const playedUci = move.from + move.to + (move.promotion || "");
      if (found) { evaluation = found.score; playedSource = { kind: "multipv", depth: found.depth, pv: found.pv || [playedUci] }; }
      else if (isMate) { evaluation = { type: "mate", value: 1 }; playedSource = { kind: "terminal", pv: [playedUci] }; }
      else if (isDraw) { evaluation = { type: "cp", value: 0 }; playedSource = { kind: "terminal", pv: [playedUci] }; }
      else {
        const answer = await analyze(moveFen, 1, moveAnalysisMs);
        evaluation = { type: answer[0].score.type, value: -answer[0].score.value };
        playedSource = { kind: "after-move", depth: answer[0].depth, pv: [playedUci, ...(answer[0].pv || [answer[0].uci])] };
      }
      const isBest = solutions[0].uci === move.from + move.to + (move.promotion || "");
      const result = ChessTraining.gradeMove(solutions[0].score, evaluation, isBest);
      finishExercise(result, move, evaluation, playedSource);
    } catch (error) {
      phase = "answering";
      if (coachAccess) { currentPosition.notes = undefined; $("coach-notes").disabled = false; }
      boardStatus.textContent = "No se pudo valorar la jugada: " + errorText(error) + ". Inténtalo de nuevo.";
      startTimer();
    } finally { if (phase !== "preparing") setBusy(false); }
  });
  $("start").addEventListener("click", async () => {
    $("start").disabled = true;
    try {
      homeError.textContent = "";
      selectProfile();
      dbStatus.textContent = "Comprobando la base compartida…";
      catalog = await ChessCloud.catalogInfo(cloudUid);
      dbStatus.textContent = `Base compartida · ${catalog.counts.reduce((sum, count) => sum + count, 0)} partidas.`;
      if (typeof window.Chess !== "function") throw new Error("La biblioteca de ajedrez aún no está disponible.");
      const seconds = Number($("timer-input").value), total = Number($("puzzle-count").value);
      const side = $("side").value;
      if (!Number.isInteger(seconds) || seconds < 5 || seconds > 3600) throw new Error("El tiempo debe estar entre 5 y 3600 segundos.");
      if (!Number.isInteger(total) || total < 1 || total > 500) throw new Error("El número de ejercicios debe estar entre 1 y 500.");
      if (!["random", "w", "b"].includes(side)) throw new Error("Elige un color válido.");
      const range = getRange();
      session = { id: crypto.randomUUID(), startedAt: new Date().toISOString(), seconds, total, side, range, completed: 0 };
      $("active-user").textContent = profileName;
      $("home").hidden = true; $("training").hidden = false;
      showTime(seconds);
      await nextExercise();
    } catch (error) { homeError.textContent = errorText(error); }
    finally { $("start").disabled = resetting || localPending || cloudBusy || !cloudUid || !cloudId || !profile; }
  });
  $("next").addEventListener("click", () => {
    if (session.completed >= session.total) {
      cancelPrefetch();
      phase = "home"; $("training").hidden = true; $("home").hidden = false;
    } else nextExercise();
  });
  $("back-home").addEventListener("click", () => {
    cancelPrefetch();
    if (livePosition) livePosition.stop();
    livePosition = null;
    stopAnalysis();
    $("analysis-panel").hidden = true;
    stopTimer(); phase = "home"; $("training").hidden = true; $("home").hidden = false;
  });
  window.addEventListener("beforeunload", event => {
    if (localPending) { event.preventDefault(); event.returnValue = ""; }
  });
  (async () => {
    setCloudBusy(true);
    try {
      const uid = await ChessCloud.currentUser();
      if (uid) await enterCloudAccount(uid);
    } catch (error) {
      $("cloud-status").textContent = "No se pudo recuperar la sesión: " + errorText(error);
      $("cloud-panel").open = true;
    } finally { setCloudBusy(false); }
  })();
})();
