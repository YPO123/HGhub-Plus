export function detailDismissGesture(
  dx: number, dy: number, elapsed: number,
  fromTop: boolean, allowRight: boolean, allowDown: boolean,
): "right" | "down" | null {
  const qualifies = (distance:number) => distance >= 72 || (distance >= 38 && elapsed < 220);
  if (allowRight && dx > Math.abs(dy)*1.3 && qualifies(dx)) return "right";
  if (allowDown && fromTop && dy > Math.abs(dx)*1.3 && qualifies(dy)) return "down";
  return null;
}
