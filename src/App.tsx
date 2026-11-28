import { useMemo, useState } from "react";
import { Archive, Gear, Plus, Pencil, CaretDown } from "@phosphor-icons/react";
import { StoreProvider, useStore } from "./state/StoreContext";
import { Button, EmptyState } from "./ui/primitives";
import { ProjectDialog } from "./components/ProjectDialog";
import { EditProjectDialog } from "./components/EditProjectDialog";
import { AddTaskDialog } from "./components/AddTaskDialog";
import { CompleteTaskDialog } from "./components/TaskDialogs";
import { SettingsDialog } from "./components/SettingsDialog";
import { TaskItem } from "./components/TaskItem";
import type { ProjectStatus, ProjectWithTasks, Task } from "./api";

/** 桌面小窗模式：置顶迷你清单 + 快速添加待办。 */
function DesktopMini() {
  const { projects, toggleTask, addTask, toast } = useStore();
  const [title, setTitle] = useState("");
  const [projectId, setProjectId] = useState("");
  const openProjects = projects.filter((p) => p.status === "open");
  const open = openProjects
    .flatMap((p) => p.tasks.filter((t) => !t.done).map((t) => ({ p, t })));

  const quickAdd = async () => {
    const t = title.trim();
    if (!t) return;
    if (!projectId) {
      toast("请先选择项目", "error");
      return;
    }
    try {
      await addTask(projectId, t);
      setTitle("");
      toast("已添加待办");
    } catch (err) {
      toast(String((err as Error).message), "error");
    }
  };

  const openFull = () => {
    const api = (window as unknown as { orderflow?: { openFull?: () => void } }).orderflow;
    if (api?.openFull) {
      api.openFull();
    } else {
      // Tauri 版：同一窗口直接导航到完整看板；托盘“重新加载小窗”可切回
      window.location.href = "/";
    }
  };

  return (
    <div className="mini">
      <div className="mini-head">
        <span>待催办</span>
        <button className="mini-exit" onClick={openFull} title="打开完整界面（管理项目/设置提醒）">
          完整版
        </button>
      </div>

      <div className="mini-add">
        <select
          className="mini-select"
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          aria-label="所属项目"
        >
          <option value="">选择项目…</option>
          {openProjects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
          {openProjects.length === 0 && <option value="">（先在完整版新建项目）</option>}
        </select>
        <div className="mini-add-row">
          <input
            className="mini-input"
            value={title}
            placeholder="要做什么？回车即添加"
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void quickAdd();
            }}
          />
          <button className="mini-add-btn" onClick={() => void quickAdd()} disabled={!title.trim()}>
            添加
          </button>
        </div>
      </div>

      {open.length === 0 ? (
        <p className="mini-empty">全部处理完，干得漂亮。</p>
      ) : (
        <ul className="mini-list">
          {open.slice(0, 20).map(({ p, t }) => (
            <li key={t.id}>
              <button
                className="mini-item"
                onClick={() => void toggleTask(t)}
                title={`${p.name} · ${t.title}（点击完成）`}
              >
                <span className="mini-project">{p.name}</span>
                <span className="mini-title">{t.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Board() {
  const { projects, setProjectStatus, toasts, loading, settings } = useStore();
  const [filter, setFilter] = useState<ProjectStatus | "all">("all");
  const [projectDialog, setProjectDialog] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [completeTarget, setCompleteTarget] = useState<{ task: Task; project: ProjectWithTasks } | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [doneOpen, setDoneOpen] = useState<Record<string, boolean>>({});
  const [editTarget, setEditTarget] = useState<ProjectWithTasks | null>(null);

  const visible = useMemo(
    () => projects.filter((p) => filter === "all" || p.status === filter),
    [projects, filter]
  );

  const stats = useMemo(() => {
    const open = projects.filter((p) => p.status === "open");
    const undone = open.reduce((n, p) => n + p.tasks.filter((t) => !t.done).length, 0);
    return { openCount: open.length, undone };
  }, [projects]);

  return (
    <div className="board">
      <header className="board-head">
        <div className="board-head-main">
          <h1>订单跟进清单</h1>
          <p className="board-sub">
            {stats.openCount} 个进行中项目 · {stats.undone} 件待办待处理
          </p>
        </div>
        <div className="board-head-actions">
          <button className="icon-btn" title="机器人设置" onClick={() => setSettingsOpen(true)}>
            <Gear size={18} />
          </button>
          <Button onClick={() => setProjectDialog(true)}>
            <Plus size={15} weight="bold" /> 新建项目
          </Button>
        </div>
      </header>

      {settings.reminderTimes.length === 0 && (
        <button className="banner" onClick={() => setSettingsOpen(true)}>
          还没设置提醒时间，到点不会发微信提醒。点击设置 →
        </button>
      )}
      {settings.reminderTimes.length > 0 && (
        <p className="digest-line">
          每天 {settings.reminderTimes.join("、")} 自动把所有未完成待办发到微信
          {settings.emailEnabled ? "，并抄送 QQ 邮箱备份" : ""}
        </p>
      )}

      <nav className="filters" aria-label="筛选">
        <div className="filters-left">
          {(
            [
              ["all", "全部"],
              ["open", "进行中"],
              ["completed", "已完成"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`chip ${filter === key ? "chip-active" : ""}`}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="fab-add"
          title="添加待办"
          aria-label="添加待办"
          onClick={() => setAddOpen(true)}
        >
          <Plus size={17} weight="bold" />
        </button>
      </nav>

      {loading ? (
        <div className="skeletons" aria-busy>
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton-card" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <EmptyState
          title={filter === "completed" ? "还没有已完成的项目" : "从一个项目开始"}
          hint={filter === "completed" ? "完成后项目会出现在这里。" : "点右上角「新建项目」，再在下面快速添加待办。"}
        />
      ) : (
        <div className="projects">
          {visible.map((p) => {
            const undone = p.tasks.filter((t) => !t.done);
            const done = p.tasks.filter((t) => t.done);
            const doneShown = doneOpen[p.id] ?? false;
            return (
              <section key={p.id} className={`project-card ${p.status === "completed" ? "project-done" : ""}`}>
                <header className="project-head">
                  <button
                    className="project-toggle"
                    onClick={() => setCollapsed((c) => ({ ...c, [p.id]: !c[p.id] }))}
                    aria-expanded={!collapsed[p.id]}
                  >
                    <span className={`project-dot ${p.status === "completed" ? "dot-done" : "dot-open"}`} />
                    <h2>{p.name}</h2>
                    <span className="project-count">
                      {p.status === "completed" ? "已完成" : `${undone.length} 待办`}
                    </span>
                  </button>
                  <div className="project-actions">
                    <button
                      className="icon-btn"
                      title="编辑项目（名称/介绍）"
                      aria-label="编辑项目"
                      onClick={() => setEditTarget(p)}
                    >
                      <Pencil size={15} />
                    </button>
                    {p.status === "open" && undone.length === 0 && p.tasks.length > 0 && (
                      <button
                        className="mini-btn"
                        onClick={() => void setProjectStatus(p.id, "completed")}
                        title="全部待办都完成了，标记项目完成"
                      >
                        <Archive size={13} /> 完成项目
                      </button>
                    )}
                    {p.status === "completed" && (
                      <button className="mini-btn" onClick={() => void setProjectStatus(p.id, "open")}>
                        重开
                      </button>
                    )}
                  </div>
                </header>
                {p.description && <p className="project-desc">{p.description}</p>}
                {!collapsed[p.id] && (
                  <>
                    <ul className="task-list">
                      {undone.length === 0 ? (
                        <li className="task-empty">
                          {p.tasks.length === 0 ? "还没有待办，点筛选行右侧的 + 添加。" : "没有未完成的待办。"}
                        </li>
                      ) : (
                        undone.map((t) => (
                          <TaskItem
                            key={t.id}
                            task={t}
                            onComplete={(task) => setCompleteTarget({ task, project: p })}
                          />
                        ))
                      )}
                    </ul>
                    {done.length > 0 && (
                      <div className="done-section">
                        <button
                          type="button"
                          className="done-toggle"
                          onClick={() => setDoneOpen((d) => ({ ...d, [p.id]: !d[p.id] }))}
                          aria-expanded={doneShown}
                        >
                          <CaretDown
                            size={12}
                            weight="bold"
                            style={{ transform: doneShown ? "rotate(180deg)" : "none", transition: "transform 0.15s" }}
                          />
                          已完成（{done.length}）
                        </button>
                        {doneShown && (
                          <ul className="task-list task-list-done">
                            {done.map((t) => (
                              <TaskItem
                                key={t.id}
                                task={t}
                                onComplete={(task) => setCompleteTarget({ task, project: p })}
                              />
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </>
                )}
              </section>
            );
          })}
        </div>
      )}

      <ProjectDialog open={projectDialog} onClose={() => setProjectDialog(false)} />
      <AddTaskDialog open={addOpen} onClose={() => setAddOpen(false)} />
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <EditProjectDialog project={editTarget} onClose={() => setEditTarget(null)} />
      <CompleteTaskDialog
        task={completeTarget?.task ?? null}
        project={completeTarget?.project ?? null}
        onClose={() => setCompleteTarget(null)}
      />

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.tone}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function App() {
  return (
    <StoreProvider>
      <Board />
    </StoreProvider>
  );
}

export { DesktopMini };
