import { X } from "lucide-react";
import { useLingui } from "@lingui/react/macro";
import { useLocation } from "react-router-dom";
import { DUE_TO_END_ID, ipc, type WindowNotification } from "../lib/ipc";
import { useRecordingStore } from "../lib/store";

// Notifications that come while Humla is the app in front, when macOS may show
// no banner. The backend says when one goes.
export function WindowNotifications() {
  const notifications = useRecordingStore((s) => s.notifications);
  const recordingId = useRecordingStore((s) => s.status.noteId);
  const { pathname } = useLocation();
  // The recording bar makes the same offer there.
  const isBesideBar = recordingId !== null && pathname === `/note/${recordingId}`;
  const shown = isBesideBar ? notifications.filter((n) => n.id !== DUE_TO_END_ID) : notifications;

  return (
    <div
      role="status"
      aria-atomic={false}
      className="no-drag fixed top-14 right-4 z-[60] flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col gap-2"
    >
      {shown.map((notification) => (
        <Card key={notification.id} {...notification} />
      ))}
    </div>
  );
}

function Card({ id, title, body, actions }: WindowNotification) {
  const { t } = useLingui();
  const answer = (action: string | null) => void ipc.windowNotificationAnswer(id, action);

  return (
    <div className="rounded-lg border border-[var(--color-line-visible)] bg-[var(--color-canvas)] px-4 py-3 text-sm shadow-lg">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 break-words">
          <div className="font-medium text-[var(--color-text)]">{title}</div>
          {body && <div className="mt-0.5 text-[var(--color-text-muted)]">{body}</div>}
        </div>
        <button
          type="button"
          className="nd-btn-icon nd-btn-icon-sm -mr-1.5 -mt-1"
          aria-label={t`Dismiss`}
          title={t`Dismiss`}
          onClick={() => answer(null)}
        >
          <X size={14} strokeWidth={1.8} />
        </button>
      </div>
      {actions.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {actions.map((action, i) => (
            <button
              key={action.id}
              type="button"
              className={i === 0 ? "nd-btn nd-btn-primary" : "nd-btn"}
              onClick={() => answer(action.id)}
            >
              {action.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
