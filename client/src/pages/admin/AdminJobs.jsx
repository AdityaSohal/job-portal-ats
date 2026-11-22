import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import api, { getError } from "../../lib/api";
import { cap, deadlineInfo, formatCtc, formatExp, timeAgo } from "../../lib/format";
import { JOB_STATUS_LABEL } from "../../lib/recruiter";
import ConfirmDialog from "../../components/ConfirmDialog";
import ReasonModal from "../../components/admin/ReasonModal";
import { CompanyStatusBadge } from "../../components/admin/bits";
import { JobStatusBadge } from "../../components/recruiter/bits";
import { Alert, Button, cx } from "../../components/ui";
import { Badge, EmptyState, Pagination, Skeleton } from "../../components/bits";

const STATUSES = ["pending", "active", "suspended", "rejected", "closed", "expired", "all"];
const PAGE_SIZE = 10;

const NOTE = {
  suspended: "Hidden because the company is under review. It returns automatically when the company is approved.",
  closed: "The recruiter closed this job.",
  expired: "The deadline has passed.",
  rejected: "Waiting for the recruiter to edit and resubmit it.",
};

export default function AdminJobs() {
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();
  const [dialog, setDialog] = useState(null); // { type: "approve" | "reject", job }

  const status = STATUSES.includes(sp.get("status")) ? sp.get("status") : "pending";
  const page = Math.min(Math.max(parseInt(sp.get("page"), 10) || 1, 1), 1000);

  const update = (next) => {
    const params = {};
    if (next.status !== "pending") params.status = next.status;
    if (next.page > 1) params.page = String(next.page);
    setSp(params);
  };

  const { data, isPending, isError, error, isFetching, refetch } = useQuery({
    queryKey: ["a", "jobs", { status, page }],
    queryFn: async () => (await api.get("/admin/jobs", { params: { status, page, limit: PAGE_SIZE } })).data,
    placeholderData: keepPreviousData,
    staleTime: 0,
  });

  // Reviewing the last job on a later page: step back one page
  useEffect(() => {
    if (data && data.items.length === 0 && page > 1) update({ status, page: page - 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, page]);

  const refresh = () => qc.invalidateQueries({ queryKey: ["a"] });

  const approve = useMutation({
    mutationFn: async (id) => (await api.patch(`/admin/jobs/${id}/approve`)).data,
    onSuccess: (res) => {
      toast.success(`"${res.job.title}" is now live. The recruiter was emailed.`);
      setDialog(null);
    },
    onError: (err) => {
      toast.error(getError(err).message); // for example: the company isn't approved, or the deadline passed
      setDialog(null);
    },
    onSettled: refresh,
  });

  const reject = useMutation({
    mutationFn: async ({ id, reason }) => (await api.patch(`/admin/jobs/${id}/reject`, { reason })).data,
    onSettled: refresh,
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Jobs</h1>
        <p className="mt-1 text-sm text-ink/70">New and changed jobs stay hidden from candidates until you approve them.</p>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filter by status">
        {STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={status === s}
            onClick={() => update({ status: s, page: 1 })}
            className={cx(
              "shrink-0 rounded-full border-2 border-ink px-3.5 py-1 text-sm font-semibold transition-colors",
              status === s ? "bg-ink text-paper" : "bg-white hover:bg-accent-soft"
            )}
          >
            {s === "all" ? "All" : JOB_STATUS_LABEL[s]}
          </button>
        ))}
      </div>

      {isPending ? (
        <div className="space-y-3">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-56" />
          ))}
        </div>
      ) : isError ? (
        <div className="space-y-3">
          <Alert>{getError(error).message}</Alert>
          <Button variant="secondary" onClick={() => refetch()}>
            Try again
          </Button>
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          title={status === "pending" ? "No jobs are waiting" : "Nothing here"}
          text={status === "pending" ? "Jobs that recruiters post or change appear here for review." : "No jobs have this status."}
        />
      ) : (
        <>
          <p className="text-sm font-semibold text-ink/70">
            {data.total} {data.total === 1 ? "job" : "jobs"}
          </p>
          <div className={cx("space-y-4 transition-opacity", isFetching && "opacity-60")}>
            {data.items.map((job) => {
              const company = job.companyId;
              const recruiter = job.recruiterId;
              const companyOk = company?.status === "approved";
              const deadline = deadlineInfo(job.deadline);
              const pastDeadline = Boolean(job.deadline) && new Date(job.deadline).getTime() <= Date.now();
              const ctc = formatCtc(job.ctcRange);

              return (
                <article key={job._id} className="rounded-2xl border-2 border-ink bg-white p-5 shadow-block-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-lg font-bold leading-snug">{job.title}</h2>
                      <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-ink/70">
                        <span className="font-semibold text-ink">{company?.name || "Deleted company"}</span>
                        {company && <CompanyStatusBadge status={company.status} />}
                      </p>
                    </div>
                    <JobStatusBadge status={job.status} />
                  </div>

                  <p className="mt-2 text-sm text-ink/70">
                    Posted by <span className="font-semibold text-ink">{recruiter?.name || "a deleted account"}</span>
                    {recruiter?.email && (
                      <>
                        {" · "}
                        <a href={`mailto:${recruiter.email}`} className="break-all underline underline-offset-4">
                          {recruiter.email}
                        </a>
                      </>
                    )}{" "}
                    · {timeAgo(job.createdAt)}
                  </p>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Badge tone="accent">{cap(job.workMode)}</Badge>
                    <Badge>{cap(job.employmentType)}</Badge>
                    <span className="text-sm font-medium">{job.location}</span>
                    <span className="text-sm font-medium">{formatExp(job.minExp, job.maxExp)}</span>
                    {ctc && <span className="text-sm font-medium">{ctc}</span>}
                    <span className="text-sm text-ink/70">
                      {job.hiredCount || 0}/{job.openings} {job.openings === 1 ? "opening" : "openings"} filled
                    </span>
                    {deadline && <span className={deadline.urgent ? "text-sm font-bold text-danger" : "text-sm text-ink/70"}>{deadline.label}</span>}
                  </div>

                  {job.skills.length > 0 && (
                    <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Skills">
                      {job.skills.map((s) => (
                        <li key={s} className="rounded-md border border-ink/30 bg-paper px-2 py-0.5 text-xs font-medium">
                          {s}
                        </li>
                      ))}
                    </ul>
                  )}

                  <details className="mt-3 rounded-xl border-2 border-ink/30 p-3">
                    <summary className="cursor-pointer text-sm font-bold">Read the description</summary>
                    <p className="mt-2 whitespace-pre-line break-words text-[15px] leading-relaxed">{job.description}</p>
                  </details>

                  {job.status === "rejected" && (
                    <p className="mt-3 rounded-xl border-2 border-ink bg-danger-soft p-3 text-sm">
                      <span className="block text-xs font-bold uppercase tracking-wide text-ink/60">Rejection reason</span>
                      {job.rejectionReason || "No reason was given."}
                    </p>
                  )}
                  {NOTE[job.status] && <p className="mt-3 text-sm text-ink/70">{NOTE[job.status]}</p>}

                  {job.status === "pending" && (
                    <>
                      {!companyOk && (
                        <p className="mt-3 text-sm font-semibold text-danger">
                          The company isn't approved yet, so this job can't go live.{" "}
                          <Link to="/admin/companies" className="underline underline-offset-4">
                            Review companies
                          </Link>
                        </p>
                      )}
                      {pastDeadline && <p className="mt-3 text-sm font-semibold text-danger">The deadline has passed, so this job can't be approved.</p>}
                    </>
                  )}

                  <div className="mt-4 flex flex-wrap gap-2">
                    {job.status === "pending" && (
                      <>
                        <Button size="sm" disabled={!companyOk || pastDeadline} onClick={() => setDialog({ type: "approve", job })}>
                          Approve
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => setDialog({ type: "reject", job })}>
                          Reject
                        </Button>
                      </>
                    )}
                    {job.status === "active" && (
                      <>
                        <Link to={`/jobs/${job._id}`} className="inline-flex items-center rounded-xl px-3 py-1.5 text-sm font-bold underline underline-offset-4">
                          View public page
                        </Link>
                        <Button size="sm" variant="secondary" onClick={() => setDialog({ type: "reject", job })}>
                          Take down
                        </Button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          <Pagination
            page={data.page}
            pages={data.pages}
            onChange={(p) => {
              update({ status, page: p });
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          />
        </>
      )}

      {dialog?.type === "approve" && (
        <ConfirmDialog
          title={`Approve "${dialog.job.title}"?`}
          text="The job goes live for candidates and the recruiter is emailed."
          confirmLabel="Approve and publish"
          loading={approve.isPending}
          onConfirm={() => approve.mutate(dialog.job._id)}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog?.type === "reject" && (
        <ReasonModal
          title={dialog.job.status === "active" ? `Take down "${dialog.job.title}"?` : `Reject "${dialog.job.title}"?`}
          text={
            dialog.job.status === "active"
              ? "The job disappears from the public site at once. The recruiter is emailed your reason and can edit and resubmit the job."
              : "The recruiter is emailed your reason and can edit and resubmit the job."
          }
          label="Reason the recruiter will see"
          hint="At least 5 characters."
          confirmLabel={dialog.job.status === "active" ? "Take down" : "Reject job"}
          onSubmit={async (reason) => {
            await reject.mutateAsync({ id: dialog.job._id, reason });
            toast.success(dialog.job.status === "active" ? "Job taken down" : "Job rejected");
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
