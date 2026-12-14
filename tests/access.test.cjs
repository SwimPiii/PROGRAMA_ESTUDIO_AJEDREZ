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
      replaceChildren(...children) { this.children = children; }, append() {}, appendChild() {}, setAttribute() {}, add() {}
    });
  }
  const cloud = {
    currentUser: async () => null,
    signIn: async () => "uid",
    signOut: async () => {},
    accountProfile: async () => "profile",
    load: async () => ({ info: { name: "Prueba", revision: 1, generation: "g" }, events: [], sessions: [] }),
    catalogInfo: async () => { throw new Error("Catálogo no disponible"); },
    ...overrides
  };
  const window = { addEventListener() {}, confirm: () => true, Chess: environment.Chess };
  const context = {
    document: {
      getElementById: id => elements.get(id),
      createElement: () => ({ append() {}, appendChild() {}, setAttribute() {}, dataset: {}, style: { setProperty() {} } }),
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

test("asks before starting the clock and reveals and saves the evaluation only after a sequence", async () => {
  const { webcrypto } = require("node:crypto");
  let intervals = 0;
  const saved = [];
  class Chess {
    load_pgn() { return true; }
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
        message.startsWith("go ") ? "info depth 10 multipv 1 score cp 50 pv e2e4\nbestmove e2e4" : null;
      if (response) setImmediate(() => this.listeners.message({ data: response }));
    }
    terminate() {}
  }
  const environment = {
    Chess, Worker, crypto: webcrypto, setTimeout, clearTimeout,
    setInterval: () => { intervals++; return 1; }, clearInterval: () => {},
    ChessReview: {
      chooseReview: () => null, matchingPlies: () => [0], onlyPlayableMove: () => null,
      isImmediateRecapture: () => false, captureSquare: () => null, seenBefore: () => false
    },
    ChessCatalog: { chooseBlock: () => 0, gamesIn: () => ["game"] }
  };
  const { elements, click } = await setup({
    catalogInfo: async () => ({ version: "v", counts: [1] }),
    catalogBlock: async () => "game",
    saveDecision: async (uid, id, info, event) => { saved.push(event); return { ...info, revision: info.revision + 1 }; }
  }, environment);
  for (const [id, value] of Object.entries({ "timer-input": "120", "puzzle-count": "1", "moves-per-exercise": "2", side: "w" })) {
    elements.get(id).value = value;
  }
  await click("cloud-sign-in");
  await click("start");
  assert.equal(elements.get("position-choices").hidden, false);
  assert.equal(elements.get("position-result").hidden, true);
  assert.equal(elements.get("timer").textContent, "02:00");
  assert.equal(intervals, 0);
  assert.equal(saved.length, 0);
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
  for (let i = 0; i < 10 && !elements.get("exercise-label").textContent.includes("Decisión 2"); i++) {
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.match(elements.get("exercise-label").textContent, /Decisión 2/);
  assert.equal(elements.get("position-result").hidden, true);
  assert.equal(elements.get("position-score").textContent, 0);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].positionEvaluation, undefined);
  await boardClick("e2");
  await boardClick("e4");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(elements.get("position-result").hidden, false);
  assert.match(elements.get("position-result").children[0].textContent, /parcialmente correcta/);
  assert.equal(elements.get("position-score").textContent, 1);
  assert.equal(saved.length, 2);
  assert.equal(saved[1].positionEvaluation.choice, "white");
  assert.equal(saved[1].positionEvaluation.actual, "slightWhite");
  assert.equal(saved[1].positionEvaluation.delta, 1);
});
