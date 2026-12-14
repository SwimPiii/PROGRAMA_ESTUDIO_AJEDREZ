(() => {
  const fileInput = document.getElementById("catalog-file");
  const button = document.getElementById("catalog-upload");
  const status = document.getElementById("catalog-status");
  let uid = null;
  const errorText = error => error && error.message || String(error);

  async function checkAccess() {
    try {
      uid = await ChessCloud.currentUser();
      if (!uid) throw new Error("Inicia sesión en la aplicación primero.");
      if (!await ChessCloud.catalogAdmin(uid)) throw new Error("Esta cuenta no está autorizada para publicar la base.");
      button.disabled = false;
      status.textContent = "Cuenta de administración autorizada.";
    } catch (error) {
      status.textContent = "No se puede publicar: " + errorText(error);
    }
  }
  button.addEventListener("click", async () => {
    const file = fileInput.files[0];
    if (!file) { status.textContent = "Selecciona un archivo PGN."; return; }
    if (!confirm("¿Publicar esta base para todas las cuentas autorizadas? La subida consumirá almacenamiento y operaciones de Firestore.")) return;
    button.disabled = true;
    fileInput.disabled = true;
    const key = `ajedrez.catalog.upload.${uid}`;
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      const matches = saved && saved.name === file.name && saved.size === file.size && saved.modified === file.lastModified;
      const version = matches ? saved.version : crypto.randomUUID();
      if (matches && await ChessCloud.catalogVersionPublished(uid, version)) {
        localStorage.removeItem(key);
        status.textContent = "La subida anterior ya se publicó. Si quieres reemplazarla, inicia una nueva publicación.";
        return;
      }
      localStorage.setItem(key, JSON.stringify({ name: file.name, size: file.size, modified: file.lastModified, version }));
      const counts = [];
      let batch = [], start = 0;
      async function flush() {
        if (!batch.length) return;
        await ChessCloud.uploadCatalogBlocks(uid, version, start, batch);
        start += batch.length;
        batch = [];
        status.textContent = `Subidos ${start} bloques · ${counts.reduce((sum, count) => sum + count, 0)} partidas.`;
      }
      for await (const block of ChessCatalog.blocks(file)) {
        batch.push(block);
        counts.push(block.count);
        if (batch.length === 8) await flush();
      }
      await flush();
      if (!counts.length) throw new Error("El PGN está vacío.");
      await ChessCloud.publishCatalog(uid, version, counts);
      localStorage.removeItem(key);
      status.textContent = `Base publicada: ${counts.reduce((sum, count) => sum + count, 0)} partidas en ${counts.length} bloques.`;
    } catch (error) {
      status.textContent = "No se pudo confirmar la publicación: " + errorText(error) + ". Los bloques ya subidos permanecen; selecciona el mismo archivo para comprobar o reintentar la subida.";
    } finally {
      fileInput.disabled = false;
      button.disabled = false;
    }
  });
  checkAccess();
})();
