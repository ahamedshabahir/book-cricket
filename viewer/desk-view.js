export function deskView(aspect) {
  const portrait = aspect < 0.85;
  const span = portrait
    ? Math.max(0.335, 0.212 / aspect)
    : Math.max(0.252, 0.326 / aspect);
  return { portrait, span };
}
