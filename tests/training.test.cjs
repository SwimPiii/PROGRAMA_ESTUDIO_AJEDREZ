const test = require("node:test");
const assert = require("node:assert/strict");
const { engineLines, whiteScore, gradePosition, positionScore, gradeMove, timeout, pruneHistory, exerciseCount, resetProfile, eventDate, summarizeSession } = require("../training.js");
const cp = value => ({ type: "cp", value });
const mate = value => ({ type: "mate", value });

test("counts completed exercises, not decisions within older sequences or incomplete exercises", () => {
  const events = [{ id: "legacy" }, { exerciseId: "a" }, { exerciseId: "a", exerciseEnd: true },
    { exerciseId: "b" }, { exerciseId: "c", exerciseEnd: true }, { exerciseId: "c", exerciseEnd: true }];
  assert.equal(exerciseCount(events), 3);
  assert.equal(exerciseCount([]), 0);
});

test("uses only complete, unbounded engine variations at the same depth", () => {
  const lines = engineLines(2);
  lines.add("info depth 10 multipv 1 score cp 66 pv e2e4");
  assert.equal(lines.result(), null);
  lines.add("info depth 10 multipv 2 score cp 40 pv d2d4");
  assert.deepEqual(lines.result().map(line => line.score.value), [66, 40]);
  lines.add("info depth 11 multipv 1 score cp 30 pv e2e4");
  lines.add("info depth 11 multipv 2 score cp 20 upperbound pv d2d4");
  assert.deepEqual(lines.result().map(line => line.score.value), [66, 40]);
  lines.add("info depth 11 multipv 2 score cp 20 pv d2d4");
  assert.deepEqual(lines.result().map(line => line.score.value), [30, 20]);
  lines.add("info depth 9 multipv 1 score cp 99 pv e2e4");
  assert.equal(lines.result()[0].score.value, 30);
});

test("shows centipawns and mates from White's perspective without changing the engine score", () => {
  const score = cp(80);
  assert.deepEqual(whiteScore(score, "b"), cp(-80));
  assert.deepEqual(score, cp(80));
  assert.deepEqual(whiteScore(cp(-80), "b"), cp(80));
  assert.deepEqual(whiteScore(mate(3), "b"), mate(-3));
  assert.deepEqual(whiteScore(mate(-3), "b"), mate(3));
  assert.deepEqual(whiteScore(cp(-80), "w"), cp(-80));
  assert.equal(whiteScore(null, "b"), null);
});

test("classifies the exact evaluation boundaries from White's perspective", () => {
  for (const [value, expected] of [[-61, "black"], [-60, "slightBlack"], [-31, "slightBlack"],
    [-30, "equal"], [0, "equal"], [30, "equal"], [31, "slightWhite"], [60, "slightWhite"], [61, "white"]]) {
    assert.equal(gradePosition(cp(value), "w", expected).actual, expected);
    assert.equal(gradePosition(cp(-value), "b", expected).actual, expected);
    assert.equal(gradePosition(cp(value), "w", expected).delta, 2);
  }
  assert.equal(gradePosition(mate(3), "w", "white").delta, 2);
  assert.equal(gradePosition(mate(3), "b", "black").delta, 2);
  assert.equal(gradePosition(mate(-3), "b", "white").delta, 2);
  assert.throws(() => gradePosition(mate(0), "w", "equal"), /No se puede/);
});

test("awards partial credit only for the correct side and clamps the separate score after each result", () => {
  assert.equal(gradePosition(cp(61), "w", "slightWhite").delta, 1);
  assert.equal(gradePosition(cp(-31), "w", "black").delta, 1);
  assert.equal(gradePosition(cp(31), "w", "equal").delta, -1);
  assert.equal(gradePosition(cp(0), "w", "white").delta, -1);
  assert.equal(gradePosition(cp(-61), "w", "white").delta, -1);
  const events = [-1, -1, 2, -1, 1].map(delta => ({ positionEvaluation: { delta } }));
  assert.equal(positionScore([{ delta: 12 }, ...events]), 2);
  assert.equal(positionScore([]), 0);
});

test("awards 12 points for the best move and alternatives within 0.30 pawns", () => {
  const best = cp(40);
  assert.equal(gradeMove(best, best, true).delta, 12);
  assert.deepEqual(gradeMove(best, cp(10), false), { outcome: "correct", grade: "excellent", delta: 12, label: "Excelente" });
  assert.equal(gradeMove(best, cp(70), false).delta, 12);
  assert.equal(gradeMove(best, cp(71), false).delta, 5);
  assert.equal(gradeMove(best, cp(9), false).delta, 1);
  assert.equal(gradeMove(best, cp(-10), false).delta, 1);
  assert.deepEqual(gradeMove(best, cp(-11), false), { outcome: "incorrect", grade: "incorrect", delta: -3, label: "Error" });
});

