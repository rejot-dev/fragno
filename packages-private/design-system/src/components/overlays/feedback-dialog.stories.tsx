import { useState } from "react";

import { FeedbackDialog, type FeedbackDialogStatus } from "./feedback-dialog";

export default { title: "Overlays/Feedback dialog" };

function Story({ status }: { status: FeedbackDialogStatus }) {
  const [open, setOpen] = useState(true);
  return (
    <FeedbackDialog open={open} onOpenChange={setOpen} status={status} onSend={() => undefined} />
  );
}

export function Writing() {
  return <Story status={{ kind: "writing", error: null }} />;
}

export function Sending() {
  return <Story status={{ kind: "sending" }} />;
}

export function Failed() {
  return (
    <Story
      status={{ kind: "writing", error: "Your feedback could not be sent. Please try again." }}
    />
  );
}

export function Sent() {
  return <Story status={{ kind: "sent" }} />;
}
