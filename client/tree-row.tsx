import { type PluginWorkspacePanelProps, useTranslation } from "@getpaseo/plugin/client";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { Entry, GitState } from "../shared/files";
import { isActive } from "./entry-menu";
import { fileIcon } from "./file-icons";
import { messages } from "./messages";
import type { PendingEdit, Row } from "./tree";
import { attachDrag, type DragHandlers, modifiersOf, onRightClick } from "./web";

const ICON_SIZE = 16;
const INDENT = 16;

/** Every row has the same height, so the list can scroll to rows it has not drawn yet. */
export const rowHeight = (compact: boolean) => (compact ? 40 : 28);

const GIT_LETTERS: Record<GitState, string> = {
  conflict: "!",
  modified: "M",
  added: "A",
  renamed: "R",
  untracked: "U",
  ignored: "",
};

export interface TreeRowProps {
  row: Row;
  theme: PluginWorkspacePanelProps["theme"];
  compact: boolean;
  selected: boolean;
  /** Dimmed while it waits to be pasted elsewhere. */
  cut: boolean;
  dropTarget: boolean;
  git: GitState | undefined;
  drag(entry: Entry): DragHandlers;
  onPress(entry: Entry, modifiers: { command: boolean; shift: boolean }): void;
  onMenu(entry: Entry, point: { x: number; y: number }): void;
  /** Receives the trimmed name, or null when the edit was cancelled. */
  onEditEnd(edit: PendingEdit, name: string | null): void;
}

export function TreeRow({
  row,
  theme,
  compact,
  selected,
  cut,
  dropTarget,
  git,
  drag,
  onPress,
  onMenu,
  onEditEnd,
}: TreeRowProps) {
  const { t } = useTranslation(messages);
  const { colors } = theme;
  const view = useRef<View>(null);
  const dragHandlers = useRef<() => DragHandlers>(null);
  const path = row.type === "entry" ? row.entry.path : null;
  useEffect(() => {
    dragHandlers.current = row.type === "entry" ? () => drag(row.entry) : null;
  });
  useEffect(() => {
    if (path === null) return undefined;
    return attachDrag(
      view.current,
      () => dragHandlers.current?.() ?? { over: () => false, drop() {}, end() {} },
    );
  }, [path]);
  const rowStyle = {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 12 + row.depth * INDENT,
    paddingRight: 8,
    height: rowHeight(compact),
  } as const;
  const guides = <IndentGuides depth={row.depth} color={colors.border} />;

  if (row.type === "edit") {
    return (
      <View style={rowStyle}>
        {guides}
        <NameInput theme={theme} edit={row.edit} onEnd={(name) => onEditEnd(row.edit, name)} />
      </View>
    );
  }
  if (row.type !== "entry") {
    const isError = row.type === "error";
    return (
      <View style={rowStyle}>
        {guides}
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            paddingLeft: ICON_SIZE + 8,
            fontSize: theme.fontSize?.sm ?? 12,
            color: isError ? colors.statusDanger : colors.foregroundMuted,
          }}
        >
          {isError ? row.message : t(`states.${row.type}`)}
        </Text>
      </View>
    );
  }

  const { entry, expanded, folder } = row;
  const isDirectory = entry.kind === "directory";
  const gitColor = {
    conflict: colors.statusDanger,
    modified: colors.statusWarning,
    added: colors.statusSuccess,
    renamed: colors.statusSuccess,
    untracked: colors.statusSuccess,
    ignored: colors.foregroundMuted,
    none: colors.foreground,
  }[git ?? "none"];
  return (
    <View ref={view} {...onRightClick((point) => onMenu(entry, point))}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={entry.isLink ? t("states.link", { name: entry.name }) : entry.name}
        aria-selected={selected}
        aria-expanded={isDirectory ? expanded : undefined}
        // The list takes the focus as a whole and handles the keys.
        focusable={false}
        onPress={({ nativeEvent }) => onPress(entry, modifiersOf(nativeEvent))}
        // On web, any long press handler swallows the click that ends a slow press.
        onLongPress={
          Platform.OS === "web"
            ? undefined
            : ({ nativeEvent }) => onMenu(entry, { x: nativeEvent.pageX, y: nativeEvent.pageY })
        }
        style={(state) => [
          rowStyle,
          {
            backgroundColor: selected || isActive(state) ? colors.surface2 : "transparent",
            opacity: cut ? 0.4 : 1,
          },
          dropTarget
            ? {
                backgroundColor: colors.surface2,
                outlineWidth: 1,
                outlineOffset: -1,
                outlineColor: colors.accent,
              }
            : null,
        ]}
      >
        {guides}
        <EntryIcon entry={entry} expanded={expanded} color={colors.foregroundMuted} />
        <Text
          numberOfLines={1}
          style={{
            flex: folder ? undefined : 1,
            flexShrink: 1,
            fontSize: theme.fontSize?.base ?? 14,
            color: gitColor,
            opacity: git === "ignored" ? 0.6 : selected || git ? 1 : 0.76,
          }}
        >
          {entry.name}
        </Text>
        {folder ? (
          <Text
            numberOfLines={1}
            ellipsizeMode="head"
            style={{
              flex: 1,
              fontSize: theme.fontSize?.sm ?? 12,
              color: colors.foregroundMuted,
            }}
          >
            {folder}
          </Text>
        ) : null}
        {git && git !== "ignored" ? (
          <Text style={{ fontSize: theme.fontSize?.sm ?? 12, color: gitColor }}>
            {isDirectory ? "•" : GIT_LETTERS[git]}
          </Text>
        ) : null}
        {entry.isLink ? (
          <Icon
            name={entry.kind === "broken" ? "Unlink" : entry.externalPath ? "ExternalLink" : "Link"}
            size={13}
            color={entry.kind === "broken" ? colors.statusDanger : colors.foregroundMuted}
          />
        ) : null}
      </Pressable>
    </View>
  );
}

