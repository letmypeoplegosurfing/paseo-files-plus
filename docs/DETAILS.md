# Files+ in detail

Files+ is an extended file tree for the Explorer. It has the file icons and the right-click menu of the built-in Files tab, and adds search, Git states, drag and drop, undo, and symlinks that lead outside the project.

What it adds:

- Find by name: searches the whole project, including linked folders. Several words narrow the search by path. `node_modules` and Python environments are skipped.
- Find in files: the button beside the search field looks inside text files, and "Find in this folder" does so in one folder. A line opens the file there.
- The tree follows the file in the focused tab.
- Changes made by agents and other programs appear by themselves.
- Git states: `M` modified, `A` added, `R` renamed, `U` untracked, `!` conflict, and a dot on folders that hold changes. Ignored items are dimmed. Repositories inside the project count as well.
- Cut, copy and paste, and moving by drag and drop. Hold Option (Alt) while dropping to copy. Nothing is overwritten.
- Drag files and folders into a chat or a terminal to insert their full paths.
- Drop files and folders from other apps on a folder. In the desktop app on the same computer as the host they are moved there, after a question; Option (Alt) copies. On a remote host they are always copied. "Upload files" in the menu adds copies of files that you pick.
- Drag files and folders out of the window to save copies where you drop them, also from a remote host. See "Getting files out" below.
- "Download to folder..." in the menu saves files and folders in a folder that you pick.
- Files copied in the Finder can be pasted into the tree, and the other way round, in the desktop app on a Mac. From a remote host, up to 100 MB are fetched when you copy, and a message says when they can be pasted.
- Undo for creating, renaming, moving, copying, adding and deleting.
- While you drag, a closed folder opens when you stay on it for half a second.
- The view options sort by name, date or type, and show or hide hidden files and what Git ignores. Compact folders puts a folder that holds only another folder on one line with it.
- Select several items with Command (Control) or Shift and click.
- "Open in default app" opens a file as a double click in the file manager would. "Open with" has the viewer assigned in Paseo, Paseo's own viewer, the other apps for the file, your editors, a terminal of Paseo in its folder, and "Other..." for any app.
- A menu for the project folder, by a right click on the empty area.
- Symlinks to files and folders outside the project are shown with a mark, and linked folders expand in place.

Keys while the tree has the focus: arrows move, expand and collapse; Home and End go to the first and last item; typing letters goes to the next name that starts with them; Enter or Space opens; F2 renames; Command+Backspace or Delete deletes; Command+C, X and V copy, cut and paste; Command+Option+V moves what was copied; Command+Option+C copies the path; Command+A selects everything shown; Command+Z undoes; Command+F finds; Escape cancels.

Getting files out:

- In the desktop app on a Mac, files and folders land where you drop them as they are, without a ZIP file, from this computer and from remote hosts. The transfer starts with the drop, and below the tree you see its progress and can stop it. Until folders or several items are complete, a small file with the ending `.zip` holds their place; then it is removed.
- For a remote host, Files+ must also be installed on the host that the app runs on your computer, in a version with this function. It receives the files through the connections that the app has anyway, whether direct, over SSH or through a relay.
- If a folder cannot be written to, or the drop goes to an app such as Mail, folders and several items arrive as one ZIP file there. On Windows they always do. The first time, macOS may ask whether Paseo may access the desktop or the documents folder.
- In a browser, or without Files+ on your computer, only what loads within the moment before the drag, up to 20 MB, lands where you drop it, with folders and several items as a ZIP file. Anything else goes to the downloads folder, and a message says so. "Download to folder..." saves real folders in Chrome and Edge, without links.
- An interrupted transfer leaves nothing behind that looks complete. Existing files are never overwritten: copies get a free name.

`.git`, `.svn`, `.hg`, `CVS`, `.DS_Store` and `Thumbs.db` are never listed.

Deleted items go to the trash of the machine that runs the daemon: the Trash on a Mac, and `~/.local/share/Trash` or the trash of the disk on Linux, also without a desktop. On Windows and on disks without a trash, items are deleted permanently, and the dialog says so before. Permanent deletion cannot be undone.

Undo takes back the last action in the project folder, from any device. It never overwrites anything, and refuses when an item is gone, its old place is taken, or a new item was changed since. Undoing a new item or a copy moves it to the trash. The last 50 actions are kept until the daemon restarts or the plugin reloads. Changes made by agents and other programs are not part of it.

Deleting a link removes only the link. Deleting an item inside a linked folder deletes the real item, and the dialog shows where it is.

"Insert path" writes the full path into the chat or terminal on screen. If there are several, it uses the one you used last. In the desktop app on the same computer as the host, the menu also reveals items in the file manager and opens them in apps. The list of apps comes from macOS, through `osascript`; on Linux and Windows there are the default app and your editors, and on Windows also its own dialog. For a remote host, there are only the viewers and the terminal of Paseo.

On phones, press and hold an item for the menu. The view options in the toolbar also offer undo. Drag and drop and keys are not available there, and the phone app has no upload or download. In a phone's browser, upload and download work, but Safari on the iPhone does not open the menu of an item.

The interface follows Paseo's language: English, Arabic, Brazilian Portuguese, French, Japanese, Korean, Russian, Simplified Chinese and Spanish.

File operations run on the daemon machine. Files leave it only when you save or copy them to your computer, and then only through Paseo's own connections. For drops, the daemon on your computer opens an address that only this computer can reach, and that works once for each drag. ZIP files are limited to 4 GB and 65,535 items. A search is limited to 200 results and 8 seconds; inside files it shows up to 20 lines for each file, and skips binary files, files over 5 MB and files that are only in the cloud.
