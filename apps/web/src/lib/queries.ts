import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { api, unwrap } from "./api";
import { authClient } from "./auth-client";

/** The signed-in session, or null. The single source of truth for "am I signed in?". */
export const sessionQuery = queryOptions({
  queryKey: ["session"],
  queryFn: async () => (await authClient.getSession()).data ?? null,
  staleTime: 5 * 60 * 1000,
});

/** Public server settings (whether sign-up is open). */
export const configQuery = queryOptions({
  queryKey: ["config"],
  queryFn: async () => unwrap(await api.config.$get()),
  staleTime: Number.POSITIVE_INFINITY,
});

/** Accounts on this server; admins only. */
export const adminUsersQuery = queryOptions({
  queryKey: ["admin", "users"],
  queryFn: async () => unwrap(await api.admin.users.$get()),
});

export const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: async () => unwrap(await api.me.$get()),
});

export const circlesQuery = queryOptions({
  queryKey: ["circles"],
  queryFn: async () => unwrap(await api.circles.$get()),
});

export const accountsQuery = queryOptions({
  queryKey: ["accounts"],
  queryFn: async () => unwrap(await api.accounts.$get()),
});

export const billsQuery = queryOptions({
  queryKey: ["bills"],
  queryFn: async () => unwrap(await api.bills.$get()),
});

export const billQuery = (id: string) =>
  queryOptions({
    queryKey: ["bills", id],
    queryFn: async () => unwrap(await api.bills[":id"].$get({ param: { id } })),
  });

export const pushQuery = queryOptions({
  queryKey: ["push"],
  queryFn: async () => unwrap(await api.push.$get()),
});

export const schedulerQuery = queryOptions({
  queryKey: ["scheduler"],
  queryFn: async () => unwrap(await api.scheduler.$get()),
  refetchInterval: 60_000,
});

export const paydayQuery = (which: "current" | "next") =>
  queryOptions({
    queryKey: ["payday", which],
    queryFn: async () => unwrap(await api.payday.$get({ query: { which } })),
  });

export const upcomingBillsQuery = queryOptions({
  queryKey: ["bills", "upcoming"],
  queryFn: async () => unwrap(await api.bills.upcoming.$get()),
});

/** After any bill, account or payday change: refresh everything derived from bills. */
export const refreshBillData = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: ["bills"] }),
    queryClient.invalidateQueries({ queryKey: ["payday"] }),
  ]);

export const emailQuery = queryOptions({
  queryKey: ["email"],
  queryFn: async () => unwrap(await api.email.$get()),
});

export const peopleQuery = queryOptions({
  queryKey: ["people"],
  queryFn: async () => unwrap(await api.people.$get()),
});

export const personQuery = (id: string) =>
  queryOptions({
    queryKey: ["people", id],
    queryFn: async () => unwrap(await api.people[":id"].$get({ param: { id } })),
  });

/** Contact history sits under ["people"], so logging refreshes the person, the list and this. */
export const contactsQuery = (personId: string) =>
  queryOptions({
    queryKey: ["people", personId, "contacts"],
    queryFn: async () => unwrap(await api.people[":id"].contacts.$get({ param: { id: personId } })),
  });

/** Follow-ups for one person: open ones first. Under ["people"], so logging refreshes them. */
export const followUpsQuery = (personId: string) =>
  queryOptions({
    queryKey: ["people", personId, "follow-ups"],
    queryFn: async () =>
      unwrap(await api.people[":id"]["follow-ups"].$get({ param: { id: personId } })),
  });

export const slotsQuery = queryOptions({
  queryKey: ["slots"],
  queryFn: async () => unwrap(await api.slots.$get()),
});

/**
 * Under ["people"] so any change to people or rhythms refreshes it; slot changes refresh it
 * through `refreshSlots`.
 */
export const capacityQuery = queryOptions({
  queryKey: ["people", "capacity"],
  queryFn: async () => unwrap(await api.capacity.$get()),
});

export const refreshSlots = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: ["slots"] }),
    queryClient.invalidateQueries({ queryKey: capacityQuery.queryKey }),
    queryClient.invalidateQueries({ queryKey: ["people", "plan"] }),
  ]);

/** The week's plan. Under ["people"]: logging a contact or changing people refreshes it. */
export const planQuery = queryOptions({
  queryKey: ["people", "plan"],
  queryFn: async () => unwrap(await api.plan.$get()),
});

const fetchTodos = async () => unwrap(await api.todos.$get());

/** To-dos: open ones soonest first, then those ticked off this week. */
export const todosQuery = queryOptions({ queryKey: ["todos"], queryFn: fetchTodos });

export type TodoItem = Awaited<ReturnType<typeof fetchTodos>>["todos"][number];
