import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser, userCan } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";

/**
 * Attach a file to a bill: the vendor's invoice PDF, a photo of the packing
 * slip. Kept in the database so it backs up and restores with the books.
 *
 * The cap sits under the platform's request limit (about 4.5 MB on Vercel),
 * so a file is refused here with a clear message rather than cut off by
 * the host with a bare 413.
 */

const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;

const ALLOWED = new Map<string, string>([
  ["application/pdf", "pdf"],
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
  ["image/heic", "heic"],
]);

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!userCan(user, PERM.PURCHASING_ENTER_BILL)) {
    return NextResponse.json({ error: "Your role cannot attach files to bills." }, { status: 403 });
  }

  const { id } = await params;
  const bill = await prisma.bill.findUnique({
    where: { id },
    select: { id: true, billNo: true, vendor: { select: { companyName: true } } },
  });
  if (!bill) return NextResponse.json({ error: "That bill no longer exists." }, { status: 404 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "The upload could not be read." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Choose a file to attach." }, { status: 400 });
  }
  if (file.size === 0) {
    return NextResponse.json({ error: file.name + " is empty." }, { status: 400 });
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return NextResponse.json(
      { error: file.name + " is larger than 4 MB. Scan it at a lower resolution and try again." },
      { status: 413 },
    );
  }
  const contentType = file.type || "application/octet-stream";
  if (!ALLOWED.has(contentType)) {
    return NextResponse.json(
      { error: file.name + " is not a PDF or an image, so it cannot be attached." },
      { status: 415 },
    );
  }

  const fileName = file.name.replace(/[\\/\r\n]+/g, "_").slice(0, 180) || "attachment";
  const bytes = Buffer.from(await file.arrayBuffer());

  const saved = await prisma.billAttachment.create({
    data: {
      billId: bill.id,
      fileName,
      contentType,
      sizeBytes: bytes.length,
      data: bytes,
      uploadedById: user.id,
    },
    select: { id: true, fileName: true, sizeBytes: true, contentType: true },
  });

  await writeAuditLog({
    user,
    action: "CREATE",
    entity: "BillAttachment",
    entityId: saved.id,
    summary:
      user.fullName +
      " attached " +
      fileName +
      " to bill " +
      bill.billNo +
      " (" +
      bill.vendor.companyName +
      ")",
  });

  return NextResponse.json({ attachment: saved }, { status: 201 });
}
