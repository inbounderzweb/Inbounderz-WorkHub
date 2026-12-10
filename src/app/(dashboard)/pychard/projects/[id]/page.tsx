import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PychardWorkspace } from "@/components/pychard/workspace";

export const metadata: Metadata = { title: "Project workflow · Pychard 3D" };

export default async function PychardProjectPage({ params }: PageProps<"/pychard/projects/[id]">) {
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  return <PychardWorkspace id={id} />;
}
