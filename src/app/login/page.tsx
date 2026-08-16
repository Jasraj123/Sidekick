import { redirect } from "next/navigation";

import { LoginForm } from "@/components/login-form";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) redirect("/");

  const params = await searchParams;
  const rawError = params?.error;
  const initialError = Array.isArray(rawError) ? rawError[0] : rawError;

  return (
    <main className="flex flex-1 items-center justify-center px-6 py-12">
      <LoginForm initialError={initialError} />
    </main>
  );
}
