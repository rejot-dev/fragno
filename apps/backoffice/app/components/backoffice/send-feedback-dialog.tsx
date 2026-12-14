import {
  FeedbackDialog,
  type FeedbackDialogStatus,
} from "@fragno-private/design-system/overlays/feedback-dialog";
import {
  backofficeScopePathSegment,
  encodeBackofficeScopeForPath,
  type BackofficeContextScope,
} from "@leyway/api/v0/shared/scope";
import { useState } from "react";

const SEND_FAILED = "Your feedback could not be sent. Please try again.";

/**
 * The dialog cannot be closed while sending, so a request that never settles would hold the page;
 * after this long it gives up and the draft can be sent again.
 */
const SEND_DEADLINE_MS = 30_000;

/**
 * Sends what a person writes as their feedback, reported in the scope they are in. It posts with
 * `fetch`, not a fetcher, whose action would reload the data of the page underneath. Mount it anew
 * for each message: it keeps the last one's status.
 */
export function SendFeedbackDialog({
  scope,
  open,
  onOpenChange,
}: {
  scope: BackofficeContextScope;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [status, setStatus] = useState<FeedbackDialogStatus>({ kind: "writing", error: null });
  return (
    <FeedbackDialog
      open={open}
      onOpenChange={onOpenChange}
      status={status}
      onSend={(message) => {
        setStatus({ kind: "sending" });
        void fetch(
          // The router decodes the segment once before parsing it, so a component's escaped
          // separator must survive that.
          `/backoffice/feedback/${encodeBackofficeScopeForPath(backofficeScopePathSegment(scope))}`,
          {
            method: "POST",
            body: new URLSearchParams({ message }),
            signal: AbortSignal.timeout(SEND_DEADLINE_MS),
          },
        ).then(
          (response) => {
            setStatus(response.ok ? { kind: "sent" } : { kind: "writing", error: SEND_FAILED });
          },
          () => {
            setStatus({ kind: "writing", error: SEND_FAILED });
          },
        );
      }}
    />
  );
}
