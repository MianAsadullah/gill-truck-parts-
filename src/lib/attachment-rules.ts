/**
 * What may be attached to a record, and under what name.
 *
 * The type is decided from the file's leading bytes, not from the name or
 * the browser's say-so. A file called "certificate.pdf" that is really HTML
 * would otherwise be stored as a PDF and served back from this site's own
 * origin; checking the bytes means what is stored is what it claims to be.
 */

export const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;

export type AttachmentType = "application/pdf" | "image/png" | "image/jpeg" | "image/webp" | "image/gif";

/** The real type of the file from its first bytes, or null if it is not one we keep. */
export function sniffType(bytes: Uint8Array): AttachmentType | null {
  const at = (i: number) => bytes[i] ?? -1;
  const ascii = (start: number, text: string) => [...text].every((ch, i) => at(start + i) === ch.charCodeAt(0));
  if (ascii(0, "%PDF-")) return "application/pdf";
  if (at(0) === 0x89 && ascii(1, "PNG") && at(4) === 0x0d && at(5) === 0x0a && at(6) === 0x1a && at(7) === 0x0a) return "image/png";
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return "image/gif";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
  return null;
}

/** A name safe to store and to put in a download header: no paths, no control characters. */
export function safeFileName(name: string): string {
  const base = name.replace(/^.*[\\/]/, "");
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f\u007f"<>|:*?]+/g, "_").trim().slice(0, 180);
  return clean === "" || /^\.+$/.test(clean) ? "attachment" : clean;
}

export type AttachmentCheck =
  | { ok: true; contentType: AttachmentType; fileName: string }
  | { ok: false; status: 400 | 413 | 415; error: string };

export function checkAttachment(name: string, bytes: Uint8Array): AttachmentCheck {
  const fileName = safeFileName(name);
  if (bytes.length === 0) return { ok: false, status: 400, error: fileName + " is empty." };
  if (bytes.length > MAX_ATTACHMENT_BYTES) {
    return { ok: false, status: 413, error: fileName + " is larger than 4 MB. Scan it at a lower resolution and try again." };
  }
  const contentType = sniffType(bytes);
  if (!contentType) {
    return { ok: false, status: 415, error: fileName + " is not a PDF or a PNG, JPEG, GIF or WebP image, so it cannot be attached." };
  }
  return { ok: true, contentType, fileName };
}

export function formatBytes(n: number): string {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10 * 1024 ? 1 : 0) + " KB";
  return (n / 1024 / 1024).toFixed(1) + " MB";
}
