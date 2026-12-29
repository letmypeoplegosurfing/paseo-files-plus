import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Image, Modal, Pressable, Text, useWindowDimensions, View } from "react-native";

const WIDTH = 220;
const MARGIN = 8;
const PADDING = 4;
/** Time to reach the submenu with the pointer, on a way that crosses other items. */
const LEAVE_MS = 250;

export interface MenuItem {
  key: string;
  /** A line separates neighbouring items of different groups. */
  group: string;
  label: string;
  icon: string;
  /** The address of a picture instead of the icon. */
  image?: string | null;
  /** Follows the label in a quiet color. */
  note?: string;
  destructive?: boolean;
  /** Only tells something. */
  disabled?: boolean;
  /** Set for a setting: whether it is on. */
  checked?: boolean;
  /** Opens beside the item, which then does nothing itself. */
  submenu?: readonly MenuItem[];
  run(): void;
}

type Theme = PluginWorkspacePanelProps["theme"];

/** A context menu at `point`, or a sheet at the bottom of a phone. */
export function EntryMenu({
  theme,
  compact,
  point,
  items,
  onClose,
}: {
  theme: Theme;
  compact: boolean;
  point: { x: number; y: number };
  items: readonly MenuItem[];
  /** Receives the chosen item, or nothing when the menu was dismissed. */
  onClose(chosen?: MenuItem): void;
}) {
  const viewport = useWindowDimensions();
  const [opened, setOpened] = useState<{ key: string; y: number } | null>(null);
  const leaving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(leaving.current), []);

  const stay = () => clearTimeout(leaving.current);
  const open = (item: MenuItem, y: number) => {
    stay();
    setOpened({ key: item.key, y });
  };
  const enter = (item: MenuItem, y: number) => {
    stay();
    if (item.submenu) open(item, y);
    else if (opened) leaving.current = setTimeout(() => setOpened(null), LEAVE_MS);
  };
  const choose = (item: MenuItem, y: number) => (item.submenu ? open(item, y) : onClose(item));

  const submenu = items.find(({ key }) => key === opened?.key)?.submenu;
  const left = Math.max(MARGIN, Math.min(point.x, viewport.width - WIDTH - MARGIN));
  const hasRoom = left + 2 * WIDTH + MARGIN <= viewport.width;
  return (
    <Modal transparent visible animationType="none" onRequestClose={() => onClose()}>
      <Pressable
        accessible={false}
        style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
        onPress={() => onClose()}
      />
      <Surface theme={theme} place={compact ? null : { left, top: point.y }}>
        <Items
          theme={theme}
          compact={compact}
          // A phone has no room for a second menu.
          items={compact && submenu ? submenu : items}
          openedKey={opened?.key}
          onEnter={compact ? undefined : enter}
          onChoose={choose}
        />
      </Surface>
      {submenu && opened && !compact ? (
        <Surface
          theme={theme}
          // Its first item is at the height of the one that opened it.
          place={{
            left: Math.max(MARGIN, hasRoom ? left + WIDTH - 2 : left - WIDTH + 2),
            top: opened.y - PADDING - 1,
          }}
        >
          <Items theme={theme} compact={false} items={submenu} onEnter={stay} onChoose={choose} />
        </Surface>
      ) : null}
    </Modal>
  );
}

function Surface({
  theme: { colors },
  place,
  children,
}: {
  theme: Theme;
  /** Null for a sheet at the bottom. */
  place: { left: number; top: number } | null;
  children: ReactNode;
}) {
  const viewport = useWindowDimensions();
  const [height, setHeight] = useState<number | null>(null);
  const position = place
    ? {
        width: WIDTH,
        left: place.left,
        top: Math.max(MARGIN, Math.min(place.top, viewport.height - (height ?? 0) - MARGIN)),
        // The height is known after the first layout; do not flash at the wrong place.
        opacity: height === null ? 0 : 1,
      }
    : { left: 0, right: 0, bottom: 0, paddingBottom: 24 };
  return (
    <View
      accessibilityRole="menu"
      onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
      style={{
        position: "absolute",
        // More items than there is room for scroll.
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
        contentContainerStyle={{ paddingVertical: PADDING, gap: 2 }}
      >
        {children}
      </ScrollView>
    </View>
  );
}

function Items({
  items,
  onEnter,
  onChoose,
  openedKey,
  ...look
}: {
  theme: Theme;
  compact: boolean;
  items: readonly MenuItem[];
  openedKey?: string;
  /** The pointer is on an item. `y` is where that begins in the window. */
  onEnter?(item: MenuItem, y: number): void;
  onChoose(item: MenuItem, y: number): void;
}) {
  return items.map((item, index) => (
    <View key={item.key}>
      {index > 0 && items[index - 1]?.group !== item.group ? (
        <View style={{ height: 1, marginVertical: 4, backgroundColor: look.theme.colors.border }} />
      ) : null}
      <Item
        {...look}
        item={item}
        isOpened={item.key === openedKey}
        onEnter={onEnter}
        onChoose={onChoose}
      />
    </View>
  ));
}

function Item({
  theme,
  compact,
  item,
  isOpened,
  onEnter,
  onChoose,
}: {
  theme: Theme;
  compact: boolean;
  item: MenuItem;
  isOpened: boolean;
  onEnter?(item: MenuItem, y: number): void;
  onChoose(item: MenuItem, y: number): void;
}) {
  const { colors } = theme;
  const row = useRef<View>(null);
  const withPlace = (then: (item: MenuItem, y: number) => void) =>
    row.current?.measureInWindow((_x, y) => then(item, y));
  const quiet = item.destructive ? colors.statusDanger : colors.foregroundMuted;
  const color = item.destructive
    ? colors.statusDanger
    : item.disabled
      ? colors.foregroundMuted
      : colors.foreground;
  return (
    <Pressable
      ref={row}
      accessibilityRole="menuitem"
      aria-checked={item.checked}
      aria-expanded={item.submenu ? isOpened : undefined}
      disabled={item.disabled}
      onHoverIn={onEnter && (() => withPlace(onEnter))}
      onPress={() => withPlace(onChoose)}
      style={(state) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: compact ? 44 : 28,
        marginHorizontal: 4,
        paddingHorizontal: 8,
        borderRadius: 6,
        backgroundColor: isOpened || isActive(state) ? colors.surface2 : "transparent",
      })}
    >
      {item.image ? (
        <Image source={{ uri: item.image }} style={{ width: 16, height: 16, marginHorizontal: -1 }} />
      ) : (
        <Icon name={item.icon} size={14} color={quiet} />
      )}
      <Text numberOfLines={1} style={{ flex: 1, color, fontSize: theme.fontSize?.base ?? 14 }}>
        {item.label}
        {item.note ? <Text style={{ color: colors.foregroundMuted }}> ({item.note})</Text> : null}
      </Text>
      {item.checked ? <Icon name="Check" size={14} color={colors.accent} /> : null}
      {item.submenu ? (
        <Icon name="ChevronRight" size={14} color={colors.foregroundMuted} />
      ) : null}
    </Pressable>
  );
}

/** `hovered` exists on web only and is missing from React Native's types. */
export function isActive(state: { pressed: boolean; hovered?: boolean }): boolean {
  return state.pressed || state.hovered === true;
}
