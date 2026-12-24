import type { PluginClientContext } from "@getpaseo/plugin/client";
import { FilesPanel } from "./client/files-panel";
import { Guide, guideMessages } from "./client/guide";
import { registerHelper } from "./client/helpers";
import { messages } from "./client/messages";
import { trackInputs } from "./client/web";

export default function contribute(client: PluginClientContext) {
  client.addWorkspacePanel({
    id: "files",
    title: "Files+",
    icon: "Files",
    locations: ["explorer", "workspace"],
    Component: FilesPanel,
  });
  client.addCommandCenterItem({
    id: "open-files",
    title: messages.message("open"),
    icon: "Files",
    context: "workspace",
    keywords: ["files", "explorer", "tree", "파일", "트리"],
    onSelect({ workspaceLayout }) {
      workspaceLayout.open({ panelId: "files" }, { placement: { type: "explorer" } });
      workspaceLayout.explorer.show();
    },
  });
  client.addSettingsScreen({
    id: "guide",
    title: guideMessages.message("guide"),
    icon: "BookOpen",
    Component: Guide,
  });
  const cleanups = [trackInputs(), registerHelper(client)];
  return () => cleanups.forEach((cleanup) => cleanup());
}
