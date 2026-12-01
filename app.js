(() => {
  const $ = id => document.getElementById(id);
  const userInput = $("username");
  const dbStatus = $("db-status");
  const syncStatus = $("sync-status");
  const boardStatus = $("board-status");
  const homeError = $("home-error");
  const board = $("chessboard");
  const arrows = $("arrows");
  const storagePrefix = "ajedrez.profile.";
  const candidateAnalysisMs = 15000;
  const moveAnalysisMs = 10000;
  let games = [];
  let chess;
  let profile = null;
  let profileKey = "";
  let session = null;
  let currentPosition = null;
  let pendingContinuation = null;
  let lastReply = null;
  let selected = null;
  let solutions = [];
  let resultArrows = [];
  let timer = null;
  let deadline = 0;
  let remaining = 0;
  let phase = "home";
  let worker = null;
  let syncing = null;
  let syncAgain = false;
  let handleDB;
  let rememberedHandle = null;
  let localPending = false;
  let resetting = false;
  let selectedFile = null;
  let fileSelectionVersion = 0;
  let explicitlySelected = false;
  new MutationObserver(() => { $("training-sync").textContent = syncStatus.textContent; }).observe(syncStatus, { childList: true, characterData: true, subtree: true });
  $("training-sync").textContent = syncStatus.textContent;

  function userKey(name) { return name.trim().normalize("NFKC").toLocaleLowerCase("es"); }
  function errorText(error) {
    return error && (error.result?.error?.message || error.message) || String(error);
  }
  function validProfile(data, key) {
    if (!data || data.version !== 1 || data.userKey !== key || !Array.isArray(data.events) ||
        data.events.some(e => !e || typeof e.id !== "string" || typeof e.date !== "string" || Number.isNaN(Date.parse(e.date)) || !Number.isInteger(e.delta))) {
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
  function mergeEvents(a, b) {
    const events = new Map();
    for (const event of [...a, ...b]) {
      const previous = events.get(event.id);
      if (previous && JSON.stringify(previous) !== JSON.stringify(event)) throw new Error("Hay un conflicto en el historial; no se ha sobrescrito.");
      events.set(event.id, event);
    }
    return [...events.values()].sort((x, y) => x.date.localeCompare(y.date) || x.id.localeCompare(y.id));
  }
  function score(data) { return 1000 + data.events.reduce((sum, event) => sum + event.delta, 0); }
  function writeLocal(data) { localStorage.setItem(storagePrefix + data.userKey, JSON.stringify(data)); }
  function updateProfileSummary() {
    $("reset-profile").disabled = resetting || !userInput.value.trim();
    if (!profile || profileKey !== userKey(userInput.value)) {
      $("profile-summary").textContent = "";
      $("history").hidden = true;
      $("session-history").hidden = true;
      return;
    }
    $("score").textContent = score(profile);
    $("profile-summary").textContent = `${score(profile)} puntos · ${countLabel(profile.events.length, "decisión guardada", "decisiones guardadas")}`;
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
  }
  function percent(session) { return Math.round(session.correct * 100 / session.total); }
  function signed(value) { return `${value > 0 ? "+" : ""}${value}`; }
  function countLabel(value, singular, plural) { return `${value} ${value === 1 ? singular : plural}`; }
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
  async function synchronize() {
    if (!profile || !window.ajedrezDrive.isSignedIn()) return;
    if (syncing) { syncAgain = true; return syncing; }
    const key = profileKey;
    syncing = (async () => {
      do {
        syncAgain = false;
        const remote = await window.ajedrezDrive.load(key);
        const remoteProfile = remote ? validProfile(remote, key) : null;
        let local = readLocal(key);
        local.events = mergeEvents(local.events, remoteProfile ? remoteProfile.events : []);
        local.sessions = mergeEvents(local.sessions, remoteProfile ? remoteProfile.sessions : []);
        const resets = [local.resetAt, remoteProfile && remoteProfile.resetAt];
        if (profileKey === key) {
          local.events = mergeEvents(local.events, profile.events);
          local.sessions = mergeEvents(local.sessions, profile.sessions);
          resets.push(profile.resetAt);
        }
        local.resetAt = resets.filter(Boolean).sort((a, b) => Date.parse(b) - Date.parse(a))[0] || null;
        local = ChessTraining.pruneHistory(local);
        writeLocal(local);
        if (profileKey === key) { profile = local; updateProfileSummary(); }
        await window.ajedrezDrive.save(key, local);
      } while (syncAgain && profileKey === key);
      if (profileKey === key) syncStatus.textContent = "Historial guardado en Google Drive.";
    })();
    try { await syncing; }
    catch (error) {
      syncStatus.textContent = "No se ha sincronizado con Drive: " + errorText(error) + " El progreso local sigue pendiente.";
      throw error;
    } finally { syncing = null; }
  }
  function selectProfile() {
    const name = userInput.value.trim();
    if (!name) throw new Error("Escribe un usuario para continuar.");
    profileKey = userKey(name);
    profile = readLocal(profileKey);
    updateProfileSummary();
  }
  userInput.addEventListener("change", () => {
    try { selectProfile(); homeError.textContent = ""; }
    catch (error) { profile = null; updateProfileSummary(); homeError.textContent = errorText(error); }
  });
  userInput.addEventListener("input", updateProfileSummary);
  $("reset-profile").addEventListener("click", async () => {
    if (!window.ajedrezDrive.isSignedIn()) {
      homeError.textContent = "Conecta Google Drive antes de reiniciar las estadísticas.";
      return;
    }
    const name = userInput.value.trim();
    if (!name || !window.confirm(`¿Reiniciar las estadísticas de «${name}»?\n\nSe borrarán su puntuación, historial y posiciones pendientes de repaso. Volverá a 1000 puntos. Esta acción no se puede deshacer.`)) return;
    resetting = true;
    $("reset-profile").disabled = true;
    $("connect-drive").disabled = true;
    $("start").disabled = true;
    userInput.disabled = true;
    let resetSaved = false;
    try {
      homeError.textContent = "";
      if (syncing) await syncing;
      selectProfile();
      await synchronize();
      const updated = ChessTraining.resetProfile(profile, Date.now());
      writeLocal(updated);
      profile = updated;
      resetSaved = true;
      updateProfileSummary();
      syncStatus.textContent = "Estadísticas reiniciadas aquí; sincronizando con Drive…";
      await synchronize();
      syncStatus.textContent = "Estadísticas reiniciadas y guardadas en Drive.";
    } catch (error) {
      homeError.textContent = resetSaved
        ? "Estadísticas reiniciadas en este dispositivo, pero pendientes de sincronizar con Drive: " + errorText(error)
        : "No se han reiniciado las estadísticas: " + errorText(error);
    } finally {
      resetting = false;
      userInput.disabled = false;
      $("reset-profile").disabled = !name;
      $("connect-drive").disabled = false;
      $("start").disabled = false;
    }
  });
  $("connect-drive").addEventListener("click", async () => {
    try {
      selectProfile();
      homeError.textContent = "";
      $("connect-drive").disabled = true;
      $("start").disabled = true;
      syncStatus.textContent = "Conectando con Google Drive…";
      if (!window.ajedrezDrive.isSignedIn()) await window.ajedrezDrive.signIn();
      await synchronize();
      $("connect-drive").textContent = "Sincronizar Drive";
      if (!explicitlySelected) {
        const selectionVersion = fileSelectionVersion;
        try {
          dbStatus.textContent = "Buscando la base de partidas en Drive…";
          const file = await window.ajedrezDrive.loadDatabase();
          if (selectionVersion === fileSelectionVersion) {
            if (file) await loadFile(file, "drive", selectionVersion);
            else dbStatus.textContent = games.length ? "No hay PGN en Drive; se conserva el archivo local cargado." : "No hay PGN en Drive. Selecciona uno para empezar.";
          }
        } catch (error) {
          dbStatus.textContent = "No se pudo cargar el PGN de Drive: " + errorText(error);
        }
      }
    } catch (error) {
      syncStatus.textContent = "No se ha conectado o sincronizado: " + errorText(error);
    } finally {
      $("connect-drive").disabled = false;
      $("start").disabled = false;
      $("save-pgn").disabled = !selectedFile || !window.ajedrezDrive.isSignedIn();
    }
  });
  window.ajedrezDrive.initialize().catch(error => {
    syncStatus.textContent = "Drive no disponible: " + errorText(error);
  });

  function openHandleDB() {
    if (handleDB) return handleDB;
    handleDB = new Promise((resolve, reject) => {
      const request = indexedDB.open("ajedrez-archivos", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("files");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return handleDB;
  }
  async function handleStore(mode, value) {
    const db = await openHandleDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("files", mode);
      const store = tx.objectStore("files");
      const request = mode === "readonly" ? store.get("pgn") : store.put(value, "pgn");
      let result;
      request.onsuccess = () => { result = request.result; };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("No se pudo guardar la referencia al archivo."));
    });
  }
  async function loadFile(file, source = "local", expectedVersion = fileSelectionVersion) {
    dbStatus.textContent = `Leyendo ${file.name}…`;
    const text = await file.text();
    if (expectedVersion !== fileSelectionVersion) return;
    const parsed = text.replace(/^\uFEFF/, "").trim().split(/\r?\n\s*\r?\n(?=\s*\[[A-Za-z0-9_]+\s+")/).filter(part => part.trim());
    if (!parsed.length) throw new Error("El archivo PGN está vacío.");
    games = parsed;
    selectedFile = file;
    if (source === "local") localStorage.setItem("ajedrez.lastFile", file.name);
    $("save-pgn").disabled = !window.ajedrezDrive.isSignedIn();
    dbStatus.textContent = `${file.name} ${source === "drive" ? "(Drive)" : "(archivo local)"} · ${games.length} partida${games.length === 1 ? "" : "s"} cargada${games.length === 1 ? "" : "s"}.`;
  }
  $("save-pgn").addEventListener("click", async () => {
    if (!selectedFile) return;
    $("save-pgn").disabled = true;
    $("btn-db").disabled = true;
    $("connect-drive").disabled = true;
    $("start").disabled = true;
    try {
      dbStatus.textContent = "Subiendo la base de partidas a Drive…";
      await window.ajedrezDrive.saveDatabase(selectedFile, (uploaded, total) => {
        dbStatus.textContent = `Subiendo PGN a Drive: ${Math.floor(uploaded * 100 / total)} %.`;
      });
      dbStatus.textContent = "Base de partidas guardada en Drive. Se cargará al conectar en otros dispositivos.";
    } catch (error) { dbStatus.textContent = "No se pudo guardar el PGN en Drive: " + errorText(error); }
    finally {
      $("save-pgn").disabled = !window.ajedrezDrive.isSignedIn();
      $("btn-db").disabled = false;
      $("connect-drive").disabled = false;
      $("start").disabled = false;
    }
  });
  $("btn-db").addEventListener("click", async () => {
    try {
      if (window.showOpenFilePicker) {
        if (rememberedHandle) {
          const handle = rememberedHandle;
          rememberedHandle = null;
          $("btn-db").textContent = "Elegir PGN";
          if (await handle.requestPermission({ mode: "read" }) === "granted") {
            explicitlySelected = true; fileSelectionVersion++;
            await loadFile(await handle.getFile());
            return;
          }
          dbStatus.textContent = "Permiso denegado. Elige el archivo PGN de nuevo.";
          return;
        }
        const handles = await window.showOpenFilePicker({ types: [{ description: "Partidas PGN", accept: { "application/x-chess-pgn": [".pgn"], "text/plain": [".txt"] } }], multiple: false });
        const handle = handles[0];
        explicitlySelected = true; fileSelectionVersion++;
        await loadFile(await handle.getFile());
        try { await handleStore("readwrite", handle); }
        catch (error) { dbStatus.textContent += " No se pudo recordar el archivo: " + errorText(error); }
      } else $("db-file").click();
    } catch (error) {
      if (error.name !== "AbortError") dbStatus.textContent = "No se pudo cargar el archivo: " + errorText(error);
    }
  });
  $("db-file").addEventListener("change", async event => {
    const file = event.target.files[0];
    if (!file) return;
    explicitlySelected = true; fileSelectionVersion++;
    try { await loadFile(file); }
    catch (error) { dbStatus.textContent = "No se pudo cargar el archivo: " + errorText(error); }
    event.target.value = "";
  });
  async function restoreFile() {
    const selectionVersion = fileSelectionVersion;
    const last = localStorage.getItem("ajedrez.lastFile");
    if (last) dbStatus.textContent = `Último archivo: ${last}. Selecciónalo de nuevo si es necesario.`;
    if (!window.showOpenFilePicker) return;
    try {
      const handle = await handleStore("readonly");
      if (handle && await handle.queryPermission({ mode: "read" }) === "granted") await loadFile(await handle.getFile(), "local", selectionVersion);
      else if (handle && selectionVersion === fileSelectionVersion) {
        rememberedHandle = handle;
        $("btn-db").textContent = "Recuperar PGN";
      }
    } catch (error) { dbStatus.textContent = "No se pudo recuperar el último archivo: " + errorText(error); }
  }
  restoreFile();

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
        square.className = `square ${(r + c) % 2 ? "dark" : "light"}${lastReply && (lastReply.from === coord || lastReply.to === coord) ? " last-move" : ""}${selected === coord ? " selected" : ""}`;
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

  function stopTimer() { clearInterval(timer); timer = null; }
  function showTime(seconds) { $("timer").textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`; }
  function startTimer() {
    stopTimer();
    deadline = Date.now() + remaining * 1000;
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
  function finishExercise(result, played, evaluation, continuation = null, terminalReason = "") {
    if (phase !== "answering" && phase !== "evaluating") return;
    stopTimer();
    phase = "result";
    const finished = !continuation;
    if (finished) session.completed++;
    const { outcome, delta, grade } = result;
    const event = { id: crypto.randomUUID(), date: ChessTraining.eventDate(profile, Date.now()), delta, outcome, grade, sessionId: session.id, exerciseId: currentPosition.exerciseId, exerciseEnd: finished, fen: currentPosition.fen, seen: currentPosition.seen };
    if (outcome !== "correct") event.pgn = currentPosition.raw;
    profile.events.push(event);
    if (finished && session.completed === session.total) {
      const summary = ChessTraining.summarizeSession(session, profile.events, score(profile), event.date);
      profile.sessions.push(summary);
      showSessionResult(summary);
    }
    try { writeLocal(profile); }
    catch (error) { localPending = true; syncStatus.textContent = "No se ha podido guardar el progreso local: " + errorText(error) + ". Reintenta el guardado antes de continuar."; }
    updateProfileSummary();
    if (!localPending && window.ajedrezDrive.isSignedIn()) synchronize().catch(() => {});
    else if (!localPending) syncStatus.textContent = "Progreso guardado solo en este navegador. Conecta Drive para sincronizar.";
    $("result-title").textContent = outcome === "correct" ? "¡Correcto!" : outcome === "timeout" ? "Tiempo agotado" : "Error";
    $("result-description").textContent = `${result.label} · ${signed(delta)} puntos. ${terminalReason ? terminalReason + " " : ""}Las valoraciones son desde el lado que juega.`;
    boardStatus.textContent = "Revisa las alternativas en el tablero.";
    const colors = ["#73d891", "#f1d45b", "#f3a056"];
    resultArrows = solutions.map((move, i) => ({ from: move.uci.slice(0, 2), to: move.uci.slice(2, 4), color: colors[i] }));
    const rows = solutions.map((move, i) => resultLine(["Mejor opción", "Segunda opción", "Tercera opción"][i], `${move.san} · ${formatEval(move.score)}`, colors[i]));
    rows.push(resultLine(played ? `Tu jugada · ${played.san}` : "Tu jugada · sin respuesta", formatEval(evaluation), "#d8dfe0"));
    $("result-lines").replaceChildren(...rows);
    $("next").textContent = session.completed >= session.total ? "Finalizar entrenamiento →" : "Siguiente ejercicio →";
    $("next").hidden = !finished;
    $("next").disabled = localPending;
    $("retry-save").hidden = !localPending;
    setBusy(false);
    renderBoard();
    pendingContinuation = continuation ? { ...continuation, feedback: `${result.label} (${played.san}) · ${signed(delta)} puntos.` } : null;
    if (continuation && !localPending) continueSequence();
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
  $("retry-save").addEventListener("click", () => {
    try {
      writeLocal(profile);
      localPending = false;
      $("retry-save").hidden = true;
      $("next").disabled = false;
      setBusy(false);
      if (window.ajedrezDrive.isSignedIn()) synchronize().catch(() => {});
      else syncStatus.textContent = "Progreso guardado solo en este navegador. Conecta Drive para sincronizar.";
      if (pendingContinuation) continueSequence();
    } catch (error) { syncStatus.textContent = "No se ha podido guardar el progreso local: " + errorText(error); }
  });

  async function analyze(fen, count, milliseconds) {
    if (!worker) worker = new Worker("engine/stockfish.js");
    const engine = worker;
    return new Promise((resolve, reject) => {
      const lines = new Map();
      let stage = "uci";
      let finished = false;
      const guard = setTimeout(() => fail(new Error("Stockfish no respondió a tiempo.")), milliseconds + 15000);
      function cleanup() { clearTimeout(guard); engine.removeEventListener("message", onMessage); engine.removeEventListener("error", onError); }
      function fail(error) {
        if (finished) return;
        finished = true; cleanup(); engine.terminate(); if (worker === engine) worker = null; reject(error);
      }
      function onError() { fail(new Error("No se pudo ejecutar Stockfish en este navegador.")); }
      function onMessage(event) {
        const data = typeof event.data === "string" ? event.data : event.data && event.data.data;
        if (typeof data !== "string") return;
        for (const line of data.split(/\r?\n/)) {
          if (stage === "uci" && line.startsWith("uciok")) {
            stage = "ready";
            engine.postMessage(`setoption name MultiPV value ${count}`);
            engine.postMessage("ucinewgame");
            engine.postMessage("isready");
          } else if (stage === "ready" && line.startsWith("readyok")) {
            stage = "search";
            engine.postMessage("position fen " + fen);
            engine.postMessage("go movetime " + milliseconds);
          } else if (stage === "search" && line.startsWith("info ")) {
            const parts = line.split(/\s+/), scoreIndex = parts.indexOf("score"), pvIndex = parts.indexOf("pv"), multiIndex = parts.indexOf("multipv");
            if (scoreIndex < 0 || pvIndex < 0 || !parts[pvIndex + 1] || !["cp", "mate"].includes(parts[scoreIndex + 1])) continue;
            const value = Number(parts[scoreIndex + 2]);
            if (!Number.isFinite(value)) continue;
            const index = multiIndex < 0 ? 1 : Number(parts[multiIndex + 1]);
            lines.set(index, { uci: parts[pvIndex + 1], score: { type: parts[scoreIndex + 1], value } });
          } else if (stage === "search" && line.startsWith("bestmove")) {
            finished = true; cleanup();
            const result = [...lines.entries()].sort((a, b) => a[0] - b[0]).map(entry => entry[1]);
            if (!result.length) { reject(new Error("Stockfish no devolvió valoraciones para esta posición.")); return; }
            try {
              for (const move of result) {
                const temp = new Chess(fen);
                const parsed = temp.move({ from: move.uci.slice(0, 2), to: move.uci.slice(2, 4), promotion: move.uci[4] });
                if (!parsed) throw new Error("Stockfish devolvió un movimiento inválido.");
                move.san = parsed.san;
              }
              resolve(result);
            } catch (error) { reject(error); }
          }
        }
      }
      engine.addEventListener("message", onMessage);
      engine.addEventListener("error", onError);
      engine.postMessage("uci");
    });
  }
  function getRange() {
    const range = $("interval").value.trim();
    const match = range.match(/^(\d+)\s*-\s*(\d+)$/);
    if (range && (!match || Number(match[1]) < 1 || Number(match[2]) < Number(match[1]))) throw new Error("El intervalo debe tener el formato 20-40.");
    return { start: match ? Number(match[1]) : 1, end: match ? Number(match[2]) : Infinity };
  }
  function pickPosition() {
    const { start, end } = session.range;
    const review = ChessReview.chooseReview(profile.events, session.side, start, end);
    if (review) {
      const candidate = new Chess(review.fen);
      if (candidate.game_over()) throw new Error("La posición guardada para repasar ya no tiene movimientos disponibles.");
      return { candidate, raw: review.pgn || "Partida original no disponible." };
    }
    const offset = Math.floor(Math.random() * games.length);
    for (let i = 0; i < games.length; i++) {
      const raw = games[(offset + i) % games.length];
      const candidate = new Chess();
      let loaded;
      try { loaded = candidate.load_pgn(raw, { sloppy: true }); } catch (error) { continue; }
      if (!loaded) continue;
      const history = candidate.history({ verbose: true });
      const plies = ChessReview.matchingPlies(history, candidate.fen(), session.side, start, end);
      if (!plies.length) continue;
      const ply = plies[Math.floor(Math.random() * plies.length)];
      for (let j = history.length; j > ply; j--) candidate.undo();
      if (candidate.game_over()) continue;
      return { candidate, raw };
    }
    throw new Error("No se encontró una partida PGN válida con posiciones para ese color e intervalo.");
  }
  async function nextExercise() {
    phase = "preparing"; setBusy(true); stopTimer();
    pendingContinuation = null;
    $("next").hidden = true; $("result-lines").replaceChildren();
    $("session-result").hidden = true;
    $("result-title").textContent = "Preparando posición";
    $("result-description").textContent = "Stockfish está buscando las mejores opciones. El reloj comienza después.";
    boardStatus.textContent = "Analizando la posición…";
    selected = null; resultArrows = []; lastReply = null;
    $("seen-before").hidden = true;
    try {
      const position = pickPosition();
      chess = position.candidate;
      currentPosition = { fen: chess.fen(), raw: position.raw, seen: ChessReview.seenBefore(profile.events, chess.fen()), exerciseId: crypto.randomUUID(), decision: 1 };
      $("seen-before").hidden = !currentPosition.seen;
      $("game-log").textContent = position.raw;
      $("black-bottom").checked = chess.turn() === "b";
      updateExerciseLabel();
      renderBoard();
      solutions = await analyze(chess.fen(), 3, candidateAnalysisMs);
      if (!solutions.length) throw new Error("No hay movimientos analizados.");
      phase = "answering";
      remaining = session.seconds;
      $("result-title").textContent = "Tu turno";
      $("result-description").textContent = "Selecciona la pieza y después su casilla de destino.";
      boardStatus.textContent = `Juegan ${chess.turn() === "w" ? "blancas" : "negras"}.`;
      startTimer();
    } catch (error) {
      phase = "error";
      $("result-title").textContent = "No se pudo preparar";
      $("result-description").textContent = errorText(error);
      boardStatus.textContent = "Vuelve a inicio para comprobar la base de datos o reintentar.";
    } finally { setBusy(false); }
  }
  function updateExerciseLabel() {
    $("exercise-label").textContent = `Ejercicio ${session.completed + 1} de ${session.total} · Decisión ${currentPosition.decision} de ${session.movesPerExercise}`;
  }
  async function continueSequence() {
    phase = "preparing"; setBusy(true);
    $("next").hidden = true;
    if (pendingContinuation) {
      const { move, reply, feedback } = pendingContinuation;
      chess.move({ from: move.from, to: move.to, promotion: move.promotion });
      chess.move({ from: reply.uci.slice(0, 2), to: reply.uci.slice(2, 4), promotion: reply.uci[4] });
      pendingContinuation = null;
      lastReply = { from: reply.uci.slice(0, 2), to: reply.uci.slice(2, 4), san: reply.san, feedback };
      currentPosition.decision++;
      currentPosition.fen = chess.fen();
      currentPosition.seen = ChessReview.seenBefore(profile.events, currentPosition.fen);
      $("seen-before").hidden = !currentPosition.seen;
      updateExerciseLabel();
      resultArrows = [];
      renderBoard();
      boardStatus.textContent = `Stockfish respondió ${reply.san}. Analizando tu siguiente decisión…`;
    } else boardStatus.textContent = "Analizando tu siguiente decisión…";
    try {
      solutions = await analyze(chess.fen(), 3, candidateAnalysisMs);
      phase = "answering";
      remaining = session.seconds;
      $("result-title").textContent = "Tu turno";
      $("result-description").textContent = lastReply ? `${lastReply.feedback} Stockfish respondió ${lastReply.san}. Elige tu siguiente jugada.` : "Selecciona la pieza y después su casilla de destino.";
      $("result-lines").replaceChildren();
      boardStatus.textContent = `${lastReply ? `Stockfish respondió ${lastReply.san}. ` : ""}Juegan ${chess.turn() === "w" ? "blancas" : "negras"}.`;
      startTimer();
    } catch (error) {
      phase = "turn-error";
      $("result-title").textContent = "No se pudo analizar";
      $("result-description").textContent = errorText(error);
      boardStatus.textContent = "Reintenta el análisis para continuar la secuencia.";
      $("next").textContent = "Reintentar análisis";
      $("next").hidden = false;
    } finally { setBusy(false); }
  }
  board.addEventListener("click", async event => {
    const square = event.target.closest(".square");
    if (!square || phase !== "answering") return;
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
      let evaluation;
      if (found) evaluation = found.score;
      else if (isMate) evaluation = { type: "mate", value: 1 };
      else if (isDraw) evaluation = { type: "cp", value: 0 };
      else {
        const answer = await analyze(moveFen, 1, moveAnalysisMs);
        evaluation = { type: answer[0].score.type, value: -answer[0].score.value };
      }
      const isBest = solutions[0].uci === move.from + move.to + (move.promotion || "");
      const result = ChessTraining.gradeMove(solutions[0].score, evaluation, isBest);
      let continuation = null;
      let terminalReason = "";
      if (result.outcome === "correct" && currentPosition.decision < session.movesPerExercise) {
        if (isMate || isDraw) {
          terminalReason = isMate ? "La partida terminó en jaque mate." : "La partida terminó en tablas.";
        } else {
          boardStatus.textContent = "¡Correcto! Stockfish está preparando la respuesta del rival…";
          chess.move({ from: move.from, to: move.to, promotion: move.promotion });
          try {
            const reply = (await analyze(chess.fen(), 1, candidateAnalysisMs))[0];
            chess.move({ from: reply.uci.slice(0, 2), to: reply.uci.slice(2, 4), promotion: reply.uci[4] });
            const opponentMate = chess.in_checkmate();
            const opponentDraw = chess.in_draw();
            chess.undo();
            if (opponentMate || opponentDraw) terminalReason = opponentMate ? "La respuesta del rival terminó la partida en jaque mate." : "La respuesta del rival terminó la partida en tablas.";
            else continuation = { move, reply };
          } finally { chess.undo(); }
        }
      }
      finishExercise(result, move, evaluation, continuation, terminalReason);
    } catch (error) {
      phase = "answering";
      boardStatus.textContent = "No se pudo valorar la jugada: " + errorText(error) + ". Inténtalo de nuevo.";
      startTimer();
    } finally { if (phase !== "preparing") setBusy(false); }
  });
  $("start").addEventListener("click", async () => {
    $("start").disabled = true;
    try {
      homeError.textContent = "";
      if (syncing) await syncing;
      selectProfile();
      if (!games.length) throw new Error("Selecciona primero una base de partidas PGN.");
      if (typeof window.Chess !== "function") throw new Error("La biblioteca de ajedrez aún no está disponible.");
      const seconds = Number($("timer-input").value), total = Number($("puzzle-count").value), movesPerExercise = Number($("moves-per-exercise").value);
      const side = $("side").value;
      if (!Number.isInteger(seconds) || seconds < 5 || seconds > 3600) throw new Error("El tiempo debe estar entre 5 y 3600 segundos.");
      if (!Number.isInteger(total) || total < 1 || total > 500) throw new Error("El número de ejercicios debe estar entre 1 y 500.");
      if (!Number.isInteger(movesPerExercise) || movesPerExercise < 1 || movesPerExercise > 50) throw new Error("Las decisiones por ejercicio deben estar entre 1 y 50.");
      if (!["random", "w", "b"].includes(side)) throw new Error("Elige un color válido.");
      const range = getRange();
      if (window.ajedrezDrive.isSignedIn()) await synchronize();
      session = { id: crypto.randomUUID(), startedAt: new Date().toISOString(), seconds, total, side, range, movesPerExercise, completed: 0 };
      $("active-user").textContent = userInput.value.trim();
      $("home").hidden = true; $("training").hidden = false;
      showTime(seconds);
      await nextExercise();
    } catch (error) { homeError.textContent = errorText(error); }
    finally { $("start").disabled = false; }
  });
  $("next").addEventListener("click", () => {
    if (phase === "turn-error") continueSequence();
    else if (session.completed >= session.total) {
      phase = "home"; $("training").hidden = true; $("home").hidden = false;
    } else nextExercise();
  });
  $("back-home").addEventListener("click", () => {
    stopTimer(); phase = "home"; $("training").hidden = true; $("home").hidden = false;
  });
  window.addEventListener("beforeunload", event => {
    if (syncing || localPending) { event.preventDefault(); event.returnValue = ""; }
  });
})();
