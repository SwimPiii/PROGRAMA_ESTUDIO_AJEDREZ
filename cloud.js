(function (root) {
  const config = {
    apiKey: "AIzaSyB7GM2E1dBAwfUTjyXv7DWApNA_rqDFJFc",
    authDomain: "estudio-ajedrez.firebaseapp.com",
    projectId: "estudio-ajedrez",
    appId: "1:522075340853:web:45fb0c2541eccec06e717c"
  };
  const sdkUrl = "https://www.gstatic.com/firebasejs/11.10.0/";
  // UI entitlement only. Firestore continues to authorize all data by authenticated UID.
  const exportAccountHash = "d9d67fd82615976c70ef647a87eab7216926764f97d8c385742d59ae8d905204";
  function createCloud(loadSdk = () => Promise.all([
    import(sdkUrl + "firebase-app.js"),
    import(sdkUrl + "firebase-auth.js"),
    import(sdkUrl + "firebase-firestore.js")
  ]), allowedExportHash = exportAccountHash) {
  let connection;

  async function connect() {
    if (!connection) {
      connection = loadSdk().then(([appSdk, authSdk, dbSdk]) => {
        const app = appSdk.initializeApp(config);
        return { auth: authSdk.getAuth(app), db: dbSdk.getFirestore(app), authSdk, dbSdk };
      }).catch(error => {
        connection = null;
        throw error;
      });
    }
    return connection;
  }

  async function signIn(email, password) {
    const client = await connect();
    const credential = await client.authSdk.signInWithEmailAndPassword(client.auth, email, password);
    return credential.user.uid;
  }

  async function signOut() {
    const client = await connect();
    await client.authSdk.signOut(client.auth);
  }

  async function currentUser() {
    const client = await connect();
    await client.auth.authStateReady();
    return client.auth.currentUser ? client.auth.currentUser.uid : null;
  }

  async function canExportSession(uid) {
    const client = await connect();
    const user = client.auth.currentUser;
    if (!user || user.uid !== uid || !user.email) return false;
    const data = new TextEncoder().encode(user.email.trim().toLowerCase());
    const digest = await crypto.subtle.digest("SHA-256", data);
    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    return client.auth.currentUser === user && hash === allowedExportHash;
  }

  function refs(client, uid, id, generation) {
    const { doc, collection } = client.dbSdk;
    const profiles = collection(client.db, "users", uid, "profiles");
    const profile = id ? doc(profiles, id) : null;
    const events = generation && collection(profile, "generations", generation, "events");
    const sessions = generation && collection(profile, "generations", generation, "sessions");
    return { profiles, profile, events, sessions };
  }

  function requireUser(client, uid) {
    if (!client.auth.currentUser || client.auth.currentUser.uid !== uid) {
      throw new Error("La sesión ha cambiado. Inicia sesión de nuevo.");
    }
  }

  function cloudEvent(event) {
    const { pgn, ...metadata } = event;
    return metadata;
  }

  async function list(uid) {
    const client = await connect();
    requireUser(client, uid);
    const { profiles } = refs(client, uid);
    const snapshot = await client.dbSdk.getDocsFromServer(profiles);
    return snapshot.docs.map(item => ({ id: item.id, ...item.data() }))
      .filter(item => item.status === "ready")
      .sort((a, b) => a.name.localeCompare(b.name, "es"));
  }

  async function accountProfile(uid) {
    const client = await connect();
    requireUser(client, uid);
    const account = await client.dbSdk.getDocFromServer(refs(client, uid, "_account").profile);
    if (!account.exists()) return null;
    const id = account.data().profileId;
    if (typeof id !== "string" || !id || id === "_account") {
      throw new Error("La asignación del perfil no es válida.");
    }
    return id;
  }

  async function bindProfile(uid, id) {
    const client = await connect();
    requireUser(client, uid);
    const account = refs(client, uid, "_account").profile;
    const selected = refs(client, uid, id).profile;
    return client.dbSdk.runTransaction(client.db, async transaction => {
      const current = await transaction.get(account);
      if (current.exists()) {
        if (current.data().profileId !== id) throw new Error("Esta cuenta ya tiene un perfil asignado.");
        return id;
      }
      const metadata = await transaction.get(selected);
      if (!metadata.exists() || metadata.data().status !== "ready") {
        throw new Error("No se encuentra el perfil en la nube.");
      }
      transaction.set(account, { profileId: id });
      return id;
    });
  }

  async function load(uid, id) {
    const client = await connect();
    requireUser(client, uid);
    const metadata = await client.dbSdk.getDocFromServer(refs(client, uid, id).profile);
    if (!metadata.exists() || metadata.data().status !== "ready") {
      throw new Error("No se encuentra el perfil en la nube.");
    }
    const info = metadata.data();
    if (!info.generation || !Number.isInteger(info.revision)) {
      throw new Error("El perfil de la nube tiene un formato inválido.");
    }
    const collections = refs(client, uid, id, info.generation);
    const [events, sessions] = await Promise.all([
      client.dbSdk.getDocsFromServer(collections.events),
      client.dbSdk.getDocsFromServer(collections.sessions)
    ]);
    const check = await client.dbSdk.getDocFromServer(collections.profile);
    if (!check.exists() || check.data().revision !== info.revision ||
        check.data().generation !== info.generation) {
      throw new Error("El perfil cambió durante la carga. Vuelve a seleccionarlo.");
    }
    const values = snapshot => snapshot.docs.map(item => item.data())
      .sort((a, b) => a.order - b.order).map(item => item.value);
    return { info, events: values(events), sessions: values(sessions) };
  }

  async function create(uid, name, data) {
    const client = await connect();
    requireUser(client, uid);
    if (await accountProfile(uid)) throw new Error("Esta cuenta ya tiene un perfil asignado.");
    const id = crypto.randomUUID();
    const generation = crypto.randomUUID();
    const collections = refs(client, uid, id, generation);
    const { doc, setDoc, writeBatch } = client.dbSdk;
    const metadata = {
      name, generation, revision: 0, status: "importing",
      resetAt: data.resetAt || null,
      eventCount: data.events.length, sessionCount: data.sessions.length
    };
    await setDoc(collections.profile, metadata);
    const entries = [
      ...data.events.map((value, order) => ({ collection: collections.events, value: cloudEvent(value), order })),
      ...data.sessions.map((value, order) => ({ collection: collections.sessions, value, order }))
    ];
    for (let offset = 0; offset < entries.length; offset += 400) {
      const batch = writeBatch(client.db);
      for (const entry of entries.slice(offset, offset + 400)) {
        batch.set(doc(entry.collection), { order: entry.order, value: entry.value });
      }
      await batch.commit();
    }
    const account = refs(client, uid, "_account").profile;
    await client.dbSdk.runTransaction(client.db, async transaction => {
      const current = await transaction.get(account);
      if (current.exists()) throw new Error("Esta cuenta ya tiene un perfil asignado. Vuelve a iniciar sesión.");
      transaction.update(collections.profile, { status: "ready" });
      transaction.set(account, { profileId: id });
    });
    return id;
  }

  async function saveDecision(uid, id, expected, event, summary) {
    const client = await connect();
    requireUser(client, uid);
    const collections = refs(client, uid, id, expected.generation);
    const { doc, runTransaction } = client.dbSdk;
    return runTransaction(client.db, async transaction => {
      const metadata = await transaction.get(collections.profile);
      if (!metadata.exists()) throw new Error("El perfil ya no existe en la nube.");
      const current = metadata.data();
      if (current.lastOperation === event.id && current.revision === expected.revision + 1) return current;
      if (current.status !== "ready" || current.generation !== expected.generation ||
          current.revision !== expected.revision) {
        throw new Error("El perfil ha cambiado en otro dispositivo. Se ha conservado la copia local; no se ha sobrescrito la nube.");
      }
      transaction.set(doc(collections.events, event.id), { order: current.eventCount, value: cloudEvent(event) });
      if (summary) transaction.set(doc(collections.sessions, summary.id), { order: current.sessionCount, value: summary });
      const changes = {
        revision: current.revision + 1,
        eventCount: current.eventCount + 1,
        sessionCount: current.sessionCount + (summary ? 1 : 0),
        lastOperation: event.id
      };
      transaction.update(collections.profile, changes);
      return { ...current, ...changes };
    });
  }

  async function reset(uid, id, expected, resetAt, operationId) {
    const client = await connect();
    requireUser(client, uid);
    const profile = refs(client, uid, id).profile;
    return client.dbSdk.runTransaction(client.db, async transaction => {
      const metadata = await transaction.get(profile);
      if (!metadata.exists()) throw new Error("El perfil ya no existe en la nube.");
      const current = metadata.data();
      if (current.lastOperation === operationId && current.revision === expected.revision + 1) return current;
      if (current.status !== "ready" || current.generation !== expected.generation ||
          current.revision !== expected.revision) {
        throw new Error("El perfil ha cambiado en otro dispositivo. No se ha reiniciado.");
      }
      const changes = {
        generation: operationId, revision: current.revision + 1, resetAt,
        eventCount: 0, sessionCount: 0, lastOperation: operationId
      };
      transaction.update(profile, changes);
      return { ...current, ...changes };
    });
  }

  async function publishRanking(uid, id, expected, moveScore, positionScore, exerciseCount) {
    if (!Number.isSafeInteger(moveScore) || !Number.isSafeInteger(positionScore) || positionScore < 0 ||
        !Number.isSafeInteger(exerciseCount) || exerciseCount < 0) {
      throw new Error("Las puntuaciones del ranking no son válidas.");
    }
    const client = await connect();
    requireUser(client, uid);
    const profile = refs(client, uid, id).profile;
    const ranking = client.dbSdk.doc(client.db, "ranking", uid);
    return client.dbSdk.runTransaction(client.db, async transaction => {
      const metadata = await transaction.get(profile);
      if (!metadata.exists()) throw new Error("El perfil ya no existe en la nube.");
      const current = metadata.data();
      if (current.status !== "ready" || current.generation !== expected.generation ||
          current.revision !== expected.revision) {
        throw new Error("El perfil ha cambiado en otro dispositivo. Recarga el perfil antes de actualizar el ranking.");
      }
      if (typeof current.name !== "string" || !current.name.trim()) {
        throw new Error("El perfil no tiene un nombre válido para el ranking.");
      }
      transaction.set(ranking, {
        profileId: id, name: current.name, generation: current.generation,
        revision: current.revision, moveScore, positionScore, exerciseCount
      });
    });
  }

  async function ranking(uid) {
    const client = await connect();
    requireUser(client, uid);
    const snapshot = await client.dbSdk.getDocsFromServer(client.dbSdk.collection(client.db, "ranking"));
    return snapshot.docs.map(item => {
      const data = item.data();
      if (typeof data.name !== "string" || !data.name.trim() ||
          !Number.isSafeInteger(data.moveScore) || !Number.isSafeInteger(data.positionScore) ||
          data.positionScore < 0 ||
          (data.exerciseCount !== undefined && (!Number.isSafeInteger(data.exerciseCount) || data.exerciseCount < 0))) {
        throw new Error("Hay una entrada del ranking con datos inválidos.");
      }
      return { uid: item.id, name: data.name, moveScore: data.moveScore, positionScore: data.positionScore,
        exerciseCount: data.exerciseCount ?? null };
    });
  }

  async function catalogAdmin(uid) {
    const client = await connect();
    requireUser(client, uid);
    const ref = client.dbSdk.doc(client.db, "catalog_admin", uid);
    return (await client.dbSdk.getDocFromServer(ref)).exists();
  }

  async function catalogInfo(uid) {
    const client = await connect();
    requireUser(client, uid);
    const ref = client.dbSdk.doc(client.db, "catalog", "current");
    const snapshot = await client.dbSdk.getDocFromServer(ref);
    if (!snapshot.exists()) throw new Error("La base compartida todavía no está disponible.");
    const info = snapshot.data();
    if (typeof info.version !== "string" || !info.version ||
        !Array.isArray(info.counts) || !info.counts.length ||
        info.counts.some(count => !Number.isSafeInteger(count) || count < 1)) {
      throw new Error("El índice de la base compartida no es válido.");
    }
    return info;
  }

  async function catalogBlock(uid, version, index) {
    const client = await connect();
    requireUser(client, uid);
    const ref = client.dbSdk.doc(client.db, "catalog_versions", version, "blocks", String(index));
    const snapshot = await client.dbSdk.getDocFromServer(ref);
    if (!snapshot.exists() || typeof snapshot.data().text !== "string") {
      throw new Error("Falta un bloque de la base compartida.");
    }
    return snapshot.data().text;
  }

  async function uploadCatalogBlocks(uid, version, start, blocks) {
    const client = await connect();
    requireUser(client, uid);
    const { doc, writeBatch } = client.dbSdk;
    const batch = writeBatch(client.db);
    blocks.forEach((block, index) => {
      batch.set(doc(client.db, "catalog_versions", version, "blocks", String(start + index)), { text: block.text });
    });
    await batch.commit();
  }

  async function catalogVersionPublished(uid, version) {
    const client = await connect();
    requireUser(client, uid);
    const ref = client.dbSdk.doc(client.db, "catalog_versions", version);
    return (await client.dbSdk.getDocFromServer(ref)).exists();
  }

  async function publishCatalog(uid, version, counts) {
    const client = await connect();
    requireUser(client, uid);
    const { doc, writeBatch } = client.dbSdk;
    const batch = writeBatch(client.db);
    batch.set(doc(client.db, "catalog_versions", version), { status: "ready" });
    batch.set(doc(client.db, "catalog", "current"), { version, counts });
    await batch.commit();
  }

  return { signIn, signOut, currentUser, canExportSession, list, accountProfile, bindProfile, load, create, saveDecision, reset, publishRanking, ranking,
    catalogAdmin, catalogInfo, catalogBlock, uploadCatalogBlocks, catalogVersionPublished, publishCatalog };
  }
  if (typeof module !== "undefined" && module.exports) module.exports = createCloud;
  else root.ChessCloud = createCloud();
})(globalThis);
