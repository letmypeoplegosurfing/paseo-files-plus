Files+ is an extended file tree for the Explorer. It has the file icons and the right-click menu of the built-in Files tab, and adds search, Git states, drag and drop, and symlinks that lead outside the project.

What it adds:

- Find by name: searches the whole project, including linked folders. Several words narrow the search by path. `node_modules` and Python environments are skipped.
- The tree follows the file in the focused tab.
- Changes made by agents and other programs appear by themselves.
- Git states: `M` modified, `A` added, `R` renamed, `U` untracked, `!` conflict, and a dot on folders that hold changes. Ignored items are dimmed. Repositories inside the project count as well.
- Cut, copy and paste, and moving by drag and drop. Hold Option (Alt) while dropping to copy. Nothing is overwritten.
- Drag files and folders into a chat or a terminal to insert their full paths.
- Select several items with Command (Control) or Shift and click.
- Open a folder in a terminal.
- A menu for the project folder, by a right click on the empty area.
- Symlinks to files and folders outside the project are shown with a mark, and linked folders expand in place.

Keys while the tree has the focus: arrows move, expand and collapse; Enter or Space opens; F2 renames; Command+Backspace or Delete deletes; Command+C, X and V copy, cut and paste; Command+F finds; Escape cancels.

Hidden files are shown and can be switched off. `.git`, `.svn`, `.hg`, `CVS`, `.DS_Store` and `Thumbs.db` are never listed.

Deleting is permanent and there is no undo. Deleting a link removes only the link. Deleting an item inside a linked folder deletes the real item, and the dialog shows where it is.

"Insert path" writes the full path into the chat or terminal on screen. If there are several, it uses the one you used last. In the desktop app on the same computer as the host, the menu also opens folders in your editor and reveals items in the file manager. On phones, press and hold an item for the menu; drag and drop, keys and downloads are not available there.

The interface follows Paseo's language: English, Arabic, Brazilian Portuguese, French, Japanese, Korean, Russian, Simplified Chinese and Spanish.

File operations run on the daemon machine and nothing is sent elsewhere. Downloads are limited to 64 MB, and a search to 200 results and 8 seconds.
