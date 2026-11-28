import { useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  Bell,
  CheckCircle,
  Gear,
  PaperPlaneTilt,
  Plugs,
  Plus,
  QrCode,
  Trash,
  Key,
} from "@phosphor-icons/react";
import { api } from "../api";
import type { AppSettings, Channel } from "../api";
import { useStore } from "../state/StoreContext";
import { Button, Field, Input, Modal } from "../ui/primitives";
import { TIME_PRESETS } from "../lib/time";

type SectionId = "digest" | "channels" | "email" | "password" | "backup";

/** 时间选择：预设 + 自定义都渲染成统一的 chip，加号唤起原生时间选择器。 */
function TimeEditor({
  value,
  onChange,
  customLib,
  setCustomLib,
  presets = TIME_PRESETS,
}: {
  value: string;
  onChange: (v: string) => void;
  customLib: string[];
  setCustomLib: (updater: (prev: string[]) => string[]) => void;
  presets?: string[];
}) {
  const selected = useMemo(() => value.split(/\s+/).filter(Boolean).sort(), [value]);
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState("12:00");

  const all = [...new Set([...presets, ...customLib])].sort();

  const toggle = (t: string) => {
    const next = selected.includes(t) ? selected.filter((x) => x !== t) : [...selected, t];
    onChange(next.sort().join(" "));
  };

  const addCustom = (t: string) => {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) return;
    setCustomLib((lib) => (lib.includes(t) ? lib : [...lib, t]));
    onChange([...new Set([...selected, t])].sort().join(" "));
  };

  return (
    <div className="time-row">
      {all.map((t) => (
        <button type="button" key={t} className={`chip ${selected.includes(t) ? "chip-active" : ""}`} onClick={() => toggle(t)}>
          {t}
        </button>
      ))}
      {picking ? (
        <span className="time-pick">
          <input
            type="time"
            className="time-pick-input"
            value={draft}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
          />
          <button
            type="button"
            className="chip chip-active"
            onClick={() => {
              addCustom(draft);
              setPicking(false);
            }}
          >
            确认
          </button>
          <button type="button" className="chip" onClick={() => setPicking(false)}>
            取消
          </button>
        </span>
      ) : (
        <button type="button" className="chip chip-add" title="添加自定义时间" onClick={() => setPicking(true)}>
          <Plus size={13} weight="bold" /> 自定义
        </button>
      )}
    </div>
  );
}

