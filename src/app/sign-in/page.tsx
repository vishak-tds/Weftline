"use client";

import { Suspense, useEffect } from "react";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import { BRAND } from "@/config/brand";
import { Avatar } from "@/ui/kit";
import { Logo } from "@/ui/logo";
import { useMaybeUser, useQuery, useSession } from "@/ui/provider";

export default function SignInPage() {
  return (
    <Suspense fallback={<div className="sky min-h-dvh" />}>
      <SignIn />
    </Suspense>
  );
}

function SignIn() {
  const router = useRouter();
  const params = useSearchParams();
  const me = useMaybeUser();
  const { signIn } = useSession();
  const people = useQuery((r) => r.all("users").filter((u) => u.active).map((u) => ({ user: u, role: r.get("roles", u.roleId) })), []);
  const next = params.get("next");
  useEffect(() => {
    document.documentElement.dataset.dept = "group";
  }, []);
  useEffect(() => {
    // Only ever go to a path inside this app.
    if (me) router.replace(next?.startsWith("/") && !next.startsWith("//") ? next : me.role.home);
  }, [me, next, router]);

  return (
    <div data-dept="group" className="min-h-dvh" style={{ background: "var(--sheet)" }}>
      <title>{`Sign in · ${BRAND.product}`}</title>
      <header className="sky">
        <div className="pointer-events-none absolute top-0 right-0 bottom-0 -z-10 hidden w-1/2 md:block" aria-hidden>
          <Image src="/art/group.webp" alt="" fill priority sizes="720px" className="object-contain object-[40%_70%] drop-shadow-[0_30px_40px_rgb(16_27_45/0.22)]" />
        </div>
        <div className="mx-auto max-w-[1200px] px-5 pt-6 pb-20 md:px-8 md:pb-28">
          <div className="flex items-center gap-2.5">
            <Logo />
            <span className="font-display text-[20px] font-medium">{BRAND.product}</span>
          </div>
          <h1 className="mt-12 max-w-[520px] text-[40px] leading-[1.08] font-light tracking-[-0.02em] md:mt-16 md:text-[58px]">One thread from bale to carton.</h1>
          <p className="mt-4 max-w-[430px] text-[16px]">
            Textile ERP for spinning, weaving, knitting, processing and garments. This demo runs {BRAND.group}, a fictional group, on data saved in this browser.
          </p>
        </div>
      </header>
      <main className="sheet -mt-8">
        <div className="mx-auto max-w-[1200px] px-5 pt-9 pb-16 md:px-8">
          <h2 className="text-[26px] font-light">Who would you like to be?</h2>
          <p className="mt-1 text-muted">There are no passwords in the demo. Each person sees only what their role allows, and you can switch at any time.</p>
          <ul className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {people.map(({ user, role }) => (
              <li key={user.id}>
                <button type="button" onClick={() => signIn(user.id)} className="card flex h-full w-full items-start gap-3.5 border border-transparent p-4 text-left transition-colors hover:border-mid">
                  <Avatar name={user.name} size={44} />
                  <span className="min-w-0">
                    <span className="block font-medium">{user.name}</span>
                    <span className="block text-[13px] text-muted">{user.title}</span>
                    <span className="mt-1.5 block text-[13.5px]">{role?.about}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </main>
    </div>
  );
}
