const test = require("node:test");
const assert = require("node:assert/strict");
const review = require("../review.js");

const white = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const black = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
const filler = () => ({ outcome: "correct" });
const failed = fen => ({ fen, outcome: "incorrect", pgn: "1. e4 e5 *" });
const alwaysReview = () => 0;
const fillers = count => Array.from({ length: count }, filler);

test("detects the forced move from the reported position without rejecting normal positions", async () => {
  const { Chess } = await import("../chess.min.js");
  const forced = new Chess("3r2k1/1pp1qpPp/p5p1/8/5P2/2N2B2/PP3P1P/R1B1rK1R w - - 0 1");
  assert.equal(review.onlyPlayableMove(forced).san, "Kg2");
  assert.equal(review.onlyPlayableMove(new Chess()), null);
  assert.equal(review.onlyPlayableMove(new Chess("7k/6Q1/6K1/8/8/8/8/8 b - - 0 1")), null);
});

test("treats a single promotion destination as one playable move", async () => {
  const { Chess } = await import("../chess.min.js");
  const board = { moves: () => [
    { from: "a7", to: "a8", promotion: "q" },
    { from: "a7", to: "a8", promotion: "r" },
    { from: "a7", to: "a8", promotion: "b" },
    { from: "a7", to: "a8", promotion: "n" }
  ] };
  assert.equal(review.onlyPlayableMove(board).promotion, "q");
  assert.equal(review.onlyPlayableMove(new Chess()), null);
});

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

test("detects only a best move that immediately recaptures on the last capture square", () => {
  const capture = { from: "b5", to: "c6", captured: "n" };
  assert.equal(review.captureSquare(capture), "c6");
  assert.equal(review.isImmediateRecapture(review.captureSquare(capture), "d7c6"), true);
  assert.equal(review.isImmediateRecapture(review.captureSquare(capture), "g8f6"), false);
  assert.equal(review.captureSquare({ from: "b5", to: "c6" }), null);
  assert.equal(review.isImmediateRecapture(null, "d7c6"), false);
  assert.equal(review.captureSquare(undefined), null);
});

test("can exclude older review records without capture context", () => {
  const old = failed(white);
  const current = { ...failed(black), captureSquare: null };
  const events = [old, current, ...fillers(10)];
  assert.equal(review.chooseReview(events, "random", 1, Infinity, alwaysReview, event => event.captureSquare === null), current);
});

test("reviews failed or timed-out positions only after ten other exercises", () => {
  const event = failed(white);
  assert.equal(review.chooseReview([event, ...fillers(9)], "random", 1, Infinity, alwaysReview), null);
  assert.equal(review.chooseReview([event, ...fillers(10)], "random", 1, Infinity, alwaysReview), event);
  const timeout = { ...failed(black), outcome: "timeout" };
  assert.equal(review.chooseReview([timeout, ...fillers(10)], "b", 1, Infinity, alwaysReview), timeout);
});

test("only reviews the most recent unresolved outcome and respects color and interval", () => {
  const first = failed(white);
  assert.equal(review.chooseReview([first, { fen: white, outcome: "correct" }, ...fillers(10)], "w", 1, Infinity, alwaysReview), null);
  const events = [failed(black), ...fillers(10)];
  assert.equal(review.chooseReview(events, "w", 1, Infinity, alwaysReview), null);
  assert.equal(review.chooseReview(events, "b", 2, 5, alwaysReview), null);
  assert.equal(review.chooseReview(events, "b", 1, 1, alwaysReview).fen, black);
});

test("limits reviews to 5 percent and spaces them after any repeated position", () => {
  const events = [failed(white), ...fillers(10)];
  assert.equal(review.chooseReview(events, "w", 1, Infinity, () => 0.05), null);
  assert.equal(review.chooseReview(events, "w", 1, Infinity, () => 0.049).fen, white);
  events.push({ ...filler(), seen: true }, ...fillers(9));
  assert.equal(review.chooseReview(events, "w", 1, Infinity, alwaysReview), null);
  events.push(filler());
  assert.equal(review.chooseReview(events, "w", 1, Infinity, alwaysReview).fen, white);
});

test("counts sequences, not individual decisions, when spacing reviews", () => {
  const event = { ...failed(white), exerciseId: "a" };
  const events = [event,
    { ...filler(), exerciseId: "b" }, { ...filler(), exerciseId: "b" },
    { ...filler(), exerciseId: "c" }, { ...filler(), exerciseId: "c" }, ...fillers(7)];
  assert.equal(review.chooseReview(events, "w", 1, Infinity, alwaysReview), null);
  events.push({ ...filler(), exerciseId: "d" });
  assert.equal(review.chooseReview(events, "w", 1, Infinity, alwaysReview), event);
});
