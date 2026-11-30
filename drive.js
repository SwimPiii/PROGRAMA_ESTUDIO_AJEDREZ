(function () {
  const config = window.AJEDREZ_CONFIG;
  let tokenClient;
  let signedIn = false;
  let initialization;

  function initialize() {
    if (initialization) return initialization;
    initialization = new Promise((resolve, reject) => {
      const start = Date.now();
      function wait() {
        if (window.gapi && window.google && window.google.accounts && window.google.accounts.oauth2) {
          window.gapi.load("client", {
            callback: async () => {
              try {
                await window.gapi.client.init({ discoveryDocs: ["https://www.googleapis.com/discovery/v1/apis/drive/v3/rest"] });
                resolve();
              } catch (error) { reject(error); }
            },
            onerror: () => reject(new Error("No se pudo iniciar Google Drive.")),
            timeout: 12000,
            ontimeout: () => reject(new Error("Tiempo agotado al iniciar Google Drive."))
          });
        } else if (Date.now() - start > 12000) {
          reject(new Error("No se han cargado los servicios de Google. Comprueba tu conexión."));
        } else setTimeout(wait, 100);
      }
      wait();
    }).catch(error => { initialization = null; throw error; });
    return initialization;
  }

  async function signIn() {
    await initialize();
    await new Promise((resolve, reject) => {
      tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: config.googleClientId,
        scope: config.googleScopes,
        callback: response => {
          if (!response || !response.access_token) {
            reject(new Error(response && response.error_description || "Google no concedió acceso a Drive."));
            return;
          }
          window.gapi.client.setToken({ access_token: response.access_token });
          resolve();
        },
        error_callback: error => reject(new Error(error.message || "No se pudo abrir la ventana de Google."))
      });
      tokenClient.requestAccessToken({ prompt: "consent" });
    });
    signedIn = false;
    const folder = await window.gapi.client.drive.files.get({ fileId: config.driveFolderId, fields: "id,mimeType" });
    if (folder.result.mimeType !== "application/vnd.google-apps.folder") throw new Error("La ubicación configurada no es una carpeta de Drive.");
    signedIn = true;
  }

  async function fileName(userKey) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(userKey));
    const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    return `ajedrez_${hex}.json`;
  }

  async function find(name) {
    const response = await window.gapi.client.drive.files.list({
      q: `name='${name}' and '${config.driveFolderId}' in parents and trashed=false`,
      fields: "files(id,name)", pageSize: 10
    });
    const files = response.result.files || [];
    if (files.length > 1) throw new Error("Hay varios archivos para este usuario en Drive. Resuelve los duplicados antes de continuar.");
    return files[0] || null;
  }

  async function load(userKey) {
    if (!signedIn) throw new Error("Conecta Google Drive.");
    const file = await find(await fileName(userKey));
    if (!file) return null;
    const response = await window.gapi.client.drive.files.get({ fileId: file.id, alt: "media" });
    return response.result;
  }

  async function save(userKey, payload) {
    if (!signedIn) throw new Error("Conecta Google Drive.");
    const name = await fileName(userKey);
    const file = await find(name);
    const boundary = "ajedrez_" + crypto.randomUUID().replace(/-/g, "");
    const metadata = file ? { name, mimeType: "application/json" } : { name, mimeType: "application/json", parents: [config.driveFolderId] };
    const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(payload)}\r\n--${boundary}--`;
    await window.gapi.client.request({
      path: file ? `/upload/drive/v3/files/${file.id}` : "/upload/drive/v3/files",
      method: file ? "PATCH" : "POST",
      params: { uploadType: "multipart" },
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body
    });
  }

  const databaseName = "ajedrez_partidas.pgn";
  function accessToken() {
    if (!signedIn) throw new Error("Conecta Google Drive.");
    const token = window.gapi.client.getToken();
    if (!token || !token.access_token) throw new Error("La autorización de Drive ha caducado. Vuelve a conectar.");
    return token.access_token;
  }
  async function checkResponse(response) {
    if (!response.ok) throw new Error(`Google Drive devolvió el error ${response.status}.`);
    return response;
  }
  async function loadDatabase() {
    const token = accessToken();
    const file = await find(databaseName);
    if (!file) return null;
    const response = await checkResponse(await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` }
    }));
    return new File([await response.blob()], databaseName, { type: "application/x-chess-pgn" });
  }
  async function saveDatabase(file, onProgress) {
    const token = accessToken();
    if (!file.size) throw new Error("El archivo PGN está vacío.");
    const existing = await find(databaseName);
    const metadata = existing ? { name: databaseName } : { name: databaseName, parents: [config.driveFolderId] };
    const url = existing ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existing.id)}?uploadType=resumable` : "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable";
    const response = await checkResponse(await fetch(url, {
      method: existing ? "PATCH" : "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": "application/x-chess-pgn", "X-Upload-Content-Length": String(file.size) },
      body: JSON.stringify(metadata)
    }));
    const uploadUrl = response.headers.get("Location");
    if (!uploadUrl) throw new Error("Drive no devolvió una dirección para subir el archivo.");
    const chunkSize = 8 * 1024 * 1024;
    for (let start = 0; start < file.size; start += chunkSize) {
      const end = Math.min(file.size, start + chunkSize);
      const chunk = await fetch(uploadUrl, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/x-chess-pgn", "Content-Range": `bytes ${start}-${end - 1}/${file.size}` },
        body: file.slice(start, end)
      });
      if (end < file.size && chunk.status !== 308) throw new Error(`No se pudo completar la subida a Drive (${chunk.status}).`);
      if (end < file.size && chunk.headers.get("Range") !== `bytes=0-${end - 1}`) throw new Error("Drive no confirmó el bloque completo del PGN; vuelve a intentar la subida.");
      if (end === file.size) await checkResponse(chunk);
      if (onProgress) onProgress(end, file.size);
    }
  }

  window.ajedrezDrive = { initialize, signIn, load, save, loadDatabase, saveDatabase, isSignedIn: () => signedIn };
})();
