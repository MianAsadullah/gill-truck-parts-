import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PERM } from "@/lib/permissions";
import { QbWindow, QbBanner } from "@/components/qb/Ui";
import { IconDoc } from "@/components/qb/icons";
import { SalesOrderForm } from "@/components/sales/SalesOrderForm";

export const metadata = { title: "New Quote / Sales Order" };

export default async function NewSalesOrderPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!user.permissions.includes(PERM.SALES_CREATE_INVOICE)) {
    return (
      <QbWindow icon={<IconDoc />} title="New Quote / Sales Order">
        <div className="p-3">
          <QbBanner variant="err" title="Access denied">
            Your role ({user.roleName}) cannot create quotes or sales orders.
          </QbBanner>
        </div>
      </QbWindow>
    );
  }
  return (
    <QbWindow icon={<IconDoc />} title="New Quote / Sales Order" bodyClassName="bg-qb-chrome">
      <SalesOrderForm />
    </QbWindow>
  );
}
