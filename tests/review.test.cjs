const test = require("node:test");
const assert = require("node:assert/strict");
const review = require("../review.js");

const white = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const black = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
const filler = () => ({ outcome: "correct" });
const failed = fen => ({ fen, outcome: "incorrect", pgn: "1. e4 e5 *" });
const alwaysReview = () => 0;

test("chooses positions for the requested side and move interval, including black-to-move starts", () => {
  const history = [{ color: "b" }, { color: "w" }, { color: "b" }, { color: "w" }];
  const finalFen = "8/8/8/8/8/8/8/8 b - - 0 44";
  assert.deepEqual(review.matchingPlies(history, finalFen, "random", 42, 44), [0, 1, 2, 3]);
  assert.deepEqual(review.matchingPlies(history, finalFen, "b", 42, 44), [0, 2]);
  assert.deepEqual(review.matchingPlies(history, finalFen, "w", 42, 43), [1]);
  assert.deepEqual(review.matchingPlies(history, finalFen, "b", 43, 43), [2]);
});

test("recognizes previously completed positions regardless of move counters", () => {
  assert.equal(review.seenBefore([failed(white)], white.replace("0 1", "3 5")), true);
  assert.equal(review.seenBefore([failed(white)], black), false);
  assert.equal(review.seenBefore([filler()], white), false);
});

test("reviews failed or timed-out positions only after three other exercises", () => {
  const event = failed(white);
  assert.equal(review.chooseReview([event, filler(), filler()], "random", 1, Infinity, alwaysReview), null);
  assert.equal(review.chooseReview([event, filler(), filler(), filler()], "random", 1, Infinity, alwaysReview), event);
  const timeout = { ...failed(black), outcome: "timeout" };
  assert.equal(review.chooseReview([timeout, filler(), filler(), filler()], "b", 1, Infinity, alwaysReview), timeout);
});

test("only reviews the most recent unresolved outcome and respects color and interval", () => {
  const first = failed(white);
  assert.equal(review.chooseReview([first, { fen: white, outcome: "correct" }, filler(), filler(), filler()], "w", 1, Infinity, alwaysReview), null);
  const events = [failed(black), filler(), filler(), filler()];
  assert.equal(review.chooseReview(events, "w", 1, Infinity, alwaysReview), null);
  assert.equal(review.chooseReview(events, "b", 2, 5, alwaysReview), null);
  assert.equal(review.chooseReview(events, "b", 1, 1, alwaysReview).fen, black);
});

test("limits reviews to 20 percent and spaces them after any repeated position", () => {
  const events = [failed(white), filler(), filler(), filler()];
  assert.equal(review.chooseReview(events, "w", 1, Infinity, () => 0.2), null);
  assert.equal(review.chooseReview(events, "w", 1, Infinity, () => 0.199).fen, white);
  events.push({ ...filler(), seen: true }, filler(), filler());
  assert.equal(review.chooseReview(events, "w", 1, Infinity, alwaysReview), null);
  events.push(filler());
  assert.equal(review.chooseReview(events, "w", 1, Infinity, alwaysReview).fen, white);
});

test("counts sequences, not individual decisions, when spacing reviews", () => {
  const event = { ...failed(white), exerciseId: "a" };
  const events = [event,
    { ...filler(), exerciseId: "b" }, { ...filler(), exerciseId: "b" },
    { ...filler(), exerciseId: "c" }, { ...filler(), exerciseId: "c" }];
  assert.equal(review.chooseReview(events, "w", 1, Infinity, alwaysReview), null);
  events.push({ ...filler(), exerciseId: "d" });
  assert.equal(review.chooseReview(events, "w", 1, Infinity, alwaysReview), event);
});
