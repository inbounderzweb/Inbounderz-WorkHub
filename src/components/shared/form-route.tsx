"use client";

import { useCallback, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { fetcher } from "@/lib/http";
import { DetailSkeleton } from "./skeletons";
import { ErrorState } from "./states";
import { FormPage, useFormPage } from "./form-surface";

/** Where the person came from (`?from=`), if it is a page of this app. */
export function useReturnTo(fallback: string) {
  const from = useSearchParams().get("from");
  return from && from.startsWith("/") && !from.startsWith("//") ? from : fallback;
}

/** A link to a form page that comes back here afterwards. */
export function formHref(path: string, params: Record<string, string | null | undefined> = {}, from?: string) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  if (from) q.set("from", from);
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

type Controls = {
  /** Pass to the form's `onOpenChange`: Cancel and the back arrow leave the page. */
  onOpenChange: (open: boolean) => void;
  /** Call from the form's `onSaved`: the draft is dropped and the page then opens `href` (default: where it came from). */
  saved: (href?: string) => void;
};

function Inner({ back, render }: { back: string; render: (c: Controls) => React.ReactNode }) {
  const router = useRouter();
  const { finish, isFinished } = useFormPage()!;
  // Forms call onSaved and then close themselves: after a save, closing must not navigate a second time.
  const onOpenChange = useCallback((open: boolean) => {
    if (open || isFinished()) return;
    finish();
    router.push(back);
  }, [finish, isFinished, router, back]);
  const saved = useCallback((href?: string) => {
    finish();
    router.push(href ?? back);
  }, [finish, router, back]);
  return <>{render({ onOpenChange, saved })}</>;
}

/**
 * A create/edit form shown as a page of its own. `draftId` names the draft kept while typing (one per form and
 * record); `draftVersion` is the record's updatedAt, so an edit draft is dropped once the record changed.
 */
export function FormRoute({ fallback, draftId, draftVersion, render }: { fallback: string; draftId: string; draftVersion?: string | null; render: (c: Controls) => React.ReactNode }) {
  const router = useRouter();
  const back = useReturnTo(fallback);
  // The back arrow: leaving on purpose keeps the draft (only Cancel and Save drop it).
  const onBack = useCallback(() => router.push(back), [router, back]);
  return (
    <FormPage onBack={onBack} draftId={draftId} draftVersion={draftVersion}>
      <Inner back={back} render={render} />
    </FormPage>
  );
}

/**
 * Loads the record an edit page changes, once. Later refreshes are ignored on purpose: the form resets itself when
 * its record changes, which would wipe what is being typed.
 */
export function RecordForm<T>({ url, title, canEdit, children }: { url: string; title: string; canEdit: (record: T) => boolean; children: (record: T) => React.ReactNode }) {
  const { data, error, mutate } = useSWR<T>(url, fetcher, { revalidateOnFocus: false });
  const [record, setRecord] = useState<T | null>(null);
  if (data && record === null) setRecord(data);
  if (error && !record) return <ErrorState message={error.message} onRetry={() => mutate()} />;
  if (!record) return <div className="mx-auto w-full max-w-5xl"><DetailSkeleton /></div>;
  if (!canEdit(record)) return <ErrorState title={`You can't edit this ${title}`} message="Ask someone with access to change it." />;
  return <>{children(record)}</>;
}

/** Opens a form page; Cancel brings the person back to the page they are on now. */
export function useOpenForm() {
  const router = useRouter();
  return useCallback((path: string, params: Record<string, string | null | undefined> = {}) => {
    router.push(formHref(path, params, window.location.pathname + window.location.search));
  }, [router]);
}
