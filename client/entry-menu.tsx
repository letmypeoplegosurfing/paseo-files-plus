import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Modal, Pressable, Text, useWindowDimensions, View } from "react-native";

const WIDTH = 220;
const MARGIN = 8;

export interface MenuItem {
  key: string;
  /** A line separates neighbouring items of different groups. */
  group: string;
  label: string;
  icon: string;
  destructive?: boolean;
  /** Set for a setting: whether it is on. */
  checked?: boolean;
  run(): void;
}

/** A context menu at `point`, or a sheet at the bottom of a phone. */
export function EntryMenu({
  theme,
  compact,
  point,
  items,
  onClose,
}: {
  theme: PluginWorkspacePanelProps["theme"];
  compact: boolean;
  point: { x: number; y: number };
  items: readonly MenuItem[];
  /** Receives the chosen item, or nothing when the menu was dismissed. */
  onClose(chosen?: MenuItem): void;
}) {
  const { colors } = theme;
  const viewport = useWindowDimensions();
  const [height, setHeight] = useState<number | null>(null);
  const position = compact
    ? { left: 0, right: 0, bottom: 0, paddingBottom: 24 }
    : {
        width: WIDTH,
        left: Math.max(MARGIN, Math.min(point.x, viewport.width - WIDTH - MARGIN)),
        top: Math.max(MARGIN, Math.min(point.y, viewport.height - (height ?? 0) - MARGIN)),
        // The height is known after the first layout; do not flash at the wrong place.
        opacity: height === null ? 0 : 1,
      };
  return (
    <Modal transparent visible animationType="none" onRequestClose={() => onClose()}>
      <Pressable
        accessible={false}
        style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
        onPress={() => onClose()}
      />
      <View
        accessibilityRole="menu"
        onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
        style={{
          position: "absolute",
          // More items than a small phone has room for scroll.
          maxHeight: viewport.height - 2 * MARGIN,
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 8,
          backgroundColor: colors.surface1,
          boxShadow: "0 4px 12px rgba(0, 0, 0, 0.25)",
          ...position,
        }}
      >
        <ScrollView
          style={{ flexGrow: 0 }}
          contentContainerStyle={{ paddingVertical: 4, gap: 2 }}
        >
          {items.map((item, index) => {
            const color = item.destructive ? colors.statusDanger : colors.foreground;
            const startsGroup = index > 0 && items[index - 1]?.group !== item.group;
            return (
              <View key={item.key}>
                {startsGroup ? (
                  <View style={{ height: 1, marginVertical: 4, backgroundColor: colors.border }} />
                ) : null}
                <Pressable
                  accessibilityRole="menuitem"
                  aria-checked={item.checked}
                  onPress={() => onClose(item)}
                  style={(state) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    minHeight: compact ? 44 : 28,
                    marginHorizontal: 4,
                    paddingHorizontal: 8,
                    borderRadius: 6,
                    backgroundColor: isActive(state) ? colors.surface2 : "transparent",
                  })}
                >
                  <Icon
                    name={item.icon}
                    size={14}
                    color={item.destructive ? colors.statusDanger : colors.foregroundMuted}
                  />
                  <Text
                    numberOfLines={1}
                    style={{ flex: 1, color, fontSize: theme.fontSize?.base ?? 14 }}
                  >
                    {item.label}
                  </Text>
                  {item.checked ? <Icon name="Check" size={14} color={colors.accent} /> : null}
                </Pressable>
              </View>
            );
          })}
        </ScrollView>
      </View>
    </Modal>
  );
}

/** `hovered` exists on web only and is missing from React Native's types. */
export function isActive(state: { pressed: boolean; hovered?: boolean }): boolean {
  return state.pressed || state.hovered === true;
}
