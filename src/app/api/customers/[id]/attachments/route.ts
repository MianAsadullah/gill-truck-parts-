import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser, userCan } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";
import { checkAttachment, MAX_ATTACHMENT_BYTES } from "@/lib/attachment-rules";

/**
 * Attach a file to a customer (a credit application, a resale certificate, a
 * photo of a unit). The type is taken from the file's own bytes; see
 * src/lib/attachment-rules.ts.
 */

const MAX_FILES_PER_CUSTOMER = 50;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!userCan(user, PERM.SALES_CREATE_INVOICE)) {
    return NextResponse.json({ error: "Your role cannot attach files to customers." }, { status: 403 });
  }

  const { id } = await params;
  const customer = await prisma.customer.findUnique({
    where: { id },
    select: { id: true, companyName: true, _count: { select: { attachments: true } } },
  });
  if (!customer) return NextResponse.json({ error: "That customer no longer exists." }, { status: 404 });
  if (customer._count.attachments >= MAX_FILES_PER_CUSTOMER) {
    return NextResponse.json(
      { error: "This customer already has " + MAX_FILES_PER_CUSTOMER + " files. Remove one first." },
      { status: 409 },
    );
  }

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
  // Refuse on the declared size before reading the body into memory.
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return NextResponse.json({ error: "That file is larger than 4 MB." }, { status: 413 });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = checkAttachment(file.name, bytes);
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });

  const rawNote = form.get("note");
  const note = typeof rawNote === "string" ? rawNote.trim().slice(0, 200) || null : null;

  const saved = await prisma.customerAttachment.create({
    data: {
      customerId: customer.id,
      fileName: check.fileName,
      contentType: check.contentType,
      sizeBytes: bytes.length,
      data: bytes,
      note,
      uploadedById: user.id,
      uploadedByName: user.fullName,
    },
    select: { id: true, fileName: true, sizeBytes: true, contentType: true },
  });

  await writeAuditLog({
    user,
    action: "CREATE",
    entity: "CustomerAttachment",
    entityId: saved.id,
    summary: user.fullName + " attached " + check.fileName + " to " + customer.companyName,
  });

  return NextResponse.json({ attachment: saved }, { status: 201 });
}
