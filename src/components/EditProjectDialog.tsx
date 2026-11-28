import { useEffect, useState } from "react";
import { api } from "../api";
import { useStore } from "../state/StoreContext";
import { Button, Field, Input, Modal } from "../ui/primitives";
import type { ProjectWithTasks } from "../api";

/** 编辑项目：名称与介绍。 */
export function EditProjectDialog({
  project,
  onClose,
}: {
  project: ProjectWithTasks | null;
  onClose: () => void;
}) {
  const { toast, refresh } = useStore();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (project) {
      setName(project.name);
      setDescription(project.description);
    }
  }, [project]);

  const save = async () => {
    if (!project) return;
    if (!name.trim()) {
      toast("项目名称必填", "error");
      return;
    }
    setBusy(true);
    try {
      await api.updateProject(project.id, { name: name.trim(), description: description.trim() });
      toast("项目已更新");
      onClose();
      await refresh();
    } catch (err) {
      toast(String((err as Error).message), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={!!project} title="编辑项目" onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="项目名称">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="项目介绍（可留空）">
          <Input value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <div className="form-actions">
          <Button type="button" variant="quiet" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={busy}>
            保存
          </Button>
        </div>
      </form>
    </Modal>
  );
}
