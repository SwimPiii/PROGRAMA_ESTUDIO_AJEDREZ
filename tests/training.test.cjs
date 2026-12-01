const test = require("node:test");
const assert = require("node:assert/strict");
const { gradeMove, timeout, summarizeSession } = require("../training.js");
const cp = value => ({ type: "cp", value });
const mate = value => ({ type: "mate", value });

test("rewards the best move more than similarly evaluated alternatives", () => {
  const best = cp(40);
  assert.equal(gradeMove(best, best, true).delta, 12);
  assert.equal(gradeMove(best, cp(30), false).delta, 5);
  assert.equal(gradeMove(best, cp(29), false).delta, 3);
  assert.equal(gradeMove(best, cp(15), false).delta, 3);
  assert.equal(gradeMove(best, cp(14), false).delta, 1);
  assert.equal(gradeMove(best, cp(-10), false).delta, 1);
  assert.deepEqual(gradeMove(best, cp(-11), false), { outcome: "incorrect", grade: "incorrect", delta: -10, label: "Error" });
});

test("grades mate improvements and slower or faster mates from the player's perspective", () => {
  assert.equal(gradeMove(mate(3), mate(3), false).delta, 5);
  assert.equal(gradeMove(mate(3), mate(5), false).delta, 3);
  assert.equal(gradeMove(mate(3), mate(6), false).delta, 1);
  assert.equal(gradeMove(mate(-7), mate(-4), false).delta, 1);
  assert.equal(gradeMove(mate(-7), mate(-9), false).delta, 5);
  assert.equal(gradeMove(mate(3), mate(-2), false).delta, -10);
  assert.equal(gradeMove(mate(-3), cp(-500), false).delta, 5);
  assert.equal(gradeMove(cp(100), mate(2), false).delta, 5);
  assert.equal(gradeMove(cp(100), mate(-2), false).delta, -10);
  assert.equal(gradeMove(mate(3), cp(500), false).delta, -10);
});

test("scores a timeout the same as an error", () => {
  assert.deepEqual(timeout(), { outcome: "timeout", grade: "timeout", delta: -10, label: "Tiempo agotado" });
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
