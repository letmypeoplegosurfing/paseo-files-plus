# Files+

**Find it, see what changed, drop it into the chat.** Files+ is the file tree for the Explorer of [Paseo](https://paseo.sh) that keeps up with your agents.

![Files+ with a symlink to a folder outside the project expanded](assets/files-plus.png)

Your shared docs live outside the repository. An agent just touched five files. You need one path in the prompt. Files+ handles all three without leaving the tree.

- **Symlinks that lead outside the project just open.** Linked folders are marked and expand in place, and search looks inside them too.
- **Drag a file into a chat or terminal** and its full path is inserted. Several files and folders work as well.
- **Changes show up by themselves,** with Git states on files and folders, also for repositories inside the project.
- **Find by name** across the whole project. A few letters of the path narrow it down.
- **Move, copy, rename, duplicate** with the mouse, the menu or the keyboard. Nothing is overwritten.

![The menu of a file](assets/menu.png)

Everything it does, and its limits: [OVERVIEW.md](OVERVIEW.md).

## Install

Needs Paseo 0.22.4 or later.

```bash
paseo plugin install letmypeoplegosurfing/files-plus
```

Plugins are trusted code: the server part runs without a sandbox on the machine of the Paseo daemon.

## Develop

```bash
git clone https://github.com/letmypeoplegosurfing/paseo-files-plus
cd paseo-files-plus
npm install
npm run typecheck
paseo plugin install "$PWD"
```

Run `paseo plugin reload paseo-files-plus` after a change.

## Third-party code

The file icons come from [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme) (MIT, see `client/LICENSE-material-icon-theme`).
