import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { BottomNav } from "@/components/bottom-nav";
import { sessionQuery } from "@/lib/queries";

/** Layout for every signed-in screen. Without a session, go to sign-in and come back after. */
export const Route = createFileRoute("/_app")({
  beforeLoad: async ({ context, location }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (!session) throw redirect({ to: "/sign-in", search: { redirect: location.href } });
    return { session };
  },
  component: () => (
    <>
      <Outlet />
      <BottomNav />
    </>
  ),
});