/** 微信渠道区块：ClawBot 扫码登录 / Webhook，支持多账号。 */
function ChannelsSection({ channels, reload }: { channels: Channel[]; reload: () => Promise<void> }) {
  const { toast } = useStore();
  const [login, setLogin] = useState<{ channelId: string; imgBase64: string; status: string } | null>(null);
  const pollRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    },
    []
  );

  const startLogin = async (channel: Channel) => {
    try {
      const res = await api.startChannelLogin(channel.id);
      setLogin({ channelId: channel.id, imgBase64: res.imgBase64, status: res.status });
      toast("二维码已生成，请用要绑定的微信扫码");
      if (pollRef.current) window.clearInterval(pollRef.current);
      pollRef.current = window.setInterval(async () => {
        try {
          const st = await api.channelLoginStatus(channel.id);
          if (st.status === "confirmed") {
            window.clearInterval(pollRef.current!);
            pollRef.current = null;
            setLogin(null);
            await reload();
            toast("微信账号已连接");
          } else if (st.status === "expired" || st.status === "canceled") {
            window.clearInterval(pollRef.current!);
            pollRef.current = null;
            setLogin(null);
            toast("二维码已过期，请重新扫码", "error");
          }
        } catch {
          // 网络抖动时继续轮询
        }
      }, 2500);
    } catch (err) {
      toast(String((err as Error).message), "error");
    }
  };

  const reloadChannels = async () => {
    await reload();
    return api.listChannels();
  };

  return (
    <section className="settings-section">
      <h3 className="section-title">微信账号（ClawBot · 可连接多个）</h3>
      <ul className="channel-list">
        {channels.map((c) => (
          <li key={c.id} className="channel-item">
            <span className={`channel-dot ${c.botToken ? "dot-open" : ""}`} />
            <div className="channel-main">
              <span>{c.name}</span>
              <span className="channel-meta">
                {c.type === "webhook"
                  ? "Webhook 机器人"
                  : c.botToken
                    ? `已连接 · ${Object.keys(c.users).length} 个联系人`
                    : "未登录"}
              </span>
            </div>
            <div className="channel-actions">
              {c.type === "clawbot" && (
                <button
                  type="button"
                  className="mini-btn"
                  onClick={async () => {
                    await api.updateChannel(c.id, { enabled: !c.enabled });
                    await reload();
                  }}
                >
                  {c.enabled ? "停用" : "启用"}
                </button>
              )}
              {c.type === "webhook" && (
                <button
                  type="button"
                  className="mini-btn"
                  onClick={async () => {
                    const url = window.prompt("Webhook 地址（WxPusher / 企业微信）", c.webhookUrl);
                    if (url === null) return;
                    await api.updateChannel(c.id, { webhookUrl: url.trim() });
                    await reload();
                  }}
                >
                  设置地址
                </button>
              )}
              <button
                type="button"
                className="mini-btn"
                onClick={async () => {
                  const r = await api.testChannel(c.id);
                  toast(r.ok ? "测试消息已发送" : `失败：${r.detail}`, r.ok ? "ok" : "error");
                }}
              >
                <PaperPlaneTilt size={12} /> 测试
              </button>
              {c.type === "clawbot" && c.botToken && (
                <button type="button" className="mini-btn" onClick={() => void startLogin(c)}>
                  <QrCode size={12} /> 重新扫码
                </button>
              )}
              <button
                type="button"
                className="icon-btn"
                aria-label="删除渠道"
                onClick={async () => {
                  if (!window.confirm(`删除「${c.name}」？`)) return;
                  await api.deleteChannel(c.id);
                  await reload();
                }}
              >
                <Trash size={15} />
              </button>
            </div>
          </li>
        ))}
        {channels.length === 0 && <li className="task-empty">还没有微信账号，添加一个并扫码连接。</li>}
      </ul>
      <div className="quick-add-inline">
        <Button
          type="button"
          variant="quiet"
          onClick={async () => {
            await api.createChannel({ type: "clawbot", name: `微信账号 ${channels.length + 1}` });
            const list = await reloadChannels();
            await startLogin(list[list.length - 1]);
          }}
        >
          <Plus size={14} /> 添加微信账号（扫码）
        </Button>
        <Button
          type="button"
          variant="quiet"
          onClick={async () => {
            await api.createChannel({ type: "webhook", name: `Webhook ${channels.length + 1}` });
            await reload();
          }}
        >
          <Plugs size={14} /> 添加 Webhook 机器人
        </Button>
      </div>

      <Modal open={!!login} title="微信扫码连接" onClose={() => setLogin(null)}>
        <div className="qr-body">
          {login?.imgBase64 ? (
            <img className="qr-img" src={login.imgBase64} alt="微信登录二维码" />
          ) : (
            <p className="dialog-lead">二维码生成失败：请检查服务端日志（/api/events 里有 iLink 返回的字段信息）。</p>
          )}
          <p className="dialog-lead">打开微信扫码确认后，页面会自动保存连接并开始接收联系人。</p>
          <p className="dialog-lead">连接成功后，先在微信里给这个机器人随便发一条消息，提醒才能发给你。</p>
        </div>
      </Modal>
    </section>
  );
}