test("accepts a larger loss only while retaining a substantial winning advantage", () => {
  assert.equal(gradeMove(cp(354), cp(230), false).delta, 1);
  assert.equal(gradeMove(cp(500), cp(400), false).delta, 1);
  assert.equal(gradeMove(cp(350), cp(200), false).delta, 1);
  assert.equal(gradeMove(cp(351), cp(200), false).delta, -3);
  assert.equal(gradeMove(cp(300), cp(199), false).delta, -3);
  assert.equal(gradeMove(cp(500), cp(100), false).delta, -12);
  assert.equal(gradeMove(cp(0), cp(-51), false).delta, -3);
});

test("increases penalties every 25 centipawns beyond the effective acceptance limit, capped at 20", () => {
  for (const [loss, expected] of [[51, -3], [75, -3], [76, -4], [100, -4], [101, -5], [475, -19], [476, -20], [1000, -20]]) {
    assert.equal(gradeMove(cp(0), cp(-loss), false).delta, expected);
  }
  for (const best of [0, 250, 300, 350, 500]) {
    let previous = 0;
    for (let loss = 1; loss <= 600; loss++) {
      const { outcome, delta } = gradeMove(cp(best), cp(best - loss), false);
      if (outcome === "incorrect") {
        assert.ok(delta >= -20 && delta <= -3);
        assert.ok(delta <= previous);
        previous = delta;
      }
    }
  }
  assert.equal(gradeMove(cp(300), cp(200), false).delta, 1);
  assert.equal(gradeMove(cp(300), cp(199), false).delta, -3);
});

test("grades mate improvements and slower or faster mates from the player's perspective", () => {
  assert.equal(gradeMove(mate(3), mate(3), false).delta, 5);
  assert.equal(gradeMove(mate(3), mate(5), false).delta, 3);
  assert.equal(gradeMove(mate(3), mate(6), false).delta, 1);
  assert.equal(gradeMove(mate(-7), mate(-4), false).delta, 1);
  assert.equal(gradeMove(mate(-7), mate(-9), false).delta, 5);
  assert.equal(gradeMove(mate(3), mate(-2), false).delta, -20);
  assert.equal(gradeMove(mate(-3), cp(-500), false).delta, 5);
  assert.equal(gradeMove(cp(100), mate(2), false).delta, 5);
  assert.equal(gradeMove(cp(100), mate(-2), false).delta, -20);
  assert.equal(gradeMove(mate(3), cp(500), false).delta, -20);
});

test("keeps the fixed timeout penalty", () => {
  assert.deepEqual(timeout(), { outcome: "timeout", grade: "timeout", delta: -10, label: "Tiempo agotado" });
});

test("resets all history and makes the cutoff later than known future-dated records", () => {
  const future = "2030-01-01T00:00:00.000Z";
  const original = { userKey: "a", events: [{ date: future, delta: -10, outcome: "incorrect" }], sessions: [{ date: future }], resetAt: null };
  const result = resetProfile(original, Date.parse("2026-01-01T00:00:00.000Z"));
  assert.deepEqual(result.events, []);
  assert.deepEqual(result.sessions, []);
  assert.ok(Date.parse(result.resetAt) > Date.parse(future));
  assert.equal(original.events.length, 1);
  const first = eventDate(result, Date.parse("2026-01-01T00:00:00.000Z"));
  assert.ok(Date.parse(first) > Date.parse(result.resetAt));
  const second = eventDate({ ...result, events: [{ date: first }] }, Date.parse("2026-01-01T00:00:00.000Z"));
  assert.ok(Date.parse(second) > Date.parse(first));
});

test("discarding old records keeps post-reset exercises and sessions from a stale device merge", () => {
  const resetAt = "2026-01-02T00:00:00.000Z";
  const previous = { id: "old", date: "2026-01-01T00:00:00.000Z" };
  const equal = { id: "equal", date: resetAt };
  const newer = { id: "new", date: "2026-01-03T00:00:00.000Z" };
  const profile = { resetAt, events: [previous, equal, newer], sessions: [previous, newer] };
  assert.deepEqual(pruneHistory(profile), { resetAt, events: [newer], sessions: [newer] });
  assert.equal(profile.events.length, 3);
  assert.equal(pruneHistory({ ...profile, resetAt: null }).events.length, 3);
});

