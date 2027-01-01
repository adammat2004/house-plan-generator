"use client";

import { Menu } from "@/components/ui/controls";
import { CheckIcon, ChevronDownIcon, SparkleIcon, WarningIcon } from "@/components/ui/icons";
import { FURNITURE_CATALOG } from "@/domain/furniture/catalog";
import { interiorJobs, useDocumentState, useInteriorJobs, useProjectState, useSessionState } from "../../state/editor";
import type { JobRoom, JobRoomStatus } from "../../state/interiorJobs";

const SAYS: Record<JobRoomStatus, string> = {
  waiting: "Waiting",
  working: "Designing…",
  ready: "Ready to go in",
  in: "Done",
  out: "Put back as it was",
  changed: "You changed it, so I left it",
  gone: "No longer in the house",
  failed: "Couldn't be done",
};

/**
 * In the top bar while the AI designs the inside, and until the user is done
 * with it: how far it's got, and behind it each room with a way to put it
 * back, or to have the design for a room they'd changed.
 */
export function InteriorJobMenu() {
  const projectId = useProjectState((s) => s.id);
  const planId = useProjectState((s) => s.activePlanId);
  const job = useInteriorJobs((s) => s.jobs[projectId]);
  const plan = useDocumentState((s) => s.history.present);
  // What's held back depends on what can be redone.
  useDocumentState((s) => s.history.future.length);
  useSessionState((s) => s.view3d.lookRedoDepth);
  const readOnly = useSessionState((s) => s.readOnly);
  if (!job || readOnly) return null;
  const here = planId === job.planId;
  const rooms = job.rooms.map((room) => ({ room, status: here ? interiorJobs.statusOf(room, plan) : room.status }));
  const count = (...statuses: JobRoomStatus[]) => rooms.filter((r) => statuses.includes(r.status)).length;
  const left = count("waiting", "working");
  const ready = count("ready");
  const total = rooms.length;
  const hold = ready ? interiorJobs.holdOf(job) : null;
  const going = left > 0 && !job.stopped;
  const summary = going ? `Designing ${total - left} of ${total}` : left ? "Design paused" : ready ? "Rooms ready" : "Inside designed";
  return (
    <Menu
      label={`${summary}. See the rooms.`}
      align="right"
      role="group"
      testId="interior-job"
      className="interior-job"
      summary={
        <span className={`interior-job-summary${going ? " is-going" : ""}`} role="status" data-testid="interior-job-status">
          <SparkleIcon width={16} height={16} /> <span className="interior-job-text">{summary}</span> <ChevronDownIcon width={16} height={16} />
        </span>
      }
    >
      <progress max={total} value={total - left} aria-label="Rooms designed" />
      <p className="field-hint">{going ? "Carry on with the house. Rooms go in as they're done." : (left > 0 && job.stopped) || "Have a look round, and put back any room you liked better before."}</p>
      {hold === "undone" && (
        <div className="interior-job-hold" data-testid="interior-job-hold">
          <p>
            {ready} room{ready === 1 ? " is" : "s are"} ready. I&apos;m holding {ready === 1 ? "it" : "them"} because you&apos;ve just undone something, and adding rooms would stop you redoing it.
          </p>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => interiorJobs.landNow()} data-testid="interior-job-land">
            Put {ready === 1 ? "it" : "them"} in
          </button>
        </div>
      )}
      {!here && <p className="interior-job-hold">This is for another of your layouts. Open that one to see the rooms go in.</p>}
      <ul className="interior-job-rooms">
        {rooms.map(({ room, status }) => (
          <Room key={room.id} room={room} status={status} here={here} />
        ))}
      </ul>
      <div className="interior-job-actions">
        {going && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => interiorJobs.stop()} data-testid="interior-job-stop">
            Stop
          </button>
        )}
        {!going && (left > 0 || count("failed") > 0) && (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => interiorJobs.carryOn()} data-testid="interior-job-carry-on">
            {left ? "Carry on" : "Try again"}
          </button>
        )}
        {here && count("in") > 1 && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => interiorJobs.putBack()} data-testid="interior-job-put-back-all">
            Put them all back
          </button>
        )}
        {!going && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => interiorJobs.dismiss()} data-testid="interior-job-close">
            {left || ready ? "Forget the rest" : "Close"}
          </button>
        )}
      </div>
    </Menu>
  );
}

function Room({ room, status, here }: { room: JobRoom; status: JobRoomStatus; here: boolean }) {
  const short = status === "in" && room.noSpace?.length ? ` No space for: ${[...new Set(room.noSpace)].map((k) => FURNITURE_CATALOG[k].label.toLowerCase()).join(", ")}.` : "";
  const says = status === "in" ? `${room.design?.note || SAYS.in}${short}` : status === "failed" && room.message ? room.message : SAYS[status];
  return (
    <li className={`is-${status}`} data-testid="interior-job-room" data-status={status}>
      <span className="interior-job-mark" aria-hidden>
        {status === "in" ? <CheckIcon width={14} height={14} /> : status === "failed" || status === "changed" ? <WarningIcon width={14} height={14} /> : null}
      </span>
      <span className="interior-job-room">
        <strong>{room.name}</strong>
        <span>{says}</span>
      </span>
      {here && status === "in" && (
        <button type="button" className="btn btn-ghost btn-sm" aria-label={`Put ${room.name} back as it was`} onClick={() => interiorJobs.putBack([room.id])}>
          Put back
        </button>
      )}
      {here && (status === "changed" || status === "out") && (
        <button type="button" className="btn btn-ghost btn-sm" aria-label={status === "out" ? `Use the design for ${room.name} again` : `Design ${room.name} anyway`} onClick={() => interiorJobs.useAnyway(room.id)}>
          {status === "out" ? "Use it again" : "Design it anyway"}
        </button>
      )}
    </li>
  );
}
