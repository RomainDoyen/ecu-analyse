/** Largest-Triangle-Three-Buckets. Conserve le premier et le dernier point. */
export function lttb(x, y, threshold) {
  const n = x.length;
  if (threshold >= n || threshold < 3) {
    return { x: x.slice(), y: y.slice(), index: x.map((_, i) => i) };
  }
  const outX = new Array(threshold);
  const outY = new Array(threshold);
  const outI = new Array(threshold);
  outX[0] = x[0];
  outY[0] = y[0];
  outI[0] = 0;
  let sampled = 1;
  const bucket = (n - 2) / (threshold - 2);
  let a = 0;
  for (let i = 0; i < threshold - 2; i++) {
    const avgStart = Math.floor((i + 1) * bucket) + 1;
    const avgEnd = Math.min(n, Math.floor((i + 2) * bucket) + 1);
    let avgX = 0;
    let avgY = 0;
    const avgLen = avgEnd - avgStart;
    for (let j = avgStart; j < avgEnd; j++) {
      avgX += x[j];
      avgY += y[j];
    }
    avgX /= avgLen || 1;
    avgY /= avgLen || 1;
    const rangeStart = Math.floor(i * bucket) + 1;
    const rangeEnd = Math.min(n, Math.floor((i + 1) * bucket) + 1);
    const pointAX = x[a];
    const pointAY = y[a];
    let maxArea = -1;
    let next = rangeStart;
    for (let j = rangeStart; j < rangeEnd; j++) {
      const area = Math.abs((pointAX - avgX) * (y[j] - pointAY) - (pointAX - x[j]) * (avgY - pointAY));
      if (area > maxArea) {
        maxArea = area;
        next = j;
      }
    }
    outX[sampled] = x[next];
    outY[sampled] = y[next];
    outI[sampled] = next;
    sampled++;
    a = next;
  }
  outX[sampled] = x[n - 1];
  outY[sampled] = y[n - 1];
  outI[sampled] = n - 1;
  return { x: outX, y: outY, index: outI };
}
