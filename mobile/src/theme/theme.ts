// 主题：Material Design 3 风格，琥珀色种子（对齐 Web 端），支持系统明暗。
import { MD3DarkTheme, MD3LightTheme, configureFonts } from "react-native-paper";

export const SEED = "#b97e10";

const base = {
  roundness: 12,
  fonts: configureFonts({ isV3: true }),
};

export const lightTheme = {
  ...MD3LightTheme,
  ...base,
  colors: {
    ...MD3LightTheme.colors,
    primary: "#b97e10",
    onPrimary: "#ffffff",
    primaryContainer: "#f5e8cf",
    onPrimaryContainer: "#8a5c04",
    secondary: "#565b53",
    background: "#f2f3ee",
    onBackground: "#20241f",
    surface: "#fbfbf8",
    onSurface: "#20241f",
    surfaceVariant: "#eef0e9",
    onSurfaceVariant: "#565b53",
    outline: "#c9ccc2",
    outlineVariant: "#e0e2da",
    error: "#a33a2c",
  },
};

export const darkTheme = {
  ...MD3DarkTheme,
  ...base,
  colors: {
    ...MD3DarkTheme.colors,
    primary: "#e9c46a",
    onPrimary: "#3d2e00",
    primaryContainer: "#5c4300",
    onPrimaryContainer: "#f5e8cf",
    secondary: "#c0c4bb",
    background: "#171a17",
    onBackground: "#e6e8e2",
    surface: "#1e211e",
    onSurface: "#e6e8e2",
    surfaceVariant: "#2a2e2a",
    onSurfaceVariant: "#b8bdb3",
    outline: "#7a7f75",
    outlineVariant: "#3a3e3a",
    error: "#ffb4a0",
  },
};
