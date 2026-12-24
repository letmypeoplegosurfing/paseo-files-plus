import type { KeyPress } from "./web";

export type Command =
  | { type: "move"; by: -1 | 1; extend: boolean }
  | { type: "first" | "last" | "selectAll" }
  | { type: "open" | "collapse" | "expand" | "rename" | "delete" | "cancel" | "find" | "undo" }
  | { type: "cut" | "copy" | "paste" | "pasteMove" | "copyPath" }
  | { type: "jump"; letter: string };

/** The keys of the tree. Enter opens on every system and F2 renames. */
export function commandFor({ key, command, option, shift }: KeyPress): Command | null {
  if (option) {
    if (!command) return null;
    // The Finder's keys for moving what was copied, and for copying the path.
    if (key.toLowerCase() === "v") return { type: "pasteMove" };
    return key.toLowerCase() === "c" ? { type: "copyPath" } : null;
  }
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
      case "a":
        return { type: "selectAll" };
      case "z":
        return shift ? null : { type: "undo" };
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
    case "Home":
      return { type: "first" };
    case "End":
      return { type: "last" };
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
      return [...key].length === 1 ? { type: "jump", letter: key } : null;
  }
}

const INITIALS = [..."ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"];
const VOWELS = "ㅏ ㅐ ㅑ ㅒ ㅓ ㅔ ㅕ ㅖ ㅗ ㅗㅏ ㅗㅐ ㅗㅣ ㅛ ㅜ ㅜㅓ ㅜㅔ ㅜㅣ ㅠ ㅡ ㅡㅣ ㅣ".split(" ");
const FINALS =
  " ㄱ ㄲ ㄱㅅ ㄴ ㄴㅈ ㄴㅎ ㄷ ㄹ ㄹㄱ ㄹㅁ ㄹㅂ ㄹㅅ ㄹㅌ ㄹㅍ ㄹㅎ ㅁ ㅂ ㅂㅅ ㅅ ㅆ ㅇ ㅈ ㅊ ㅋ ㅌ ㅍ ㅎ".split(
    " ",
  );

/**
 * The keys that type a text. Outside of a text field, Hangul arrives letter by letter, so names are
 * compared as letters too.
 */
export function keysOf(text: string): string {
  return [...text.normalize("NFC").toLowerCase()]
    .map((character) => {
      const index = character.charCodeAt(0) - 0xac00;
      if (index < 0 || index >= 11_172) return character;
      const initial = INITIALS[Math.floor(index / 588)];
      return initial + VOWELS[Math.floor((index % 588) / 28)] + FINALS[index % 28];
    })
    .join("");
}

/** The letters of the Korean keyboard, for input methods that hide them until a word is done. */
const HANGUL_KEYS = Object.fromEntries(
  [..."qwertyuiopasdfghjklzxcvbnm"].map((letter, index) => [
    `Key${letter.toUpperCase()}`,
    [..."ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔㅁㄴㅇㄹㅎㅗㅓㅏㅣㅋㅌㅊㅍㅠㅜㅡ"][index],
  ]),
);

export function hangulLetter(code: string): string | undefined {
  return HANGUL_KEYS[code];
}
