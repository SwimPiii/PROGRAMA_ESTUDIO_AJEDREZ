const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const training = require("../training.js");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");

async function setup(overrides = {}, environment = {}) {
  const elements = new Map();
  for (const match of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
    elements.set(match[1], {
      disabled: /\sdisabled(?:\s|>)/.test(match[0]),
      hidden: /\shidden(?:\s|>)/.test(match[0]),
      value: "", textContent: "", listeners: {},
      addEventListener(type, handler) { this.listeners[type] = handler; },
      replaceChildren(...children) { this.children = children; }, append() {}, appendChild(child) { this.children.push(child); }, setAttribute() {}, add() {}
    });
  }
  const cloud = {
    currentUser: async () => null,
    canExportSession: async () => false,
    signIn: async () => "uid",
    signOut: async () => {},
    accountProfile: async () => "profile",
    load: async () => ({ info: { name: "Prueba", revision: 1, generation: "g" }, events: [], sessions: [] }),
    publishRanking: async () => {},
    ranking: async () => [],
    catalogInfo: async () => { throw new Error("Catálogo no disponible"); },
    ...overrides
  };
  const window = { addEventListener() {}, confirm: () => true, Chess: environment.Chess };
  const context = {
    document: {
      getElementById: id => elements.get(id),
      createElement: () => ({ children: [], append(...children) { this.children.push(...children); }, appendChild(child) { this.children.push(child); }, setAttribute() {}, dataset: {}, style: { setProperty() {} } }),
      createElementNS: () => ({ setAttribute() {}, appendChild() {} })
    },
    window, ChessCloud: cloud, ChessTraining: training,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {}, length: 0 },
    MutationObserver: class { observe() {} },
    Option: class {}, console, ...environment
  };
  vm.runInNewContext(app, context);
  await new Promise(resolve => setImmediate(resolve));
  return { elements, cloud, click: id => elements.get(id).listeners.click() };
}

test("training requires an authenticated, loaded profile and sign-out blocks it again", async () => {
  const { elements, click } = await setup();
  assert.equal(elements.has("db-file"), false);
  assert.equal(elements.has("btn-db"), false);
  assert.equal(elements.has("cloud-resume"), false);
  assert.equal(elements.get("training-setup").hidden, true);
  assert.equal(elements.get("coach-export-history").hidden, true);
  assert.equal(elements.get("coach-export-current").hidden, true);
  assert.equal(elements.get("coach-notes-panel").hidden, true);
  assert.equal(elements.get("start").disabled, true);
  await click("start");
  assert.match(elements.get("home-error").textContent, /Inicia sesión/);
  await click("cloud-sign-in");
  assert.equal(elements.get("training-setup").hidden, false);
  assert.equal(elements.get("start").disabled, false);
  assert.match(elements.get("profile-summary").textContent, /1000 puntos/);
  assert.equal(elements.get("sync-status").textContent, "");
  assert.equal(elements.get("cloud-status").textContent, "");
  await click("start");
  assert.match(elements.get("home-error").textContent, /Catálogo no disponible/);
  await click("cloud-sign-out");
  assert.equal(elements.get("training-setup").hidden, true);
  assert.equal(elements.get("start").disabled, true);
  await click("start");
  assert.match(elements.get("home-error").textContent, /Inicia sesión/);
});

test("a profile loading failure never enables training", async () => {
  const { elements, click } = await setup({ load: async () => { throw new Error("Error de perfil"); } });
  await click("cloud-sign-in");
  assert.match(elements.get("cloud-status").textContent, /Error de perfil/);
  assert.equal(elements.get("training-setup").hidden, true);
  assert.equal(elements.get("start").disabled, true);
  await click("start");
  assert.match(elements.get("home-error").textContent, /perfil en la nube/);
});

test("a restored session shows the training setup after loading its profile", async () => {
  const { elements } = await setup({ currentUser: async () => "uid" });
  assert.equal(elements.get("training-setup").hidden, false);
  assert.equal(elements.get("start").disabled, false);
});

test("a signed-in account without a profile keeps training setup hidden", async () => {
  const { elements, click } = await setup({ accountProfile: async () => null, list: async () => [] });
  await click("cloud-sign-in");
  assert.equal(elements.get("cloud-setup").hidden, false);
  assert.equal(elements.get("training-setup").hidden, true);
});

