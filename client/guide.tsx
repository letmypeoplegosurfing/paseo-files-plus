import { defineTranslations, useTranslation } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsRow, SettingsSection } from "@getpaseo/plugin/client/ui";
import resources from "./guide.json";

export const guideMessages = defineTranslations({ resources });

const TOPICS = ["find", "insert", "move", "exchange", "remove"] as const;

/** Explains the plugin on its page under Settings > Plugins. */
export function Guide() {
  const { t } = useTranslation(guideMessages);
  return (
    <SettingsSection title={t("guide")}>
      <SettingsCard>
        {TOPICS.map((topic) => (
          <SettingsRow key={topic} label={t(topic)} hint={t(`${topic}Hint`)} />
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}
