import type { PluginClientContext } from "@getpaseo/plugin/client";
import { FilesPanel } from "./client/files-panel";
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
  return trackInputs();
}
