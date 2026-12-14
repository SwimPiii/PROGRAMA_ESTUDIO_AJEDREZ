const test = require("node:test");
const assert = require("node:assert/strict");
const catalog = require("../catalog.js");

test("splits UTF-8 PGN into bounded blocks without losing games across input chunks", async () => {
  const games = Array.from({ length: 8000 }, (_, i) =>
    `[Event "Partida ${i} ñ"]\n[Result "*"]\n\n1. e4 e5 *`);
  const file = new Blob(["\uFEFF", games.join("\r\n\r\n")]);
  const result = [];
  for await (const block of catalog.blocks(file, 1000)) result.push(block);
  assert.ok(result.length > 1);
  assert.ok(result.every(block => Buffer.byteLength(block.text) <= 1000));
  assert.deepEqual(result.flatMap(block => catalog.gamesIn(block.text)), games);
  assert.equal(result.reduce((sum, block) => sum + block.count, 0), games.length);
});

test("rejects oversized games and invalid UTF-8", async () => {
  await assert.rejects(async () => { for await (const block of catalog.blocks(new Blob(["[Event \"x\"]\n\n" + "x".repeat(100)]), 50)) void block; }, /supera/);
  await assert.rejects(async () => { for await (const block of catalog.blocks(new Blob([new Uint8Array([0xff])]))) void block; });
});

test("ignores a non-PGN prefix before the first header", async () => {
  const result = [];
  for await (const block of catalog.blocks(new Blob(['prefijo[Event "x"]\n\n1. e4 *']))) result.push(block);
  assert.equal(result[0].text, '[Event "x"]\n\n1. e4 *');
});

test("selects blocks in proportion to their game counts", () => {
  assert.equal(catalog.chooseBlock([2, 1], () => 0), 0);
  assert.equal(catalog.chooseBlock([2, 1], () => 0.65), 0);
  assert.equal(catalog.chooseBlock([2, 1], () => 0.9), 1);
});
