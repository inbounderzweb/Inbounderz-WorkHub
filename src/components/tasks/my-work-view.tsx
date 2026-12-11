"use client";

import { useState, useSyncExternalStore } from "react";
import { format } from "date-fns";
import useSWR from "swr";
import { PageHeader } from "@/components/shared/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TicketsView } from "@/components/tickets/tickets-view";
import { fetcher } from "@/lib/http";
import type { MyPostDTO } from "@/types/content-calendar";
import type { Paginated, TaskListItemDTO, TicketDTO } from "@/types/dto";
import { MyPosts } from "./my-posts";
import { TasksView } from "./tasks-view";

const noop = () => () => {};

/** Personal project tasks, assigned tickets and calendar posts, each retaining its own workflow. */
export function MyWorkView({ initialTaskCount, initialTicketCount }: { initialTaskCount: number; initialTicketCount: number }) {
  const [selection, setSelection] = useState<string | null>(null);
  const { data: tasks } = useSWR<Paginated<TaskListItemDTO>>("/api/tasks?scope=mine&pageSize=1", fetcher, { refreshInterval: 30_000 });
  const { data: tickets } = useSWR<Paginated<TicketDTO>>("/api/tickets?scope=assigned&view=open&pageSize=1", fetcher, { refreshInterval: 30_000 });
  const { data: done } = useSWR<Paginated<TicketDTO>>("/api/tickets?scope=assigned&view=closed&pageSize=1", fetcher, { refreshInterval: 30_000 });
  // The viewer's own date; empty during server rendering.
  const today = useSyncExternalStore(noop, () => format(new Date(), "yyyy-MM-dd"), () => "");
  const { data: posts, mutate: reloadPosts } = useSWR<MyPostDTO[]>(today ? `/api/reminders/mine?today=${today}` : null, fetcher, { refreshInterval: 30_000 });
  const taskCount = tasks?.total ?? initialTaskCount;
  const ticketCount = tickets?.total ?? initialTicketCount;
  const doneCount = done?.total ?? 0;
  const tab = selection ?? (taskCount > 0 ? "tasks" : ticketCount > 0 ? "tickets" : posts?.length ? "posts" : "tasks");

  return <div className="space-y-5">
    <PageHeader title="My Tasks" description="Project tasks you own or collaborate on, tickets assigned to you, and calendar posts you're mentioned on." />
    <Tabs value={tab} onValueChange={setSelection} className="space-y-4">
      <TabsList aria-label="My assigned work">
        <TabsTrigger value="tasks">Project tasks <span className="tabular ml-1 rounded-full bg-muted px-1.5 text-xs">{taskCount}</span></TabsTrigger>
        <TabsTrigger value="tickets">Active tickets <span className="tabular ml-1 rounded-full bg-muted px-1.5 text-xs">{ticketCount}</span></TabsTrigger>
        <TabsTrigger value="posts">My posts <span className="tabular ml-1 rounded-full bg-muted px-1.5 text-xs">{posts?.length ?? 0}</span></TabsTrigger>
        <TabsTrigger value="done">Completed tickets <span className="tabular ml-1 rounded-full bg-muted px-1.5 text-xs">{doneCount}</span></TabsTrigger>
      </TabsList>
      <TabsContent value="tasks"><TasksView scope="mine" embedded /></TabsContent>
      <TabsContent value="tickets"><TicketsView initialScope="assigned" embedded assignedOnly fixedView="open" /></TabsContent>
      <TabsContent value="posts"><MyPosts posts={posts} reload={reloadPosts} /></TabsContent>
      <TabsContent value="done"><TicketsView initialScope="assigned" embedded assignedOnly fixedView="closed" /></TabsContent>
    </Tabs>
  </div>;
}
