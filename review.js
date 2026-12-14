(function (root) {
  function positionKey(fen) {
    if (typeof fen !== "string") return null;
    const fields = fen.trim().split(/\s+/);
    return fields.length === 6 ? fields.slice(0, 4).join(" ") : null;
  }
  function seenBefore(events, fen) {
    const key = positionKey(fen);
    return !!key && events.some(event => positionKey(event.fen) === key);
  }
  function captureSquare(move) {
    return move && move.captured ? move.to : null;
  }
  function isImmediateRecapture(square, uci) {
    return !!square && typeof uci === "string" && uci.slice(2, 4) === square;
  }
  function onlyPlayableMove(chess) {
    const moves = chess.moves({ verbose: true }).filter(move => !move.promotion || move.promotion === "q");
    return moves.length === 1 ? moves[0] : null;
  }
  function matchingPlies(history, finalFen, side, start, end) {
    let moveNumber = Number(finalFen.split(" ")[5]) - history.filter(move => move.color === "b").length;
    const plies = [];
    history.forEach((move, ply) => {
      if (moveNumber >= start && moveNumber <= end && (side === "random" || side === move.color)) plies.push(ply);
      if (move.color === "b") moveNumber++;
    });
    return plies;
  }
  function chooseReview(events, side, start, end, random = Math.random, canReview = () => true) {
    const latest = new Map();
    let lastRepeated = -1;
    let exerciseIndex = -1;
    let previousExercise = null;
    events.forEach(event => {
      if (!event.exerciseId || event.exerciseId !== previousExercise) exerciseIndex++;
      previousExercise = event.exerciseId || null;
      if (event.seen) lastRepeated = exerciseIndex;
      const key = positionKey(event.fen);
      if (key) latest.set(key, { event, index: exerciseIndex });
    });
    if (lastRepeated >= 0 && exerciseIndex - lastRepeated < 10) return null;
    const eligible = [...latest.values()].filter(({ event, index }) => {
      if (!["incorrect", "timeout"].includes(event.outcome) || exerciseIndex - index < 10) return false;
      const fields = event.fen.split(/\s+/);
      const move = Number(fields[5]);
      return (side === "random" || fields[1] === side) && move >= start && move <= end && canReview(event);
    });
    if (!eligible.length || random() >= 0.05) return null;
    return eligible[Math.floor(random() * eligible.length)].event;
  }
  const api = { positionKey, seenBefore, captureSquare, isImmediateRecapture, onlyPlayableMove, matchingPlies, chooseReview };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ChessReview = api;
})(globalThis);
