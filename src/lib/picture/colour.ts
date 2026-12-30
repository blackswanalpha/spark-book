/* ============================================================
   sparkBook · src/lib/picture/colour.ts
   From the ways colour is stored to the bytes of a screen.
   ============================================================ */

/** Red, green, blue and how much covers what is behind, from the top left. */
export interface Pixels { width: number; height: number; data: Uint8Array }

/** Says in words what is wrong with a picture. */
export class Unreadable extends Error {
  constructor(message = "This picture is damaged, or of a kind that sparkBook cannot read.") { super(message); }
}

/** A sheet of A0 for print has 140 million. */
const MOST = 150e6;
export function checkSize(width: number, height: number): void {
  if (!(width > 0 && height > 0)) throw new Unreadable();
  if (width * height > MOST) throw new Unreadable("This picture has more than 150 million pixels, which is too many to show here.");
}

/** Light to the byte a screen wants. */
export function linearByte(v: number): number {
  const x = v > 0 ? Math.min(1, v) : 0;
  return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055));
}

/** Ink, 255 being all of it. The profile in the file is not looked at: this is
    the curve of common offset printing that pdf.js draws ink with as well, and
    it comes close. */
export function cmykToRgb(cyan: number, magenta: number, yellow: number, black: number, to: Uint8Array, at: number): void {
  const c = cyan / 255, m = magenta / 255, y = yellow / 255, k = black / 255;
  const put = (i: number, v: number) => { to[at + i] = v < 0 ? 0 : v > 255 ? 255 : v; };
  put(0, 255 + c * (-4.387332384609988 * c + 54.48615194189176 * m + 18.82290502165302 * y + 212.25662451639585 * k - 285.2331026137004) + m * (1.7149763477362134 * m - 5.6096736904047315 * y - 17.873870861415444 * k - 5.497006427196366) + y * (-2.5217340131683033 * y - 21.248923337353073 * k + 17.5119270841813) + k * (-21.86122147463605 * k - 189.48180835922747));
  put(1, 255 + c * (8.841041422036149 * c + 60.118027045597366 * m + 6.871425592049007 * y + 31.159100130055922 * k - 79.2970844816548) + m * (-15.310361306967817 * m + 17.575251261109482 * y + 131.35250912493976 * k - 190.9453302588951) + y * (4.444339102852739 * y + 9.8632861493405 * k - 24.86741582555878) + k * (-20.737325471181034 * k - 187.80453709719578));
  put(2, 255 + c * (0.8842522430003296 * c + 8.078677503112928 * m + 30.89978309703729 * y - 0.23883238689178934 * k - 14.183576799673286) + m * (10.49593273432072 * m + 63.02378494754052 * y + 50.606957656360734 * k - 112.23884253719248) + y * (0.03296041114873217 * y + 115.60384449646641 * k - 193.58209356861505) + k * (-22.33816807309886 * k - 180.12613974708367));
}

/** CIE Lab as Photoshop has it, with the white of paper (D50). */
export function labToRgb(l: number, a: number, b: number, to: Uint8Array, at: number): void {
  const fy = (l + 16) / 116;
  const open = (t: number) => (t > 6 / 29 ? t ** 3 : (3 * 36 * (t - 4 / 29)) / 841);
  const x = 0.9642 * open(fy + a / 500), y = open(fy), z = 0.8249 * open(fy - b / 200);
  to[at] = linearByte(3.1339 * x - 1.6169 * y - 0.4906 * z);
  to[at + 1] = linearByte(-0.9788 * x + 1.9161 * y + 0.0335 * z);
  to[at + 2] = linearByte(0.0719 * x - 0.229 * y + 1.4052 * z);
}
