# Files+

**Drag it in. Drag it out. Take it back.** Files+ is the file tree for the Explorer of [Paseo](https://paseo.sh) that also opens what lives outside your project.

![The Files+ tree with document icons, Git states and a linked folder](assets/files-plus.png)

- **Drag files anywhere.** From the Finder into the tree, from the tree to your desktop, or into a chat as a path. On a Mac, folders of a remote host land where you drop them, as folders and not as a ZIP file.
- **Go beyond the project.** Symlinks that lead outside are marked, expand in place, and are searched too.
- **Take it back.** ⌘Z undoes creating, renaming, moving, copying and deleting. Nothing is overwritten.
- **Find it.** By name or inside files, straight to the right line.
- **See what changed.** Your agents' work appears by itself, with Git states.

![Files being copied into a folder of the tree](assets/drop.png)

Every feature, key and limit: [Files+ in detail](docs/DETAILS.md).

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
