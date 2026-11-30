import { useCallback, useFocusEffect, useState } from "react";
import { Text, View } from "react-native";
import { Button, Card, Text as PaperText } from "react-native-paper";
import { Ionicons } from "@expo/vector-icons";

import { api, type Project, type Task } from "../backend/api";
import { Card as UiCard, Hint, Page, SectionTitle, TabTitle } from "../ui/kit";

interface ProjectTasks {
  project: Project;
  undone: Task[];
  done: Task[];
}

export function Todos() {
  const [groups, setGroups] = useState<ProjectTasks[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [doneOpen, setDoneOpen] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const projects = await api.openProjects();
      const out: ProjectTasks[] = [];
      for (const p of projects) {
        const [undone, done] = await Promise.all([api.undoneTasks(p.id), api.doneTasks(p.id)]);
        out.push({ project: p, undone, done });
      }
      setGroups(out);
    } catch (err) {
      setError(String((err as Error).message));
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const complete = async (id: string) => {
    await api.completeTask(id);
    await load();
  };

  return (
    <Page>
      <TabTitle title="待办" subtitle="所有进行中的项目与未完成事项" />
      {loading ? (
        <Hint>加载中…</Hint>
      ) : error ? (
        <Hint>{error}</Hint>
      ) : groups.length === 0 ? (
        <Hint>还没有进行中的项目：请在服务端（或电脑端）新建项目。</Hint>
      ) : (
        <View style={{ gap: 14, paddingBottom: 90 }}>
          {groups.map(({ project, undone, done }) => (
            <View key={project.id}>
              <SectionTitle text={project.name} />
              <UiCard>
                {undone.length === 0 ? (
                  <Text style={{ padding: 14, color: "#8a8f85", fontSize: 13 }}>
                    没有未完成的待办，全部处理完啦。
                  </Text>
                ) : (
                  undone.map((t) => (
                    <View
                      key={t.id}
                      style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 8 }}
                    >
                      <Button
                        compact
                        mode="contained-tonal"
                        onPress={() => void complete(t.id)}
                      >
                        完成
                      </Button>
                      <Text style={{ flex: 1, fontSize: 14.5, color: "#20241f" }}>{t.title}</Text>
                    </View>
                  ))
                )}
              </UiCard>
              {done.length > 0 && (
                <View style={{ marginTop: 4 }}>
                  <Text
                    onPress={() => setDoneOpen((d) => ({ ...d, [project.id]: !d[project.id] }))}
                    style={{ color: "#8a8f85", fontSize: 12.5, paddingHorizontal: 4, paddingVertical: 6 }}
                  >
                    {doneOpen[project.id] ? "▾" : "▸"} 已完成（{done.length}）
                  </Text>
                  {doneOpen[project.id] &&
                    done.map((t) => (
                      <View
                        key={t.id}
                        style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 6 }}
                      >
                        <Button compact mode="outlined" onPress={() => void api.reopenTask(t.id).then(load)}>
                          重开
                        </Button>
                        <Text style={{ flex: 1, fontSize: 13.5, color: "#8a8f85" }}>{t.title}</Text>
                      </View>
                    ))}
                </View>
              )}
            </View>
          ))}
          <PaperText style={{ alignSelf: "center", color: "#8a8f85", fontSize: 12 }}>
            <Ionicons name="refresh" size={12} /> 下拉到顶部点「刷新」获取最新数据
          </PaperText>
        </View>
      )}
    </Page>
  );
}
