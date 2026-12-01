import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { LoginForm } from "./LoginForm";

export const metadata = { title: "Sign In" };

export default async function LoginPage() {
  if (await getCurrentUser()) redirect("/dashboard");

  return (
    <div
      className="h-full w-full flex items-center justify-center p-4
                 bg-qb-rail relative overflow-hidden"
    >
      {/* Soft brand glow behind the card. */}
      <div
        className="absolute -top-40 -left-40 w-[520px] h-[520px] rounded-full
                   bg-qb-blue/20 blur-3xl"
        aria-hidden="true"
      />
      <div
        className="absolute -bottom-52 -right-32 w-[560px] h-[560px] rounded-full
                   bg-qb-blue/10 blur-3xl"
        aria-hidden="true"
      />
      <LoginForm />
    </div>
  );
}
