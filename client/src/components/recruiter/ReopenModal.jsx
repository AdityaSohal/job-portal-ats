import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import api, { getError } from "../../lib/api";
import { endOfLocalDayISO, todayLocal } from "../../lib/recruiter";
import Modal from "../Modal";
import { Alert, Button, Field, Input } from "../ui";

// Reopens a closed or expired job. It goes back to an admin, because it becomes live again.
export default function ReopenModal({ job, onClose }) {
  const qc = useQueryClient();
  const hired = job.hiredCount || 0;
  const filled = hired >= job.openings;
  const deadlinePassed = Boolean(job.deadline) && new Date(job.deadline).getTime() <= Date.now();

  const [deadline, setDeadline] = useState("");
  const [openings, setOpenings] = useState(String(filled ? hired + 1 : job.openings));
  const [error, setError] = useState("");

  const reopen = useMutation({
    mutationFn: async () => {
      const body = {};
      if (deadline) body.deadline = endOfLocalDayISO(deadline);
      if (filled) body.openings = Number(openings);
      return (await api.patch(`/jobs/${job._id}/reopen`, body)).data;
    },
    onSuccess: () => {
      toast.success("Job reopened. An admin will review it before it goes live again.");
      qc.invalidateQueries({ queryKey: ["r"] });
      onClose();
    },
    onError: (err) => setError(getError(err).message),
  });

  const submit = (e) => {
    e.preventDefault();
    if (deadlinePassed && !deadline) return setError("This job's deadline has passed. Choose a new deadline.");
    if (deadline && deadline < todayLocal()) return setError("Choose today or a later date.");
    if (filled) {
      const n = Number(openings);
      if (!Number.isInteger(n) || n <= hired || n > 1000) return setError(`Openings must be a whole number above ${hired} (the people already hired).`);
    }
    setError("");
    reopen.mutate();
  };

  return (
    <Modal title="Reopen this job" subtitle={job.title} onClose={onClose}>
      <form onSubmit={submit} noValidate className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <p className="text-[15px] text-ink/80">The job goes back to an admin for approval and stays hidden from candidates until it is approved.</p>

        {filled && (
          <Field label="Openings" htmlFor="ro-openings" hint={`All ${job.openings} openings were filled. Add more to reopen it.`}>
            <Input id="ro-openings" type="number" min={hired + 1} max="1000" value={openings} onChange={(e) => setOpenings(e.target.value)} />
          </Field>
        )}

        <Field
          label={deadlinePassed ? "New deadline" : "New deadline (optional)"}
          htmlFor="ro-deadline"
          hint={deadlinePassed ? "The old deadline has passed, so a new one is required." : "Leave empty to keep the current deadline."}
        >
          <Input id="ro-deadline" type="date" min={todayLocal()} value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </Field>

        <div className="flex justify-end gap-3">
          <Button variant="ghost" onClick={onClose} disabled={reopen.isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={reopen.isPending}>
            Reopen job
          </Button>
        </div>
      </form>
    </Modal>
  );
}
