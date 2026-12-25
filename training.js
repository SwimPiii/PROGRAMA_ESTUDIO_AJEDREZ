(function (root) {
  const positionLabels = {
    equal: "Igualdad",
    slightWhite: "Ligera ventaja blanca",
    slightBlack: "Ligera ventaja negra",
    white: "Ventaja blanca",
    black: "Ventaja negra"
  };
  function engineLines(count) {
    let depth = 0, pending = new Map(), complete = null;
    return {
      add(line) {
        const parts = line.split(/\s+/), d = parts.indexOf("depth"), s = parts.indexOf("score");
        const p = parts.indexOf("pv"), m = parts.indexOf("multipv");
        if (d < 0 || s < 0 || p < 0 || !parts[p + 1] ||
            parts.includes("lowerbound") || parts.includes("upperbound") ||
            !["cp", "mate"].includes(parts[s + 1])) return;
        const nextDepth = Number(parts[d + 1]), index = m < 0 ? 1 : Number(parts[m + 1]);
        const value = Number(parts[s + 2]);
        if (!Number.isInteger(nextDepth) || nextDepth < 1 || !Number.isInteger(index) ||
            index < 1 || index > count || !Number.isInteger(value)) return;
        if (nextDepth < depth) return;
        if (nextDepth > depth) { depth = nextDepth; pending = new Map(); }
        pending.set(index, { uci: parts[p + 1], score: { type: parts[s + 1], value }, depth, pv: parts.slice(p + 1).filter(move => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)).slice(0, 40) });
        if (pending.size === count) complete = Array.from({ length: count }, (_, i) => pending.get(i + 1));
      },
      result() { return complete; }
    };
  }
  function whiteScore(score, side) {
    if (!score) return score;
    if (!["w", "b"].includes(side)) throw new Error("El turno de la posición no es válido.");
    return { type: score.type, value: side === "w" ? score.value : -score.value };
  }
  function gradePosition(score, side, choice) {
    if (!score || !["cp", "mate"].includes(score.type) || !Number.isInteger(score.value) ||
        (score.type === "mate" && score.value === 0) || !["w", "b"].includes(side) ||
        !Object.prototype.hasOwnProperty.call(positionLabels, choice)) {
      throw new Error("No se puede valorar la evaluación de la posición.");
    }
    const value = whiteScore(score, side).value;
    const actual = score.type === "mate" ? (value > 0 ? "white" : "black") :
      value > 60 ? "white" : value > 30 ? "slightWhite" :
      value < -60 ? "black" : value < -30 ? "slightBlack" : "equal";
    const sameSide = (["white", "slightWhite"].includes(actual) && ["white", "slightWhite"].includes(choice)) ||
      (["black", "slightBlack"].includes(actual) && ["black", "slightBlack"].includes(choice));
    return { choice, actual, delta: choice === actual ? 2 : sameSide ? 1 : -1,
      score: { type: score.type, value } };
  }
  function positionScore(events) {
    return events.reduce((total, event) => event.positionEvaluation
      ? Math.max(0, total + event.positionEvaluation.delta) : total, 0);
  }
  function gradeMove(best, played, isBest) {
    if (!best || !played || !["cp", "mate"].includes(best.type) || !["cp", "mate"].includes(played.type) ||
        !Number.isFinite(best.value) || !Number.isFinite(played.value)) {
      throw new Error("Falta una valoración válida para puntuar la jugada.");
    }
    if (isBest) return { outcome: "correct", grade: "best", delta: 12, label: "Mejor jugada" };
    let grade = null;
    if (best.type === "cp" && played.type === "cp") {
      if (Math.abs(best.value - played.value) <= 30) {
        return { outcome: "correct", grade: "excellent", delta: 12, label: "Excelente" };
      }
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
    if (grades[grade]) return grades[grade];
    let penalty = 20;
    if (best.type === "cp" && played.type === "cp") {
      const loss = best.value - played.value;
      const limit = Math.max(50, Math.min(150, best.value - 200));
      penalty = Math.max(3, Math.min(20, 3 + Math.floor((loss - limit - 1) / 25)));
    }
    return { outcome: "incorrect", grade: "incorrect", delta: -penalty, label: "Error" };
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
  function exerciseCount(events) {
    const completed = new Set();
    let legacy = 0;
    for (const event of events) {
      if (!event.exerciseId) legacy++;
      else if (event.exerciseEnd) completed.add(event.exerciseId);
    }
    return legacy + completed.size;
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
  // Export only explicitly selected session events. Historical events missing detail stay null.
  function coachSession(events, id, summary, live, exportedAt) {
    const group = events.filter(event => event.sessionId === id);
    if (!group.length || !group.some(event => event.coach)) throw new Error("No hay ejercicios exportables de esta sesión.");
    const first = group[0], last = group[group.length - 1];
    const metadata = first.coach?.session || live || summary || {};
    const entries = group.map((event, index) => {
      const coach = event.coach || {};
      const fen = event.fen || null;
      const fields = fen ? fen.split(" ") : [];
      const side = fields[1] === "b" || fields[1] === "w" ? fields[1] : null;
      return { index: index + 1, exerciseId: event.exerciseId || null, date: event.date,
        fen, side, moveNumber: fields.length === 6 ? Number(fields[5]) : null,
        seenBefore: event.seen ?? null, lastMove: event.lastMove || null,
        positionEvaluation: event.positionEvaluation || null, playerMove: coach.playerMove || null,
        notesBeforeAnswer: coach.notes || null, evaluationMs: coach.evaluationMs ?? null,
        decisionMs: coach.decisionMs ?? null, result: { outcome: event.outcome, grade: event.grade, points: event.delta },
        engine: coach.engine || null };
    });
    const completed = group.filter(event => event.exerciseEnd).length;
    const planned = metadata.total ?? null;
    return { schema: "mister-chess-session", version: 1, exportedAt,
      scorePerspective: "white", scoreUnits: { cp: "centipawns", mate: "mate in moves" },
      session: { id, startedAt: metadata.startedAt || null, lastExerciseAt: last.date,
        plannedExercises: planned, completedExercises: completed, complete: !!summary || (planned !== null && completed === planned),
        decisionLimitSeconds: metadata.seconds ?? null, side: metadata.side || null, moveRange: metadata.range || null,
        correct: group.filter(event => event.outcome === "correct").length,
        errors: group.filter(event => event.outcome === "incorrect").length,
        timeouts: group.filter(event => event.outcome === "timeout").length,
        positionEvaluation: { exact: group.filter(event => event.positionEvaluation?.delta === 2).length,
          partial: group.filter(event => event.positionEvaluation?.delta === 1).length,
          incorrect: group.filter(event => event.positionEvaluation?.delta === -1).length },
        thinkingTimeMs: entries.reduce((sum, entry) => sum + (entry.evaluationMs || 0) + (entry.decisionMs || 0), 0),
        recordedTimeExercises: entries.filter(entry => entry.evaluationMs !== null && entry.decisionMs !== null).length,
        points: group.reduce((sum, event) => sum + event.delta, 0),
        endScore: summary?.endScore ?? null }, exercises: entries };
  }
  const api = { positionLabels, engineLines, whiteScore, gradePosition, positionScore, gradeMove, timeout, pruneHistory, exerciseCount, resetProfile, eventDate, summarizeSession, coachSession };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ChessTraining = api;
})(globalThis);
