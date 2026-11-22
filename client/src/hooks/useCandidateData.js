import { useQuery } from "@tanstack/react-query";
import api from "../lib/api";
import { useAuth } from "../store/auth";

// These only run for candidates: other roles would get a 403
export function useProfile() {
  const enabled = useAuth((s) => s.user?.role) === "candidate";
  return useQuery({
    queryKey: ["profile"],
    queryFn: async () => (await api.get("/profile/me")).data,
    enabled,
  });
}

// The candidate's application for one job (null if they haven't applied), however many applications they have
export function useApplicationForJob(jobId) {
  const enabled = useAuth((s) => s.user?.role) === "candidate";
  return useQuery({
    queryKey: ["my-applications", "job", jobId],
    queryFn: async () => (await api.get("/applications/me", { params: { jobId, limit: 1 } })).data.items[0] ?? null,
    enabled,
  });
}
