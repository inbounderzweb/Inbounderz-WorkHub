import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PychardPersonView } from "@/components/pychard/person-view";

export const metadata: Metadata = { title: "Contribution · Pychard 3D" };

export default async function PychardPersonPage({ params }: PageProps<"/pychard/people/[id]">) {
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  return <PychardPersonView id={id} />;
}
