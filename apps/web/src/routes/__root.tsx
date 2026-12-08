import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, Outlet } from "@tanstack/react-router";
import { Toaster } from "@/components/ui/sonner";

export type RouterContext = { queryClient: QueryClient };

export const Route = createRootRouteWithContext<RouterContext>()({
  component: () => (
    <>
      <Outlet />
      <Toaster position="top-center" />
    </>
  ),
  notFoundComponent: () => (
    <main className="mx-auto max-w-md p-6">
      <h1 className="text-xl font-semibold">We couldn't find that page</h1>
      <p className="text-muted-foreground mt-2">It may have moved. Try the tabs below.</p>
    </main>
  ),
});
