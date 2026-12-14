import { Button } from "../controls/button";
import { Field } from "../controls/field";
import { TextArea } from "../controls/text-area";
import { InlineAlert } from "../feedback/inline-alert";
import { Dialog } from "./dialog";

/** Where sending stands: being written, on its way, or received, and why the last send failed. */
export type FeedbackDialogStatus =
  | { kind: "writing"; error: string | null }
  | { kind: "sending" }
  | { kind: "sent" };

/**
 * A person's feedback to the team that makes the product, written in their own words. The page
 * owns the status, so it can send the message and report how that went.
 */
export function FeedbackDialog({
  open,
  onOpenChange,
  status,
  onSend,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  status: FeedbackDialogStatus;
  onSend: (message: string) => void;
}) {
  const close = () => {
    onOpenChange(false);
  };
  return (
    <Dialog
      open={open}
      // Sent feedback cannot be withdrawn, and a send that fails after the dialog closed would leave
      // no one to tell, so nothing closes it while sending: not Escape, the backdrop, or Cancel.
      onOpenChange={(next) => {
        if (next || status.kind !== "sending") {
          onOpenChange(next);
        }
      }}
      title="Send feedback"
      description={
        status.kind === "sent"
          ? null
          : "Tell the Leyway team what works, what's missing, or what went wrong. We read everything."
      }
    >
      {status.kind === "sent" ? (
        <div className="space-y-space-200">
          <p className="text-sm text-pretty">Thank you! Your feedback is on its way to the team.</p>
          <div className="flex justify-end">
            <Button variant="secondary" onClick={close}>
              Close
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-space-150"
          onSubmit={(event) => {
            event.preventDefault();
            const message = new FormData(event.currentTarget).get("message");
            if (typeof message === "string" && message.trim() !== "") {
              onSend(message);
            }
          }}
        >
          <Field label="Feedback">
            <TextArea
              name="message"
              rows={6}
              required
              maxLength={10_000}
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- The dialog exists to take this text.
              autoFocus
              readOnly={status.kind === "sending"}
              placeholder="I wish I could…"
            />
          </Field>
          {status.kind === "writing" && status.error !== null ? (
            <InlineAlert>{status.error}</InlineAlert>
          ) : null}
          <div className="flex justify-end gap-space-100">
            <Button variant="ghost" onClick={close} disabled={status.kind === "sending"}>
              Cancel
            </Button>
            <Button type="submit" variant="solid" disabled={status.kind === "sending"}>
              {status.kind === "sending" ? "Sending…" : "Send"}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
