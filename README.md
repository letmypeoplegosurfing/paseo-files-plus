# Files+

An extended file tree for the Explorer of [Paseo](https://paseo.sh): search by name, live updates, Git states, drag and drop, and links to folders outside the project.

![Files+](assets/files-plus.png)

What it does, its settings and its limits are described in [OVERVIEW.md](OVERVIEW.md).

## Install

Needs Paseo 0.22.4 or later.

```bash
paseo plugin install github:letmypeoplegosurfing/paseo-files-plus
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
