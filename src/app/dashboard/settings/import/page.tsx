import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { QbWindow, QbBanner } from "@/components/qb/Ui";
import { IconDoc } from "@/components/qb/icons";
import { ImportForm } from "@/components/admin/ImportForm";

export const metadata = { title: "Import Data" };

/** Bulk import of parts, customers and vendors from CSV. Administrators only. */
export default async function ImportPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.ADMIN_SETTINGS)) {
    return (
      <QbWindow icon={<IconDoc />} title="Import Data">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot import data.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }
  return (
    <QbWindow icon={<IconDoc />} title="Import Data" bodyClassName="bg-qb-chrome">
      <ImportForm />
    </QbWindow>
  );
}
