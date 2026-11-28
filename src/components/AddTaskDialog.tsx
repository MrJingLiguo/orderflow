import { useEffect, useRef, useState } from "react";
import { ImageSquare, Plus, Trash } from "@phosphor-icons/react";
import { api } from "../api";
import { useStore } from "../state/StoreContext";
import { Button, Field, Modal } from "../ui/primitives";

/** 添加待办弹窗：选未完成项目 + 多行内容（可附多张图片），回车即添加。 */
export function AddTaskDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { projects, addTask, toast, refresh } = useStore();
  const openProjects = projects.filter((p) => p.status === "open");
  const [projectId, setProjectId] = useState("");
  const [title, setTitle] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setProjectId((prev) =>
        openProjects.some((p) => p.id === prev) ? prev : (openProjects[0]?.id ?? "")
      );
      setTitle("");
      setFiles([]);
      setTimeout(() => inputRef.current?.focus(), 60);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const pickFiles = (list: FileList | null) => {
    if (!list) return;
    const picked: File[] = [];
    for (const f of Array.from(list)) {
      if (f.size > 8 * 1024 * 1024) {
        toast(`「${f.name}」超过 8MB，已跳过`, "error");
        continue;
      }
      picked.push(f);
    }
    setFiles((prev) => [...prev, ...picked].slice(0, 9));
    if (fileRef.current) fileRef.current.value = "";
  };

  const removeFile = (f: File) => setFiles((prev) => prev.filter((x) => x !== f));

  const submit = async () => {
    const t = title.trim();
    if (!t) return;
    if (!projectId) {
      toast("请选择所属项目（只能选未完成的项目）", "error");
      return;
    }
    setBusy(true);
    try {
      const task = await addTask(projectId, t);
      if (files.length > 0) {
        for (const f of files) {
          try {
            await api.uploadTaskImage(task.id, f);
          } catch (err) {
            toast(`「${f.name}」上传失败：${(err as Error).message}`, "error");
            break;
          }
        }
        await refresh();
      }
      toast("已添加待办");
      onClose();
    } catch (err) {
      toast(String((err as Error).message), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} title="添加待办" onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="所属项目" hint="已完成的项目不能添加待办">
          <select
            className="input select"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            autoFocus
          >
            <option value="">选择项目（未完成）…</option>
            {openProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="要做什么" hint="回车快速添加；Shift+Enter 换行，支持多行描述">
          <textarea
            ref={inputRef}
            className="input"
            rows={3}
            value={title}
            placeholder="如：下午 3 点催尾款（可换行写补充说明）"
            style={{ resize: "vertical" }}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
          />
        </Field>
        <div className="attach-row">
          {files.map((f) => (
            <span key={f.name + f.size} className="attach-preview" title={f.name}>
              <img src={URL.createObjectURL(f)} alt={f.name} />
              <button
                type="button"
                className="attach-remove"
                aria-label={`移除 ${f.name}`}
                onClick={() => removeFile(f)}
              >
                <Trash size={13} />
              </button>
            </span>
          ))}
          {files.length < 9 && (
            <button type="button" className="attach-btn" onClick={() => fileRef.current?.click()}>
              <ImageSquare size={16} /> {files.length === 0 ? "添加图片（可选）" : "再加一张"}
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            multiple
            hidden
            onChange={(e) => pickFiles(e.target.files)}
          />
        </div>
        <div className="form-actions">
          <Button type="button" variant="quiet" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={busy || !title.trim()}>
            <Plus size={15} weight="bold" /> 添加待办
          </Button>
        </div>
      </form>
      <p className="dialog-foot-hint" style={{ marginTop: 12 }}>
        {openProjects.length === 0
          ? "还没有进行中的项目：请先点右上角「新建项目」。"
          : `共 ${openProjects.length} 个进行中的项目可选。`}
      </p>
    </Modal>
  );
}
