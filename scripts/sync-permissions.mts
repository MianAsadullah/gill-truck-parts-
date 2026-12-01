/**
 * Sync the permission catalogue and role grants into an existing database.
 *
 * The seed does this too, but the seed also writes demo documents. When a
 * new permission is added to `src/lib/permissions.ts`, an existing
 * database needs the catalogue and the role grants refreshed WITHOUT
 * losing the invoices, cheques and deposits already in it — which is what
 * this script is for.
 */
import { PrismaClient } from "@prisma/client";
import { PERMISSION_CATALOG, ROLE_PERMISSIONS } from "../src/lib/permissions";

const p = new PrismaClient();

for (const [key, meta] of Object.entries(PERMISSION_CATALOG)) {
  await p.permission.upsert({
    where: { key },
    update: { description: meta.description, category: meta.category },
    create: { key, description: meta.description, category: meta.category },
  });
}
console.log("permissions in catalogue:", Object.keys(PERMISSION_CATALOG).length);

for (const code of Object.keys(ROLE_PERMISSIONS)) {
  const role = await p.role.findUnique({ where: { code } });
  if (!role) continue;
  const keys = ROLE_PERMISSIONS[code as keyof typeof ROLE_PERMISSIONS] as readonly string[];
  const perms = await p.permission.findMany({
    where: { key: { in: [...keys] } },
    select: { id: true },
  });
  await p.rolePermission.deleteMany({ where: { roleId: role.id } });
  await p.rolePermission.createMany({
    data: perms.map((x) => ({ roleId: role.id, permissionId: x.id })),
  });
  console.log("  " + code.padEnd(14) + perms.length + " permission(s)");
}

await p.$disconnect();