test("publishes existing scores and shows separate rankings with shared places for ties", async () => {
  const published = [];
  const { elements, click } = await setup({
    load: async () => ({ info: { name: "Prueba", revision: 1, generation: "g" },
      events: [{ id: "e", date: "2026-01-01", delta: 12,
        positionEvaluation: { choice: "white", actual: "white", delta: 2, score: { type: "cp", value: 80 } } }], sessions: [] }),
    publishRanking: async (...args) => published.push(args),
    ranking: async () => [
      { uid: "u1", name: "Ana", moveScore: 1012, positionScore: 2, exerciseCount: 1 },
      { uid: "u2", name: "Luis", moveScore: 1020, positionScore: 2, exerciseCount: null },
      { uid: "u3", name: "Eva", moveScore: 1000, positionScore: 4, exerciseCount: 8 }
    ]
  });
  await click("cloud-sign-in");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(published.length, 1);
  assert.deepEqual(published[0].slice(3), [1012, 2, 1]);
  elements.get("ranking-panel").open = true;
  elements.get("ranking-panel").listeners.toggle();
  await new Promise(resolve => setImmediate(resolve));
  const list = id => elements.get(id).children.map(row => row.children.map(child => child.textContent).join(" "));
  assert.deepEqual(list("ranking-moves"), ["1. Luis 1020 pts · ejercicios: pendiente", "2. Ana 1012 pts · 1 ejercicio", "3. Eva 1000 pts · 8 ejercicios"]);
  assert.deepEqual(list("ranking-evaluations"), ["1. Eva 4 pts · 8 ejercicios", "2. Ana 2 pts · 1 ejercicio", "2. Luis 2 pts · ejercicios: pendiente"]);
  await click("cloud-sign-out");
  assert.deepEqual(elements.get("ranking-moves").children, []);
});

test("reports a ranking failure without blocking training and retries it", async () => {
  let fails = true;
  const { elements, click } = await setup({
    publishRanking: async () => { if (fails) throw new Error("Sin conexión"); }
  });
  await click("cloud-sign-in");
  await new Promise(resolve => setImmediate(resolve));
  assert.match(elements.get("ranking-sync-status").textContent, /Sin conexión/);
  assert.equal(elements.get("start").disabled, false);
  fails = false;
  elements.get("ranking-panel").open = true;
  await click("ranking-refresh");
  assert.equal(elements.get("ranking-sync-status").textContent, "");
  assert.match(elements.get("ranking-list-status").textContent, /no hay jugadores/);
});

test("updates the ranking after resetting statistics", async () => {
  const { webcrypto } = require("node:crypto");
  const published = [];
  const { click } = await setup({
    load: async () => ({ info: { name: "Prueba", revision: 1, generation: "g" },
      events: [{ id: "e", date: "2026-01-01", delta: 12 }], sessions: [] }),
    reset: async (uid, id, info, resetAt, operationId) => ({ ...info, revision: 2, generation: operationId, resetAt }),
    publishRanking: async (...args) => published.push(args)
  }, { crypto: webcrypto });
  await click("cloud-sign-in");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(published.at(-1).slice(3), [1012, 0, 1]);
  await click("reset-profile");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(published.at(-1).slice(3), [1000, 0, 0]);
  assert.equal(published.at(-1)[2].revision, 2);
});

test("stores the last-move preference per account in this browser and reports storage errors", async () => {
  const values = new Map();
  const localStorage = {
    getItem: key => values.get(key) || null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
    get length() { return values.size; },
    key: index => [...values.keys()][index]
  };
  const first = await setup({}, { localStorage });
  await first.click("cloud-sign-in");
  assert.equal(first.elements.get("show-last-move").checked, false);
  first.elements.get("show-last-move").checked = true;
  first.elements.get("show-last-move").listeners.change();
  const restored = await setup({ currentUser: async () => "uid" }, { localStorage });
  assert.equal(restored.elements.get("show-last-move").checked, true);
  const other = await setup({ currentUser: async () => "other" }, { localStorage });
  assert.equal(other.elements.get("show-last-move").checked, false);
  localStorage.setItem = () => { throw new Error("almacenamiento bloqueado"); };
  restored.elements.get("show-last-move").checked = false;
  restored.elements.get("show-last-move").listeners.change();
  assert.equal(restored.elements.get("show-last-move").checked, true);
  assert.match(restored.elements.get("home-error").textContent, /almacenamiento bloqueado/);
});

