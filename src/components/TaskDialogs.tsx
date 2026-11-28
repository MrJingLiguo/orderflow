import { useEffect, useRef, useState } from "react";
import { CheckCircle } from "@phosphor-icons/react";
import { useStore } from "../state/StoreContext";
import { Button, Field, Input, Modal } from "../ui/primitives";
import type { ProjectWithTasks, Task } from "../api";

/** 点击「完成」后弹出的续办弹窗：顺手记下一件待办，或把项目一并完成。 */
export function CompleteTaskDialog({
  task,
  project,
  onClose,
}: {
  task: Task | null;
  project: ProjectWithTasks | null;
  onClose: () => void;
}) {
  const { toggleTask, addTask, setProjectStatus, toast } = useStore();
  const [nextTitle, setNextTitle] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (task) {
      setNextTitle("");
      inputRef.current?.focus();
    }
  }, [task]);

  if (!task || !project) return null;

  const submit = async () => {
    const title = nextTitle.trim();
    if (title) {
      try {
        await addTask(project.id, title);
      } catch (err) {
        toast(String((err as Error).message), "error");
        return;
      }
    }
    await toggleTask(task);
    toast(title ? "已记录，并创建了下一件待办" : "已完成");
    onClose();
  };

  return (
    <Modal open title={`「${task.title}」已完成`} onClose={onClose}>
      <div className="complete-body">
        <p className="dialog-lead">
          所属项目 <strong>{project.name}</strong> 还有 {project.tasks.filter((t) => !t.done).length}{" "}
          件未办。顺手记下下一步，避免漏催：
        </p>
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Field label="下一件待办（可留空）">
            <Input
              ref={inputRef}
              value={nextTitle}
              placeholder={`如：再次跟进 ${project.name}`}
              onChange={(e) => setNextTitle(e.target.value)}
            />
          </Field>
          <div className="form-actions form-actions-wrap">
            <div className="form-actions-side">
              <Button
                type="button"
                variant="quiet"
                onClick={async () => {
                  await setProjectStatus(project.id, "completed");
                  onClose();
                }}
              >
                <CheckCircle size={15} /> 项目一并完成
              </Button>
            </div>
            <div className="form-actions-main">
              <Button type="button" variant="quiet" onClick={onClose}>
                跳过
              </Button>
              <Button type="submit">{nextTitle.trim() ? "保存并继续" : "仅标记完成"}</Button>
            </div>
          </div>
        </form>
        <div className="dialog-foot-hint">
          <span>微信提醒为全局定时：到点自动汇总所有未完成待办，无需逐条设置。</span>
        </div>
      </div>
    </Modal>
  );
}