test("summarizes only the completed session's own exercises", () => {
  const session = { id: "session-a", startedAt: "2026-01-01T10:00:00Z", seconds: 120, side: "b", total: 3 };
  const events = [
    { sessionId: "session-a", outcome: "correct", grade: "best", delta: 12 },
    { sessionId: "session-a", outcome: "incorrect", grade: "incorrect", delta: -10 },
    { sessionId: "other", outcome: "correct", grade: "best", delta: 5 },
    { sessionId: "session-a", ...timeout() }
  ];
  assert.deepEqual(summarizeSession(session, events, 992, "2026-01-01T11:00:00Z"), {
    id: "session-a", date: "2026-01-01T11:00:00Z", startedAt: "2026-01-01T10:00:00Z", seconds: 120, side: "b",
    total: 3, correct: 1, errors: 1, timeouts: 1, best: 1, points: -8, endScore: 992
  });
  assert.throws(() => summarizeSession({ ...session, total: 4 }, events, 980, "2026-01-01T11:00:00Z"), /incompleta/);
});

test("counts complete sequences as exercises while scoring every decision", () => {
  const session = { id: "s", startedAt: "2026-01-01T10:00:00Z", seconds: 30, side: "w", total: 2, movesPerExercise: 3 };
  const events = [
    { sessionId: "s", exerciseId: "a", exerciseEnd: false, outcome: "correct", grade: "best", delta: 12 },
    { sessionId: "s", exerciseId: "a", exerciseEnd: true, outcome: "incorrect", grade: "incorrect", delta: -10 },
    { sessionId: "s", exerciseId: "b", exerciseEnd: false, outcome: "correct", grade: "best", delta: 12 },
    { sessionId: "s", exerciseId: "b", exerciseEnd: false, outcome: "correct", grade: "best", delta: 12 },
    { sessionId: "s", exerciseId: "b", exerciseEnd: true, outcome: "correct", grade: "good", delta: 3 }
  ];
  const summary = summarizeSession(session, events, 1029, "2026-01-01T11:00:00Z");
  assert.equal(summary.total, 2);
  assert.equal(summary.correct, 1);
  assert.equal(summary.errors, 1);
  assert.equal(summary.best, 3);
  assert.equal(summary.decisions, 5);
  assert.equal(summary.movesPerExercise, 3);
  assert.equal(summary.points, 29);
  assert.throws(() => summarizeSession(session, events.slice(0, -1), 1026, "2026-01-01T11:00:00Z"), /incompleta/);
});


test("engine variations preserve UCI moves for all alternatives", () => {
  const lines = engineLines(2);
  lines.add("info depth 15 multipv 1 score cp 48 pv e2e4 e7e5 g1f3");
  lines.add("info depth 15 multipv 2 score cp 35 pv d2d4 d7d5");
  assert.deepEqual(lines.result()[0].pv, ["e2e4", "e7e5", "g1f3"]);
  assert.deepEqual(lines.result()[1].pv, ["d2d4", "d7d5"]);
});

test("exports every result including timeouts, excludes other sessions and private source data", () => {
  const { coachSession } = require("../training.js");
  const date = "2026-12-25T22:00:00Z";
  const metadata = { startedAt: date, seconds: 180, total: 3, side: "random", range: { start: 20, end: 40 } };
  const base = { date, exerciseEnd: true, fen: "4k3/8/8/8/8/8/8/4K3 b - - 0 25", sessionId: "s", pgn: "private source", positionEvaluation: { choice: "equal", actual: "equal", delta: 2, score: cp(0) } };
  const events = [
    { ...base, exerciseId: "1", outcome: "correct", grade: "best", delta: 12, coach: { session: metadata, playerMove: { san: "Kf7", uci: "e8f7" }, notes: "reasoning", evaluationMs: 2000, decisionMs: 5000, engine: { scoreBefore: cp(0), scoreAfter: cp(0) } } },
    { ...base, exerciseId: "2", outcome: "incorrect", grade: "incorrect", delta: -7, coach: { session: metadata, playerMove: { san: "Kd7", uci: "e8d7" } } },
    { ...base, exerciseId: "3", outcome: "timeout", grade: "timeout", delta: -10, coach: { session: metadata, decisionMs: 180000 } },
    { ...base, exerciseId: "4", sessionId: "other", outcome: "correct", coach: { session: metadata } }
  ];
  const result = coachSession(events, "s", { endScore: 995 }, null, date);
  assert.equal(result.session.complete, true);
  assert.equal(result.session.completedExercises, 3);
  assert.equal(result.session.correct, 1);
  assert.equal(result.session.errors, 1);
  assert.equal(result.session.timeouts, 1);
  assert.equal(result.session.points, -5);
  assert.equal(result.exercises[0].moveNumber, 25);
  assert.equal(result.exercises[0].side, "b");
  assert.equal(result.exercises[0].notesBeforeAnswer, "reasoning");
  assert.equal(result.exercises[2].playerMove, null);
  assert.equal(result.exercises[2].decisionMs, 180000);
  assert.equal(JSON.stringify(result).includes("private source"), false);
  assert.equal(coachSession(events.slice(0, 2), "s", null, null, date).session.complete, false);
  assert.throws(() => coachSession([{ ...base, coach: undefined }], "s", null, null, date), /No hay ejercicios/);
});
