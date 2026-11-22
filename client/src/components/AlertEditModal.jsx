import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import api, { getError } from "../lib/api";
import Modal from "./Modal";
import { Alert, Button, Field, Input } from "./ui";
import { Select } from "./bits";

// Edits the name and frequency of a job alert (the filters stay as they are)
export default function AlertEditModal({ alert, onClose }) {
  const qc = useQueryClient();
  const [name, setName] = useState(alert.name || "");
  const [frequency, setFrequency] = useState(alert.frequency);
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: async () => (await api.patch(`/alerts/${alert._id}`, { name: name.trim(), frequency })).data,
    onSuccess: () => {
      toast.success("Alert updated");
      qc.invalidateQueries({ queryKey: ["alerts"] });
      onClose();
    },
    onError: (err) => setError(getError(err).message),
  });

  const submit = (e) => {
    e.preventDefault();
    if (!name.trim()) return setError("Give the alert a name.");
    setError("");
    save.mutate();
  };

  return (
    <Modal title="Edit alert" onClose={onClose}>
      <form onSubmit={submit} noValidate className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <Field label="Name" htmlFor="ae-name">
          <Input id="ae-name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="How often" htmlFor="ae-frequency">
          <Select id="ae-frequency" value={frequency} onChange={(e) => setFrequency(e.target.value)}>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </Select>
        </Field>
        <p className="text-xs text-ink/60">To change what the alert searches for, create a new alert and delete this one.</p>
        <div className="flex justify-end gap-3">
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
