// UI 基础积木（对齐 Voltip「简约中性」风格）：
// 分组列表 —— 圆角白卡片里一行行内容，组上方灰色小标题，页面左右 16dp，强调色只给可按下的东西。
import type { ReactNode } from "react";
import { StyleSheet, Text, View, Pressable } from "react-native";
import { useTheme } from "react-native-paper";

export const CARD_RADIUS = 14;
export const PAGE_MAX_WIDTH = 720;

export function useAppTheme() {
  return useTheme();
}

export function Page({ children }: { children: ReactNode }) {
  return <View style={styles.page}>{children}</View>;
}

export function TabTitle({ title, subtitle }: { title: string; subtitle?: ReactNode }) {
  return (
    <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 }}>
      <Text variant="headlineMedium" style={{ fontWeight: "700" }}>
        {title}
      </Text>
      {subtitle}
    </View>
  );
}

export function SectionTitle({ text }: { text: string }) {
  return (
    <Text
      style={[
        styles.sectionTitle,
        { color: useTheme().colors.onSurfaceVariant },
      ]}
    >
      {text}
    </Text>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: object }) {
  const theme = useAppTheme();
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: theme.colors.surface, borderColor: theme.colors.outlineVariant },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Row({
  title,
  subtitle,
  right,
  onPress,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  onPress?: () => void;
}) {
  const theme = useAppTheme();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: theme.colors.surfaceVariant }]}
    >
      <View style={styles.rowMain}>
        <Text style={{ color: theme.colors.onSurface, fontSize: 15 }}>{title}</Text>
        {subtitle ? (
          <Text style={{ color: theme.colors.onSurfaceVariant, fontSize: 12, marginTop: 2 }}>{subtitle}</Text>
        ) : null}
      </View>
      {right}
    </Pressable>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return <Text style={[styles.hint, { color: useTheme().colors.onSurfaceVariant }]}>{children}</Text>;
}

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: 16 },
  card: {
    borderRadius: CARD_RADIUS,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  sectionTitle: { fontSize: 13, fontWeight: "600", marginBottom: 6, paddingHorizontal: 4 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  rowMain: { flex: 1 },
  hint: { fontSize: 12.5, lineHeight: 18 },
});
