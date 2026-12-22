import type { InboxItem, PublicInboxView } from "@freedomscan/schema";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { closedKindOf, type ClosedKind } from "../api/errors.ts";
import { revokePage } from "../capture/types.ts";
import { useApp } from "../context.ts";
import { useBeforeUnload, useLoad } from "../lib/hooks.ts";
import { useHistoryView } from "../lib/useHistoryView.ts";
import { ClosedPage, LoadingPage } from "../ui/ClosedPage.tsx";
import { PageShell, useFocusOnChange } from "../ui/Layout.tsx";
import { checklistReducer, initChecklist, plannedUploads, summarize } from "./checklist.ts";
import { ChecklistView } from "./ChecklistView.tsx";
import { ConsentView } from "./ConsentView.tsx";
import { DoneView } from "./DoneView.tsx";
import { ItemView } from "./ItemView.tsx";
import { SendView, type SentResult } from "./SendView.tsx";

/** `/r/:token` — the inbox-link sender flow (§8.12, §13.13). */
export default function InboxPage({ token }: { token: string }) {
  const { api } = useApp();
  const { state, reload } = useLoad((signal) => api.getInbox(token, signal), `inbox:${token}`);

  if (state.status === "loading") return <LoadingPage />;
  if (state.status === "error") {
    const kind = closedKindOf(state.error);
    return kind ? <ClosedPage kind={kind} /> : <ClosedPage kind="error" onRetry={reload} />;
  }
  const view = state.data;
  if (view.closed) return <ClosedPage kind={view.closedReason ?? "expired"} owner={view.ownerDisplayName} />;
  return <InboxFlow token={token} view={view} />;
}

type Nav =
  | { name: "list" }
  | { name: "item"; itemId: string; prefer?: "camera" | "upload"; camera?: boolean; retakeOf?: string }
  | { name: "send" };

function InboxFlow({ token, view }: { token: string; view: PublicInboxView }) {
  const { env } = useApp();
  const [state, dispatch] = useReducer(checklistReducer, view.items, initChecklist);
  const nav = useHistoryView<Nav>({ name: "list" });
  const [consented, setConsented] = useState(env.edition !== "cn");
  const [sent, setSent] = useState<SentResult | null>(null);
  const [closed, setClosed] = useState<ClosedKind | null>(null);
  const summary = useMemo(() => summarize(state), [state]);
  const current = nav.view;
  const headingRef = useFocusOnChange<HTMLHeadingElement>(sent ? "done" : current.name === "item" ? `item:${current.itemId}` : current.name);

  const hasUnsent = !sent && view.items.some((i) => (state.byId[i.id]?.pages.length ?? 0) > 0);
  useBeforeUnload(hasUnsent);

  // Release thumbnail URLs when leaving the page.
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(
    () => () => {
      for (const s of Object.values(stateRef.current.byId)) s.pages.forEach(revokePage);
    },
    [],
  );

  const sentFiles = useMemo(() => (sent ? plannedUploads(state).map((p) => p.file) : []), [sent, state]);

  if (closed) return <ClosedPage kind={closed} owner={view.ownerDisplayName} />;

  const item = current.name === "item" ? view.items.find((i) => i.id === current.itemId) : undefined;
  let body;
  if (sent) {
    body = <DoneView owner={view.ownerDisplayName} itemCount={summary.ready.length} copyTo={sent.copyTo} files={sentFiles} headingRef={headingRef} />;
  } else if (!consented) {
    body = <ConsentView view={view} onAgree={() => setConsented(true)} />;
  } else if (current.name === "item" && item) {
    body = (
      <ItemView
        item={item}
        state={state}
        dispatch={dispatch}
        prefer={current.prefer}
        camera={{ open: Boolean(current.camera), ...(current.retakeOf ? { retakeOf: current.retakeOf } : {}) }}
        onCamera={(c) => {
          if (c.open) nav.push({ name: "item", itemId: item.id, prefer: current.prefer, camera: true, ...(c.retakeOf ? { retakeOf: c.retakeOf } : {}) });
          else if (current.camera) nav.back();
        }}
        onDone={() => nav.back()}
        onBack={() => nav.back()}
        headingRef={headingRef}
      />
    );
  } else if (current.name === "send" && summary.canSubmit) {
    body = (
      <SendView
        token={token}
        view={view}
        state={state}
        summary={summary}
        onSent={(r) => {
          setSent(r);
          nav.replace({ name: "list" });
        }}
        onClosed={setClosed}
        onBack={() => nav.back()}
        headingRef={headingRef}
      />
    );
  } else {
    const openItem = (item: InboxItem, start?: "camera" | "upload") => {
      nav.push({ name: "item", itemId: item.id, ...(start ? { prefer: start } : {}) });
      if (start === "camera") nav.push({ name: "item", itemId: item.id, prefer: "camera", camera: true });
    };
    body = (
      <ChecklistView
        view={view}
        state={state}
        summary={summary}
        onOpenItem={openItem}
        onReview={() => nav.push({ name: "send" })}
        headingRef={headingRef}
      />
    );
  }

  return <PageShell footer="cta">{body}</PageShell>;
}
