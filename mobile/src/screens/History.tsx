import { useCallback, useFocusEffect, useState } from "react";
import { Text, View } from "react-native";
import { Button } from "react-native-paper";

import { api } from "../backend/api";
import { Card, Hint, Page, SectionTitle, TabTitle } from "../ui/kit";

export function History() {
  const [items, setItems] = useState<{ id: string; title: string; project: string; completedAt: string | null }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const projects = await api.openProjects();
      const out: typeof items = [];
      for (const p of projects) {
        const done = await api.doneTasks(p.id);
        for (const t of done) {
          out.push({ id: t.id, title: t.title, project: p.name, completedAt: t.completedAt });
        }
      }
      setItems(out);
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

  const reopen = async (id: string) => {
    await api.reopenTask(id);
    await load();
  };

  return (
    <Page>
      <TabTitle title="记录" subtitle="已完成事项，可撤销完成让它们回到待办" />
      {loading ? (
        <Hint>加载中…</Hint>
      ) : error ? (
        <Hint>{error}</Hint>
      ) : items.length === 0 ? (
        <Hint>还没有已完成的事项。</Hint>
      ) : (
        <View style={{ gap: 10, paddingBottom: 90 }}>
          <SectionTitle text={`共 ${items.length} 条`} />
          {items.map((t) => (
            <Card key={t.id}>
              <View style={{ padding: 12, gap: 6 }}>
                <Text style={{ fontSize: 14.5, color: "#565b53" }}>{t.title}</Text>
                <Text style={{ fontSize: 11.5, color: "#8a8f85" }}>
                  {t.project} · {t.completedAt?.replace("T", " ").slice(0, 16) ?? ""}
                </Text>
                <Button compact mode="outlined" onPress={() => void reopen(t.id)}>
                  撤销完成
                </Button>
              </View>
            </Card>
          ))}
        </View>
      )}
    </Page>
  );
}
