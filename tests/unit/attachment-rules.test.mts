/**
 * Attachment rules. The case that matters: a file whose name and declared
 * type say "PDF" but whose bytes are HTML must be refused.
 */
import { sniffType, safeFileName, checkAttachment, formatBytes, MAX_ATTACHMENT_BYTES } from "../../src/lib/attachment-rules";

let pass = 0, fail = 0;
const eq = (got: unknown, want: unknown, label: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else { fail++; console.log(`FAIL ${label}\n  got  ${g}\n  want ${w}`); }
};
const b = (...xs: (number | string)[]) => new Uint8Array(xs.flatMap((x) => (typeof x === "string" ? [...x].map((c) => c.charCodeAt(0)) : [x])));

eq(sniffType(b("%PDF-1.7\n")), "application/pdf", "pdf");
eq(sniffType(b(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a, 0, 0)), "image/png", "png");
eq(sniffType(b(0xff, 0xd8, 0xff, 0xe0)), "image/jpeg", "jpeg");
eq(sniffType(b("GIF89a")), "image/gif", "gif");
eq(sniffType(b("RIFF", 1, 2, 3, 4, "WEBP")), "image/webp", "webp");
eq(sniffType(b("RIFF", 1, 2, 3, 4, "WAVE")), null, "a RIFF file that is not WebP");
eq(sniffType(b("<html><script>")), null, "html is not accepted");
eq(sniffType(b("<svg xmlns=")), null, "svg (which can carry script) is not accepted");
eq(sniffType(b("MZ", 0x90, 0)), null, "an executable is not accepted");
eq(sniffType(b()), null, "empty");
eq(sniffType(b("%PD")), null, "truncated header");

eq(safeFileName("C:\\Users\\me\\cert.pdf"), "cert.pdf", "windows path stripped");
eq(safeFileName("../../etc/passwd"), "passwd", "traversal stripped");
eq(safeFileName('a"b\r\nc.pdf'), "a_b_c.pdf", "quote and newline cannot reach a header");
eq(safeFileName(""), "attachment", "empty name");
eq(safeFileName(".."), "attachment", "dots only");
eq(safeFileName("x".repeat(300) + ".pdf").length, 180, "long name is cut");
eq(safeFileName("résumé scan.pdf"), "résumé scan.pdf", "ordinary unicode and spaces kept");

eq(checkAttachment("cert.pdf", b("<html>")), { ok: false, status: 415, error: "cert.pdf is not a PDF or a PNG, JPEG, GIF or WebP image, so it cannot be attached." }, "html named .pdf is refused");
eq(checkAttachment("a.png", b()).ok, false, "empty file refused");
{
  const big = new Uint8Array(MAX_ATTACHMENT_BYTES + 1); big.set(b("%PDF-"));
  const r = checkAttachment("big.pdf", big);
  eq(r.ok === false && r.status, 413, "over 4 MB refused with 413");
  const fits = new Uint8Array(MAX_ATTACHMENT_BYTES); fits.set(b("%PDF-"));
  eq(checkAttachment("fits.pdf", fits).ok, true, "exactly 4 MB accepted");
}
eq(checkAttachment("photo.txt", b(0xff, 0xd8, 0xff, 0xe1)), { ok: true, contentType: "image/jpeg", fileName: "photo.txt" }, "type comes from the bytes, not the extension");

eq([formatBytes(900), formatBytes(2048), formatBytes(500 * 1024), formatBytes(3 * 1024 * 1024)], ["900 B", "2.0 KB", "500 KB", "3.0 MB"], "sizes");

console.log(`attachment-rules: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
