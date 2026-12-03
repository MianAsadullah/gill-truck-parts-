import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser, userCan } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";

/** Download (GET) or remove (DELETE) a file attached to a customer. */

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ attachmentId: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!userCan(user, PERM.SALES_VIEW)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { attachmentId } = await params;
  const file = await prisma.customerAttachment.findUnique({ where: { id: attachmentId } });
  if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const inline = request.nextUrl.searchParams.get("download") !== "1";
  const safeName = file.fileName.replace(/"/g, "'");
  return new NextResponse(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.contentType,
      "Content-Length": String(file.sizeBytes),
      "Content-Disposition":
        (inline ? "inline" : "attachment") +
        '; filename="' + safeName + "\"; filename*=UTF-8''" + encodeURIComponent(file.fileName),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      // A stored file is only ever a document to look at, never a page to run.
      "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
    },
  });
}

/**
 * Removing a customer's paperwork is a manager's call (sales.edit_invoice):
 * the counter can add a certificate, but should not be able to make one
 * disappear.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ attachmentId: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!userCan(user, PERM.SALES_EDIT_INVOICE)) {
    return NextResponse.json({ error: "Only a manager can remove a customer's files." }, { status: 403 });
  }
  const { attachmentId } = await params;
  const file = await prisma.customerAttachment.findUnique({
    where: { id: attachmentId },
    select: { id: true, fileName: true, customer: { select: { companyName: true } } },
  });
  if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 });

  await prisma.customerAttachment.delete({ where: { id: file.id } });
  await writeAuditLog({
    user,
    action: "DELETE",
    entity: "CustomerAttachment",
    entityId: file.id,
    isSensitive: true,
    summary: user.fullName + " removed " + file.fileName + " from " + file.customer.companyName,
  });
  return NextResponse.json({ ok: true });
}
