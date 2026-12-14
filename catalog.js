(function (root) {
  const separator = /\r?\n\s*\r?\n(?=\s*\[[A-Za-z0-9_]+\s+")/;
  const blockBytes = 400000;

  function gamesIn(text) {
    return text.replace(/^\uFEFF/, "").trim().split(separator).filter(part => part.trim());
  }

  async function* blocks(file, limit = blockBytes) {
    if (!Number.isInteger(limit) || limit < 1) throw new Error("Tamaño de bloque inválido.");
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const encoder = new TextEncoder();
    let pending = "", text = "", size = 0, count = 0, first = true;
    function append(raw) {
      let game = raw.replace(/^\uFEFF/, "").trim();
      if (!game) return null;
      if (first) {
        const header = game.search(/\[[A-Za-z0-9_]+\s+"/);
        if (header < 0) throw new Error("No se encontró una cabecera PGN válida.");
        game = game.slice(header);
        first = false;
      }
      if (!/^\[[A-Za-z0-9_]+\s+"/.test(game)) throw new Error("El archivo contiene una partida sin cabecera PGN válida.");
      const bytes = encoder.encode(game).length;
      if (bytes > limit) throw new Error("Una partida supera el tamaño máximo de bloque.");
      let completed = null;
      if (count && size + 2 + bytes > limit) {
        completed = { text, count };
        text = ""; size = 0; count = 0;
      }
      if (count) { text += "\n\n"; size += 2; }
      text += game; size += bytes; count++;
      return completed;
    }
    for (let offset = 0; offset < file.size; offset += 256 * 1024) {
      pending += decoder.decode(await file.slice(offset, offset + 256 * 1024).arrayBuffer(), { stream: true });
      const parts = pending.split(separator);
      pending = parts.pop();
      for (const part of parts) {
        const completed = append(part);
        if (completed) yield completed;
      }
      if (pending.length > limit) throw new Error("Una partida supera el tamaño máximo de bloque.");
    }
    pending += decoder.decode();
    const completed = append(pending);
    if (completed) yield completed;
    if (count) yield { text, count };
  }

  function chooseBlock(counts, random = Math.random) {
    const total = counts.reduce((sum, count) => sum + count, 0);
    let choice = Math.floor(random() * total);
    for (let i = 0; i < counts.length; i++) {
      if (choice < counts[i]) return i;
      choice -= counts[i];
    }
    throw new Error("El índice de la base compartida no es válido.");
  }

  const api = { gamesIn, blocks, chooseBlock, blockBytes };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ChessCatalog = api;
})(globalThis);
