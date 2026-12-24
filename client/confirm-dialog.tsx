import { type PluginWorkspacePanelProps, useTranslation } from "@getpaseo/plugin/client";
import { Modal } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { messages } from "./messages";

export interface Confirmation {
  title: string;
  message: string;
  warning?: string;
  action: string;
  destructive?: boolean;
  run(): void;
}

export function ConfirmDialog({
  theme,
  confirmation,
  onClose,
}: {
  theme: PluginWorkspacePanelProps["theme"];
  confirmation: Confirmation;
  onClose(): void;
}) {
  const { t } = useTranslation(messages);
  const { colors } = theme;
  const { title, message, warning, action, destructive, run } = confirmation;
  const fontSize = theme.fontSize?.base ?? 14;
  const button = (label: string, color: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: color === colors.foreground ? colors.border : color,
      }}
    >
      <Text style={{ fontSize, color }}>{label}</Text>
    </Pressable>
  );
  return (
    <Modal
      open
      title={title}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content>
        <Text style={{ fontSize, color: colors.foreground }}>{message}</Text>
        {warning ? <Text style={{ fontSize, color: colors.statusWarning }}>{warning}</Text> : null}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          {button(t("confirmDelete.cancel"), colors.foreground, onClose)}
          {button(action, destructive ? colors.statusDanger : colors.accent, () => {
            onClose();
            run();
          })}
        </View>
      </Modal.Content>
    </Modal>
  );
}
