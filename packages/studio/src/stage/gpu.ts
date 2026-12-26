/**
 * Can this GPU be trusted with a canvas?
 *
 * Some drivers (the Android emulator on a Mac is one) forget what is on a canvas when a shape is painted
 * on a part of it: everything around the shape turns black, or shows an old frame. It happens where
 * painting begins again on top of older content: a canvas that is added to, and what is drawn after a
 * `multiply`, for which the GPU stops and copies the canvas first.
 *
 * The answer decides how `Scene` works: normally the GPU paints everything. If it can't be trusted, the
 * CPU paints pages and layers, and the GPU only puts these pictures together, which it gets right.
 */
const KEY = "freedomscan.stage.gpu";

/** Paint a wave over a white canvas that has been used before, and look at a corner it doesn't touch. */
function keepsPixels(): boolean {
  const side = 256;
  const c = document.createElement("canvas");
  // Smaller ones are painted by the CPU, and so are canvases that are read often.
  c.width = c.height = side;
  const g = c.getContext("2d");
  if (!g) return true;
  g.fillStyle = "#FFFFFF";
  g.fillRect(0, 0, side, side);
  // Reading ends the first round of painting.
  g.getImageData(0, 0, 1, 1);
  g.fillStyle = "#FF0000";
  g.beginPath();
  for (let i = 0; i <= 24; i++) g.lineTo(25 + i * 7, 64 + 38 * Math.sin(i));
  for (let i = 24; i >= 0; i--) g.lineTo(25 + i * 7, 115 + 38 * Math.sin(i));
  g.fill();
  const [r, green, b] = g.getImageData(side - 3, side - 3, 1, 1).data;
  c.width = c.height = 0;
  return r === 255 && green === 255 && b === 255;
}

/** Tested once per browser version: the test waits for the GPU, which takes a few milliseconds. */
export function gpuIsSound(): boolean {
  const who = navigator.userAgent;
  try {
    const [ua, ok] = JSON.parse(localStorage.getItem(KEY) ?? "[]") as [string?, boolean?];
    if (ua === who && typeof ok === "boolean") return ok;
  } catch {
    // No storage, or something else wrote there: test again.
  }
  const ok = keepsPixels();
  try {
    localStorage.setItem(KEY, JSON.stringify([who, ok]));
  } catch {
    // Then the test runs every time.
  }
  return ok;
}
