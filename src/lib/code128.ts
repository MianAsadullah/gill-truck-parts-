/**
 * Code 128 (character set B) barcode encoder.
 *
 * Why this exists: part and shelf labels need a scannable barcode, and the
 * label page must work on any printer the browser can print to — a laser
 * sheet of Avery labels, a thermal label printer through its OS driver, or
 * Save-as-PDF. A vector SVG prints crisply on all of them, needs no font and
 * no third-party service, and a part number never leaves the building to
 * become an image.
 *
 * Set B covers ASCII 32–126, which is every SKU, OEM number and shelf code
 * this shop uses. Anything outside that range is rejected rather than
 * silently altered: a label that scans as a different part number is worse
 * than no label.
 *
 * Pure functions only — no database, no DOM — so the encoding is unit tested.
 */

/** Bar/space widths for symbol values 0–105, alternating bar, space, … */
const PATTERNS = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312",
  "132212", "221213", "221312", "231212", "112232", "122132", "122231", "113222",
  "123122", "123221", "223211", "221132", "221231", "213212", "223112", "312131",
  "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321",
  "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121",
  "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321",
  "331121", "312113", "312311", "332111", "314111", "221411", "431111", "111224",
  "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114",
  "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112",
  "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113",
  "114311", "411113", "411311", "113141", "114131", "311141", "411131", "211412",
  "211214", "211232",
] as const;

const START_B = 104;
const STOP = "2331112";

export class Code128Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Code128Error";
  }
}

/** Symbol values for `text`, including start code and checksum, excluding stop. */
export function code128Values(text: string): number[] {
  if (text.length === 0) throw new Code128Error("Nothing to encode.");
  const values: number[] = [START_B];
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code < 32 || code > 126) {
      throw new Code128Error(
        `"${ch}" cannot be printed in a Code 128 barcode (printable ASCII only).`,
      );
    }
    values.push(code - 32);
  }
  let sum = values[0];
  for (let i = 1; i < values.length; i++) sum += values[i] * i;
  values.push(sum % 103);
  return values;
}

/**
 * The full bar/space run for `text`, as module widths starting with a bar.
 * Total width is always 11 modules per symbol plus 13 for the stop pattern.
 */
export function code128Widths(text: string): number[] {
  const widths: number[] = [];
  for (const v of code128Values(text)) {
    for (const ch of PATTERNS[v]) widths.push(Number(ch));
  }
  for (const ch of STOP) widths.push(Number(ch));
  return widths;
}

/** Number of modules (narrow-bar widths) the symbol occupies, no quiet zone. */
export function code128ModuleCount(text: string): number {
  return code128Widths(text).reduce((a, b) => a + b, 0);
}

export interface BarcodeSvgOptions {
  /** Width of one module in SVG units. */
  moduleWidth?: number;
  /** Bar height in SVG units. */
  height?: number;
  /** Empty modules each side; the scanner spec asks for at least 10. */
  quietZone?: number;
}

/** A self-contained <svg> string for the barcode. */
export function code128Svg(text: string, opts: BarcodeSvgOptions = {}): string {
  const mw = opts.moduleWidth ?? 1;
  const height = opts.height ?? 40;
  const quiet = opts.quietZone ?? 10;
  const widths = code128Widths(text);
  const total = widths.reduce((a, b) => a + b, 0) + quiet * 2;

  let x = quiet;
  let bars = "";
  widths.forEach((w, i) => {
    if (i % 2 === 0) bars += `<rect x="${x * mw}" y="0" width="${w * mw}" height="${height}"/>`;
    x += w;
  });

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total * mw} ${height}" ` +
    `width="${total * mw}" height="${height}" shape-rendering="crispEdges" ` +
    `role="img" aria-label="Barcode ${text.replace(/[<>&"]/g, "")}">` +
    `<rect width="100%" height="100%" fill="#fff"/><g fill="#000">${bars}</g></svg>`
  );
}

/** True when `text` can be encoded; use to decide barcode vs plain-text label. */
export function isCode128Printable(text: string): boolean {
  if (text.length === 0) return false;
  for (const ch of text) {
    const c = ch.charCodeAt(0);
    if (c < 32 || c > 126) return false;
  }
  return true;
}