function EntryIcon({ entry, expanded, color }: { entry: Entry; expanded: boolean; color: string }) {
  if (entry.kind === "directory") {
    return <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={ICON_SIZE} color={color} />;
  }
  return <Icon icon={fileIcon(entry.name)} size={ICON_SIZE} color={color} />;
}

/** One line per ancestor, centred under its chevron. */
function IndentGuides({ depth, color }: { depth: number; color: string }) {
  return Array.from({ length: depth }, (_, level) => (
    <View
      key={level}
      pointerEvents="none"
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        left: 12 + level * INDENT + ICON_SIZE / 2,
        width: 1,
        backgroundColor: color,
      }}
    />
  ));
}

function NameInput({
  theme,
  edit,
  onEnd,
}: {
  theme: PluginWorkspacePanelProps["theme"];
  edit: PendingEdit;
  onEnd(name: string | null): void;
}) {
  const { t } = useTranslation(messages);
  const { colors } = theme;
  const initialName = edit.type === "rename" ? edit.entry.name : "";
  const isDirectory =
    edit.type === "rename" ? edit.entry.kind === "directory" : edit.kind === "directory";
  const [name, setName] = useState(initialName);
  // Enter and Escape also blur the input; only the first of them counts.
  const ended = useRef(false);
  const end = (value: string | null) => {
    if (ended.current) return;
    ended.current = true;
    onEnd(value?.trim() || null);
  };
  return (
    <>
      <Icon
        {...(isDirectory ? { name: "ChevronRight" } : { icon: fileIcon(name) })}
        size={ICON_SIZE}
        color={colors.foregroundMuted}
      />
      <TextInput
        autoFocus
        selectTextOnFocus
        autoCapitalize="none"
        autoCorrect={false}
        defaultValue={initialName}
        placeholder={t(isDirectory ? "draft.folderPlaceholder" : "draft.filePlaceholder")}
        placeholderTextColor={colors.foregroundMuted}
        onChangeText={setName}
        onSubmitEditing={() => end(name)}
        onBlur={() => end(name)}
        onKeyPress={({ nativeEvent }) => {
          if (nativeEvent.key === "Escape") end(null);
        }}
        style={{
          flex: 1,
          minWidth: 0,
          padding: 0,
          fontSize: theme.fontSize?.base ?? 14,
          color: colors.foreground,
        }}
      />
    </>
  );
}
