import { type PluginWorkspacePanelProps, useTranslation } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { messages } from "./messages";

export interface Transfer {
  id: symbol;
  label: string;
  done: number;
  /** Not always exact. Null if the size is not known in advance. */
  total: number | null;
  stop(): void;
}

/** One line below the tree for each upload and download that is running. */
export function TransferList({
  theme,
  transfers,
}: {
  theme: PluginWorkspacePanelProps["theme"];
  transfers: Transfer[];
}) {
  const { t } = useTranslation(messages);
  const { colors } = theme;
  const fontSize = theme.fontSize?.sm ?? 12;
  return transfers.map(({ id, label, done, total, stop }) => (
    <View
      key={id.toString()}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingLeft: 12,
        paddingRight: 6,
        borderTopWidth: 1,
        borderTopColor: colors.border,
      }}
    >
      <Text numberOfLines={1} style={{ flex: 1, fontSize, color: colors.foreground }}>
        {label}
      </Text>
      <Text style={{ fontSize, color: colors.foregroundMuted }}>
        {total ? `${Math.min(100, Math.floor((done / total) * 100))}%` : `${(done / 1e6).toFixed(1)} MB`}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("transfers.stop")}
        style={{ padding: 6 }}
        onPress={stop}
      >
        <Icon name="X" size={14} color={colors.foregroundMuted} />
      </Pressable>
    </View>
  ));
}