test("asks before starting the clock and reveals and saves the evaluation after one move", async () => {
  const { webcrypto } = require("node:crypto");
  let intervals = 0;
  const saved = [];
  const published = [];
  class Chess {
    load_pgn() { return true; }
    moves() { return ["e4"]; }
    history() { return [{ color: "w", from: "e2", to: "e4" }]; }
    fen() { return "position w - - 0 1"; }
    turn() { return "w"; }
    game_over() { return false; }
    in_checkmate() { return false; }
    in_draw() { return false; }
    undo() {}
    board() { return Array.from({ length: 8 }, () => Array(8).fill(null)); }
    get(square) { return square === "e2" ? { color: "w", type: "p" } : null; }
    move(move) { return { from: move.from, to: move.to, san: "e4" }; }
  }
  class Worker {
    constructor() { this.listeners = {}; }
    addEventListener(type, listener) { this.listeners[type] = listener; }
    removeEventListener(type) { delete this.listeners[type]; }
    postMessage(message) {
      const response = message === "uci" ? "uciok" : message === "isready" ? "readyok" :
        message === "go infinite" ? "info depth 11 multipv 1 score cp 10 pv e2e4" :
        message.startsWith("go ") ? "info depth 10 multipv 1 score cp 50 pv e2e4\nbestmove e2e4" : null;
      if (response) setImmediate(() => { if (this.listeners.message) this.listeners.message({ data: response }); });
    }
    terminate() {}
  }
  const environment = {
    Chess, Worker, AbortController, crypto: webcrypto, setTimeout, clearTimeout,
    setInterval: () => { intervals++; return 1; }, clearInterval: () => {},
    ChessReview: {
      chooseReview: () => null, matchingPlies: () => [0], onlyPlayableMove: () => null,
      isImmediateRecapture: () => false, captureSquare: () => null, seenBefore: () => false
    },
    ChessCatalog: { chooseBlock: () => 0, gamesIn: () => ["game"] }
  };
  const { elements, click } = await setup({
    canExportSession: async () => true,
    catalogInfo: async () => ({ version: "v", counts: [1] }),
    catalogBlock: async () => "game",
    saveDecision: async (uid, id, info, event) => { saved.push(event); return { ...info, revision: info.revision + 1 }; },
    publishRanking: async (...args) => published.push(args)
  }, environment);
  for (const [id, value] of Object.entries({ "timer-input": "120", "puzzle-count": "1", side: "w" })) {
    elements.get(id).value = value;
  }
  await click("cloud-sign-in");
  assert.equal(elements.has("moves-per-exercise"), false);
  await click("start");
  assert.equal(elements.get("position-choices").hidden, false);
  assert.equal(elements.get("position-result").hidden, true);
  assert.equal(elements.get("timer").textContent, "02:00");
  assert.equal(intervals, 0);
  assert.equal(saved.length, 0);
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(elements.get("coach-notes-panel").hidden, false);
  elements.get("coach-notes").value = "Controlar el centro";
  click("position-white");
  assert.equal(elements.get("position-choices").hidden, true);
  assert.equal(elements.get("position-result").hidden, true);
  assert.equal(elements.get("position-score").textContent, 0);
  assert.equal(intervals, 1);
  const boardClick = square => elements.get("chessboard").listeners.click({
    target: { closest: () => ({ dataset: { coord: square } }) }
  });
  await boardClick("e2");
  await boardClick("e4");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(elements.get("position-result").hidden, false);
  assert.match(elements.get("position-result").children[0].textContent, /incorrecta/);
  assert.equal(elements.get("position-score").textContent, 0);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].exerciseEnd, true);
  assert.equal(saved[0].coach.playerMove.san, "e4");
  assert.equal(saved[0].coach.notes, "Controlar el centro");
  assert.equal(saved[0].coach.engine.scoreBefore.value, 10);
  assert.equal(saved[0].coach.engine.scoreAfter.value, 10);
  assert.deepEqual(Array.from(saved[0].coach.engine.alternatives[0].pvUci), ["e2e4"]);
  assert.equal(elements.get("coach-export-current").hidden, false);
  assert.equal(elements.get("coach-export-history").hidden, false);
  assert.equal(elements.get("coach-notes-panel").hidden, true);
  assert.equal(saved[0].lastMove, null);
  assert.equal(saved[0].positionEvaluation.choice, "white");
  assert.equal(saved[0].positionEvaluation.actual, "equal");
  assert.equal(saved[0].positionEvaluation.delta, -1);
  assert.deepEqual(published.at(-1).slice(3), [1012, 0, 1]);
  assert.equal(published.at(-1)[2].revision, 2);
});

