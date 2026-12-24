import type { KeyPress } from "./web";

export type Command =
  | { type: "move"; by: -1 | 1; extend: boolean }
  | { type: "open" | "collapse" | "expand" | "rename" | "delete" | "cancel" | "find" }
  | { type: "cut" | "copy" | "paste" };

/** The keys of VS Code's Explorer, except that Enter opens on every system. F2 renames. */
export function commandFor({ key, command, shift }: KeyPress): Command | null {
  if (command) {
    switch (key.toLowerCase()) {
      case "c":
        return { type: "copy" };
      case "x":
        return { type: "cut" };
      case "v":
        return { type: "paste" };
      case "f":
        return { type: "find" };
      case "backspace":
        return { type: "delete" };
      default:
        return null;
    }
  }
  switch (key) {
    case "ArrowUp":
      return { type: "move", by: -1, extend: shift };
    case "ArrowDown":
      return { type: "move", by: 1, extend: shift };
    case "ArrowLeft":
      return { type: "collapse" };
    case "ArrowRight":
      return { type: "expand" };
    case "Enter":
    case " ":
      return { type: "open" };
    case "F2":
      return { type: "rename" };
    case "Delete":
      return { type: "delete" };
    case "Escape":
      return { type: "cancel" };
    default:
      return null;
  }
}
