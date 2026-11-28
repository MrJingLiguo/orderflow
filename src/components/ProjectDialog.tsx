import { useState } from "react";
import { Plus } from "@phosphor-icons/react";
import { useStore } from "../state/StoreContext";
import { Button, Field, Input, Modal } from "../ui/primitives";

/** 新建项目弹窗：名称必填，介绍可留空。 */
export function ProjectDialog({
  open,
  onClose,
  presetName = "",
}: {
  open: boolean;
  onClose: () => void;
  presetName?: string;
}) {
  const { addProject, toast } = useStore();
  const [name, setName] = useState(presetName);
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!name.trim()) {
      setError("项目名称必填");
      return;
    }
    setBusy(true);
    try {
      await addProject(name.trim(), description.trim());
      setName("");
      setDescription("");
      setError("");
      onClose();
    } catch (err) {
      toast(String((err as Error).message), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} title="新建项目" onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="项目名称" error={error} hint="比如订单号、客户名，必填">
          <Input
            autoFocus
            value={name}
            placeholder="如：杭州张总 · 定制货架"
            onChange={(e) => {
              setName(e.target.value);
              if (error) setError("");
            }}
          />
        </Field>
        <Field label="项目介绍（可留空）">
          <Input
            value={description}
            placeholder="补充说明，选填"
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        <div className="form-actions">
          <Button type="button" variant="quiet" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={busy}>
            <Plus size={15} weight="bold" /> 创建项目
          </Button>
        </div>
      </form>
    </Modal>
  );
}
