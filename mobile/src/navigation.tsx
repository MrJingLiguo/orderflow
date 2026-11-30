// 屏幕与导航结构（对齐 Voltip：底部三个标签 —— 待办 / 记录 / 设置，
// 胶囊形浮动 dock；其余页面压在栈上，系统返回手势逐级弹出）。
import { Ionicons } from "@expo/vector-icons";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { View, Text, Pressable } from "react-native";
import { useTheme } from "react-native-paper";

import { History } from "./screens/History";
import { Login } from "./screens/Login";
import { Settings } from "./screens/Settings";
import { Todos } from "./screens/Todos";

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

const DOCK_HEIGHT = 60;
const DOCK_MAX_WIDTH = 480;

/** 浮动胶囊形标签 dock（Penpot「澄空」板 03 同款交互）。 */
function TabDock({ state, descriptors, navigation }: any) {
  const theme = useTheme();
  return (
    <View
      pointerEvents="box-none"
      style={{ position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center" }}
    >
      <View
        accessibilityRole="tablist"
        style={{
          width: "100%",
          maxWidth: DOCK_MAX_WIDTH,
          height: DOCK_HEIGHT,
          marginBottom: 20,
          borderRadius: DOCK_HEIGHT / 2,
          borderWidth: 1,
          borderColor: theme.colors.outlineVariant,
          backgroundColor: theme.colors.surface,
          flexDirection: "row",
          alignItems: "center",
          overflow: "hidden",
        }}
      >
        {state.routes.map((route: any, index: number) => {
          const focused = state.index === index;
          const label = route.name;
          const icon = focused
            ? { todos: "list", history: "time", settings: "settings" }[label.toLowerCase()] ?? "list"
            : { todos: "list-outline", history: "time-outline", settings: "settings-outline" }[label.toLowerCase()] ?? "list";
          const color = focused ? theme.colors.primary : theme.colors.onSurfaceVariant;
          return (
            <View key={route.key} style={{ flex: 1, alignItems: "center" }}>
              <PressableTab
                focused={focused}
                label={label}
                icon={icon}
                color={color}
                primaryContainer={theme.colors.primaryContainer}
                onPress={() => navigation.navigate(route.name)}
              />
            </View>
          );
        })}
      </View>
    </View>
  );
}

function PressableTab({
  focused,
  label,
  icon,
  color,
  primaryContainer,
  onPress,
}: {
  focused: boolean;
  label: string;
  icon: string;
  color: string;
  primaryContainer: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={{
        width: 78,
        height: 48,
        borderRadius: 24,
        justifyContent: "center",
        alignItems: "center",
        backgroundColor: focused ? primaryContainer : "transparent",
      }}
    >
      <Ionicons name={icon as never} size={16} color={color} />
      <Text style={{ color, fontSize: 13, fontWeight: focused ? "600" : "400" }}>{label}</Text>
    </Pressable>
  );
}

function Tabs() {
  return (
    <Tab.Navigator
      backBehavior="firstRoute"
      screenOptions={{ headerShown: false, tabBar: (props: any) => <TabDock {...props} /> }}
    >
      <Tab.Screen name="待办" component={Todos} />
      <Tab.Screen name="记录" component={History} />
      <Tab.Screen name="设置" component={Settings} />
    </Tab.Navigator>
  );
}

export function RootNavigator({ initial = "Tabs" }: { initial?: "Tabs" | "Login" }) {
  return (
    <Stack.Navigator initialRouteName={initial} screenOptions={{ headerShown: false }}>
      <Stack.Screen name="Tabs" component={Tabs} />
      <Stack.Screen name="Login" component={Login} />
    </Stack.Navigator>
  );
}