test("prefetches while playing, retains dynamic reviews and displays Black's evaluations from White's side", async () => {
  const { webcrypto } = require("node:crypto");
  let downloads = 0, searches = 0, terminated = 0;
  const saved = [];
  class Chess {
    load_pgn() { return true; }
    moves() { return ["e5"]; }
    history() { return [{ color: "b", from: "e7", to: "e5" }]; }
    fen() { return "position b - - 0 1"; }
    turn() { return "b"; }
    game_over() { return false; }
    in_checkmate() { return false; }
    in_draw() { return false; }
    undo() {}
    board() { return Array.from({ length: 8 }, () => Array(8).fill(null)); }
    get(square) { return square === "e7" ? { color: "b", type: "p" } : null; }
    move(move) { return { from: move.from, to: move.to, san: "e5" }; }
  }
  class Worker {
    constructor() { this.listeners = {}; }
    addEventListener(type, listener) { this.listeners[type] = listener; }
    removeEventListener(type) { delete this.listeners[type]; }
    postMessage(message) {
      if (message.startsWith("go movetime")) searches++;
      if (message.startsWith("go movetime") && searches === 5) return;
      const response = message === "uci" ? "uciok" : message === "isready" ? "readyok" :
        message === "go infinite" ? "info depth 11 multipv 1 score cp 50 pv e7e5" :
        message.startsWith("go ") ? "info depth 10 multipv 1 score cp 50 pv e7e5\nbestmove e7e5" : null;
      if (response) setImmediate(() => { if (this.listeners.message) this.listeners.message({ data: response }); });
    }
    terminate() { terminated++; }
  }
  const environment = {
    Chess, Worker, AbortController, crypto: webcrypto, setTimeout, clearTimeout,
    setInterval: () => 1, clearInterval: () => {},
    ChessReview: {
      chooseReview: () => saved.length === 1 ? saved[0] : saved.length === 2 ? { ...saved[1], lastMove: undefined } : null,
      matchingPlies: () => [1], onlyPlayableMove: () => null,
      isImmediateRecapture: () => false, captureSquare: () => null, seenBefore: () => false
    },
    ChessCatalog: { chooseBlock: () => 0, gamesIn: () => ["game"] }
  };
  const { elements, click } = await setup({
    catalogInfo: async () => ({ version: "v", counts: [1] }),
    catalogBlock: async () => { downloads++; return "game"; },
    saveDecision: async (uid, id, info, event) => { saved.push(event); return { ...info, revision: info.revision + 1 }; }
  }, environment);
  for (const [id, value] of Object.entries({ "timer-input": "120", "puzzle-count": "4", side: "b" })) {
    elements.get(id).value = value;
  }
  await click("cloud-sign-in");
  elements.get("show-last-move").checked = true;
  elements.get("show-last-move").listeners.change();
  await click("start");
  const highlighted = () => elements.get("chessboard").children.filter(square => square.className.includes("last-move")).map(square => square.dataset.coord).sort();
  assert.deepEqual(highlighted(), ["e5", "e7"]);
  elements.get("black-bottom").checked = false;
  elements.get("black-bottom").listeners.change();
  assert.deepEqual(highlighted(), ["e5", "e7"]);
  elements.get("show-last-move").checked = false;
  elements.get("show-last-move").listeners.change();
  assert.deepEqual(highlighted(), []);
  elements.get("show-last-move").checked = true;
  elements.get("show-last-move").listeners.change();
  assert.equal(elements.get("result-description").textContent, "");
  for (let i = 0; i < 10 && searches < 2; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(downloads, 2);
  assert.equal(searches, 2);
  click("position-slightBlack");
  const boardClick = square => elements.get("chessboard").listeners.click({
    target: { closest: () => ({ dataset: { coord: square } }) }
  });
  await boardClick("e7");
  await boardClick("e5");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(saved[0].coach, undefined);
  assert.equal(elements.get("coach-export-current").hidden, true);
  assert.equal(elements.get("coach-notes-panel").hidden, true);
  assert.equal(saved[0].positionEvaluation.delta, 2);
  assert.deepEqual({ ...saved[0].lastMove }, { from: "e7", to: "e5" });
  assert.match(elements.get("result-lines").children[0].children[2].textContent, /-0\.50/);
  assert.match(elements.get("result-lines").children[1].children[2].textContent, /-0\.50/);
  await click("next");
  for (let i = 0; i < 10 && elements.get("position-choices").hidden; i++) await new Promise(resolve => setImmediate(resolve));
  assert.match(elements.get("exercise-label").textContent, /Ejercicio 2 de 4/);
  assert.equal(elements.get("position-choices").hidden, false);
  assert.deepEqual(highlighted(), ["e5", "e7"]);
  assert.equal(downloads, 2);
  assert.equal(searches, 3);
  click("position-slightBlack");
  await boardClick("e7");
  await boardClick("e5");
  await new Promise(resolve => setImmediate(resolve));
  await click("next");
  for (let i = 0; i < 10 && elements.get("position-choices").hidden; i++) await new Promise(resolve => setImmediate(resolve));
  assert.match(elements.get("exercise-label").textContent, /Ejercicio 3 de 4/);
  assert.equal(elements.get("position-choices").hidden, false);
  assert.deepEqual(highlighted(), []);
  for (let i = 0; i < 10 && searches < 4; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(downloads, 2);
  assert.equal(searches, 4);
  const before = terminated;
  click("back-home");
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(terminated > before);
  assert.equal(elements.get("home").hidden, false);
});
