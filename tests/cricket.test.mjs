import test from "node:test";
import assert from "node:assert/strict";
import {
  BOOK_PAGES,
  newInnings,
  playBall,
  randomPage,
  rightFolio,
  scorePage,
} from "../viewer/cricket.js";

test("the previous page scores, including the final wicket", () => {
  let innings = newInnings();
  for (const page of [127, 129, 123, 121]) innings = playBall(innings, page);
  assert.deepEqual(
    innings.balls.map((ball) => [ball.previous, ball.runs]),
    [
      [126, 6],
      [128, 1],
      [122, 2],
      [120, 0],
    ],
  );
  assert.equal(innings.runs, 9);
  assert.equal(innings.out, true);
  assert.equal(playBall(innings, 129), innings);
  assert.deepEqual(newInnings(), { runs: 0, balls: [], out: false });
});

test("the right page is odd and its even predecessor scores the delivery", () => {
  const spreads = Math.floor((BOOK_PAGES - 1) / 2);
  const pages = Array.from({ length: spreads }, (_, i) =>
    randomPage(() => (i + 0.5) / spreads),
  );
  assert.deepEqual(
    pages,
    Array.from({ length: spreads }, (_, i) => 3 + 2 * i),
  );
  assert.equal(rightFolio(scorePage(95)), 95);
  assert.equal(scorePage(95).runs, 4);
  const runsByLastDigit = { 0: 0, 2: 2, 4: 4, 6: 6, 8: 1 };
  for (const page of pages) {
    const ball = scorePage(page);
    assert.equal(rightFolio(ball), page);
    assert.equal(ball.runs, runsByLastDigit[(page - 1) % 10]);
    assert.equal(ball.out, ball.runs === 0);
  }
  assert.equal(rightFolio(scorePage(58)), 57);
  assert.equal(rightFolio(scorePage(160)), 159);
  for (const invalid of [0, 1, 2.5, BOOK_PAGES + 1]) {
    assert.throws(() => scorePage(invalid), RangeError);
  }
});
