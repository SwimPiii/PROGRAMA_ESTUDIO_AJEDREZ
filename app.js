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
  const analysisTimeMs = 15000;
  let games = [];
  let chess;
  let profile = null;
  let profileKey = "";
  let session = null;
  let currentPosition = null;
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
    return data;
  }
  function readLocal(key) {
    const raw = localStorage.getItem(storagePrefix + key);
    return raw ? validProfile(JSON.parse(raw), key) : { version: 1, userKey: key, events: [] };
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
    if (!profile || profileKey !== userKey(userInput.value)) {
      $("profile-summary").textContent = "";
      $("history").hidden = true;
      return;
    }
    $("score").textContent = score(profile);
    $("profile-summary").textContent = `${score(profile)} puntos · ${profile.events.length} ejercicios guardados`;
    const days = new Map();
    for (const event of profile.events) {
      const day = new Date(event.date).toLocaleDateString("es-ES");
      const summary = days.get(day) || { count: 0, delta: 0 };
      summary.count++; summary.delta += event.delta; days.set(day, summary);
    }
    $("history").hidden = !days.size;
    $("history-list").replaceChildren(...Array.from(days.entries()).reverse().map(([day, summary]) => {
      const row = document.createElement("div");
      const label = document.createElement("span"); label.textContent = `${day} · ${summary.count} ejercicios`;
      const points = document.createElement("strong"); points.textContent = `${summary.delta > 0 ? "+" : ""}${summary.delta} pts`;
      row.append(label, points); return row;
    }));
  }
  async function synchronize() {
    if (!profile || !window.ajedrezDrive.isSignedIn()) return;
    if (syncing) { syncAgain = true; return syncing; }
    const key = profileKey;
    syncing = (async () => {
      do {
        syncAgain = false;
        const remote = await window.ajedrezDrive.load(key);
        const remoteEvents = remote ? validProfile(remote, key).events : [];
        const local = readLocal(key);
        local.events = mergeEvents(local.events, remoteEvents);
        if (profileKey === key) local.events = mergeEvents(local.events, profile.events);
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
        square.className = `square ${(r + c) % 2 ? "dark" : "light"}${selected === coord ? " selected" : ""}`;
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
      const line = document.createElementNS(ns, "line");
      for (const [key, value] of Object.entries({ x1, y1, x2: endX, y2: endY, stroke: item.color, "stroke-width": 14, "stroke-linecap": "round", opacity: .9 })) line.setAttribute(key, value);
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
      if (!remaining) { stopTimer(); finishExercise("timeout", null, null); }
    };
    tick();
    if (remaining) timer = setInterval(tick, 250);
  }
  function setBusy(busy) { $("back-home").disabled = busy || localPending; }
  function formatEval(value) {
    if (!value) return "No disponible";
    return value.type === "mate" ? `Mate ${value.value > 0 ? "+" : ""}${value.value}` : `${value.value >= 0 ? "+" : ""}${(value.value / 100).toFixed(2)}`;
  }
  function isCorrect(best, played) {
    if (!best || !played) return false;
    if (best.type === "cp" && played.type === "cp") return best.value - played.value <= 50;
    return best.type === "mate" && played.type === "mate" && Math.sign(best.value) === Math.sign(played.value);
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
  function finishExercise(outcome, played, evaluation) {
    if (phase !== "answering" && phase !== "evaluating") return;
    stopTimer();
    phase = "result";
    session.completed++;
    const delta = outcome === "correct" ? 10 : outcome === "timeout" ? -20 : -10;
    const event = { id: crypto.randomUUID(), date: new Date().toISOString(), delta, outcome, fen: currentPosition.fen, seen: currentPosition.seen };
    if (outcome !== "correct") event.pgn = currentPosition.raw;
    profile.events.push(event);
    try { writeLocal(profile); }
    catch (error) { localPending = true; syncStatus.textContent = "No se ha podido guardar el progreso local: " + errorText(error) + ". Reintenta el guardado antes de continuar."; }
    updateProfileSummary();
    if (!localPending && window.ajedrezDrive.isSignedIn()) synchronize().catch(() => {});
    else if (!localPending) syncStatus.textContent = "Progreso guardado solo en este navegador. Conecta Drive para sincronizar.";
    $("result-title").textContent = outcome === "correct" ? "¡Correcto!" : outcome === "timeout" ? "Tiempo agotado" : "Error";
    $("result-description").textContent = `${delta > 0 ? "+" : ""}${delta} puntos. Las valoraciones son desde el lado que juega.`;
    boardStatus.textContent = "Revisa las alternativas en el tablero.";
    const colors = ["#73d891", "#f1d45b", "#f3a056"];
    resultArrows = solutions.map((move, i) => ({ from: move.uci.slice(0, 2), to: move.uci.slice(2, 4), color: colors[i] }));
    const rows = solutions.map((move, i) => resultLine(["Mejor opción", "Segunda opción", "Tercera opción"][i], `${move.san} · ${formatEval(move.score)}`, colors[i]));
    rows.push(resultLine(played ? `Tu jugada · ${played.san}` : "Tu jugada · sin respuesta", formatEval(evaluation), "#d8dfe0"));
    $("result-lines").replaceChildren(...rows);
    $("next").textContent = session.completed >= session.total ? "Finalizar entrenamiento →" : "Siguiente ejercicio →";
    $("next").hidden = false;
    $("next").disabled = localPending;
    $("retry-save").hidden = !localPending;
    setBusy(false);
    renderBoard();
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
    $("next").hidden = true; $("result-lines").replaceChildren();
    $("result-title").textContent = "Preparando posición";
    $("result-description").textContent = "Stockfish está buscando las mejores opciones. El reloj comienza después.";
    boardStatus.textContent = "Analizando la posición…";
    selected = null; resultArrows = [];
    $("seen-before").hidden = true;
    try {
      const position = pickPosition();
      chess = position.candidate;
      currentPosition = { fen: chess.fen(), raw: position.raw, seen: ChessReview.seenBefore(profile.events, chess.fen()) };
      $("seen-before").hidden = !currentPosition.seen;
      $("game-log").textContent = position.raw;
      $("black-bottom").checked = chess.turn() === "b";
      $("exercise-label").textContent = `Ejercicio ${session.completed + 1} de ${session.total}`;
      renderBoard();
      solutions = await analyze(chess.fen(), 3, analysisTimeMs);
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
  board.addEventListener("click", async event => {
    const square = event.target.closest(".square");
    if (!square || phase !== "answering") return;
    if (Date.now() >= deadline) { finishExercise("timeout", null, null); return; }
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
        const answer = await analyze(moveFen, 1, analysisTimeMs);
        evaluation = { type: answer[0].score.type, value: -answer[0].score.value };
      }
      finishExercise(isCorrect(solutions[0].score, evaluation) ? "correct" : "incorrect", move, evaluation);
    } catch (error) {
      phase = "answering";
      boardStatus.textContent = "No se pudo valorar la jugada: " + errorText(error) + ". Inténtalo de nuevo.";
      startTimer();
    } finally { setBusy(false); }
  });
  $("start").addEventListener("click", async () => {
    $("start").disabled = true;
    try {
      homeError.textContent = "";
      if (syncing) await syncing;
      selectProfile();
      if (!games.length) throw new Error("Selecciona primero una base de partidas PGN.");
      if (typeof window.Chess !== "function") throw new Error("La biblioteca de ajedrez aún no está disponible.");
      const seconds = Number($("timer-input").value), total = Number($("puzzle-count").value);
      const side = $("side").value;
      if (!Number.isInteger(seconds) || seconds < 5 || seconds > 3600) throw new Error("El tiempo debe estar entre 5 y 3600 segundos.");
      if (!Number.isInteger(total) || total < 1 || total > 500) throw new Error("El número de ejercicios debe estar entre 1 y 500.");
      if (!["random", "w", "b"].includes(side)) throw new Error("Elige un color válido.");
      const range = getRange();
      if (window.ajedrezDrive.isSignedIn()) await synchronize();
      session = { seconds, total, side, range, completed: 0 };
      $("active-user").textContent = userInput.value.trim();
      $("home").hidden = true; $("training").hidden = false;
      showTime(seconds);
      await nextExercise();
    } catch (error) { homeError.textContent = errorText(error); }
    finally { $("start").disabled = false; }
  });
  $("next").addEventListener("click", () => {
    if (session.completed >= session.total) {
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
