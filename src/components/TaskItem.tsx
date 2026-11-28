import { useState } from "react";
import { Circle, CheckCircle, Bell, Trash } from "@phosphor-icons/react";
import { useStore } from "../state/StoreContext";
import { api } from "../api";
import { Modal } from "../ui/primitives";
import type { Task } from "../api";

export function TaskItem({
  task,
  onBell,
  onComplete,
}: {
  task: Task;
  onBell?: (task: Task) => void;
  onComplete: (task: Task) => void;
}) {
  const { toggleTask, deleteTask, toast } = useStore();
  const [confirming, setConfirming] = useState(false);
  const [viewIndex, setViewIndex] = useState(-1);
  const images = task.images ?? [];

  return (
    <li className={`task ${task.done ? "task-done" : ""}`}>
      <button
        className="task-check"
        aria-label={task.done ? "标记为未完成" : "标记为已完成"}
        title={task.done ? "点击撤销完成" : "点击完成"}
        onClick={async () => {
          if (task.done) {
            await toggleTask(task);
          } else {
            onComplete(task);
          }
        }}
      >
        {task.done ? (
          <CheckCircle size={21} weight="fill" className="check-done" />
        ) : (
          <Circle size={21} className="check-open" />
        )}
      </button>

      <div className="task-main">
        <span className="task-title">{task.title}</span>
        {images.length > 0 && (
          <div className="task-thumbs">
            {images.map((name, i) => (
              <button
                type="button"
                key={name}
                className="task-thumb"
                onClick={() => setViewIndex(i)}
                title={`图片 ${i + 1}/${images.length}，点击查看`}
              >
                <img src={api.imageUrl(name)} alt={`${task.title} 图片${i + 1}`} loading="lazy" />
              </button>
            ))}
          </div>
        )}
      </div>

      {viewIndex >= 0 && (
        <Modal open title={`${task.title}（${viewIndex + 1}/${images.length}）`} onClose={() => setViewIndex(-1)}>
          <div className="lightbox">
            <img
              className="task-image-full"
              src={api.imageUrl(images[viewIndex])}
              alt={`${task.title} 图片${viewIndex + 1}`}
            />
            {images.length > 1 && (
              <div className="lightbox-nav">
                <button
                  type="button"
                  className="mini-btn"
                  disabled={viewIndex === 0}
                  onClick={() => setViewIndex((i) => Math.max(0, i - 1))}
                >
                  上一张
                </button>
                <span className="lightbox-pos">
                  {viewIndex + 1} / {images.length}
                </span>
                <button
                  type="button"
                  className="mini-btn"
                  disabled={viewIndex === images.length - 1}
                  onClick={() => setViewIndex((i) => Math.min(images.length - 1, i + 1))}
                >
                  下一张
                </button>
              </div>
            )}
          </div>
        </Modal>
      )}

      {confirming ? (
        <span className="task-confirm">
          删除？
          <button
            className="mini-btn mini-danger"
            onClick={async () => {
              await deleteTask(task.id);
              toast("待办已删除");
            }}
          >
            删除
          </button>
          <button className="mini-btn" onClick={() => setConfirming(false)}>
            取消
          </button>
        </span>
      ) : (
        <span className="task-actions">
          {onBell && (
            <button className="icon-btn" title="设置提醒" aria-label="设置提醒" onClick={() => onBell(task)}>
              <Bell size={16} />
            </button>
          )}
          <button
            className="icon-btn"
            title="删除"
            aria-label="删除"
            onClick={() => setConfirming(true)}
          >
            <Trash size={16} />
          </button>
        </span>
      )}
    </li>
  );
}
