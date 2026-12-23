"use client";

import { useSWRConfig } from "swr";
import { FormRoute, RecordForm } from "@/components/shared/form-route";
import type { ClientDTO } from "@/types/dto";
import { ClientFormDialog } from "./client-form-dialog";

export function NewClientPage() {
  const { mutate } = useSWRConfig();
  return (
    <FormRoute fallback="/clients" draftId="client:new" render={({ onOpenChange, saved }) => (
      <ClientFormDialog open onOpenChange={onOpenChange} onSaved={(c) => { void mutate((k) => typeof k === "string" && k.startsWith("/api/clients")); saved(`/clients/${c.id}`); }} />
    )} />
  );
}

export function EditClientPage({ id }: { id: string }) {
  const { mutate } = useSWRConfig();
  return (
    <RecordForm<ClientDTO> url={`/api/clients/${id}`} title="client" canEdit={(c) => !!c.can?.update}>
      {(client) => (
        <FormRoute fallback={`/clients/${id}`} draftId={`client:${id}`} draftVersion={client.updatedAt} render={({ onOpenChange, saved }) => (
          <ClientFormDialog open onOpenChange={onOpenChange} client={client} onSaved={() => { void mutate((k) => typeof k === "string" && k.startsWith("/api/clients")); saved(); }} />
        )} />
      )}
    </RecordForm>
  );
}
