/** A picture on its way to the screen: made where the pixels are (./canvas.ts), handed to the page without a copy. */
export type Picture = ImageBitmap;

/** Draws it into a canvas (resizing it to the picture). */
export function drawPicture(picture: Picture, canvas: HTMLCanvasElement): void {
  canvas.width = picture.width;
  canvas.height = picture.height;
  canvas.getContext("2d")?.drawImage(picture, 0, 0);
}