export function SettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { toast } = useStore();
  const [channels, setChannels] = useState<Channel[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [timesRaw, setTimesRaw] = useState("");
  const [timesError, setTimesError] = useState("");
  const [emailTimesRaw, setEmailTimesRaw] = useState("");
  const [busy, setBusy] = useState(false);
  const [section, setSection] = useState<SectionId>("digest");
  const [customLib, setCustomLib] = useState<string[]>([]);
  const [pwOld, setPwOld] = useState("");
  const [pwNew, setPwNew] = useState("");
  const [pwNew2, setPwNew2] = useState("");
  const restoreRef = useRef<HTMLInputElement>(null);

  const reload = async () => {
    const [chs, cfg] = await Promise.all([api.listChannels(), api.getSettings()]);
    setChannels(chs);
    setSettings(cfg);
  };

  useEffect(() => {
    if (open) reload().catch((err) => toast(String(err.message), "error"));
  }, [open, toast]);

  useEffect(() => {
    if (settings) {
      setTimesRaw(settings.reminderTimes.join(" "));
      setEmailTimesRaw(settings.emailTimes.join(" "));
      setCustomLib((prev) => [
        ...new Set([...prev, ...settings.reminderTimes.filter((t) => !TIME_PRESETS.includes(t))]),
      ]);
    }
  }, [settings]);

  const normalizeToken = (tok: string): string => {
    const m = tok.trim().replace(/：/g, ":");
    if (/^\d{1,2}:\d{2}$/.test(m)) {
      const [h, mm] = m.split(":");
      return `${h.padStart(2, "0")}:${mm}`;
    }
    const d = m.replace(/\D/g, "");
    if (d.length === 3) return `0${d[0]}:${d.slice(1)}`;
    if (d.length === 4) return `${d.slice(0, 2)}:${d.slice(2)}`;
    return tok.trim();
  };

  const commitTimes = (raw: string): string[] | null => {
    const times = [...new Set(raw.split(/[,，、\s]+/).map((s) => normalizeToken(s)).filter(Boolean))];
    const bad = times.find((t) => {
      if (!/^\d{2}:\d{2}$/.test(t)) return true;
      return Number(t.slice(0, 2)) > 23 || Number(t.slice(3)) > 59;
    });
    if (bad) {
      setTimesError(`时间格式不对：${bad}，支持 09:30、9:30、0930 这几种写法`);
      return null;
    }
    setTimesError("");
    return times.sort();
  };

  const saveTimes = async (): Promise<boolean> => {
    if (!settings) return false;
    const times = commitTimes(timesRaw);
    if (!times) return false;
    setBusy(true);
    try {
      await api.updateSettings({ reminderTimes: times });
      await reload();
      return true;
    } catch (err) {
      toast(String((err as Error).message), "error");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveEmail = async (): Promise<boolean> => {
    if (!settings) return false;
    const emailTimes = commitTimes(emailTimesRaw) ?? [];
    setBusy(true);
    try {
      await api.updateSettings({
        emailTimes,
        emailEnabled: settings.emailEnabled,
      });
      await reload();
      toast("邮箱备份设置已保存");
      return true;
    } catch (err) {
      toast(String((err as Error).message), "error");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const navBtn = (id: SectionId, label: string, icon: React.ReactNode) => (
    <button
      type="button"
      key={id}
      className={`settings-nav-btn ${section === id ? "settings-nav-active" : ""}`}
      onClick={() => setSection(id)}
    >
      {icon} {label}
    </button>
  );

  return (
    <Modal open={open} title="设置" onClose={onClose} wide>
      <div className="settings-layout">
        <aside className="settings-nav">
          {navBtn("digest", "定时发送", <Bell size={15} />)}
          {navBtn("channels", "微信绑定", <Plugs size={15} />)}
          {navBtn("email", "邮箱备份", <PaperPlaneTilt size={15} />)}
          {navBtn("password", "密码重置", <Key size={15} />)}
          {navBtn("backup", "备份与恢复", <Archive size={15} />)}
        </aside>
        <div className="settings-body">
          {section === "digest" && settings && (
            <section className="settings-section">
              <h3 className="section-title">每天定时提醒（汇总所有未完成待办）</h3>
              <Field label="提醒时间（可多选，到点把所有待办一次性发到所有微信账号）" error={timesError}>
                <TimeEditor
                  value={timesRaw}
                  onChange={(v) => {
                    setTimesRaw(v);
                    setTimesError("");
                  }}
                  customLib={customLib}
                  setCustomLib={setCustomLib}
                />
              </Field>
              <p className="dialog-lead">
                不用每条待办单独设置：每天这些时间点，所有未完成的待办会汇总成一条消息发出。
              </p>
              <div className="form-actions" style={{ justifyContent: "flex-start" }}>
                <Button type="button" disabled={busy} onClick={() => void saveTimes()}>
                  <Gear size={15} /> 保存提醒时间
                </Button>
                <Button
                  type="button"
                  variant="quiet"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const r = await api.testNotify({ email: false });
                      toast(
                        r.ok ? `已发送到微信，请查看手机；${r.detail}` : `未发送：${r.detail}`,
                        r.ok ? "ok" : "error"
                      );
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <PaperPlaneTilt size={15} /> 立即发送一次汇总
                </Button>
              </div>
            </section>
          )}

          {section === "channels" && (
            <ChannelsSection channels={channels} reload={reload} />
          )}

          {section === "email" && settings && (
            <section className="settings-section">
              <h3 className="section-title">邮件备份（QQ 邮箱）</h3>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={settings.emailEnabled}
                  onChange={async (e) => {
                    const on = e.target.checked;
                    setSettings({ ...settings, emailEnabled: on });
                    await saveSettingsQuiet({ emailEnabled: on });
                  }}
                />
                每天定时把所有待办备份发送到 QQ 邮箱
              </label>
              <Field
                label="备份发送时间（可留空，跟随提醒时间）"
                hint={settings.emailConfigured ? "已检测到 config/email.json 配置" : "尚未配置 config/email.json"}
              >
                <TimeEditor
              value={emailTimesRaw}
              onChange={setEmailTimesRaw}
              customLib={customLib}
              setCustomLib={setCustomLib}
            />
              </Field>
              <p className="dialog-lead">
                邮件正文是所有未完成待办清单，附件是完整数据备份（含图片，可在「备份与恢复」导入）。
                QQ 邮箱账号和授权码放在服务端 <code>config/email.json</code> 文件里。
              </p>
              <div className="form-actions" style={{ justifyContent: "flex-start" }}>
                <Button type="button" disabled={busy} onClick={() => void saveEmail()}>
                  <Gear size={15} /> 保存邮箱备份设置
                </Button>
              </div>
            </section>
          )}

          {section === "password" && (
            <section className="settings-section">
              <h3 className="section-title">修改访问密码</h3>
              <div className="form" style={{ gap: 8 }}>
                <Input type="password" placeholder="当前密码" autoComplete="current-password" value={pwOld} onChange={(e) => setPwOld(e.target.value)} />
                <Input type="password" placeholder="新密码（至少 6 位）" autoComplete="new-password" value={pwNew} onChange={(e) => setPwNew(e.target.value)} />
                <Input type="password" placeholder="确认新密码" autoComplete="new-password" value={pwNew2} onChange={(e) => setPwNew2(e.target.value)} />
                <div className="form-actions" style={{ justifyContent: "flex-start" }}>
                  <Button
                    type="button"
                    variant="quiet"
                    disabled={busy || !pwOld || !pwNew}
                    onClick={async () => {
                      if (pwNew !== pwNew2) {
                        toast("两次输入的新密码不一致", "error");
                        return;
                      }
                      setBusy(true);
                      try {
                        const r = await api.changePassword({ oldPassword: pwOld, newPassword: pwNew });
                        toast(r.message || "密码已修改");
                        setPwOld("");
                        setPwNew("");
                        setPwNew2("");
                        setTimeout(() => (location.href = "/login.html"), 1200);
                      } catch (err) {
                        toast(String((err as Error).message), "error");
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <CheckCircle size={15} /> 修改密码
                  </Button>
                </div>
              </div>
              <p className="dialog-lead">修改成功后所有已登录设备都会退出，需要用新密码重新登录。</p>
            </section>
          )}

          {section === "backup" && (
            <section className="settings-section">
              <h3 className="section-title">备份与恢复</h3>
              <div className="quick-add-inline">
                <a className="btn-ghost" href={api.backupUrl} download>
                  <Archive size={14} /> 导出备份文件
                </a>
                <Button type="button" variant="quiet" onClick={() => restoreRef.current?.click()}>
                  <CheckCircle size={14} /> 从备份文件恢复
                </Button>
                <input
                  ref={restoreRef}
                  type="file"
                  accept="application/json,.json"
                  hidden
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (!window.confirm("恢复会覆盖当前所有数据，确定继续？")) return;
                    try {
                      const r = await api.restoreBackup(file);
                      toast(`已恢复：${r.projects} 个项目、${r.tasks} 条待办、${r.images ?? 0} 张图片`);
                      await reload();
                    } catch (err) {
                      toast(String((err as Error).message), "error");
                    } finally {
                      e.target.value = "";
                    }
                  }}
                />
              </div>
              <p className="dialog-lead">备份包含全部项目、待办、图片、微信账号与设置；恢复后立即生效。</p>
            </section>
          )}
        </div>
      </div>

      <div className="settings-foot" style={{ marginTop: 14 }}>
        <button className="icon-btn" title="关闭" onClick={onClose} style={{ width: "100%" }}>
          关闭设置
        </button>
      </div>
    </Modal>
  );

  async function saveSettingsQuiet(patch: { emailEnabled?: boolean }) {
    try {
      const cfg = await api.updateSettings(patch);
      setSettings(cfg);
    } catch (err) {
      toast(String((err as Error).message), "error");
    }
  }
}
