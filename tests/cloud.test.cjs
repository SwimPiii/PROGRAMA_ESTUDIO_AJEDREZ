const test = require("node:test");
const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
global.crypto = webcrypto;
const createCloud = require("../cloud.js");

function fakeSdk(allowedExportHash) {
  const docs = new Map();
  const auth = { currentUser: null, authStateReady: async () => {} };
  const flags = { failBatch: false, failAfterCommit: false };
  const copy = value => structuredClone(value);
  const ref = path => ({ path });
  const collection = (parent, ...segments) => ref([parent.path, ...segments].filter(Boolean).join("/"));
  const doc = (parent, ...args) => {
    if (args.length && !args[0]) throw new Error("Function doc() cannot be called with an empty path.");
    return ref(`${parent.path}/${args.length ? args.join("/") : crypto.randomUUID()}`.replace(/^\//, ""));
  };
  const snapshot = path => ({
    id: path.split("/").at(-1),
    exists: () => docs.has(path),
    data: () => copy(docs.get(path))
  });
  const write = (type, target, value) => {
    if (type === "update" && !docs.has(target.path)) throw new Error("Missing document");
    docs.set(target.path, type === "update" ? { ...docs.get(target.path), ...copy(value) } : copy(value));
  };
  const db = {
    getFirestore: () => ref(""), collection, doc,
    setDoc: async (target, value) => write("set", target, value),
    updateDoc: async (target, value) => write("update", target, value),
    getDocFromServer: async target => snapshot(target.path),
    getDocsFromServer: async target => ({
      docs: [...docs.keys()].filter(path => path.startsWith(target.path + "/") &&
        path.slice(target.path.length + 1).indexOf("/") === -1).map(snapshot)
    }),
    writeBatch: () => {
      const operations = [];
      return {
        set: (target, value) => operations.push([target, value]),
        commit: async () => {
          if (flags.failBatch) throw new Error("Sin conexión");
          operations.forEach(([target, value]) => write("set", target, value));
        }
      };
    },
    runTransaction: async (unused, callback) => {
      const operations = [];
      const result = await callback({
        get: async target => snapshot(target.path),
        set: (target, value) => operations.push(["set", target, value]),
        update: (target, value) => operations.push(["update", target, value])
      });
      operations.forEach(([type, target, value]) => write(type, target, value));
      if (flags.failAfterCommit) {
        flags.failAfterCommit = false;
        throw new Error("Respuesta perdida");
      }
      return result;
    }
  };
  const authSdk = {
    getAuth: () => auth,
    signInWithEmailAndPassword: async (unused, email) => {
      auth.currentUser = { uid: email, email };
      return { user: auth.currentUser };
    },
    signOut: async () => { auth.currentUser = null; }
  };
  return {
    cloud: createCloud(async () => [{ initializeApp: () => ({}) }, authSdk, db], allowedExportHash),
    flags, docs
  };
}

test("creates one profile per account and preserves the imported local data", async () => {
  const { cloud } = fakeSdk();
  await cloud.signIn("owner", "password");
  const original = { events: [{ id: "e", date: "2026-01-01", delta: 12, pgn: "partida" }], sessions: [], resetAt: null };
  const first = await cloud.create("owner", "Perfil", original);
  assert.equal(await cloud.accountProfile("owner"), first);
  await assert.rejects(cloud.create("owner", "Otro", original), /ya tiene un perfil/);
  assert.equal((await cloud.list("owner")).length, 1);
  assert.deepEqual((await cloud.load("owner", first)).events, [{ id: "e", date: "2026-01-01", delta: 12 }]);
  assert.deepEqual(original.events, [{ id: "e", date: "2026-01-01", delta: 12, pgn: "partida" }]);
  await cloud.signIn("other", "password");
  await assert.rejects(cloud.load("owner", first), /sesión ha cambiado/);
});

test("an existing profile can be assigned without changing its history", async () => {
  const { cloud, docs } = fakeSdk();
  await cloud.signIn("owner", "password");
  const first = await cloud.create("owner", "Primero", { events: [{ id: "old", delta: 12 }], sessions: [], resetAt: null });
  docs.delete("users/owner/profiles/_account");
  const second = await cloud.create("owner", "Segundo", { events: [], sessions: [], resetAt: null });
  docs.delete("users/owner/profiles/_account");
  assert.equal((await cloud.list("owner")).length, 2);
  await cloud.bindProfile("owner", first);
  await cloud.bindProfile("owner", first);
  await assert.rejects(cloud.bindProfile("owner", second), /ya tiene un perfil/);
  assert.equal(await cloud.accountProfile("owner"), first);
  assert.deepEqual((await cloud.load("owner", first)).events, [{ id: "old", delta: 12 }]);
  assert.ok(docs.has(`users/owner/profiles/${second}`));
});

test("a lost response can be retried without duplicating a decision, and stale writers are rejected", async () => {
  const { cloud, flags } = fakeSdk();
  await cloud.signIn("owner", "password");
  const id = await cloud.create("owner", "Perfil", { events: [], sessions: [], resetAt: null });
  const expected = (await cloud.load("owner", id)).info;
  const event = { id: crypto.randomUUID(), date: "2026-01-01", delta: 12, pgn: "partida local",
    positionEvaluation: { choice: "slightWhite", actual: "white", delta: 1, score: { type: "cp", value: 80 } } };
  flags.failAfterCommit = true;
  await assert.rejects(cloud.saveDecision("owner", id, expected, event, null), /Respuesta perdida/);
  await cloud.saveDecision("owner", id, expected, event, null);
  const { pgn, ...cloudEvent } = event;
  assert.deepEqual((await cloud.load("owner", id)).events, [cloudEvent]);
  assert.equal(event.pgn, "partida local");
  await assert.rejects(cloud.saveDecision("owner", id, expected, { ...event, id: crypto.randomUUID() }, null), /otro dispositivo/);
});

test("reset starts a new history and rejects stale decisions", async () => {
  const { cloud } = fakeSdk();
  await cloud.signIn("owner", "password");
  const id = await cloud.create("owner", "Perfil", { events: [{ id: "old", delta: 12 }], sessions: [], resetAt: null });
  const expected = (await cloud.load("owner", id)).info;
  const operation = crypto.randomUUID();
  const date = "2026-01-01T00:00:00.000Z";
  await cloud.reset("owner", id, expected, date, operation);
  await cloud.reset("owner", id, expected, date, operation);
  const loaded = await cloud.load("owner", id);
  assert.deepEqual(loaded.events, []);
  assert.equal(loaded.info.resetAt, date);
  await assert.rejects(cloud.saveDecision("owner", id, expected, { id: crypto.randomUUID() }, null), /otro dispositivo/);
});

test("publishes each account's current scores and rejects stale rankings after changes or reset", async () => {
  const { cloud, docs } = fakeSdk();
  await cloud.signIn("owner", "password");
  const id = await cloud.create("owner", "Jugadora", { events: [], sessions: [], resetAt: null });
  const initial = (await cloud.load("owner", id)).info;
  await cloud.publishRanking("owner", id, initial, 1000, 0, 0);
  assert.deepEqual(await cloud.ranking("owner"), [{ uid: "owner", name: "Jugadora", moveScore: 1000, positionScore: 0, exerciseCount: 0 }]);
  const event = { id: crypto.randomUUID(), delta: 12 };
  const saved = await cloud.saveDecision("owner", id, initial, event, null);
  await assert.rejects(cloud.publishRanking("owner", id, initial, 1000, 0, 0), /otro dispositivo/);
  await cloud.publishRanking("owner", id, saved, 1012, 2, 1);
  const reset = await cloud.reset("owner", id, saved, "2026-01-01T00:00:00.000Z", crypto.randomUUID());
  await assert.rejects(cloud.publishRanking("owner", id, saved, 1012, 2, 1), /otro dispositivo/);
  await cloud.publishRanking("owner", id, reset, 1000, 0, 0);
  assert.deepEqual(await cloud.ranking("owner"), [{ uid: "owner", name: "Jugadora", moveScore: 1000, positionScore: 0, exerciseCount: 0 }]);
  assert.equal(docs.get("ranking/owner").generation, reset.generation);
  await cloud.signIn("other", "password");
  await assert.rejects(cloud.publishRanking("owner", id, reset, 1000, 0, 0), /sesión ha cambiado/);
  assert.equal((await cloud.ranking("other"))[0].name, "Jugadora");
  await assert.rejects(cloud.publishRanking("other", id, reset, 1000, -1, 0), /no son válidas/);
  await assert.rejects(cloud.publishRanking("other", id, reset, 1000, 0, -1), /no son válidas/);
});

test("reads old ranking entries without inventing their exercise count", async () => {
  const { cloud, docs } = fakeSdk();
  await cloud.signIn("owner", "password");
  docs.set("ranking/other", { name: "Ana", moveScore: 1000, positionScore: 0 });
  assert.equal((await cloud.ranking("owner"))[0].exerciseCount, null);
});

test("reports invalid ranking documents instead of displaying incorrect scores", async () => {
  const { cloud, docs } = fakeSdk();
  await cloud.signIn("owner", "password");
  docs.set("ranking/bad", { name: "Jugador", moveScore: 1000, positionScore: -1 });
  await assert.rejects(cloud.ranking("owner"), /datos inválidos/);
});

test("failed imports are not presented as completed profiles", async () => {
  const { cloud, flags } = fakeSdk();
  await cloud.signIn("owner", "password");
  flags.failBatch = true;
  await assert.rejects(cloud.create("owner", "Perfil", { events: [{ id: "e" }], sessions: [], resetAt: null }), /Sin conexión/);
  assert.deepEqual(await cloud.list("owner"), []);
});

test("publishes catalog only after blocks are written", async () => {
  const { cloud, flags } = fakeSdk();
  await cloud.signIn("owner", "password");
  await cloud.uploadCatalogBlocks("owner", "first", 0, [{ text: "primera" }]);
  await cloud.publishCatalog("owner", "first", [1]);
  assert.equal((await cloud.catalogInfo("owner")).version, "first");
  assert.equal(await cloud.catalogBlock("owner", "first", 0), "primera");
  assert.equal(await cloud.catalogVersionPublished("owner", "first"), true);
  flags.failBatch = true;
  await assert.rejects(cloud.uploadCatalogBlocks("owner", "second", 0, [{ text: "segunda" }]), /Sin conexión/);
  assert.equal((await cloud.catalogInfo("owner")).version, "first");
  assert.equal(await cloud.catalogVersionPublished("owner", "second"), false);
  await assert.rejects(cloud.catalogBlock("owner", "second", 0), /Falta un bloque/);
});


test("export entitlement matches only the authenticated account, including restored and signed-out states", async () => {
  const { createHash } = require("node:crypto");
  const hash = createHash("sha256").update("coach@example.test").digest("hex");
  const { cloud } = fakeSdk(hash);
  assert.equal(await cloud.canExportSession("coach@example.test"), false);
  const uid = await cloud.signIn("Coach@Example.test", "unused");
  assert.equal(await cloud.canExportSession(uid), true);
  assert.equal(await cloud.canExportSession("different-uid"), false);
  assert.equal(await cloud.canExportSession(await cloud.currentUser()), true);
  await cloud.signOut();
  assert.equal(await cloud.canExportSession(uid), false);
  const other = await cloud.signIn("admin@example.test", "unused");
  assert.equal(await cloud.canExportSession(other), false);
});

test("preserves a coach export record in the selected private profile without including the PGN", async () => {
  const { cloud } = fakeSdk();
  const uid = await cloud.signIn("example@example.test", "unused");
  const id = await cloud.create(uid, "Perfil", { events: [], sessions: [] });
  const before = await cloud.load(uid, id);
  const event = { id: "coach1", delta: 12, date: "2026-12-25T22:00:00Z", pgn: "private source game", coach: {
    notes: "reasoning", playerMove: { san: "e4", uci: "e2e4" }, engine: { alternatives: [{ pvUci: ["e2e4", "e7e5"] }] }
  } };
  await cloud.saveDecision(uid, id, before.info, event, null);
  const restored = await cloud.load(uid, id);
  assert.deepEqual(restored.events[0].coach, event.coach);
  assert.equal(restored.events[0].pgn, undefined);
  await cloud.signIn("other@example.test", "unused");
  await assert.rejects(cloud.load(uid, id), /sesión ha cambiado/);
});
