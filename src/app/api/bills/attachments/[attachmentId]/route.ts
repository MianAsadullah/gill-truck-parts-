import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser, userCan } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { writeAuditLog } from "@/lib/audit";

/** Download (GET) or remove (DELETE) a file attached to a bill. */

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ attachmentId: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!userCan(user, PERM.PURCHASING_VIEW)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { attachmentId } = await params;
  const file = await prisma.billAttachment.findUnique({ where: { id: attachmentId } });
  if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const inline = request.nextUrl.searchParams.get("download") !== "1";
  const safeName = file.fileName.replace(/"/g, "'");
  return new NextResponse(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.contentType,
      "Content-Length": String(file.sizeBytes),
      "Content-Disposition":
        (inline ? "inline" : "attachment") +
        '; filename="' +
        safeName +
        "\"; filename*=UTF-8''" +
        encodeURIComponent(file.fileName),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ attachmentId: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!userCan(user, PERM.PURCHASING_ENTER_BILL)) {
    return NextResponse.json({ error: "Your role cannot remove bill attachments." }, { status: 403 });
  }
  const { attachmentId } = await params;
  const file = await prisma.billAttachment.findUnique({
    where: { id: attachmentId },
    select: { id: true, fileName: true, bill: { select: { billNo: true } } },
  });
  if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 });

  await prisma.billAttachment.delete({ where: { id: file.id } });
  await writeAuditLog({
    user,
    action: "DELETE",
    entity: "BillAttachment",
    entityId: file.id,
    summary: user.fullName + " removed " + file.fileName + " from bill " + file.bill.billNo,
  });
  return NextResponse.json({ ok: true });
}
