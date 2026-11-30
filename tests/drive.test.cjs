const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { webcrypto, randomUUID } = require("node:crypto");
const { TextEncoder } = require("node:util");
const { File, Blob } = require("node:buffer");
const path = require("node:path");

function setup(options = {}) {
  const calls = [];
  const files = options.files || [];
  const context = {
    console, setTimeout, clearTimeout, TextEncoder, File, Blob,
    crypto: { subtle: webcrypto.subtle, randomUUID },
    fetch: async (url, init) => {
      calls.push({ url, ...init });
      if (url.includes("alt=media")) return new Response("1. e4 e5 *");
      if (url.includes("uploadType=resumable")) return new Response("", { status: 200, headers: { Location: "https://upload.test/session" } });
      const range = init.headers["Content-Range"];
      const [, end, total] = range.match(/bytes \d+-(\d+)\/(\d+)/);
      return Number(end) + 1 === Number(total)
        ? new Response("{}", { status: 200 })
        : new Response(null, { status: 308, headers: { Range: options.partial ? "bytes=0-1" : `bytes=0-${end}` } });
    }
  };
  const client = {
    init: async () => {},
    setToken: token => { client.token = token; },
    getToken: () => client.token,
    request: async request => { calls.push(request); return {}; },
    drive: { files: {
      get: async request => {
        calls.push(request);
        if (request.fileId === "folder") {
          if (options.folderError) throw new Error("Sin acceso a carpeta");
          return { result: { id: "folder", mimeType: "application/vnd.google-apps.folder" } };
        }
        return { result: { version: 1, userKey: "test", events: [] } };
      },
      list: async request => {
        calls.push(request);
        const name = request.q.match(/name='([^']+)'/)[1];
        return { result: { files: files.filter(file => file.name === name) } };
      }
    } }
  };
  context.window = {
    AJEDREZ_CONFIG: { driveFolderId: "folder", googleClientId: "client", googleScopes: "scope" },
    gapi: { client, load: (name, callbacks) => callbacks.callback() },
    google: { accounts: { oauth2: { initTokenClient: options => ({
      requestAccessToken: () => options.callback({ access_token: "token" })
    }) } } }
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "drive.js"), "utf8"), context);
  return { drive: context.window.ajedrezDrive, calls, files };
}

test("requires access to the configured folder and never falls back to another folder", async () => {
  const { drive, calls } = setup({ folderError: true });
  await assert.rejects(drive.signIn(), /Sin acceso a carpeta/);
  assert.equal(drive.isSignedIn(), false);
  assert.equal(calls.filter(call => call.fileId === "folder").length, 1);
  assert.equal(calls.filter(call => call.q).length, 0);
});

test("saves each profile under its own name inside the configured folder", async () => {
  const { drive, calls } = setup();
  await drive.signIn();
  await drive.save("test", { version: 1, userKey: "test", events: [] });
  const query = calls.find(call => call.q).q;
  assert.match(query, /'folder' in parents/);
  assert.match(query, /name='ajedrez_[a-f0-9]{64}\.json'/);
  const request = calls.find(call => call.method === "POST");
  assert.match(request.body, /"parents":\["folder"\]/);
});

test("uploads large PGNs in confirmed blocks and downloads the shared database", async () => {
  const { drive, calls, files } = setup();
  await drive.signIn();
  const file = new File([new Uint8Array(8 * 1024 * 1024 + 7)], "local.pgn");
  const progress = [];
  await drive.saveDatabase(file, (done, total) => progress.push([done, total]));
  const uploads = calls.filter(call => call.method === "PUT");
  assert.equal(uploads.length, 2);
  assert.equal(uploads[0].headers["Content-Range"], `bytes 0-8388607/${file.size}`);
  assert.equal(uploads[0].headers.Authorization, "Bearer token");
  assert.equal(uploads[1].headers["Content-Range"], `bytes 8388608-8388614/${file.size}`);
  assert.equal(progress[1][0], file.size);
  files.push({ id: "pgn-id", name: "ajedrez_partidas.pgn" });
  const downloaded = await drive.loadDatabase();
  assert.equal(await downloaded.text(), "1. e4 e5 *");
  assert.ok(calls.some(call => call.url && call.url.includes("pgn-id?alt=media")));
});

test("stops if Drive does not confirm the entire uploaded block", async () => {
  const { drive, calls } = setup({ partial: true });
  await drive.signIn();
  await assert.rejects(drive.saveDatabase(new File([new Uint8Array(8 * 1024 * 1024 + 1)], "local.pgn")), /no confirmó el bloque/);
  assert.equal(calls.filter(call => call.method === "PUT").length, 1);
});

test("does not overwrite ambiguous duplicate Drive files", async () => {
  const { drive } = setup({ files: [{ id: "a", name: "ajedrez_partidas.pgn" }, { id: "b", name: "ajedrez_partidas.pgn" }] });
  await drive.signIn();
  await assert.rejects(drive.saveDatabase(new File(["1. e4"], "local.pgn")), /varios archivos/);
});
