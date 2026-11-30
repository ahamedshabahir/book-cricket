// Odd page numbers are printed on the right. Page 1 has no numbered predecessor.
export const BOOK_PAGES = 160;

export function randomPage(random = Math.random) {
  const spreads = Math.floor((BOOK_PAGES - 1) / 2);
  return 3 + 2 * Math.floor(random() * spreads);
}

// Earlier saved innings could contain an even opening. The right-hand folio
// of the spread containing its scoring page is still odd.
export function rightFolio(ball) {
  return ball.previous + (ball.previous % 2 === 0 ? 1 : 0);
}

export function scorePage(page) {
  if (!Number.isInteger(page) || page < 2 || page > BOOK_PAGES)
    throw new RangeError("The opened page must be between 2 and 160.");
  const previous = page - 1;
  const lastDigit = previous % 10;
  const runs = lastDigit === 8 ? 1 : lastDigit;
  return { page, previous, runs, out: runs === 0 };
}

export function newInnings() {
  return { runs: 0, balls: [], out: false };
}

export function playBall(innings, page) {
  if (innings.out) return innings;
  const ball = scorePage(page);
  return {
    runs: innings.runs + ball.runs,
    balls: [...innings.balls, ball],
    out: ball.out,
  };
}
