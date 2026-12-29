Drag files in, drag them out, and take it back if it was a mistake. Files+ is a file explorer and file manager for the Explorer sidebar. Its file tree also opens what lives outside your project.

## Drag files anywhere

- **Into the tree:** drop files and folders from the Finder or other apps on a folder.
- **Out of the tree:** drop them on your desktop. In the desktop app on a Mac this also works from a remote host, and folders arrive as folders, without a ZIP file.
- **Into a chat or terminal:** the full path is inserted.

## Go beyond the project folder

Shared documents often live elsewhere. Symlinks that lead outside the project are marked, linked folders expand in place, and search looks inside them.

## Take it back

**⌘Z** undoes creating, renaming, moving, copying and deleting. Deleted items go to the trash, and nothing is overwritten.

## Find it and see what changed

- Search by name in the whole project, or inside files, and open the result at the right line.
- What your agents change appears by itself, with Git states on files and folders.
- PDF, Word, Excel, Hangul and other documents have icons in their usual colors.

## Use the keys you know

**⌘C** and **⌘V** copy, **⌘⌥V** moves, **F2** renames. On a Mac, copying and pasting works between the tree and the Finder, too.

## Everything in the tree

| | |
| --- | --- |
| Files and folders | Create, rename, copy, move, delete, undo, select several |
| Transfer | Drag and drop, upload, download, copy and paste with the Finder |
| Search | By file name, by path, inside files, inside one folder |
| Git status | Modified, added, renamed, untracked, conflict, ignored |
| View | Sort by name, date or type, hidden files, compact folders, file icons |
| Paths and links | Copy a path, insert it into a chat or terminal, symlinks |
| Open with | A viewer of Paseo, the default app, another app of your computer, an editor, a terminal |

## Good to know

- "Open with" shows apps in the desktop app, for files on the same computer. A Mac lists all fitting apps. Elsewhere there are the default app and your editors, and on Windows its own dialog. For remote hosts, only the viewers and the terminal are offered.
- Paseo does not tell plugins which viewers there are. "Assigned viewer" uses the one set in Paseo for the file type, or Paseo asks. To take another plugin's viewer once, use "Open with" in the menu of the open tab.
- Dropping from another app moves files if the app and the host are on the same computer, after a question. On a remote host it copies.
- To drop folders from a remote host where you want them, Files+ is needed on your own computer as well. On Windows and in browsers, folders arrive as a ZIP file.
- On Windows, deleting is permanent, and the dialog says so first.
- Phones have the menu, but no dragging or keys. The phone app has no upload or download.
- Files leave the host only when you save or copy them to your computer, through Paseo's own connections. For a drop, the daemon on your computer opens an address that only this computer can reach and that works once.

Every feature, key and limit: [Files+ in detail](https://github.com/letmypeoplegosurfing/paseo-files-plus/blob/main/docs/DETAILS.md).
