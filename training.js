(function (root) {
  function gradeMove(best, played, isBest) {
    if (!best || !played || !["cp", "mate"].includes(best.type) || !["cp", "mate"].includes(played.type) ||
        !Number.isFinite(best.value) || !Number.isFinite(played.value)) {
      throw new Error("Falta una valoración válida para puntuar la jugada.");
    }
    if (isBest) return { outcome: "correct", grade: "best", delta: 12, label: "Mejor jugada" };
    let grade = null;
    if (best.type === "cp" && played.type === "cp") {
      const loss = Math.max(0, best.value - played.value);
      grade = loss <= 10 ? "excellent" : loss <= 25 ? "good" :
        loss <= 50 || (played.value >= 200 && loss <= 150) ? "acceptable" : null;
    } else if (best.type === "mate" && played.type === "mate") {
      if (Math.sign(best.value) === Math.sign(played.value)) {
        const loss = Math.max(0, played.value - best.value);
        grade = loss === 0 ? "excellent" : loss <= 2 ? "good" : "acceptable";
      } else if (best.value < 0 && played.value > 0) grade = "excellent";
    } else if ((best.type === "cp" && played.type === "mate" && played.value > 0) ||
               (best.type === "mate" && best.value < 0 && played.type === "cp")) {
      grade = "excellent";
    }
    const grades = {
      excellent: { outcome: "correct", grade: "excellent", delta: 5, label: "Excelente" },
      good: { outcome: "correct", grade: "good", delta: 3, label: "Buena jugada" },
      acceptable: { outcome: "correct", grade: "acceptable", delta: 1, label: "Jugada aceptable" }
    };
    return grades[grade] || { outcome: "incorrect", grade: "incorrect", delta: -10, label: "Error" };
  }
  function timeout() {
    return { outcome: "timeout", grade: "timeout", delta: -10, label: "Tiempo agotado" };
  }
  function pruneHistory(profile) {
    if (!profile.resetAt) return profile;
    const cutoff = Date.parse(profile.resetAt);
    return {
      ...profile,
      events: profile.events.filter(event => Date.parse(event.date) > cutoff),
      sessions: profile.sessions.filter(session => Date.parse(session.date) > cutoff)
    };
  }
  function resetProfile(profile, now) {
    let latest = profile.resetAt ? Date.parse(profile.resetAt) : 0;
    for (const item of [...profile.events, ...profile.sessions]) latest = Math.max(latest, Date.parse(item.date));
    const resetAt = new Date(Math.max(now, latest + 1)).toISOString();
    return { ...profile, events: [], sessions: [], resetAt };
  }
  function eventDate(profile, now) {
    let latest = profile.resetAt ? Date.parse(profile.resetAt) : 0;
    for (const item of [...profile.events, ...profile.sessions]) latest = Math.max(latest, Date.parse(item.date));
    return new Date(Math.max(now, latest + 1)).toISOString();
  }
  function summarizeSession(session, events, endScore, date) {
    const moves = events.filter(event => event.sessionId === session.id);
    const exercises = new Map();
    for (const [index, move] of moves.entries()) {
      const key = move.exerciseId || `legacy:${index}`;
      const group = exercises.get(key) || [];
      group.push(move);
      exercises.set(key, group);
    }
    const results = [...exercises.values()].map(group => group[group.length - 1]);
    if (results.length !== session.total || results.some(move => move.exerciseId && !move.exerciseEnd)) {
      throw new Error("No se puede guardar una sesión incompleta.");
    }
    const summary = {
      id: session.id, date, startedAt: session.startedAt, seconds: session.seconds, side: session.side, total: results.length,
      correct: results.filter(move => move.outcome === "correct").length,
      errors: results.filter(move => move.outcome === "incorrect").length,
      timeouts: results.filter(move => move.outcome === "timeout").length,
      best: moves.filter(move => move.grade === "best").length,
      points: moves.reduce((sum, move) => sum + move.delta, 0), endScore
    };
    if (session.movesPerExercise !== undefined) {
      summary.movesPerExercise = session.movesPerExercise;
      summary.decisions = moves.length;
    }
    return summary;
  }
  const api = { gradeMove, timeout, pruneHistory, resetProfile, eventDate, summarizeSession };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ChessTraining = api;
})(globalThis);
