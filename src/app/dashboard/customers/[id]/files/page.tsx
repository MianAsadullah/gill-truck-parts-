import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { formatBytes } from "@/lib/attachment-rules";
import { QbWindow } from "@/components/qb/Ui";
import { IconDoc } from "@/components/qb/icons";
import { CustomerFiles } from "@/components/customers/CustomerFiles";

export const metadata = { title: "Customer Notes & Files" };

/** Notes and attached paperwork for one customer. The file bytes are not selected here, only their details. */
export default async function CustomerFilesPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.SALES_VIEW)) redirect("/dashboard");

  const { id } = await params;
  const customer = await prisma.customer.findUnique({
    where: { id },
    select: {
      id: true, companyName: true, customerNo: true, notes: true,
      attachments: {
        orderBy: { createdAt: "desc" },
        select: { id: true, fileName: true, sizeBytes: true, note: true, uploadedByName: true, createdAt: true },
      },
    },
  });
  if (!customer) notFound();

  return (
    <QbWindow
      icon={<IconDoc />}
      title="Notes & Files"
      subtitle={"— " + customer.companyName + " (" + customer.customerNo + ")"}
      toolbar={<Link href="/dashboard/customers" className="qb-btn qb-btn-on-title qb-btn-sm">Customers</Link>}
      bodyClassName="bg-qb-chrome"
    >
      <CustomerFiles
        customerId={customer.id}
        initialNotes={customer.notes ?? ""}
        canEdit={user.permissions.includes(PERM.SALES_CREATE_INVOICE)}
        canDelete={user.permissions.includes(PERM.SALES_EDIT_INVOICE)}
        files={customer.attachments.map((a) => ({
          id: a.id,
          fileName: a.fileName,
          size: formatBytes(a.sizeBytes),
          note: a.note,
          uploadedBy: a.uploadedByName,
          uploadedOn: a.createdAt.toLocaleDateString("en-US"),
        }))}
      />
    </QbWindow>
  );
}
